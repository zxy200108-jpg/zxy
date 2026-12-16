import Foundation
import Security

/// File-backed data store for the iOS edition. It keeps core project edits available offline.
final class LocalAPIStore {
    // A recursive lock lets request handling call helpers that also guard the store,
    // while background generation still serialises against foreground edits.
    private let lock = NSRecursiveLock()
    private let fileURL: URL
    private var tables: [String: [[String: Any]]]

    init(directory: URL? = nil) {
        let root = directory ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        try? FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        fileURL = root.appendingPathComponent("douju-store.json")
        tables = (try? Data(contentsOf: fileURL))
            .flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: [[String: Any]]] } ?? [:]
        for name in ["dramas", "episodes", "characters", "scenes", "props", "assets", "storyboards",
                     "settings", "prompt_overrides", "async_tasks", "image_generations", "video_generations",
                     "video_merges", "scene_model_map", "character_libraries", "scene_libraries",
                     "prop_libraries"] where tables[name] == nil {
            tables[name] = []
        }
        reconcileInterruptedJobs()
    }

    private func reconcileInterruptedJobs() {
        let unfinished: Set<String> = ["pending", "queued", "processing", "running", "generating"]
        let message = "应用上次退出时任务中断"
        let time = ISO8601DateFormatter().string(from: Date())
        var finishedResults: [String: [String: Any]] = [:]
        var changed = false

        // A completed media record may have been saved just before its task status.
        for (table, field) in [("image_generations", "image_url"), ("video_generations", "video_url")] {
            for row in tables[table] ?? [] where row["status"] as? String == "completed" {
                if let task = row["task_id"] as? String, let url = row[field] as? String, !url.isEmpty {
                    var result: [String: Any] = [field: url, "url": url]
                    if let local = row["local_path"] { result["local_path"] = local }
                    finishedResults[task] = result
                }
            }
        }
        for table in ["async_tasks", "image_generations", "video_generations", "video_merges"] {
            guard var rows = tables[table] else { continue }
            for i in rows.indices where rows[i]["deleted_at"] == nil {
                guard let status = rows[i]["status"] as? String, unfinished.contains(status) else { continue }
                let task = table == "async_tasks" ? rows[i]["id"] as? String : nil
                if let task, let result = finishedResults[task] {
                    rows[i]["status"] = "completed"
                    rows[i]["progress"] = 100
                    rows[i]["result"] = result
                } else {
                    rows[i]["status"] = "failed"
                    rows[i][table == "async_tasks" ? "error" : "error_msg"] = message
                }
                rows[i]["updated_at"] = time
                changed = true
            }
            tables[table] = rows
        }
        if changed { flush() }
    }

    /// Web route names for the three shared material libraries.
    static let libraryTables: [String: String] = [
        "character-library": "character_libraries",
        "scene-library": "scene_libraries",
        "prop-library": "prop_libraries"
    ]

    func handle(_ request: URLRequest) -> (Int, Data) {
        lock.lock()
        defer { lock.unlock() }
        let previous = tables
        needsSave = false
        let result = route(request)
        guard needsSave else { return result }
        // Commit the entire request once so batch edits are saved together.
        do {
            let data = try JSONSerialization.data(withJSONObject: tables, options: [.sortedKeys])
            try data.write(to: fileURL, options: .atomic)
        } catch {
            tables = previous
            NSLog("[Douju iOS API] store write failed: %@", String(describing: error))
            return failure(500, "STORE_WRITE_FAILED", "保存失败，请检查可用空间后重试")
        }
        return result
    }

    struct TextChannel {
        let base: String
        let model: String
        let key: String
        var endpoint: String? = nil
        var queryEndpoint: String? = nil
    }

    func textChannel(model: String? = nil) -> TextChannel? { channel(service: "text", model: model) }

    /// Returns the first usable channel for a service type, preferring the default one.
    func channel(service: String, model requestedModel: String? = nil, configID: Int? = nil) -> TextChannel? {
        lock.lock()
        defer { lock.unlock() }
        let rows = (tables["ai-configs"] ?? []).filter {
            $0["deleted_at"] == nil && $0["service_type"] as? String == service && $0["is_active"] as? Bool != false
                && (configID == nil || $0["id"] as? Int == configID)
        }.sorted {
            ($0["is_default"] as? Bool == true ? 1 : 0) > ($1["is_default"] as? Bool == true ? 1 : 0)
        }
        for row in rows {
            guard let id = row["id"] as? Int, let base = row["base_url"] as? String else { continue }
            let stored = row["model"]
            let models: [String]
            if let list = stored as? [String] {
                models = list
            } else if let raw = stored as? String {
                models = ((try? JSONSerialization.jsonObject(with: Data(raw.utf8))) as? [String]) ?? [raw]
            } else {
                models = []
            }
            let preferred = (row["default_model"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
            let explicit = requestedModel?.trimmingCharacters(in: .whitespacesAndNewlines)
            let model: String
            if let explicit, !explicit.isEmpty {
                guard models.contains(explicit) || preferred == explicit else { continue }
                model = explicit
            } else {
                model = preferred.flatMap { $0.isEmpty ? nil : $0 } ?? models.first ?? ""
            }
            guard !model.isEmpty else { continue }
            let query: [String: Any] = [
                kSecClass as String: kSecClassGenericPassword,
                kSecAttrService as String: "com.douju.ios.ai-configs",
                kSecAttrAccount as String: String(id),
                kSecReturnData as String: true
            ]
            var value: CFTypeRef?
            let status = SecItemCopyMatching(query as CFDictionary, &value)
            guard status == errSecSuccess || status == errSecItemNotFound else { continue }
            let key = (value as? Data).flatMap { String(data: $0, encoding: .utf8) } ?? ""
            return TextChannel(base: base, model: model, key: key, endpoint: row["endpoint"] as? String, queryEndpoint: row["query_endpoint"] as? String)
        }
        return nil
    }

    private func route(_ request: URLRequest) -> (Int, Data) {
        guard let url = request.url else { return failure(400, "BAD_REQUEST", "请求地址无效") }
        let segments = url.path.removingPercentEncoding?.split(separator: "/").map(String.init) ?? []
        guard segments.count >= 3, segments[0] == "api", segments[1] == "v1" else {
            return failure(404, "NOT_FOUND", "接口不存在")
        }
        let method = request.httpMethod?.uppercased() ?? "GET"
        let parts = Array(segments.dropFirst(2))
        guard !parts.isEmpty else { return failure(404, "NOT_FOUND", "接口不存在") }
        let query = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        // Multipart uploads must be handled before the JSON body parse.
        if method == "POST", parts == ["upload", "image"] || parts == ["images", "upload"] {
            return uploadFile(request, intoAssets: false)
        }
        if method == "POST", parts.count == 2, parts.first == "assets", parts[1] == "upload" {
            return uploadFile(request, intoAssets: true)
        }
        let body: [String: Any]
        do {
            body = try Self.jsonBody(request)
        } catch {
            return failure(400, "BAD_REQUEST", "请求内容必须是有效的 JSON 对象")
        }

        if method == "POST", let generation = startExtraction(parts, body) { return generation }
        if parts.first == "dramas" {
            if parts.count == 1 { return dramas(method: method, query: query, body: body) }
            if parts.count == 2, parts[1] == "stats", method == "GET" {
                let live = (tables["dramas"] ?? []).filter { $0["deleted_at"] == nil }
                return success(["total": live.count, "by_status": statusCounts(live)])
            }
            if parts.count >= 2, let id = Int(parts[1]) {
                if parts.count == 3, parts[2] == "canvas-layout", method == "PUT" {
                    let row = tables["dramas"]?.first { $0["id"] as? Int == id && $0["deleted_at"] == nil }
                    var meta = row?["metadata"] as? [String: Any] ?? [:]
                    if let raw = row?["metadata"] as? String, let json = try? JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [String: Any] { meta = json }
                    for field in ["canvas_layout", "workflow_groups"] where body[field] != nil { meta[field] = body[field] }
                    return drama(id: id, method: "PUT", body: ["metadata":meta])
                }
                if parts.count == 2 { return drama(id: id, method: method, body: body) }
                if parts.count == 3, ["episodes", "characters", "scenes", "props"].contains(parts[2]) {
                    return related(table: parts[2], dramaID: id, method: method, query: query, body: body)
                }
                if parts.count == 3, parts[2] == "outline", method == "PUT" {
                    return drama(id: id, method: "PUT", body: body)
                }
                if parts.count == 3, parts[2] == "progress", method == "PUT" {
                    var patch = body
                    if let step = body["current_step"] {
                        let currentDrama = (tables["dramas"] ?? []).first { ($0["id"] as? Int) == id }
                        var metadata = currentDrama?["metadata"] as? [String: Any] ?? [:]
                        metadata["current_step"] = step
                        if let stepData = body["step_data"] { metadata["step_data"] = stepData }
                        patch["metadata"] = metadata
                    }
                    return drama(id: id, method: "PUT", body: patch)
                }
            }
        }
        if parts.first == "settings" { return settings(tail: Array(parts.dropFirst()), method: method, body: body) }
        if parts.first == "ai-configs" {
            if parts == ["ai-configs", "vendor-lock"], method == "GET" {
                return success(["enabled": false, "config_file": ""])
            }
            if parts.count == 1, method == "GET" {
                let service = value("service_type", query)
                let rows = (tables["ai-configs"] ?? []).filter {
                    $0["deleted_at"] == nil && (service.isEmpty || $0["service_type"] as? String == service)
                }
                return success(rows)
            }
            if parts.count == 1 && method == "POST" || parts.count == 2 && Int(parts[1]) != nil {
                return aiConfig(tail: Array(parts.dropFirst()), method: method, query: query, body: body)
            }
        }
        if parts.first == "dramas", parts.count == 2, parts[1] == "examples", method == "GET" {
            return success([[String: Any]]())
        }
        if parts.first == "tasks" {
            return tasksRoute(parts: parts, method: method, query: query, body: body)
        }
        if parts.first == "images" {
            return generationRoute(table: "image_generations", kind: "image", parts: parts,
                                   method: method, query: query, body: body)
        }
        if parts.first == "videos" {
            return generationRoute(table: "video_generations", kind: "video", parts: parts,
                                   method: method, query: query, body: body)
        }
        if parts.first == "generation-history", method == "GET" {
            return generationHistory(query: query)
        }
        if parts.first == "video-merges" {
            return videoMerges(parts: parts, method: method, query: query, body: body)
        }
        if parts.first == "scene-model-map" {
            return sceneModelMap(parts: parts, method: method, query: query, body: body)
        }
        if parts.first == "assets", parts.count == 2, parts[1] == "download-list", method == "GET" {
            return assetsDownloadList(query: query)
        }
        if parts.first == "assets", parts.count == 2, parts[1] == "collect", method == "POST" {
            return assetsCollect(body: body)
        }
        if let library = Self.libraryTables[parts[0]] {
            return entities(table: library, tail: Array(parts.dropFirst()), method: method, query: query, body: body)
        }
        if parts.count == 3, parts[0] == "episodes", let id = Int(parts[1]),
           parts[2] == "storyboards", method == "GET" {
            guard (tables["episodes"] ?? []).contains(where: { $0["id"] as? Int == id && $0["deleted_at"] == nil }) else {
                return failure(404, "NOT_FOUND", "分集不存在")
            }
            return success(storyboards(episodeID: id))
        }
        if ["characters", "scenes", "props", "assets", "storyboards"].contains(parts.first ?? ""), parts.count <= 2 {
            return entities(table: parts[0], tail: Array(parts.dropFirst()), method: method, query: query, body: body)
        }
        NSLog("[Douju iOS API] unsupported %@ /%@", method, parts.joined(separator: "/"))
        return failure(501, "IOS_API_UNAVAILABLE", "此功能的 iOS 本地接口尚未接入")
    }

    private enum BodyError: Error { case invalid }

    static func jsonBody(_ request: URLRequest) throws -> [String: Any] {
        // WebKit can supply writes as an input stream instead of inline data.
        let maxBytes = 8 * 1024 * 1024
        var data = request.httpBody ?? Data()
        if request.httpBody == nil, let stream = request.httpBodyStream {
            stream.open()
            defer { stream.close() }
            var buffer = [UInt8](repeating: 0, count: 8192)
            while true {
                let count = stream.read(&buffer, maxLength: buffer.count)
                if count == 0 { break }
                guard count > 0, data.count + count <= maxBytes else { throw BodyError.invalid }
                data.append(contentsOf: buffer.prefix(count))
            }
        }
        if data.isEmpty { return [:] }
        guard data.count <= maxBytes,
              let object = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            throw BodyError.invalid
        }
        return object
    }

    private func dramas(method: String, query: [URLQueryItem], body: [String: Any]) -> (Int, Data) {
        switch method {
        case "GET":
            let keyword = value("keyword", query).lowercased()
            let genre = value("genre", query)
            let status = value("status", query)
            var rows = (tables["dramas"] ?? []).filter { $0["deleted_at"] == nil }
            rows = rows.filter {
                (keyword.isEmpty || String(describing: $0["title"] ?? "").lowercased().contains(keyword)
                    || String(describing: $0["description"] ?? "").lowercased().contains(keyword))
                    && (genre.isEmpty || String(describing: $0["genre"] ?? "") == genre)
                    && (status.isEmpty || String(describing: $0["status"] ?? "") == status)
            }.sorted { String(describing: $0["updated_at"] ?? "") > String(describing: $1["updated_at"] ?? "") }
            for i in rows.indices {
                let dramaID = rows[i]["id"] as? Int ?? 0
                rows[i]["episodes"] = (tables["episodes"] ?? []).filter { ($0["drama_id"] as? Int) == dramaID && $0["deleted_at"] == nil }
            }
            return page(rows, query: query)
        case "POST":
            guard !String(describing: body["title"] ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
                return failure(400, "BAD_REQUEST", "标题不能为空")
            }
            let row = insert(body, into: "dramas", defaults: ["status": "draft"])
            return response(201, ["success": true, "data": row, "timestamp": timestamp()])
        default: return failure(405, "METHOD_NOT_ALLOWED", "不支持的请求方法")
        }
    }

    private func drama(id: Int, method: String, body: [String: Any]) -> (Int, Data) {
        guard var rows = tables["dramas"], let index = rows.firstIndex(where: { ($0["id"] as? Int) == id && $0["deleted_at"] == nil }) else {
            return failure(404, "NOT_FOUND", "项目不存在")
        }
        switch method {
        case "GET":
            var row = rows[index]
            for table in ["episodes", "characters", "scenes", "props"] {
                row[table] = (tables[table] ?? []).filter { ($0["drama_id"] as? Int) == id && $0["deleted_at"] == nil }
            }
            row["episodes"] = (row["episodes"] as? [[String: Any]] ?? []).map { episode in
                var detail = episode
                detail["storyboards"] = storyboards(episodeID: episode["id"] as? Int ?? 0)
                return detail
            }
            return success(row)
        case "PUT":
            rows[index].merge(body) { _, new in new }
            rows[index]["updated_at"] = timestamp()
            tables["dramas"] = rows
            persist()
            return success(rows[index])
        case "DELETE":
            rows[index]["deleted_at"] = timestamp()
            rows[index]["updated_at"] = timestamp()
            tables["dramas"] = rows
            persist()
            return success(["message": "删除成功"])
        default: return failure(405, "METHOD_NOT_ALLOWED", "不支持的请求方法")
        }
    }

    private func related(table: String, dramaID: Int, method: String, query: [URLQueryItem], body: [String: Any]) -> (Int, Data) {
        guard (tables["dramas"] ?? []).contains(where: { ($0["id"] as? Int) == dramaID && $0["deleted_at"] == nil }) else {
            return failure(404, "NOT_FOUND", "项目不存在")
        }
        if method == "GET" {
            let rows = (tables[table] ?? []).filter { ($0["drama_id"] as? Int) == dramaID && $0["deleted_at"] == nil }
            if table == "episodes" {
                return page(rows.sorted { ($0["episode_number"] as? Int ?? 0) < ($1["episode_number"] as? Int ?? 0) }, query: query)
            }
            return success(rows)
        }
        guard method == "PUT", let incoming = body[table] as? [[String: Any]] else {
            return failure(400, "BAD_REQUEST", "缺少保存数据")
        }
        if table == "episodes" {
            let numbers = incoming.compactMap { $0["episode_number"] as? Int }
            guard numbers.count == incoming.count, numbers.allSatisfy({ $0 > 0 }),
                  Set(numbers).count == numbers.count else {
                return failure(400, "BAD_REQUEST", "分集编号必须为不重复的正整数")
            }
        }
        var keep: [[String: Any]] = []
        for item in incoming {
            var normalized = item
            normalized["drama_id"] = dramaID
            let old = (tables[table] ?? []).first { row in
                guard row["drama_id"] as? Int == dramaID else { return false }
                // A resaved episode keeps its identity so its storyboards stay attached.
                if table == "episodes" { return row["episode_number"] as? Int == item["episode_number"] as? Int }
                return row["deleted_at"] == nil && row["id"] as? Int == item["id"] as? Int
            }
            if let old {
                normalized = old.merging(normalized) { _, new in new }
                normalized["id"] = old["id"]
                normalized["created_at"] = old["created_at"]
                normalized["updated_at"] = timestamp()
                normalized.removeValue(forKey: "deleted_at")
                keep.append(normalized)
            } else {
                keep.append(insert(normalized, into: table))
            }
        }
        if table == "episodes" {
            let keptIDs = Set(keep.compactMap { $0["id"] as? Int })
            let oldRows = tables[table] ?? []
            tables[table] = oldRows.filter { !keptIDs.contains($0["id"] as? Int ?? 0) }.map { old in
                guard (old["drama_id"] as? Int) == dramaID, old["deleted_at"] == nil else { return old }
                var deleted = old
                deleted["deleted_at"] = timestamp()
                return deleted
            } + keep
        } else {
            // Android's character save keeps existing rows that were not in the current editor payload.
            var merged = tables[table] ?? []
            for item in keep {
                if let itemID = item["id"] as? Int,
                   let index = merged.firstIndex(where: { ($0["id"] as? Int) == itemID }) {
                    merged[index] = item
                } else {
                    merged.append(item)
                }
            }
            tables[table] = merged
        }
        persist()
        return success(["message": "保存成功"])
    }

    private func aiConfig(tail: [String], method: String, query: [URLQueryItem], body: [String: Any]) -> (Int, Data) {
        let id = tail.first.flatMap { Int($0) } ??
            ((tables["ai-configs"] ?? []).compactMap { $0["id"] as? Int }.max() ?? 0) + 1
        if !tail.isEmpty, !(tables["ai-configs"] ?? []).contains(where: {
            $0["id"] as? Int == id && $0["deleted_at"] == nil
        }) { return failure(404, "NOT_FOUND", "配置不存在") }
        let allowed = Set(["name", "provider", "service_type", "api_protocol", "base_url", "model",
                           "default_model", "endpoint", "query_endpoint", "is_default", "is_active", "priority"])
        var values = body.filter { allowed.contains($0.key) }
        if method == "POST" { values["service_type"] = values["service_type"] ?? "text" }
        if ["POST", "PUT", "DELETE"].contains(method) {
            let key = method == "DELETE" ? "" : body["api_key"] as? String
            if let key, !Self.storeChannelKey(key, id: id) {
                return failure(500, "KEYCHAIN_WRITE_FAILED", "无法保存或清除渠道密钥")
            }
            if let key, method != "DELETE" { values["has_api_key"] = !key.isEmpty }
        }
        let result = entities(table: "ai-configs", tail: tail, method: method, query: query, body: values)
        if result.0 < 300, values["is_default"] as? Bool == true, var configs = tables["ai-configs"],
           let chosen = configs.first(where: { $0["id"] as? Int == id }), chosen["is_active"] as? Bool != false,
           let service = chosen["service_type"] as? String {
            for i in configs.indices where configs[i]["service_type"] as? String == service && configs[i]["id"] as? Int != id {
                configs[i]["is_default"] = false
            }
            tables["ai-configs"] = configs
            persist()
        }
        return result
    }

    /// Keep provider secrets out of the JSON store and browser responses.
    private static func storeChannelKey(_ key: String, id: Int) -> Bool {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "com.douju.ios.ai-configs",
            kSecAttrAccount as String: String(id)
        ]
        if key.isEmpty {
            let status = SecItemDelete(query as CFDictionary)
            return status == errSecSuccess || status == errSecItemNotFound
        }
        let data = Data(key.utf8)
        let status = SecItemUpdate(query as CFDictionary, [kSecValueData as String: data] as CFDictionary)
        if status != errSecItemNotFound { return status == errSecSuccess }
        var item = query
        item[kSecValueData as String] = data
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        return SecItemAdd(item as CFDictionary, nil) == errSecSuccess
    }

    private func entities(table: String, tail: [String], method: String, query: [URLQueryItem], body: [String: Any]) -> (Int, Data) {
        if tail.isEmpty {
            if method == "GET" {
                let rows = (tables[table] ?? []).filter { row in
                    guard row["deleted_at"] == nil else { return false }
                    for key in ["drama_id", "episode_id", "type", "category"] {
                        let wanted = value(key, query)
                        if !wanted.isEmpty, String(describing: row[key] ?? "") != wanted { return false }
                    }
                    return true
                }
                return page(rows, query: query)
            }
            if method == "POST" {
                var defaults: [String: Any] = [:]
                if table == "storyboards" {
                    guard let episodeID = body["episode_id"] as? Int,
                          (tables["episodes"] ?? []).contains(where: { $0["id"] as? Int == episodeID && $0["deleted_at"] == nil }) else {
                        return failure(400, "BAD_REQUEST", "请选择有效的分集")
                    }
                    let last = storyboards(episodeID: episodeID).compactMap { $0["storyboard_number"] as? Int }.max() ?? 0
                    defaults = ["status": "pending", "creation_mode": "classic", "characters": [Int](),
                                "prop_ids": [Int](), "storyboard_number": last + 1]
                }
                return response(201, ["success": true, "data": insert(body, into: table, defaults: defaults), "timestamp": timestamp()])
            }
            return failure(405, "METHOD_NOT_ALLOWED", "不支持的请求方法")
        }
        guard let id = Int(tail[0]), var rows = tables[table], let index = rows.firstIndex(where: { ($0["id"] as? Int) == id && $0["deleted_at"] == nil }) else {
            return failure(404, "NOT_FOUND", "素材不存在")
        }
        switch method {
        case "GET": return success(rows[index])
        case "PUT":
            rows[index].merge(body) { _, new in new }
            rows[index]["updated_at"] = timestamp()
            tables[table] = rows
            persist()
            return success(rows[index])
        case "DELETE":
            rows[index]["deleted_at"] = timestamp()
            tables[table] = rows
            persist()
            return success(["message": "删除成功"])
        default: return failure(405, "METHOD_NOT_ALLOWED", "不支持的请求方法")
        }
    }

    private func storyboards(episodeID: Int) -> [[String: Any]] {
        (tables["storyboards"] ?? []).filter {
            $0["episode_id"] as? Int == episodeID && $0["deleted_at"] == nil
        }.sorted {
            let left = $0["storyboard_number"] as? Int ?? 0
            let right = $1["storyboard_number"] as? Int ?? 0
            if left == right { return ($0["id"] as? Int ?? 0) < ($1["id"] as? Int ?? 0) }
            return left < right
        }
    }

    private func settings(tail: [String], method: String, body: [String: Any]) -> (Int, Data) {
        guard let section = tail.first else { return failure(404, "NOT_FOUND", "设置项不存在") }
        if section == "language" {
            if method == "GET" { return success(["language": setting("language", fallback: "zh")]) }
            guard method == "PUT", let lang = body["language"] as? String, ["zh", "en"].contains(lang) else {
                return failure(400, "BAD_REQUEST", "语言只支持 zh 或 en")
            }
            setSetting("language", value: lang)
            return success(["message": lang == "en" ? "Language switched to English" : "语言已切换为中文", "language": lang])
        }
        if section == "generation" {
            if method == "GET" {
                return success(["concurrency": Int(setting("concurrency", fallback: "3")) ?? 3,
                                "video_concurrency": Int(setting("video_concurrency", fallback: "3")) ?? 3,
                                "video_generation_timeout_minutes": 10])
            }
            guard method == "PUT" else { return failure(405, "METHOD_NOT_ALLOWED", "不支持的请求方法") }
            let concurrency = body["concurrency"] as? Int ?? 3
            let video = body["video_concurrency"] as? Int ?? 3
            guard (1...20).contains(concurrency), (1...20).contains(video) else {
                return failure(400, "BAD_REQUEST", "并发数需为 1 到 20")
            }
            setSetting("concurrency", value: String(concurrency))
            setSetting("video_concurrency", value: String(video))
            return success(["concurrency": concurrency, "video_concurrency": video, "video_generation_timeout_minutes": 10])
        }
        if section == "prompts" {
            if tail.count == 1, method == "GET" {
                let defaultsURL = Bundle.main.url(forResource: "prompt-defaults", withExtension: "json")
                let defaults = defaultsURL.flatMap { try? Data(contentsOf: $0) }
                    .flatMap { try? JSONSerialization.jsonObject(with: $0) as? [[String: Any]] } ?? []
                let overrides = Dictionary(uniqueKeysWithValues: (tables["prompt_overrides"] ?? []).compactMap { row -> (String, String)? in
                    guard let key = row["key"] as? String, let value = row["content"] as? String else { return nil }
                    return (key, value)
                })
                let prompts = defaults.map { item -> [String: Any] in
                    var result = item
                    let key = item["key"] as? String ?? ""
                    if let current = overrides[key] { result["current_body"] = current }
                    else { result["current_body"] = NSNull() }
                    result["is_customized"] = !(overrides[key]?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ?? true)
                    return result
                }
                return success(["prompts": prompts])
            }
            guard tail.count == 2 else { return failure(404, "NOT_FOUND", "提示词项不存在") }
            let key = tail[1].removingPercentEncoding ?? tail[1]
            var rows = tables["prompt_overrides"] ?? []
            if method == "PUT" {
                guard let content = body["content"] as? String, !content.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
                    return failure(400, "BAD_REQUEST", "提示词内容不能为空")
                }
                if let index = rows.firstIndex(where: { ($0["key"] as? String) == key }) { rows[index]["content"] = content }
                else { rows.append(["key": key, "content": content]) }
                tables["prompt_overrides"] = rows
                persist()
                return success(["ok": true, "key": key])
            }
            if method == "DELETE" {
                tables["prompt_overrides"] = rows.filter { ($0["key"] as? String) != key }
                persist()
                return success(["ok": true, "key": key])
            }
        }
        return failure(404, "NOT_FOUND", "设置项不存在")
    }

    private func setting(_ key: String, fallback: String) -> String {
        (tables["settings"] ?? []).first(where: { ($0["key"] as? String) == key })?["value"] as? String ?? fallback
    }

    private func setSetting(_ key: String, value: String) {
        var rows = tables["settings"] ?? []
        if let index = rows.firstIndex(where: { ($0["key"] as? String) == key }) { rows[index]["value"] = value }
        else { rows.append(["key": key, "value": value]) }
        tables["settings"] = rows
        persist()
    }

    private func insert(_ values: [String: Any], into table: String, defaults: [String: Any] = [:]) -> [String: Any] {
        var rows = tables[table] ?? []
        let next = (rows.compactMap { $0["id"] as? Int }.max() ?? 0) + 1
        var row = defaults
        row.merge(values) { _, new in new }
        row["id"] = next
        row["created_at"] = timestamp()
        row["updated_at"] = timestamp()
        rows.append(row)
        tables[table] = rows
        persist()
        return row
    }

    private func page(_ rows: [[String: Any]], query: [URLQueryItem]) -> (Int, Data) {
        let current = max(1, Int(value("page", query)) ?? 1)
        let size = min(100, max(1, Int(value("page_size", query)) ?? 20))
        // Bound the page index before multiplying to avoid overflow on invalid queries.
        let start = min(rows.count, min(current - 1, rows.count) * size)
        let pageRows = Array(rows[start..<min(rows.count, start + size)])
        let pages = Int(ceil(Double(rows.count) / Double(size)))
        return success(["items": pageRows, "total": rows.count, "page": current, "page_size": size,
                        "total_pages": pages, "pagination": ["page": current, "page_size": size,
                        "total": rows.count, "total_pages": pages]])
    }

    private func statusCounts(_ rows: [[String: Any]]) -> [[String: Any]] {
        let counts = Dictionary(grouping: rows, by: { String(describing: $0["status"] ?? "draft") })
        return counts.keys.sorted().map { ["status": $0, "count": counts[$0]?.count ?? 0] }
    }

    private func value(_ key: String, _ query: [URLQueryItem]) -> String {
        query.first(where: { $0.name == key })?.value ?? ""
    }

    private func timestamp() -> String { ISO8601DateFormatter().string(from: Date()) }

    private var needsSave = false

    private func persist() {
        needsSave = true
    }

    private func success(_ data: Any) -> (Int, Data) {
        response(200, ["success": true, "data": data, "timestamp": timestamp()])
    }

    private func failure(_ status: Int, _ code: String, _ message: String) -> (Int, Data) {
        response(status, ["success": false, "error": ["code": code, "message": message], "timestamp": timestamp()])
    }

    private func response(_ status: Int, _ object: [String: Any]) -> (Int, Data) {
        let data = (try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys])) ?? Data("{}".utf8)
        return (status, data)
    }

    // MARK: - 异步任务

    /// Creates a persisted task row. Mirrors Android `TaskRunner.createTask`.
    @discardableResult
    func createTask(resourceID: String, kind: String, message: String) -> [String: Any] {
        lock.lock()
        defer { lock.unlock() }
        var rows = tables["async_tasks"] ?? []
        let now = timestamp()
        let row: [String: Any] = [
            "id": UUID().uuidString,
            "resource_id": resourceID,
            "type": kind,
            "status": "processing",
            "progress": 5,
            "message": message,
            "created_at": now,
            "updated_at": now
        ]
        rows.append(row)
        tables["async_tasks"] = rows
        flush()
        return row
    }

    func updateTask(id: String, patch: [String: Any]) {
        lock.lock()
        defer { lock.unlock() }
        var rows = tables["async_tasks"] ?? []
        guard let index = rows.firstIndex(where: { ($0["id"] as? String) == id }) else { return }
        rows[index].merge(patch) { _, new in new }
        rows[index]["updated_at"] = timestamp()
        tables["async_tasks"] = rows
        flush()
    }

    /// Updates one record outside a request cycle, used by background generation.
    func updateRow(table: String, id: Int, patch: [String: Any]) {
        lock.lock()
        defer { lock.unlock() }
        var rows = tables[table] ?? []
        guard let index = rows.firstIndex(where: { ($0["id"] as? Int) == id }) else { return }
        rows[index].merge(patch) { _, new in new }
        rows[index]["updated_at"] = timestamp()
        tables[table] = rows
        flush()
    }

    private func flush() {
        do {
            let data = try JSONSerialization.data(withJSONObject: tables, options: [.sortedKeys])
            try data.write(to: fileURL, options: .atomic)
        } catch {
            NSLog("[Douju iOS API] store flush failed: %@", String(describing: error))
        }
    }

    private func tasksRoute(parts: [String], method: String, query: [URLQueryItem], body: [String: Any]) -> (Int, Data) {
        if parts.count == 1, method == "GET" {
            let resource = value("resource_id", query)
            var rows = (tables["async_tasks"] ?? []).filter { row in
                guard row["deleted_at"] == nil else { return false }
                return resource.isEmpty || String(describing: row["resource_id"] ?? "") == resource
            }
            rows.sort { String(describing: $0["created_at"] ?? "") > String(describing: $1["created_at"] ?? "") }
            return success(rows)
        }
        guard parts.count >= 2 else { return failure(404, "NOT_FOUND", "任务不存在") }
        let id = parts[1].removingPercentEncoding ?? parts[1]
        if parts.count == 2, method == "GET" {
            guard let row = (tables["async_tasks"] ?? []).first(where: { ($0["id"] as? String) == id }) else {
                return failure(404, "NOT_FOUND", "任务不存在")
            }
            return success(row)
        }
        if parts.count == 3, parts[2] == "cancel", method == "POST" {
            return cancelTask(id: id, reason: body["reason"] as? String ?? "")
        }
        return failure(404, "NOT_FOUND", "任务不存在")
    }

    private func cancelTask(id: String, reason: String) -> (Int, Data) {
        var rows = tables["async_tasks"] ?? []
        guard let index = rows.firstIndex(where: { ($0["id"] as? String) == id }) else {
            return failure(404, "NOT_FOUND", "任务不存在")
        }
        let status = rows[index]["status"] as? String ?? ""
        let alreadyDone = ["completed", "failed", "canceled"].contains(status)
        if !alreadyDone {
            rows[index]["status"] = "failed"
            rows[index]["error"] = reason.isEmpty ? "任务已取消" : reason
            rows[index]["canceled"] = true
            rows[index]["updated_at"] = timestamp()
            tables["async_tasks"] = rows
            persist()
        }
        return success(["ok": true, "already_done": alreadyDone, "task": tables["async_tasks"]?[index] ?? [:]])
    }

    // MARK: - 图片/视频生成记录

    private func generationRoute(table: String, kind: String, parts: [String],
                                 method: String, query: [URLQueryItem], body: [String: Any]) -> (Int, Data) {
        if parts.count == 1 {
            if method == "GET" {
                var rows = (tables[table] ?? []).filter { $0["deleted_at"] == nil }
                for key in ["drama_id", "storyboard_id", "scene_id", "character_id", "episode_id", "frame_type", "status"] {
                    let wanted = value(key, query)
                    if !wanted.isEmpty {
                        rows = rows.filter { String(describing: $0[key] ?? "") == wanted }
                    }
                }
                rows.sort { String(describing: $0["created_at"] ?? "") > String(describing: $1["created_at"] ?? "") }
                return page(rows, query: query)
            }
            if method == "POST" {
                return createGeneration(table: table, kind: kind, body: body)
            }
            return failure(405, "METHOD_NOT_ALLOWED", "不支持的请求方法")
        }
        guard parts.count >= 2, let id = Int(parts[1]) else {
            return failure(404, "NOT_FOUND", "生成记录不存在")
        }
        var rows = tables[table] ?? []
        guard let index = rows.firstIndex(where: { ($0["id"] as? Int) == id }) else {
            return failure(404, "NOT_FOUND", "生成记录不存在")
        }
        if parts.count == 3, parts[2] == "query-status", method == "POST" {
            return success(rows[index])
        }
        switch method {
        case "GET": return success(rows[index])
        case "DELETE":
            rows[index]["deleted_at"] = timestamp()
            tables[table] = rows
            persist()
            return success(["message": "删除成功"])
        default: return failure(405, "METHOD_NOT_ALLOWED", "不支持的请求方法")
        }
    }

    private func createGeneration(table: String, kind: String, body: [String: Any]) -> (Int, Data) {
        let prompt = (body["prompt"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !prompt.isEmpty else { return failure(400, "BAD_REQUEST", "提示词为空") }
        let isBoard = body["storyboard_id"] != nil
        let model = body["model"] as? String
        let configID = body["config_id"] as? Int
        let selected = kind == "video" ? channel(service: "video", model: model, configID: configID)
            : (isBoard ? channel(service: "storyboard_image", model: model, configID: configID) : nil)
                ?? channel(service: "image", model: model, configID: configID)
        guard let channel = selected else {
            return failure(400, "NO_CHANNEL", "所选模型在对应服务中未启用，请检查 AI 配置")
        }
        var values = body
        var finalPrompt = prompt
        if let sid = body["storyboard_id"] as? Int, let board = tables["storyboards"]?.first(where: { $0["id"] as? Int == sid }),
           let ep = tables["episodes"]?.first(where: { $0["id"] as? Int == board["episode_id"] as? Int }),
           let did = ep["drama_id"] as? Int {
            values["drama_id"] = did
            for (kind, field) in [("characters","character_ids"),("props","prop_ids")] {
                let ids = board[field] as? [Int] ?? []
                for item in tables[kind] ?? [] where item["drama_id"] as? Int == did && item["deleted_at"] == nil && ids.contains(item["id"] as? Int ?? -1) {
                    let info = ["name","appearance","description","prompt"].compactMap { item[$0] as? String }.joined(separator:"，")
                    finalPrompt += "。跨镜头保持外观一致：" + info
                }
            }
        }
        values["prompt"] = finalPrompt
        values["model"] = channel.model
        let effectivePrompt = finalPrompt
        let ratio = body["aspect_ratio"] as? String ?? ""
        let projectID = values["drama_id"] as? Int
        let row = insert(values, into: table, defaults: ["status": "pending", "progress": 0])
        guard let id = row["id"] as? Int else {
            return failure(500, "STORE_WRITE_FAILED", "生成记录写入失败")
        }
        let task = createTask(resourceID: String(describing: body["drama_id"] ?? ""),
                              kind: kind + "_generation", message: "正在生成")
        let taskID = task["id"] as? String ?? ""
        updateRow(table: table, id: id, patch: ["task_id": taskID, "status": "processing"])
        var current = row
        current["task_id"] = taskID
        current["status"] = "processing"
        Task { [weak self] in
            guard let self else { return }
            let outcome: ModelProbe.ImageOutcome
            if kind == "video" {
                outcome = await ModelProbe.generateVideo(prompt: effectivePrompt, channel: channel, options: body)
            } else {
                outcome = await ModelProbe.generateImage(prompt: effectivePrompt, channel: channel, ratio: ratio)
            }
            switch outcome {
            case .success(let payload):
                self.updateRow(table: table, id: id, patch: [
                    "status": "completed", "progress": 100,
                    kind + "_url": payload["url"] ?? "",
                    "url": payload["url"] ?? "",
                    "local_path": payload["local_path"] ?? "",
                    "completed_at": self.timestamp()
                ])
                if let url = payload["url"] as? String {
                    self.syncMedia(url, type: kind, project: projectID, name: prompt, board: body["storyboard_id"] as? Int)
                }
                var result = payload
                result[kind + "_url"] = payload["url"]
                self.updateTask(id: taskID, patch: ["status": "completed", "progress": 100, "result":result])
            case .failure(let message):
                self.updateRow(table: table, id: id, patch: [
                    "status": "failed", "error_msg": message, "completed_at": self.timestamp()
                ])
                self.updateTask(id: taskID, patch: ["status": "failed", "error": message])
            }
        }
        return response(201, ["success": true, "data": current, "timestamp": timestamp()])
    }

    private func generationHistory(query: [URLQueryItem]) -> (Int, Data) {
        var rows: [[String: Any]] = []
        for (table, kind) in [("image_generations", "image"), ("video_generations", "video")] {
            for row in (tables[table] ?? []) where row["deleted_at"] == nil {
                var item = row
                item["kind"] = kind
                rows.append(item)
            }
        }
        rows.sort { String(describing: $0["created_at"] ?? "") > String(describing: $1["created_at"] ?? "") }
        return page(rows, query: query)
    }

    private func videoMerges(parts: [String], method: String, query: [URLQueryItem], body: [String: Any]) -> (Int, Data) {
        if parts.count == 1 {
            if method == "GET" {
                let rows = (tables["video_merges"] ?? []).filter { $0["deleted_at"] == nil }
                    .sorted { String(describing: $0["created_at"] ?? "") > String(describing: $1["created_at"] ?? "") }
                return page(rows, query: query)
            }
            if method == "POST" {
                let row = insert(body, into: "video_merges", defaults: ["status": "pending", "progress": 0])
                return response(201, ["success": true, "data": row, "timestamp": timestamp()])
            }
            return failure(405, "METHOD_NOT_ALLOWED", "不支持的请求方法")
        }
        guard parts.count >= 2, let id = Int(parts[1]) else {
            return failure(404, "NOT_FOUND", "合成记录不存在")
        }
        var rows = tables["video_merges"] ?? []
        guard let index = rows.firstIndex(where: { ($0["id"] as? Int) == id }) else {
            return failure(404, "NOT_FOUND", "合成记录不存在")
        }
        switch method {
        case "GET": return success(rows[index])
        case "DELETE":
            rows[index]["deleted_at"] = timestamp()
            tables["video_merges"] = rows
            persist()
            return success(["message": "删除成功"])
        default: return failure(405, "METHOD_NOT_ALLOWED", "不支持的请求方法")
        }
    }

    private func sceneModelMap(parts: [String], method: String, query: [URLQueryItem], body: [String: Any]) -> (Int, Data) {
        var rows = tables["scene_model_map"] ?? []
        if parts.count == 1 {
            if method == "GET" {
                return success(rows.filter { $0["deleted_at"] == nil })
            }
            if method == "POST" {
                guard let key = body["key"] as? String, !key.isEmpty else {
                    return failure(400, "BAD_REQUEST", "缺少场景键 key")
                }
                var row = body
                row["id"] = (rows.compactMap { $0["id"] as? Int }.max() ?? 0) + 1
                row["created_at"] = timestamp()
                row["updated_at"] = timestamp()
                rows.append(row)
                tables["scene_model_map"] = rows
                persist()
                return response(201, ["success": true, "data": row, "timestamp": timestamp()])
            }
            return failure(405, "METHOD_NOT_ALLOWED", "不支持的请求方法")
        }
        let key = parts[1].removingPercentEncoding ?? parts[1]
        guard let index = rows.firstIndex(where: { ($0["key"] as? String) == key && $0["deleted_at"] == nil }) else {
            return failure(404, "NOT_FOUND", "场景路由不存在")
        }
        switch method {
        case "GET": return success(rows[index])
        case "PUT":
            rows[index].merge(body) { _, new in new }
            rows[index]["key"] = key
            rows[index]["updated_at"] = timestamp()
            tables["scene_model_map"] = rows
            persist()
            return success(rows[index])
        case "DELETE":
            rows[index]["deleted_at"] = timestamp()
            tables["scene_model_map"] = rows
            persist()
            return success(["message": "删除成功"])
        default: return failure(405, "METHOD_NOT_ALLOWED", "不支持的请求方法")
        }
    }

    // MARK: - 本机素材

    private func uploadFile(_ request: URLRequest, intoAssets: Bool) -> (Int, Data) {
        guard let part = MultipartBody.firstFile(in: request) else {
            return failure(400, "BAD_REQUEST", "请选择素材文件")
        }
        guard let saved = MediaFiles.save(filename: part.filename, data: part.data) else {
            return failure(400, "BAD_REQUEST", "不支持此图片或视频格式")
        }
        let query = request.url.flatMap { URLComponents(url: $0, resolvingAgainstBaseURL: false)?.queryItems } ?? []
        let dramaQuery = part.fields["drama_id"] ?? value("drama_id", query)
        guard intoAssets else {
            var payload = saved
            payload["path"] = saved["local_path"] ?? ""
            return success(payload)
        }
        var values: [String: Any] = [
            "name": saved["filename"] ?? part.filename,
            "type": saved["type"] ?? "image",
            "url": saved["url"] ?? "",
            "local_path": saved["local_path"] ?? "",
            "file_size": saved["size"] ?? 0,
            "mime_type": saved["mime_type"] ?? ""
        ]
        if let dramaID = Int(dramaQuery), dramaID > 0 { values["drama_id"] = dramaID }
        for field in ["category", "name", "description"] {
            if let item = part.fields[field], !item.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                values[field] = item
            }
        }
        let row = insert(values, into: "assets")
        return response(201, ["success": true, "data": row, "timestamp": timestamp()])
    }

    private func assetsDownloadList(query: [URLQueryItem]) -> (Int, Data) {
        let type = value("type", query)
        let keyword = value("keyword", query).lowercased()
        let rows = (tables["assets"] ?? []).filter { row in
            guard row["deleted_at"] == nil else { return false }
            if !type.isEmpty, type != "all", String(describing: row["type"] ?? "") != type { return false }
            if !keyword.isEmpty, !String(describing: row["name"] ?? "").lowercased().contains(keyword) { return false }
            return true
        }
        return success(rows)
    }

    private func assetsCollect(body: [String: Any]) -> (Int, Data) {
        guard let items = body["items"] as? [[String: Any]], !items.isEmpty else {
            return failure(400, "BAD_REQUEST", "items 为空")
        }
        let checkOnly = body["check_only"] as? Bool ?? false
        func projectID(_ value: Any?) -> Int? {
            let id = value as? Int ?? (value as? String).flatMap { Int($0) }
            return id.flatMap { $0 > 0 ? $0 : nil }
        }
        let project = projectID(body["drama_id"])
        var output: [[String: Any]] = []
        for item in items {
            let source = (item["url"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let relative = source.hasPrefix("douju://app/static/") ? URL(string: source)?.path ?? source : source
            let url = relative.hasPrefix("uploads/") ? "/static/" + relative : relative
            let owner = projectID(item["drama_id"]) ?? project
            var result: [String: Any] = ["url": url, "existed": false, "exists": false, "id": NSNull(), "asset_id": NSNull()]
            guard url.hasPrefix("https://") || url.hasPrefix("/static/") else {
                result["error"] = url.isEmpty ? "缺少 url" : "素材地址不受支持"
                output.append(result)
                continue
            }
            if let existing = tables["assets"]?.first(where: {
                $0["url"] as? String == url && $0["deleted_at"] == nil && ($0["drama_id"] as? Int) == owner
            }) {
                result["existed"] = true
                result["exists"] = true
                result["id"] = existing["id"]
                result["asset_id"] = existing["id"]
            } else if !checkOnly {
                var values: [String: Any] = [
                    "name": item["name"] ?? "收集素材", "url": url,
                    "type": item["type"] ?? "image", "source_type": "collect"
                ]
                if let owner { values["drama_id"] = owner }
                if let category = item["category"] as? String { values["category"] = category }
                if url.hasPrefix("/static/") {
                    guard let file = MediaFiles.fileURL(forRelativePath: url) else {
                        result["error"] = "本机素材不存在"
                        output.append(result)
                        continue
                    }
                    values["local_path"] = String(url.dropFirst("/static/".count))
                    values["file_size"] = try? file.resourceValues(forKeys: [.fileSizeKey]).fileSize
                    values["mime_type"] = MediaFiles.mimeType(forExtension: file.pathExtension)
                }
                let row = insert(values, into: "assets")
                result["id"] = row["id"]
                result["asset_id"] = row["id"]
            }
            output.append(result)
        }
        return success(output)
    }
}
extension LocalAPIStore {
    func syncMedia(_ url:String,type:String,project:Int?,name:String,board:Int?) {
        lock.lock()
        defer { lock.unlock() }
        guard !url.isEmpty else { return }
        if !(tables["assets"] ?? []).contains(where: { $0["url"] as? String == url && $0["deleted_at"] == nil && ($0["drama_id"] as? Int) == project }) {
            var media:[String:Any] = ["type":type,"url":url,"name":String(name.prefix(80)),"source_type":"generation"]
            if let project { media["drama_id"] = project }
            _ = insert(media,into:"assets")
        }
        if let board { updateRow(table:"storyboards",id:board,patch:[type+"_url":url]) }
        flush()
    }

    private func startExtraction(_ path:[String],_ body:[String:Any]) -> (Int,Data)? {
        var id:Int?
        let kind:String
        let prompt:String
        let count = body["storyboard_count"] as? Int ?? 0
        let includeNarration = body["include_narration"] as? Bool == true
        if path == ["generation","characters"] {
            id = body["episode_id"] as? Int
            kind = "characters"; prompt = "提取出场人物。字段 name,role(main/supporting/minor),appearance,description,personality,voice_style"
        } else if path.count == 4 && path[0] == "episodes" && path[2] == "props" && path[3] == "extract" {
            id = Int(path[1]); kind = "props"; prompt = "提取道具及核心产品。字段 name,description,prompt。给出可在各镜保持一致的固定外观、材质和颜色"
        } else if (path.count == 5 && path[0] == "images" && path[1] == "episode" && path[3] == "backgrounds" && path[4] == "extract") || (path.count == 4 && path[0] == "episodes" && path[2] == "scenes" && path[3] == "extract") {
            id = Int(path[path[0] == "episodes" ? 1 : 2]); kind = "scenes"; prompt = "提取场景。字段 name,location,time,description,prompt"
        } else if path.count == 3 && path[0] == "episodes" && path[2] == "storyboards" {
            id = Int(path[1]); kind = "storyboards"
            let narration = includeNarration ? "每镜增加 narration 字段，写简明口播解说。" : "不生成额外解说旁白。"
            prompt = "按剧情拆成"+(count > 0 ? String(count) : "合适数量的")+"镜。每项字段 title,description,shot_type,angle,movement,action,dialogue,location,time,duration整数秒,image_prompt,video_prompt,scene_id数字,character_ids数字数组,prop_ids数字数组。关联ID只能来自提供的素材。atmosphere 描述氛围。"+narration+"按给定时长和画幅设计画面。"
        } else { return nil }
        guard let eid = id, let ep = tables["episodes"]?.first(where: { $0["id"] as? Int == eid && $0["deleted_at"] == nil }),
              let did = ep["drama_id"] as? Int, let script = ep["script_content"] as? String, !script.isEmpty else {
            return failure(400,"NO_SCRIPT","请先保存当前集剧本")
        }
        guard let config = textChannel(model: body["model"] as? String) else { return failure(400,"NO_MODEL","请启用所选文本模型") }
        var context:[String:Any] = ["script":script]
        if kind == "storyboards" {
            guard (0...150).contains(count) else { return failure(400,"BAD_INPUT","分镜数量超出范围") }
            for field in ["video_duration", "aspect_ratio", "style"] where body[field] != nil {
                context[field] = body[field]
            }
            for table in ["characters","scenes","props"] {
                context[table] = (tables[table] ?? []).filter { $0["drama_id"] as? Int == did && $0["deleted_at"] == nil }.map { item in
                    item.filter { ["id","name","location","description","appearance","prompt"].contains($0.key) }
                }
            }
        }
        guard let input = try? JSONSerialization.data(withJSONObject:context) else { return failure(400,"BAD_INPUT","素材读取失败") }
        let task = createTask(resourceID:String(eid),kind:kind+"_generation",message:"正在生成")
        let taskID = task["id"] as! String
        Task { [weak self] in
            do {
                let rows = try await ModelProbe.extract(channel:config,instruction:prompt,input:input)
                if kind == "storyboards", count > 0, rows.count != count {
                    self?.updateTask(id: taskID, patch: ["status":"failed","error":"模型返回的分镜数量与设置不一致，已保留原有分镜"])
                    return
                }
                let cleanRows = kind == "storyboards" && !includeNarration ? rows.map { $0.filter { $0.key != "narration" } } : rows
                self?.applyExtraction(cleanRows, kind:kind, episode:eid, drama:did, script:script, task:taskID)
            } catch { self?.updateTask(id:taskID,patch:["status":"failed","error":"生成失败，请检查模型或返回格式"]) }
        }
        return success(["task_id":taskID,"status":"processing"])
    }

    private func applyExtraction(_ generated:[[String:Any]],kind:String,episode:Int,drama:Int,script:String,task:String) {
        lock.lock()
        defer { lock.unlock() }
        guard tables["episodes"]?.contains(where: { $0["id"] as? Int == episode && $0["deleted_at"] == nil && $0["script_content"] as? String == script }) == true,
              generated.allSatisfy({ !(($0[kind == "storyboards" ? "title":"name"] as? String) ?? "").isEmpty }) else {
            updateTask(id:task,patch:["status":"failed","error":"剧本已变更或生成内容缺少名称"]);return
        }
        let previous = tables
        let fields = ["name","title","description","appearance","personality","voice_style","role","location","time","prompt","shot_type","angle","movement","action","dialogue","narration","atmosphere","duration","image_prompt","video_prompt"]
        var saved:[[String:Any]] = []
        if kind == "storyboards", var original = tables[kind] {
            for i in original.indices where original[i]["episode_id"] as? Int == episode && original[i]["deleted_at"] == nil {
                original[i]["deleted_at"] = timestamp()
            }
            tables[kind] = original
        }
        for (index,item) in generated.enumerated() {
            var row = item.filter { fields.contains($0.key) && ($0.value is String || $0.value is NSNumber) }
            row["drama_id"] = drama; row["episode_id"] = episode
            if kind == "storyboards" {
                row["storyboard_number"] = index+1
                let text = fields.compactMap { item[$0] as? String }.joined(separator:" ")
                for (table,field) in [("characters","character_ids"),("props","prop_ids"),("scenes","scene_id")] {
                    let requested = item[field] as? [Int] ?? [item[field] as? Int ?? -1]
                    let ids = (tables[table] ?? []).compactMap { asset -> Int? in
                        guard asset["drama_id"] as? Int == drama, asset["deleted_at"] == nil, let id = asset["id"] as? Int else {return nil}
                        let name = asset["name"] as? String ?? ""
                        return requested.contains(id) || (!name.isEmpty && text.contains(name)) ? id : nil
                    }
                    if field == "scene_id" {row[field] = ids.first} else {row[field] = ids}
                }
            } else if let existing = tables[kind]?.first(where: { $0["drama_id"] as? Int == drama && $0["deleted_at"] == nil && ($0["name"] as? String) == (row["name"] as? String) }) {
                saved.append(existing);continue
            }
            saved.append(insert(row,into:kind))
        }
        do {
            let encoded = try JSONSerialization.data(withJSONObject:tables)
            try encoded.write(to:fileURL,options:.atomic)
            updateTask(id:task,patch:["status":"completed","progress":100,"result":[kind:saved]])
        } catch { tables = previous;updateTask(id:task,patch:["status":"failed","error":"保存失败"]) }
    }
}

extension LocalAPIStore {
    func compositionInputs(_ id: Int) -> (project: Int, clips: [String], captions: [String], voices: [[String]])? {
        lock.lock()
        defer { lock.unlock() }
        guard let row = tables["episodes"]?.first(where: { $0["id"] as? Int == id && $0["deleted_at"] == nil }),
              let project = row["drama_id"] as? Int else { return nil }
        let boards = storyboards(episodeID: id)
        let clips = boards.compactMap { $0["video_url"] as? String }.filter { !$0.isEmpty }
        guard !clips.isEmpty, clips.count == boards.count else { return nil }
        let captions = boards.map { $0["narration"] as? String ?? "" }
        let voices = boards.map { [$0["narration_audio_local_path"] as? String ?? "", $0["audio_local_path"] as? String ?? ""] }
        return (project, clips, captions, voices)
    }
}
