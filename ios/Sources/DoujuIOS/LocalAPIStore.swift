import Foundation
import Security

/// File-backed data store for the iOS edition. It keeps core project edits available offline.
final class LocalAPIStore {
    private let queue = DispatchQueue(label: "com.douju.ios.local-api")
    private let fileURL: URL
    private var tables: [String: [[String: Any]]]

    init(directory: URL? = nil) {
        let root = directory ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        try? FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        fileURL = root.appendingPathComponent("douju-store.json")
        tables = (try? Data(contentsOf: fileURL))
            .flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: [[String: Any]]] } ?? [:]
        for name in ["dramas", "episodes", "characters", "scenes", "props", "assets", "storyboards", "settings", "prompt_overrides"] where tables[name] == nil {
            tables[name] = []
        }
    }

    func handle(_ request: URLRequest) -> (Int, Data) {
        queue.sync {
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
    }

    struct TextChannel {
        let base: String
        let model: String
        let key: String
    }

    func textChannel() -> TextChannel? {
        queue.sync {
            let rows = (tables["ai-configs"] ?? []).filter {
                $0["deleted_at"] == nil && $0["service_type"] as? String == "text" && $0["is_active"] as? Bool != false
            }.sorted {
                ($0["is_default"] as? Bool == true ? 1 : 0) > ($1["is_default"] as? Bool == true ? 1 : 0)
            }
            for row in rows {
                guard let id = row["id"] as? Int, let base = row["base_url"] as? String else { continue }
                let model = row["default_model"] as? String ?? row["model"] as? String ?? (row["model"] as? [String])?.first ?? ""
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
                return TextChannel(base: base, model: model, key: key)
            }
            return nil
        }
    }

    private func route(_ request: URLRequest) -> (Int, Data) {
        guard let url = request.url else { return failure(400, "BAD_REQUEST", "请求地址无效") }
        let segments = url.path.removingPercentEncoding?.split(separator: "/").map(String.init) ?? []
        guard segments.count >= 3, segments[0] == "api", segments[1] == "v1" else {
            return failure(404, "NOT_FOUND", "接口不存在")
        }
        let method = request.httpMethod?.uppercased() ?? "GET"
        let parts = Array(segments.dropFirst(2))
        let query = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        let body: [String: Any]
        do {
            body = try Self.jsonBody(request)
        } catch {
            return failure(400, "BAD_REQUEST", "请求内容必须是有效的 JSON 对象")
        }

        if parts.first == "dramas" {
            if parts.count == 1 { return dramas(method: method, query: query, body: body) }
            if parts.count == 2, parts[1] == "stats", method == "GET" {
                let live = (tables["dramas"] ?? []).filter { $0["deleted_at"] == nil }
                return success(["total": live.count, "by_status": statusCounts(live)])
            }
            if parts.count >= 2, let id = Int(parts[1]) {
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
        return entities(table: "ai-configs", tail: tail, method: method, query: query, body: values)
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
}
