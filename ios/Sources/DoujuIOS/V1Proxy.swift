import Foundation

/// 妙笔画布的 OpenAI 风格 /v1/* 兼容转发层。
/// 按请求里的模型名找到 iOS 本地已启用的渠道，把请求原样转发到上游，
/// 并把上游的 OpenAI 格式响应原样回给画布前端（画布自己把数据存浏览器）。
enum V1Proxy {

    /// 返回 nil 表示这条路径不归 V1 层处理。
    static func handle(_ request: URLRequest, store: LocalAPIStore) async -> (Int, Data)? {
        guard let url = request.url, url.path.hasPrefix("/v1/") else { return nil }
        let method = request.httpMethod ?? "GET"
        let parts = url.path.split(separator: "/").map(String.init) // ["v1", ...]

        // /v1/models 由本地配置汇总，走 store；这里只处理需要转发的。
        if parts == ["v1", "models"], method == "GET" { return nil }

        if parts == ["v1", "images", "edits"], method == "POST" {
            return openAIError(501, "not_implemented", "妙笔图片编辑暂未接入，请使用文生图")
        }

        let body = (try? LocalAPIStore.jsonBody(request)) ?? [:]
        let model = (body["model"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)

        // /v1/videos/:id 查询：路径里没有模型名，按默认视频渠道的 query 端点转发。
        if parts.count == 3, parts[1] == "videos", method == "GET" {
            let taskID = parts[2]
            guard let ch = store.channel(service: "video") else {
                return openAIError(404, "model_not_found", "尚未配置视频渠道")
            }
            let q = ch.queryEndpoint ?? ""
            if q.isEmpty { return openAIError(501, "not_implemented", "该视频渠道未提供查询端点") }
            return await forward(channel: ch, path: q, method: "GET", query: ["id": taskID], body: nil)
        }

        guard !model.isEmpty else { return openAIError(400, "bad_request", "请求缺少 model 字段") }
        guard let ch = store.v1Channel(forModel: model) else {
            return openAIError(404, "model_not_found", "未找到模型「\(model)」对应的已启用渠道，请先在 AI 配置里添加并启用")
        }

        // /v1/chat/completions
        if parts == ["v1", "chat", "completions"], method == "POST" {
            return await forward(channel: ch, path: "/chat/completions", method: "POST", query: nil, body: body)
        }
        // /v1/responses —— Responses 协议转成 chat 再回包
        if parts == ["v1", "responses"], method == "POST" {
            let messages = responsesMessages(body)
            var chat: [String: Any] = ["model": model, "messages": messages, "stream": false]
            if let max = body["max_output_tokens"] { chat["max_tokens"] = max }
            if let temp = body["temperature"] { chat["temperature"] = temp }
            let result = await forward(channel: ch, path: "/chat/completions", method: "POST", query: nil, body: chat)
            return responsesEnvelope(result)
        }
        // /v1/images/generations
        if parts == ["v1", "images", "generations"], method == "POST" {
            return await forward(channel: ch, path: "/images/generations", method: "POST", query: nil, body: body)
        }
        // /v1/videos（forward 内部会拼上 root=/v1，这里不能再带 v1 前缀）
        if parts == ["v1", "videos"], method == "POST" {
            return await forward(channel: ch, path: "/videos", method: "POST", query: nil, body: body)
        }
        // /v1/audio/speech
        if parts == ["v1", "audio", "speech"], method == "POST" {
            return await forward(channel: ch, path: "/audio/speech", method: "POST", query: nil, body: body, raw: true)
        }
        return nil
    }

    /// 转发到上游。channel.endpoint 可覆盖默认路径（中转站自定义端点）。
    private static func forward(channel: LocalAPIStore.TextChannel, path: String, method: String,
                                query: [String: String]?, body: [String: Any]?, raw: Bool = false) async -> (Int, Data) {
        guard let base = URL(string: channel.base), base.scheme == "https", base.host != nil else {
            return openAIError(400, "invalid_request", "渠道地址无效")
        }
        let root = base.path.isEmpty || base.path == "/" ? base.appendingPathComponent("v1") : base
        var url: URL
        if let endpoint = channel.endpoint, !endpoint.isEmpty, path == "/chat/completions" {
            url = base.appendingPathComponent(endpoint)
        } else {
            let clean = path.hasPrefix("/") ? String(path.dropFirst()) : path
            url = root.appendingPathComponent(clean)
        }
        if let query, !query.isEmpty {
            var comps = URLComponents(url: url, resolvingAgainstBaseURL: false)
            comps?.queryItems = query.map { URLQueryItem(name: $0.key, value: $0.value) }
            if let built = comps?.url { url = built }
        }
        var request = URLRequest(url: url, timeoutInterval: 180)
        request.httpMethod = method
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if !channel.key.isEmpty { request.setValue("Bearer " + channel.key, forHTTPHeaderField: "Authorization") }
        if let body { request.httpBody = try? JSONSerialization.data(withJSONObject: body) }
        let session = URLSession(configuration: .ephemeral, delegate: nil, delegateQueue: nil)
        defer { session.finishTasksAndInvalidate() }
        do {
            let (data, response) = try await session.data(for: request)
            let code = (response as? HTTPURLResponse)?.statusCode ?? 502
            return (code, data) // 原样回传上游响应（OpenAI 格式 / 二进制音频）
        } catch {
            return openAIError(502, "upstream_error", "上游请求失败：\(error.localizedDescription)")
        }
    }

    private static func responsesMessages(_ body: [String: Any]) -> [[String: Any]] {
        var messages: [[String: Any]] = []
        if let instructions = body["instructions"] as? String, !instructions.isEmpty {
            messages.append(["role": "system", "content": instructions])
        }
        if let input = body["input"] as? String {
            messages.append(["role": "user", "content": input])
        } else if let turns = body["input"] as? [[String: Any]] {
            for turn in turns {
                let role = turn["role"] as? String ?? "user"
                let content = turn["content"] as? String ?? ""
                messages.append(["role": role, "content": content])
            }
        }
        return messages
    }

    private static func responsesEnvelope(_ result: (Int, Data)) -> (Int, Data) {
        guard (200..<300).contains(result.0),
              let json = (try? JSONSerialization.jsonObject(with: result.1)) as? [String: Any],
              let choices = json["choices"] as? [[String: Any]],
              let content = (choices.first?["message"] as? [String: Any])?["content"] as? String else {
            return result
        }
        let out: [String: Any] = ["output_text": content,
            "output": [["type": "message", "content": [["type": "output_text", "text": content]]]]]
        return (200, (try? JSONSerialization.data(withJSONObject: out)) ?? result.1)
    }

    private static func openAIError(_ status: Int, _ code: String, _ message: String) -> (Int, Data) {
        let obj: [String: Any] = ["error": ["message": message, "type": "invalid_request_error", "code": code]]
        return (status, (try? JSONSerialization.data(withJSONObject: obj)) ?? Data())
    }
}
