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

    /// 画布 V1 兼容层：按模型名在全部已启用渠道里找对应渠道（不限制 service）。
    func v1Channel(forModel model: String) -> TextChannel? {
        lock.lock()
        defer { lock.unlock() }
        for row in (tables["ai-configs"] ?? []).filter({ $0["deleted_at"] == nil && $0["is_active"] as? Bool != false }) {
            for m in stringList(row["model"]) where m == model {
                guard let id = row["id"] as? Int, let base = row["base_url"] as? String else { continue }
                let preferred = row["default_model"] as? String
                let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword,
                    kSecAttrService as String: "com.douju.ios.ai-configs", kSecAttrAccount as String: String(id),
                    kSecReturnData as String: true]
                var value: CFTypeRef?
                let status = SecItemCopyMatching(query as CFDictionary, &value)
                guard status == errSecSuccess || status == errSecItemNotFound else { continue }
                let key = (value as? Data).flatMap { String(data: $0, encoding: .utf8) } ?? ""
                return TextChannel(base: base, model: preferred ?? m, key: key,
                                   endpoint: row["endpoint"] as? String, queryEndpoint: row["query_endpoint"] as? String)
            }
        }
        return nil
    }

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
        // 项目导入前端以 multipart/form-data 上传备份文件，不能走 JSON 解析。
        if method == "POST", parts == ["dramas", "import"] {
            return importArchive(request, [:])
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
        // 只把「集合根」或「/:id」交给通用实体路由；
        // /characters/batch-generate-images、/scenes/generate-image、/storyboards/batch-infer-params
        // 这类两段式动作接口必须继续往下走到 parityRoute，否则会被这里吞成 404。
        if ["characters", "scenes", "props", "assets", "storyboards"].contains(parts.first ?? ""),
           parts.count <= 2, parts.count == 1 || Int(parts[1]) != nil {
            return entities(table: parts[0], tail: Array(parts.dropFirst()), method: method, query: query, body: body)
        }
        // 功能对齐安卓：导入导出 / 批量换 Key / 帧提示词 CRUD / 画布 / 生图 / 提示词 / V1 兼容层。
        if let parity = parityRoute(parts, method: method, query: query, body: body, request: request) {
            return parity
        }
        NSLog("[Douju iOS API] unsupported %@ /%@", method, parts.joined(separator: "/"))
        // 安卓端同为 501 桩的功能，用一致的错误码，避免前端误判为接口缺失。
        return failure(501, "NOT_IMPLEMENTED", "该功能暂未接入（与安卓个人版一致）")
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
                outcome = await ModelProbe.generateImage(prompt: effectivePrompt, channel: channel, ratio: ratio, options: body)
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
                // 生图完成后回写角色/场景/道具主图（对齐安卓 ImageProvider）：
                // 只落 image_generations 的话，角色卡/场景卡/道具卡始终显示“暂无图片”。
                if kind == "image" {
                    let savedURL = payload["url"] as? String ?? ""
                    let savedLocal = payload["local_path"] as? String ?? ""
                    for (field, entityTable) in [("character_id", "characters"), ("scene_id", "scenes"), ("prop_id", "props")] {
                        if let entityID = self.intValue(body[field]), entityID > 0 {
                            self.updateRow(table: entityTable, id: entityID, patch: [
                                "image_url": savedURL, "local_path": savedLocal, "updated_at": self.timestamp()
                            ])
                        }
                    }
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
        let wantDrama = value("drama_id", query)
        let wantType = value("type", query)
        let wantEpisode = value("episode_id", query)
        let summary = value("summary", query) == "1"
        var rows: [[String: Any]] = []
        for (table, kind) in [("image_generations", "image"), ("video_generations", "video")] {
            for row in (tables[table] ?? []) where row["deleted_at"] == nil {
                var item = row
                // 前端按 item.type 渲染类型列；只给 kind 会整列显示成"视频"。
                item["kind"] = kind
                item["type"] = row["type"] ?? kind
                if !wantDrama.isEmpty && String(describing: row["drama_id"] ?? "") != wantDrama { continue }
                if !wantEpisode.isEmpty && String(describing: row["episode_id"] ?? "") != wantEpisode { continue }
                if !wantType.isEmpty && (row["type"] as? String ?? kind) != wantType { continue }
                rows.append(item)
            }
        }
        rows.sort { String(describing: $0["created_at"] ?? "") > String(describing: $1["created_at"] ?? "") }
        if summary {
            let running = rows.filter { ["pending", "queued", "processing", "running"].contains($0["status"] as? String ?? "") }.count
            return success(["running": running, "total": rows.count])
        }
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
            id = intValue(body["episode_id"]); kind = "characters"
            prompt = "你是专业角色分析师，从剧本中提取所有有名有姓或有明显戏份的角色。每个对象字段：name 角色名（必填）；role 取 main/supporting/minor；appearance 外貌描述（性别、年龄、体型、发型、服装）；description 背景与关系；personality 性格；voice_style 语音风格"
        } else if path.count == 4 && path[0] == "episodes" && path[2] == "props" && path[3] == "extract" {
            id = intValue(path[1]); kind = "props"
            prompt = "你是剧组道具师，从剧本中提取所有具象道具（不含人物本体、不含抽象概念，最多 12 个）。每个对象字段：name 道具名（必填）；type 取 日常/关键/氛围；description 一句话说明；prompt 文生图提示词（单品特写、纯色背景、无人物无文字）"
        } else if (path.count == 5 && path[0] == "images" && path[1] == "episode" && path[3] == "backgrounds" && path[4] == "extract") || (path.count == 4 && path[0] == "episodes" && path[2] == "scenes" && path[3] == "extract") {
            id = intValue(path[path[0] == "episodes" ? 1 : 2]); kind = "scenes"
            prompt = "你是美术指导，从剧本中提取所有场景（地点+时间，最多 10 个）。每个对象字段：location 地点（必填）；time 时间（如 日/夜/傍晚）；name 场景名；description 画面描述；prompt 文生图提示词（环境、光线、天气、构图，无人物无文字）"
        } else if path.count == 3 && path[0] == "episodes" && path[2] == "storyboards" {
            id = intValue(path[1]); kind = "storyboards"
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
            } catch { self?.updateTask(id:taskID,patch:["status":"failed","error":"提取失败：模型未返回有效结果，请重试或更换文本模型"]) }
        }
        return success(["task_id":taskID,"status":"processing"])
    }

    /// 把模型返回的一行规整成落库字段：兼容常见中英文字段别名、数字值、场景没有 name 的情况。
    /// 无法使用时返回 nil（跳过该行），不再因为单行缺字段让整批失败。
    private func normalizeExtractionRow(_ raw: [String: Any], kind: String, index: Int) -> [String: Any]? {
        func text(_ keys: [String]) -> String {
            for key in keys {
                if let value = raw[key] as? String {
                    let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
                    if !trimmed.isEmpty { return trimmed }
                }
                if let number = raw[key] as? NSNumber { return number.stringValue }
            }
            return ""
        }
        var row: [String: Any] = [:]
        switch kind {
        case "scenes":
            // 安卓场景以 location + time 为标识，没有 name；两者互为兜底。
            let location = text(["location", "地点", "场景地点", "place", "name", "title", "场景名", "场景"])
            guard !location.isEmpty else { return nil }
            let time = text(["time", "时间", "时段"])
            let name = text(["name", "title", "场景名", "场景"])
            row["name"] = name.isEmpty ? (time.isEmpty ? location : location + "·" + time) : name
            row["location"] = location
            if !time.isEmpty { row["time"] = time }
            let description = text(["description", "desc", "描述", "画面描述", "简介"])
            if !description.isEmpty { row["description"] = description }
            let prompt = text(["prompt", "image_prompt", "提示词", "画面提示词"])
            if !prompt.isEmpty { row["prompt"] = prompt }
        case "characters":
            let name = text(["name", "character_name", "角色名", "角色", "人物名", "人物", "title"])
            guard !name.isEmpty else { return nil }
            row["name"] = name
            let map: [(String, [String])] = [
                ("role", ["role", "定位", "角色定位", "type"]),
                ("appearance", ["appearance", "外貌", "外貌描述", "外形"]),
                ("description", ["description", "desc", "描述", "简介", "背景"]),
                ("personality", ["personality", "性格"]),
                ("voice_style", ["voice_style", "声音", "音色", "语音风格", "说话风格"])
            ]
            for (field, keys) in map {
                let value = text(keys)
                if !value.isEmpty { row[field] = value }
            }
        case "props":
            let name = text(["name", "prop_name", "道具名", "道具", "title"])
            guard !name.isEmpty else { return nil }
            row["name"] = name
            for (field, keys) in [("type", ["type", "类型"]), ("description", ["description", "desc", "描述", "说明", "简介"]), ("prompt", ["prompt", "image_prompt", "提示词"])] {
                let value = text(keys)
                if !value.isEmpty { row[field] = value }
            }
        case "storyboards":
            let title = text(["title", "标题", "name"])
            row["title"] = title.isEmpty ? "镜头\(index + 1)" : title
            for field in ["description", "location", "time", "shot_type", "angle", "movement", "action", "dialogue", "narration", "atmosphere", "image_prompt", "video_prompt"] {
                let value = text([field])
                if !value.isEmpty { row[field] = value }
            }
            if let duration = intValue(raw["duration"]) { row["duration"] = duration }
            if let ids = raw["character_ids"] { row["character_ids"] = ids }
            if let ids = raw["prop_ids"] { row["prop_ids"] = ids }
            if let scene = raw["scene_id"] { row["scene_id"] = scene }
        default:
            return nil
        }
        return row
    }

    private func applyExtraction(_ generated:[[String:Any]],kind:String,episode:Int,drama:Int,script:String,task:String) {
        lock.lock()
        defer { lock.unlock() }
        guard tables["episodes"]?.contains(where: { $0["id"] as? Int == episode && $0["deleted_at"] == nil && $0["script_content"] as? String == script }) == true else {
            updateTask(id:task,patch:["status":"failed","error":"剧本已变更，请重新提取"]);return
        }
        let rows = generated.enumerated().compactMap { normalizeExtractionRow($0.element, kind: kind, index: $0.offset) }
        guard !rows.isEmpty else {
            updateTask(id:task,patch:["status":"failed","error":"AI 未返回可用的提取结果，请重试或更换文本模型"]);return
        }
        let previous = tables
        let fields = ["name","title","type","description","appearance","personality","voice_style","role","location","time","prompt","shot_type","angle","movement","action","dialogue","narration","atmosphere","duration","image_prompt","video_prompt"]
        var saved:[[String:Any]] = []
        if kind == "storyboards", var original = tables[kind] {
            for i in original.indices where original[i]["episode_id"] as? Int == episode && original[i]["deleted_at"] == nil {
                original[i]["deleted_at"] = timestamp()
            }
            tables[kind] = original
        }
        for (index,item) in rows.enumerated() {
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
            updateTask(id:task,patch:["status":"completed","progress":100,"result":[kind:saved,"count":saved.count] as [String:Any]])
        } catch { tables = previous;updateTask(id:task,patch:["status":"failed","error":"保存失败"]) }
    }

    // MARK: - 功能对齐安卓（parity）

    /// 在通用 501 之前分派安卓已实现、iOS 原先缺失的路由。返回 nil 表示不归这里处理。
    private func parityRoute(_ parts: [String], method: String, query: [URLQueryItem],
                             body: [String: Any], request: URLRequest) -> (Int, Data)? {
        // 批量换 Key（安卓为 PUT，同时兼容 POST）
        if parts == ["ai-configs", "bulk-update-key"], method == "PUT" || method == "POST" {
            return bulkUpdateKey(body)
        }
        // 项目导出 / 导入
        if parts.count == 3, parts[0] == "dramas", parts[2] == "export", method == "GET",
           let id = Int(parts[1]) { return exportArchive(id) }
        if parts == ["dramas", "import"], method == "POST" { return importArchive(request, body) }
        // 导入示例 / 小说导入：安卓同为主力版未开放桩
        if parts == ["dramas", "import-example"], method == "POST" {
            return failure(501, "NO_EXAMPLES", "个人版未内置示例项目")
        }
        if parts == ["dramas", "import-novel"], method == "POST" {
            return failure(501, "NOT_IMPLEMENTED", "小说导入暂未接入")
        }
        // 帧提示词 CRUD
        if parts.count == 3, parts[0] == "storyboards", parts[2] == "frame-prompts", method == "GET",
           let id = Int(parts[1]) { return framePromptsGet(id) }
        if parts.count == 4, parts[0] == "storyboards", parts[2] == "frame-prompts", method == "PUT",
           let id = Int(parts[1]) { return framePromptsSave(id, type: parts[3], body: body) }
        // 分镜前插 / 尾帧关联
        if parts.count == 3, parts[0] == "storyboards", parts[2] == "insert-before", method == "POST",
           let anchorID = Int(parts[1]) { return storyboardInsertBefore(anchorID, body) }
        if parts.count == 3, parts[0] == "storyboards", parts[2] == "link-tail-frame", method == "POST",
           let id = Int(parts[1]) { return storyboardLinkTail(id, body) }
        // 画布 /multipart 兼容：模型列表
        if (parts == ["v1", "models"] || parts == ["media", "models"]), method == "GET" { return v1Models() }
        if parts == ["v1", "images", "edits"], method == "POST" {
            return v1OpenAIError(501, "not_implemented", "妙笔图片编辑暂未接入，请使用文生图")
        }
        // 角色/场景/道具生图与加库
        if let gen = parityGeneration(parts, method: method, body: body) { return gen }
        // 分镜提示词（同步润色走异步任务）
        if let prompt = parityPrompt(parts, method: method, body: body) { return prompt }
        // 安卓同为 501 的桩功能：提示词生成/反推/锚点/加库/换图/SD2/超分等
        if parityStub(parts, method: method) { return failure(501, "NOT_IMPLEMENTED", "该功能暂未接入（与安卓个人版一致）") }
        return nil
    }

    private func bulkUpdateKey(_ body: [String: Any]) -> (Int, Data) {
        guard let key = body["api_key"] as? String, !key.isEmpty else {
            return failure(400, "BAD_REQUEST", "api_key 为空")
        }
        var rows = tables["ai-configs"] ?? []
        for i in rows.indices where rows[i]["deleted_at"] == nil {
            // iOS 把密钥存 Keychain，配置表不落明文；这里更新版本号时间戳以触发同步语义。
            rows[i]["updated_at"] = timestamp()
        }
        tables["ai-configs"] = rows
        persist()
        // 密钥本身写入 Keychain（复用安全存储，按配置 id 逐个更新）
        for row in rows where row["deleted_at"] == nil {
            guard let id = row["id"] as? Int else { continue }
            let query: [String: Any] = [kSecClass as String: kSecClassGenericPassword,
                kSecAttrService as String: "com.douju.ios.ai-configs", kSecAttrAccount as String: String(id)]
            SecItemDelete(query as CFDictionary)
            var add = query
            add[kSecValueData as String] = Data(key.utf8)
            add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
            SecItemAdd(add as CFDictionary, nil)
        }
        return success(["updated": true])
    }

    private func exportArchive(_ id: Int) -> (Int, Data) {
        guard let drama = (tables["dramas"] ?? []).first(where: { $0["id"] as? Int == id && $0["deleted_at"] == nil }) else {
            return failure(404, "NOT_FOUND", "项目不存在")
        }
        func rows(_ table: String, _ belongs: @escaping ([String: Any]) -> Bool) -> [[String: Any]] {
            (tables[table] ?? []).filter { $0["deleted_at"] == nil && belongs($0) }
        }
        let episodeIDs = rows("episodes") { ($0["drama_id"] as? Int) == id }.compactMap { $0["id"] as? Int }
        var archive: [String: Any] = [
            "version": 1, "exported_at": timestamp(), "drama_id": id,
            "dramas": [drama],
            "episodes": rows("episodes") { ($0["drama_id"] as? Int) == id },
            "characters": rows("characters") { ($0["drama_id"] as? Int) == id },
            "scenes": rows("scenes") { ($0["drama_id"] as? Int) == id },
            "props": rows("props") { ($0["drama_id"] as? Int) == id },
            "storyboards": rows("storyboards") { episodeIDs.contains($0["episode_id"] as? Int ?? -1) },
            "image_generations": rows("image_generations") { ($0["drama_id"] as? Int) == id },
            "video_generations": rows("video_generations") { ($0["drama_id"] as? Int) == id },
            "video_merges": rows("video_merges") { ($0["drama_id"] as? Int) == id },
            "assets": rows("assets") { ($0["drama_id"] as? Int) == id }
        ]
        let data = (try? JSONSerialization.data(withJSONObject: archive, options: [.prettyPrinted, .sortedKeys])) ?? Data()
        return (200, data)
    }

    private func importArchive(_ request: URLRequest, _ body: [String: Any]) -> (Int, Data) {
        var archive: [String: Any]? = body.isEmpty ? nil : body
        if archive == nil {
            let raw = Self.bodyData(request)
            if !raw.isEmpty, let object = (try? JSONSerialization.jsonObject(with: raw)) as? [String: Any] {
                archive = object
            } else if let form = multipartFileData(request, field: "file"),
                      let object = (try? JSONSerialization.jsonObject(with: form)) as? [String: Any] {
                archive = object
            }
        }
        guard let a = archive, let id = (a["drama_id"] as? Int) ?? (a["drama_id"] as? NSNumber).map({ $0.intValue }), id > 0 else {
            return failure(400, "BAD_REQUEST", "备份文件缺少 drama_id")
        }
        if (tables["dramas"] ?? []).contains(where: { $0["id"] as? Int == id && $0["deleted_at"] == nil }) {
            return failure(409, "IMPORT_CONFLICT", "目标库已存在同 ID 项目（\(id)），请先删除或换备份")
        }
        let names = ["dramas", "episodes", "characters", "scenes", "props", "storyboards",
                     "image_generations", "video_generations", "video_merges", "assets"]
        for name in names {
            guard let incoming = a[name] as? [[String: Any]] else { continue }
            var target = tables[name] ?? []
            for row in incoming {
                var item = row
                if let rowID = item["id"] as? Int, let idx = target.firstIndex(where: { $0["id"] as? Int == rowID }) {
                    item["deleted_at"] = nil
                    target[idx] = item
                } else {
                    target.append(item)
                }
            }
            tables[name] = target
        }
        do {
            try JSONSerialization.data(withJSONObject: tables).write(to: fileURL, options: .atomic)
        } catch { return failure(500, "STORE_WRITE_FAILED", "导入保存失败") }
        return success(["imported": true, "drama_id": id])
    }

    private func framePromptsGet(_ sid: Int) -> (Int, Data) {
        let rows = (tables["frame_prompts"] ?? []).filter { $0["storyboard_id"] as? Int == sid }
        return success(["frame_prompts": rows])
    }

    private func framePromptsSave(_ sid: Int, type: String, body: [String: Any]) -> (Int, Data) {
        guard !type.isEmpty else { return failure(400, "BAD_REQUEST", "缺少 frame_type") }
        var rows = tables["frame_prompts"] ?? []
        let row: [String: Any] = ["storyboard_id": sid, "frame_type": type,
            "prompt": body["prompt"] ?? "", "description": body["description"] ?? "",
            "layout": body["layout"] ?? "", "id": (rows.compactMap { $0["id"] as? Int }.max() ?? 0) + 1,
            "created_at": timestamp(), "updated_at": timestamp()]
        if let idx = rows.firstIndex(where: { $0["storyboard_id"] as? Int == sid && $0["frame_type"] as? String == type }) {
            var merged = row
            merged["id"] = rows[idx]["id"] ?? row["id"]!
            merged["created_at"] = rows[idx]["created_at"] ?? timestamp()
            rows[idx] = merged
        } else { rows.append(row) }
        tables["frame_prompts"] = rows
        persist()
        return success(row)
    }

    private func storyboardInsertBefore(_ anchorID: Int, _ body: [String: Any]) -> (Int, Data) {
        guard let anchor = (tables["storyboards"] ?? []).first(where: { $0["id"] as? Int == anchorID }) else {
            return failure(404, "NOT_FOUND", "分镜不存在")
        }
        let episodeID = anchor["episode_id"] as? Int ?? 0
        let number = anchor["storyboard_number"] as? Int ?? intValue(anchor["storyboard_number"]) ?? 0
        var rows = tables["storyboards"] ?? []
        // 后续分镜编号 +1
        for i in rows.indices where (rows[i]["episode_id"] as? Int) == episodeID &&
              (intValue(rows[i]["storyboard_number"]) ?? 0) >= number {
            var r = rows[i]
            r["storyboard_number"] = (intValue(r["storyboard_number"]) ?? 0) + 1
            rows[i] = r
        }
        var newRow = body
        newRow["episode_id"] = episodeID
        newRow["storyboard_number"] = number
        newRow["id"] = (rows.compactMap { $0["id"] as? Int }.max() ?? 0) + 1
        newRow["created_at"] = timestamp()
        newRow["updated_at"] = timestamp()
        if newRow["status"] == nil { newRow["status"] = "draft" }
        rows.append(newRow)
        tables["storyboards"] = rows
        persist()
        return success(newRow)
    }

    private func storyboardLinkTail(_ id: Int, _ body: [String: Any]) -> (Int, Data) {
        guard var rows = tables["storyboards"], let idx = rows.firstIndex(where: { $0["id"] as? Int == id }) else {
            return failure(404, "NOT_FOUND", "分镜不存在")
        }
        let imageID = (body["previous_frame_image_id"] as? String ?? body["image_id"] as? String ?? "").trimmingCharacters(in: .whitespaces)
        let imageURL = (body["previous_frame_image_url"] as? String ?? body["image_url"] as? String ?? "").trimmingCharacters(in: .whitespaces)
        let localPath = (body["last_frame_local_path"] as? String ?? body["local_path"] as? String ?? "").trimmingCharacters(in: .whitespaces)
        rows[idx]["link_previous_frame"] = true
        rows[idx]["last_frame_image_id"] = imageID
        rows[idx]["last_frame_image_url"] = imageURL
        rows[idx]["last_frame_local_path"] = localPath
        rows[idx]["updated_at"] = timestamp()
        tables["storyboards"] = rows
        persist()
        return success(rows[idx])
    }

    /// 供 Scheme handler 直接调用（画布请求路径无 /api/ 前缀）。
    func v1ModelsResponse() -> (Int, Data) { v1Models() }

    private func v1Models() -> (Int, Data) {
        var data: [[String: Any]] = []
        var seen = Set<String>()
        for row in (tables["ai-configs"] ?? []).filter({ $0["deleted_at"] == nil && $0["is_active"] as? Bool != false }) {
            let service = row["service_type"] as? String ?? ""
            let models = stringList(row["model"])
            for m in models where !m.isEmpty && !seen.contains(m) {
                seen.insert(m)
                data.append(["id": m, "object": "model", "owned_by": row["provider"] as? String ?? service,
                             "service_type": service, "output_modalities": [modality(of: service)]])
            }
        }
        return (200, (try? JSONSerialization.data(withJSONObject: ["object": "list", "data": data])) ?? Data())
    }

    private func v1OpenAIError(_ status: Int, _ code: String, _ message: String) -> (Int, Data) {
        (status, (try? JSONSerialization.data(withJSONObject: ["error": ["message": message, "type": "invalid_request_error", "code": code]])) ?? Data())
    }

    private func stringList(_ value: Any?) -> [String] {
        if let list = value as? [String] { return list }
        if let raw = value as? String {
            if let arr = (try? JSONSerialization.jsonObject(with: Data(raw.utf8))) as? [String] { return arr }
            return raw.isEmpty ? [] : [raw]
        }
        return []
    }

    private func modality(of service: String) -> String {
        switch service { case "image", "storyboard_image": return "image"; case "video": return "video"; case "tts", "audio": return "audio"; default: return "text" }
    }

    /// WebKit 可能用 httpBodyStream 传请求体；统一读出原始字节（只读一次）。
    static func bodyData(_ request: URLRequest) -> Data {
        if let data = request.httpBody { return data }
        guard let stream = request.httpBodyStream else { return Data() }
        stream.open()
        defer { stream.close() }
        var buffer = [UInt8](repeating: 0, count: 8192)
        var data = Data()
        while stream.hasBytesAvailable {
            let count = stream.read(&buffer, maxLength: buffer.count)
            guard count > 0 else { break }
            data.append(buffer, count: count)
        }
        return data
    }

    private func multipartFileData(_ request: URLRequest, field: String) -> Data? {
        guard let type = request.value(forHTTPHeaderField: "Content-Type"),
              type.contains("multipart/form-data"),
              let boundaryPart = type.split(separator: ";").map({ $0.trimmingCharacters(in: .whitespaces) })
                  .first(where: { $0.hasPrefix("boundary=") }) else { return nil }
        let boundary = String(boundaryPart.dropFirst(9))
        let data = Self.bodyData(request)
        guard !data.isEmpty else { return nil }
        let marker = Data("name=\"\(field)\"".utf8)
        guard let nameRange = data.range(of: marker) else { return nil }
        // 跳过该分段的头部（Content-Disposition / Content-Type），到空行之后的正文。
        let remainder = data[nameRange.upperBound...]
        let bodyStart: Data.Index
        if let sep = remainder.range(of: Data("\r\n\r\n".utf8)) {
            bodyStart = sep.upperBound
        } else if let sep = remainder.range(of: Data("\n\n".utf8)) {
            bodyStart = sep.upperBound
        } else {
            return nil
        }
        let bodySlice = data[bodyStart...]
        var end = bodySlice.endIndex
        for terminator in [Data("\r\n--\(boundary)".utf8), Data("\n--\(boundary)".utf8)] {
            if let range = bodySlice.range(of: terminator), range.lowerBound < end {
                end = range.lowerBound
            }
        }
        let result = Data(bodySlice[bodySlice.startIndex..<end])
        return result.isEmpty ? nil : result
    }

    /// 角色/场景/道具生图：组装提示词后复用 createGeneration（异步任务 + 落盘）。
    private func parityGeneration(_ parts: [String], method: String, body: [String: Any]) -> (Int, Data)? {
        guard method == "POST" else { return nil }
        // POST /characters/batch-generate-images
        if parts == ["characters", "batch-generate-images"] {
            let ids = intArray(body["character_ids"])
            guard !ids.isEmpty else { return failure(400, "BAD_REQUEST", "character_ids 为空") }
            var out: [[String: Any]] = []
            for cid in ids {
                guard let c = (tables["characters"] ?? []).first(where: { $0["id"] as? Int == cid }) else {
                    out.append(["character_id": cid, "error": "角色不存在"]); continue
                }
                var gen = generationBody(from: c, table: "characters", id: cid, body: body)
                let result = createGeneration(table: "image_generations", kind: "image", body: gen)
                // 与安卓一致：数组每项就是生成记录本体（含 id / task_id / status），不套 success 外壳。
                if let envelope = parseEnvelope(result.1), let row = envelope["data"] as? [String: Any] {
                    out.append(row)
                } else {
                    let message = ((parseEnvelope(result.1)?["error"] as? [String: Any])?["message"] as? String) ?? "生成失败"
                    out.append(["character_id": cid, "error": message])
                }
            }
            return success(out)
        }
        // POST /characters/:id/generate-image
        if parts.count == 3, parts[0] == "characters", parts[2] == "generate-image", let id = Int(parts[1]) {
            guard let c = (tables["characters"] ?? []).first(where: { $0["id"] as? Int == id }) else {
                return failure(404, "NOT_FOUND", "角色不存在")
            }
            let gen = generationBody(from: c, table: "characters", id: id, body: body)
            return createGeneration(table: "image_generations", kind: "image", body: gen)
        }
        // POST /props/:id/generate
        if parts.count == 3, parts[0] == "props", parts[2] == "generate", let id = Int(parts[1]) {
            guard let p = (tables["props"] ?? []).first(where: { $0["id"] as? Int == id }) else {
                return failure(404, "NOT_FOUND", "道具不存在")
            }
            let fourView = body["four_view"] as? Bool == true
            var prompt = (p["prompt"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            if prompt.isEmpty {
                let desc = p["description"] as? String ?? ""
                prompt = (p["name"] as? String ?? "道具") + (desc.isEmpty ? "" : "，" + desc)
            }
            prompt += fourView ? "，四视图（正面/侧面/背面/顶部），纯色无缝背景，单品，无人物，无文字"
                               : "，单品特写，纯色无缝背景，无人物，无文字"
            var gen = generationBody(from: p, table: "props", id: id, body: body)
            gen["prompt"] = prompt
            return createGeneration(table: "image_generations", kind: "image", body: gen)
        }
        // POST /scenes/generate-image
        if parts == ["scenes", "generate-image"] {
            let sceneID = intValue(body["scene_id"]) ?? intValue(body["id"]) ?? 0
            let scene = sceneID > 0 ? (tables["scenes"] ?? []).first(where: { $0["id"] as? Int == sceneID }) : nil
            let prompt = (body["prompt"] as? String ?? scene?["prompt"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            guard !prompt.isEmpty else { return failure(400, "BAD_REQUEST", "提示词为空") }
            var gen = generationBody(from: scene ?? [:], table: "scenes", id: sceneID, body: body)
            gen["prompt"] = prompt
            return createGeneration(table: "image_generations", kind: "image", body: gen)
        }
        // POST /scenes/:id/generate-image（安卓同名路由，前端可能不直接用但需对齐）
        if parts.count == 3, parts[0] == "scenes", parts[2] == "generate-image", let id = Int(parts[1]) {
            guard let s = (tables["scenes"] ?? []).first(where: { $0["id"] as? Int == id }) else {
                return failure(404, "NOT_FOUND", "场景不存在")
            }
            let prompt = (body["prompt"] as? String ?? s["prompt"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            guard !prompt.isEmpty else { return failure(400, "BAD_REQUEST", "提示词为空") }
            var gen = generationBody(from: s, table: "scenes", id: id, body: body)
            gen["prompt"] = prompt
            return createGeneration(table: "image_generations", kind: "image", body: gen)
        }
        // POST /scenes/:id/generate-four-view-image
        if parts.count == 3, parts[0] == "scenes", parts[2] == "generate-four-view-image", let id = Int(parts[1]) {
            guard let s = (tables["scenes"] ?? []).first(where: { $0["id"] as? Int == id }) else {
                return failure(404, "NOT_FOUND", "场景不存在")
            }
            var gen = generationBody(from: s, table: "scenes", id: id, body: body)
            let base = entityPrompt(s, style: body["style"] as? String ?? "")
            gen["prompt"] = base.isEmpty ? "场景四视图" : base + "，四视图（正面/侧面/背面/全景）"
            return createGeneration(table: "image_generations", kind: "image", body: gen)
        }
        return nil
    }

    private func generationBody(from entity: [String: Any], table: String, id: Int, body: [String: Any]) -> [String: Any] {
        var gen: [String: Any] = [:]
        if let did = entity["drama_id"] { gen["drama_id"] = did }
        gen["\(table == "characters" ? "character" : table == "scenes" ? "scene" : "prop")_id"] = id
        gen["prompt"] = entityPrompt(entity, style: body["style"] as? String ?? "")
        if let model = body["model"] as? String, !model.isEmpty { gen["model"] = model }
        if let ref = entity["image_url"] as? String, !ref.isEmpty { gen["reference_images"] = [ref] }
        return gen
    }

    private func entityPrompt(_ entity: [String: Any], style: String) -> String {
        var p = (entity["polished_prompt"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if p.isEmpty { p = (entity["appearance"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines) }
        if p.isEmpty { p = (entity["description"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines) }
        if p.isEmpty { p = (entity["prompt"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines) }
        if p.isEmpty { p = (entity["name"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines) }
        if !style.isEmpty { p = p.isEmpty ? style : p + "，" + style }
        return p
    }

    /// 分镜提示词：润色/万能分段/首尾帧/批量推断。用异步任务 + task_id，与安卓一致。
    private func parityPrompt(_ parts: [String], method: String, body: [String: Any]) -> (Int, Data)? {
        guard method == "POST" else { return nil }
        // 帧提示词生成：POST /storyboards/:id/frame-prompt
        if parts.count == 3, parts[0] == "storyboards", parts[2] == "frame-prompt", let sid = Int(parts[1]) {
            guard (tables["storyboards"] ?? []).contains(where: { $0["id"] as? Int == sid }) else {
                return failure(404, "NOT_FOUND", "分镜不存在")
            }
            let type = (body["frame_type"] as? String == "last") ? "last" : "first"
            let task = createTask(resourceID: String(sid), kind: "frame_prompt", message: "正在生成帧提示词")
            guard let tid = task["id"] as? String else { return failure(500, "TASK_FAILED", "任务创建失败") }
            Task { [weak self] in
                guard let self else { return }
                guard let ch = self.textChannel() else {
                    self.updateTask(id: tid, patch: ["status": "failed", "error": "请先启用文本模型"]); return
                }
                let instruction = "你是专业分镜图像提示词专家，生成\(type == "last" ? "尾帧" : "首帧")图像提示词。只返回 JSON：{\"prompt\":\"完整中文提示词\",\"description\":\"简述\"}。"
                let payload: [String: Any] = ["image_prompt": self.storyboardField(sid, "image_prompt"),
                    "title": self.storyboardField(sid, "title"), "description": self.storyboardField(sid, "description")]
                do {
                    let content = try JSONSerialization.data(withJSONObject: payload)
                    let rows = try await ModelProbe.extract(channel: ch, instruction: instruction, input: content)
                    guard let row = rows.first, let prompt = row["prompt"] as? String, !prompt.isEmpty else {
                        self.updateTask(id: tid, patch: ["status": "failed", "error": "模型未返回 prompt"]); return
                    }
                    _ = self.framePromptsSave(sid, type: type, body: ["prompt": prompt, "description": row["description"] ?? ""])
                    let single: [String: Any] = ["prompt": prompt, "description": row["description"] ?? "", "frame_type": type]
                    // 前端从 task.result.response.single_frame 取结果（与安卓任务结构一致）。
                    self.updateTask(id: tid, patch: ["status": "completed", "progress": 100,
                        "result": ["response": ["single_frame": single]]])
                } catch {
                    self.updateTask(id: tid, patch: ["status": "failed", "error": "帧提示词生成失败，请检查模型"])
                }
            }
            return success(["task_id": tid])
        }
        // 同步润色 / 万能分段：用 task 承载，完成后写回分镜字段
        if parts.count == 3, parts[0] == "storyboards", let sid = Int(parts[1]),
           parts[2] == "polish-prompt" || parts[2] == "universal-segment-prompt" {
            let universal = parts[2] == "universal-segment-prompt"
            let task = createTask(resourceID: String(sid), kind: parts[2], message: "正在生成提示词")
            guard let tid = task["id"] as? String else { return failure(500, "TASK_FAILED", "任务创建失败") }
            Task { [weak self] in
                guard let self else { return }
                guard let ch = self.textChannel() else {
                    self.updateTask(id: tid, patch: ["status": "failed", "error": "请先启用文本模型"]); return
                }
                let promptSource = universal ? self.storyboardField(sid, "universal_segment_text") : self.storyboardField(sid, "image_prompt")
                let instruction = universal
                    ? "用中文为多参考视频写主提示词，直接输出提示词正文，不要解释或 JSON。"
                    : "你是专业影视分镜提示词润色师。保持事实人物场景时长对白不变，只提升画面描述专业度。直接输出润色后的完整提示词，不要解释、JSON 或 markdown。"
                let payload: [String: Any] = ["title": self.storyboardField(sid, "title"),
                    "draft": promptSource, "description": self.storyboardField(sid, "description")]
                do {
                    let content = try JSONSerialization.data(withJSONObject: payload)
                    let rows = try await ModelProbe.extract(channel: ch, instruction: instruction, input: content)
                    let text = rows.first?["prompt"] as? String ?? ""
                    if text.count < 10 { self.updateTask(id: tid, patch: ["status": "failed", "error": "AI 返回内容过短"]); return }
                    if universal {
                        self.updateRow(table: "storyboards", id: sid, patch: ["universal_segment_text": text])
                        self.updateTask(id: tid, patch: ["status": "completed", "progress": 100, "result": ["universal_segment_text": text]])
                    } else {
                        self.updateRow(table: "storyboards", id: sid, patch: ["image_prompt": text, "polished_prompt": text])
                        self.updateTask(id: tid, patch: ["status": "completed", "progress": 100, "result": ["polished_prompt": text]])
                    }
                } catch {
                    self.updateTask(id: tid, patch: ["status": "failed", "error": "提示词生成失败，请检查模型"])
                }
            }
            return success(["task_id": tid])
        }
        // 批量参数推断：POST /storyboards/batch-infer-params
        if parts == ["storyboards", "batch-infer-params"] {
            guard let eid = intValue(body["episode_id"]), eid > 0 else { return failure(400, "BAD_REQUEST", "episode_id 必填") }
            let task = createTask(resourceID: String(eid), kind: "batch_infer_params", message: "正在推断镜头参数")
            guard let tid = task["id"] as? String else { return failure(500, "TASK_FAILED", "任务创建失败") }
            Task { [weak self] in
                guard let self else { return }
                guard let ch = self.textChannel() else {
                    self.updateTask(id: tid, patch: ["status": "failed", "error": "请先启用文本模型"]); return
                }
                self.lock.lock()
                let boards = self.tables["storyboards"] ?? []
                let list = boards.filter { self.intValue($0["episode_id"]) == eid && $0["deleted_at"] == nil }
                self.lock.unlock()
                guard !list.isEmpty else {
                    self.updateTask(id: tid, patch: ["status": "completed", "progress": 100, "result": ["updated": 0]])
                    return
                }
                let instruction = "你是专业分镜师。为每个镜头判断四参数，返回 JSON 数组：[{\"index\":0,\"shot_type\":\"中景\",\"angle\":\"平视\",\"movement\":\"static\",\"duration\":5}]，不要解释。"
                let payload: [[String: Any]] = list.enumerated().map { ["index": $0.offset, "title": $0.element["title"] ?? "", "description": $0.element["description"] ?? ""] }
                do {
                    let content = try JSONSerialization.data(withJSONObject: payload)
                    let rows = try await ModelProbe.extract(channel: ch, instruction: instruction, input: content)
                    var updated = 0
                    for row in rows {
                        guard let idx = intValue(row["index"]), idx >= 0, idx < list.count, let sid = list[idx]["id"] as? Int else { continue }
                        self.updateRow(table: "storyboards", id: sid, patch: [
                            "shot_type": row["shot_type"] ?? "", "angle": row["angle"] ?? "",
                            "movement": row["movement"] ?? "", "duration": row["duration"] ?? 5])
                        updated += 1
                    }
                    self.updateTask(id: tid, patch: ["status": "completed", "progress": 100, "result": ["updated": updated]])
                } catch {
                    self.updateTask(id: tid, patch: ["status": "failed", "error": "参数推断失败"])
                }
            }
            return success(["task_id": tid])
        }
        return nil
    }

    private func storyboardField(_ sid: Int, _ field: String) -> String {
        lock.lock()
        defer { lock.unlock() }
        return (tables["storyboards"] ?? []).first(where: { $0["id"] as? Int == sid })?[field] as? String ?? ""
    }

    /// 安卓个人版同为 501 的功能：统一错误码，视为已对齐。
    private func parityStub(_ parts: [String], method: String) -> Bool {
        guard let first = parts.first else { return false }
        let stubPrefixes = ["characters", "scenes", "props"]
        if stubPrefixes.contains(first), parts.count >= 3 {
            let action = parts[2]
            if ["generate-prompt", "extract-from-image", "extract-anchors", "add-to-library",
                "add-to-material-library", "sd2-certify", "sd2-certify/refresh", "sd2-voice-refresh",
                "sd2-voice-upload", "image"].contains(action) { return true }
        }
        if first == "characters", parts.count >= 3, parts[2] == "add-to-team-library" { return true }
        if first == "scenes", parts.count >= 3, ["add-to-team-library", "generate-prompt", "extract-from-image", "add-to-library", "add-to-material-library"].contains(parts[2]) { return true }
        if first == "storyboards", parts.count >= 3 {
            let a = parts[2]
            if ["upscale", "rebuild-video-prompt", "regenerate-layout-description", "split-by-audio"].contains(a) { return true }
        }
        if first == "episodes", parts.count >= 4, parts[3] == "characters", parts.last == "extract" { return true }
        return false
    }

    private func intValue(_ value: Any?) -> Int? {
        if let i = value as? Int { return i }
        if let n = value as? NSNumber { return n.intValue }
        if let s = value as? String { return Int(s) }
        return nil
    }

    private func intArray(_ value: Any?) -> [Int] {
        guard let list = value as? [Any] else { return [] }
        return list.compactMap { intValue($0) }
    }

    private func parseEnvelope(_ data: Data) -> [String: Any]? {
        (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    }
}

extension LocalAPIStore {
    /// 供同步提示词代理读取本集剧本（同类文件内可访问 private tables）。
    func episodeScript(_ episodeID: Int) -> String {
        lock.lock()
        defer { lock.unlock() }
        return (tables["episodes"]?.first { $0["id"] as? Int == episodeID && $0["deleted_at"] == nil }?["script_content"] as? String) ?? ""
    }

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
