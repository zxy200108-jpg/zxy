import Foundation

enum ModelProbe {
    static func generateStory(_ body: [String: Any], channel: LocalAPIStore.TextChannel?) async -> (Int, Data) {
        let premise = (body["premise"] as? String ?? body["prompt"] as? String ?? body["text"] as? String ?? "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let count = body["episode_count"] as? Int ?? 1
        guard !premise.isEmpty, (1...12).contains(count) else {
            return failure(400, "BAD_REQUEST", "请输入故事梗概，分集数应为 1 至 12")
        }
        guard let channel, let base = URL(string: channel.base), base.scheme == "https",
              base.host != nil, base.user == nil, base.password == nil, base.query == nil, base.fragment == nil else {
            return failure(400, "CHANNEL_REQUIRED", "请先配置启用的 HTTPS 文本模型")
        }
        let versioned = base.path.isEmpty || base.path == "/" ? base.appendingPathComponent("v1") : base
        var upstream = URLRequest(url: versioned.appendingPathComponent("chat/completions"), timeoutInterval: 90)
        upstream.httpMethod = "POST"
        upstream.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if !channel.key.isEmpty { upstream.setValue("Bearer " + channel.key, forHTTPHeaderField: "Authorization") }
        let system = "你是短剧编剧。请生成 \(count) 集连续的中文剧本。仅返回 JSON 数组，每项包含整数 episode、标题 title 和正文 content。episode 从 1 连续编号。"
        let style = body["style"] as? String ?? body["genre"] as? String ?? ""
        let input = ["故事梗概：" + premise, "风格：" + style].joined(separator: "\n")
        upstream.httpBody = try? JSONSerialization.data(withJSONObject: [
            "model": channel.model, "messages": [["role": "system", "content": system], ["role": "user", "content": input]]
        ])
        let session = URLSession(configuration: .ephemeral, delegate: NoRedirect(), delegateQueue: nil)
        defer { session.finishTasksAndInvalidate() }
        do {
            let (data, response) = try await session.data(for: upstream)
            guard let code = (response as? HTTPURLResponse)?.statusCode, (200..<300).contains(code) else {
                return failure(502, "GENERATION_FAILED", "文本服务拒绝了生成请求")
            }
            guard let object = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let choices = object["choices"] as? [[String: Any]],
                  let message = choices.first?["message"] as? [String: Any],
                  let text = message["content"] as? String,
                  let episodes = try JSONSerialization.jsonObject(with: Data(text.utf8)) as? [[String: Any]],
                  episodes.count == count else { return failure(502, "INVALID_STORY", "模型没有返回完整的剧本数组") }
            for (index, episode) in episodes.enumerated() {
                guard episode["episode"] as? Int == index + 1,
                      let title = episode["title"] as? String, !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
                      let content = episode["content"] as? String, !content.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
                    return failure(502, "INVALID_STORY", "模型返回了缺少标题、内容或编号的分集")
                }
            }
            return encode(200, ["success": true, "data": ["episodes": episodes]])
        } catch {
            return failure(502, "GENERATION_FAILED", "文本生成失败、超时或返回格式无效")
        }
    }

    enum ImageOutcome {
        case success([String: Any])
        case failure(String)
    }

    /// 图片生成走 OpenAI 兼容的 /v1/images/generations；返回 url 或落盘的 b64。
    static func generateImage(prompt: String, channel: LocalAPIStore.TextChannel) async -> ImageOutcome {
        guard let base = URL(string: channel.base), base.scheme == "https", base.host != nil,
              base.user == nil, base.password == nil, base.query == nil, base.fragment == nil else {
            return .failure("图片渠道地址无效，请使用 HTTPS 地址")
        }
        let versioned = base.path.isEmpty || base.path == "/" ? base.appendingPathComponent("v1") : base
        var upstream = URLRequest(url: versioned.appendingPathComponent("images/generations"), timeoutInterval: 120)
        upstream.httpMethod = "POST"
        upstream.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if !channel.key.isEmpty { upstream.setValue("Bearer " + channel.key, forHTTPHeaderField: "Authorization") }
        let body: [String: Any] = ["model": channel.model, "prompt": prompt, "n": 1, "response_format": "url"]
        upstream.httpBody = try? JSONSerialization.data(withJSONObject: body)
        let session = URLSession(configuration: .ephemeral, delegate: NoRedirect(), delegateQueue: nil)
        defer { session.finishTasksAndInvalidate() }
        do {
            let (data, response) = try await session.data(for: upstream)
            guard let code = (response as? HTTPURLResponse)?.statusCode, (200..<300).contains(code) else {
                return .failure("图片服务拒绝了生成请求")
            }
            let envelope = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
            guard let first = (envelope?["data"] as? [[String: Any]])?.first else {
                return .failure("图片服务未返回结果")
            }
            if let url = first["url"] as? String, !url.isEmpty {
                return .success(["url": url, "local_path": ""])
            }
            if let encoded = first["b64_json"] as? String, let image = Data(base64Encoded: encoded),
               let saved = MediaFiles.save(filename: "generated.png", data: image) {
                return .success(["url": saved["url"] ?? "", "local_path": saved["local_path"] ?? ""])
            }
            return .failure("图片服务返回的格式无法识别")
        } catch {
            return .failure("图片生成失败或超时")
        }
    }

    static func discover(_ request: URLRequest) async -> (Int, Data) {
        guard let body = try? LocalAPIStore.jsonBody(request) else {
            return failure(400, "BAD_REQUEST", "渠道配置格式无效")
        }
        let config = body["c"] as? [String: Any] ?? body
        let base = (config["base_url"] as? String ?? config["base"] as? String ?? "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        guard let url = URL(string: base), url.scheme == "https", url.host != nil,
              url.user == nil, url.password == nil, url.query == nil, url.fragment == nil else {
            return failure(400, "BAD_REQUEST", "请输入有效的 HTTPS 模型服务地址")
        }
        let endpoint = url.lastPathComponent == "models" ? url :
            (url.path.isEmpty || url.path == "/" ? url.appendingPathComponent("v1") : url).appendingPathComponent("models")
        var upstream = URLRequest(url: endpoint, timeoutInterval: 20)
        if let key = config["api_key"] as? String ?? config["key"] as? String, !key.isEmpty {
            upstream.setValue("Bearer " + key, forHTTPHeaderField: "Authorization")
        }
        // Do not forward credentials when a provider redirects to a different address.
        let session = URLSession(configuration: .ephemeral, delegate: NoRedirect(), delegateQueue: nil)
        defer { session.finishTasksAndInvalidate() }
        do {
            let (data, response) = try await session.data(for: upstream)
            guard let response = response as? HTTPURLResponse else {
                return failure(502, "CONNECTION_FAILED", "模型服务未返回 HTTP 响应")
            }
            guard (200..<300).contains(response.statusCode) else {
                return failure(502, "CONNECTION_FAILED", "模型服务返回 HTTP \(response.statusCode)")
            }
            guard let envelope = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let models = envelope["data"] as? [[String: Any]] else {
                return failure(502, "CONNECTION_FAILED", "服务响应不是兼容的模型列表")
            }
            let rows = models.compactMap { model -> [String: String]? in
                guard let id = model["id"] as? String else { return nil }
                return ["id": id, "name": model["name"] as? String ?? id]
            }
            return encode(200, ["success": true, "data": ["ok": true, "models": rows, "model_count": rows.count]])
        } catch {
            return failure(502, "CONNECTION_FAILED", "模型服务连接失败或超时")
        }
    }

    private static func failure(_ status: Int, _ code: String, _ message: String) -> (Int, Data) {
        encode(status, ["success": false, "error": ["code": code, "message": message]])
    }

    private static func encode(_ status: Int, _ payload: [String: Any]) -> (Int, Data) {
        var payload = payload
        payload["timestamp"] = ISO8601DateFormatter().string(from: Date())
        return (status, (try? JSONSerialization.data(withJSONObject: payload)) ?? Data())
    }

    private final class NoRedirect: NSObject, URLSessionTaskDelegate {
        func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                        newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
            completionHandler(nil)
        }
    }
}