import Foundation
import CryptoKit

enum ModelProbe {
    private static func flexibleInt(_ value: Any?) -> Int? {
        if let i = value as? Int { return i }
        if let n = value as? NSNumber { return n.intValue }
        if let s = value as? String { return Int(s.trimmingCharacters(in: .whitespaces)) }
        return nil
    }

    static func generateStory(_ body: [String: Any], channel: LocalAPIStore.TextChannel?) async -> (Int, Data) {
        let premise = (body["premise"] as? String ?? body["prompt"] as? String ?? body["text"] as? String ?? "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let count = min(12, max(1, flexibleInt(body["episode_count"]) ?? 1))
        guard !premise.isEmpty, (1...12).contains(count) else {
            return failure(400, "BAD_REQUEST", "请输入故事梗概，分集数应为 1 至 12")
        }
        guard let channel, let base = URL(string: channel.base), base.scheme == "https",
              base.host != nil, base.user == nil, base.password == nil, base.query == nil, base.fragment == nil else {
            return failure(400, "CHANNEL_REQUIRED", "请先配置启用的 HTTPS 文本模型")
        }
        let versioned = base.path.isEmpty || base.path == "/" ? base.appendingPathComponent("v1") : base
        let style = body["style"] as? String ?? body["genre"] as? String ?? ""
        // 每集 400 字左右：输出更短、等待更短；仍保留冲突与悬念。
        let sys = "你是专业编剧。根据故事梗概创作 \(count) 集完整短片剧本，用中文写作；每集 400 字左右，多集前后衔接，每集有冲突和结尾悬念。只输出一个 JSON 数组，元素为 {\"episode\":1,\"title\":\"标题\",\"content\":\"剧本正文\"}，不要 markdown 代码块、不要任何解释。"
        var user = "故事梗概：" + premise
        if !style.isEmpty { user += "\n故事风格：" + style }
        user += "\n生成集数：\(count) 集"

        // 与安卓 TextProvider 对齐：单次非流式、不带 response_format（部分渠道会把 json_object 与数组要求冲突，拖慢或报错）。
        // 预算按集数估算并封顶 8192，避免个别中转站拒绝过大的 max_tokens。
        let primaryBudget = min(8192, max(1600, count * 900 + 700))

        func call(budget: Int) async throws -> String {
            var upstream = URLRequest(url: versioned.appendingPathComponent("chat/completions"), timeoutInterval: 90)
            upstream.httpMethod = "POST"
            upstream.setValue("application/json", forHTTPHeaderField: "Content-Type")
            if !channel.key.isEmpty { upstream.setValue("Bearer " + channel.key, forHTTPHeaderField: "Authorization") }
            let payload: [String: Any] = [
                "model": channel.model, "temperature": 0.8, "max_tokens": budget, "stream": false,
                "messages": [["role": "system", "content": sys], ["role": "user", "content": user]]
            ]
            upstream.httpBody = try JSONSerialization.data(withJSONObject: payload)
            let session = URLSession(configuration: .ephemeral, delegate: NoRedirect(), delegateQueue: nil)
            defer { session.finishTasksAndInvalidate() }
            let (data, response) = try await session.data(for: upstream)
            guard let code = (response as? HTTPURLResponse)?.statusCode, (200..<300).contains(code) else {
                throw upstreamError(code: (response as? HTTPURLResponse)?.statusCode ?? 0)
            }
            guard let object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
                  let choices = object["choices"] as? [[String: Any]],
                  let message = choices.first?["message"] as? [String: Any],
                  let text = message["content"] as? String else { throw upstreamError(code: 502) }
            return text
        }

        func normalize(_ raw: [[String: Any]]) -> [[String: Any]] {
            var result: [[String: Any]] = []
            for (i, ep) in raw.enumerated() {
                let number = flexibleInt(ep["episode"]) ?? (i + 1)
                let rawTitle = (ep["title"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                let content = ((ep["content"] as? String) ?? (ep["script"] as? String) ?? (ep["text"] as? String) ?? "")
                    .trimmingCharacters(in: .whitespacesAndNewlines)
                if content.isEmpty { continue } // 集数容错：跳过空集，不整条失败
                result.append(["episode": number, "title": rawTitle.isEmpty ? "第\(number)集" : rawTitle, "content": content])
            }
            return result
        }

        do {
            var text = try await call(budget: primaryBudget)
            if text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                // 推理模型可能把整份预算耗在思考过程上导致 content 为空：最多放大到两倍（封顶 16384）重试一次。
                text = try await call(budget: min(16384, primaryBudget * 2))
            }
            var normalized = parseJSONArray(text).map(normalize) ?? []
            if normalized.isEmpty {
                // 模型没照 JSON 格式输出时，按“第X集”标题兜底拆段。
                normalized = splitEpisodesByHeading(text)
            }
            if normalized.isEmpty {
                let plain = cleanJSON(text).trimmingCharacters(in: .whitespacesAndNewlines)
                if !plain.isEmpty {
                    normalized = [["episode": 1, "title": "第1集", "content": plain]]
                }
            }
            guard !normalized.isEmpty else {
                return failure(502, "INVALID_STORY", "模型没有返回剧本内容，请重试或更换文本模型")
            }
            return encode(200, ["success": true, "data": ["episodes": normalized]])
        } catch {
            return failure(502, "GENERATION_FAILED", "文本生成失败或超时，请检查文本渠道后重试")
        }
    }

    /// 模型没按 JSON 返回时，按“第X集”标题把纯文本拆回分集。
    private static func splitEpisodesByHeading(_ text: String) -> [[String: Any]] {
        let lines = text.components(separatedBy: .newlines)
        guard let regex = try? NSRegularExpression(pattern: "^\\s*#*\\s*第\\s*[0-9一二三四五六七八九十]+\\s*集[：: \\-]*(.*)$") else { return [] }
        var result: [[String: Any]] = []
        var title = ""
        var buffer: [String] = []
        func flush() {
            let content = buffer.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
            if !content.isEmpty {
                let number = result.count + 1
                result.append(["episode": number, "title": title.isEmpty ? "第\(number)集" : title, "content": content])
            }
            buffer.removeAll()
            title = ""
        }
        for raw in lines {
            let line = raw.trimmingCharacters(in: .whitespaces)
            let ns = line as NSString
            if let match = regex.firstMatch(in: line, range: NSRange(location: 0, length: ns.length)) {
                flush()
                title = ns.substring(with: match.range(at: 1)).trimmingCharacters(in: .whitespaces)
            } else {
                buffer.append(raw)
            }
        }
        flush()
        return result
    }

    private struct UpstreamStatus: Error { let code: Int }
    private static func upstreamError(code: Int) -> UpstreamStatus { UpstreamStatus(code: code) }

    /// 通用文本补全（提示词润色/流式代理复用）：返回模型正文，不解析 JSON。
    static func completeText(system: String, user: String, channel: LocalAPIStore.TextChannel,
                             maxTokens: Int = 8000, temperature: Double = 0.5) async throws -> String {
        guard let base = URL(string: channel.base), base.scheme == "https", base.host != nil else {
            throw upstreamError(code: 400)
        }
        let root = base.path.isEmpty || base.path == "/" ? base.appendingPathComponent("v1") : base
        var request = URLRequest(url: root.appendingPathComponent("chat/completions"), timeoutInterval: 120)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if !channel.key.isEmpty { request.setValue("Bearer " + channel.key, forHTTPHeaderField: "Authorization") }
        request.httpBody = try JSONSerialization.data(withJSONObject: ["model": channel.model,
            "temperature": temperature, "max_tokens": maxTokens,
            "messages": [["role": "system", "content": system], ["role": "user", "content": user]]] as [String: Any])
        let session = URLSession(configuration: .ephemeral, delegate: NoRedirect(), delegateQueue: nil)
        defer { session.finishTasksAndInvalidate() }
        let (data, response) = try await session.data(for: request)
        let statusCode = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(statusCode) else {
            throw upstreamError(code: statusCode)
        }
        guard let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              let choices = json["choices"] as? [[String: Any]],
              let text = (choices.first?["message"] as? [String: Any])?["content"] as? String else {
            throw upstreamError(code: 502)
        }
        return text.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    enum ImageOutcome {
        case success([String: Any])
        case failure(String)
    }

    /// 图片生成走 OpenAI 兼容的 /images/generations；返回 url 或落盘的 b64。
    /// options 透传参考图（image）、negative_prompt、quality、size —— 与安卓 ImageProvider 对齐。
    static func generateImage(prompt: String, channel: LocalAPIStore.TextChannel, ratio: String = "",
                              options: [String: Any] = [:]) async -> ImageOutcome {
        guard let base = URL(string: channel.base), base.scheme == "https", base.host != nil,
              base.user == nil, base.password == nil, base.query == nil, base.fragment == nil else {
            return .failure("图片渠道地址无效，请使用 HTTPS 地址")
        }
        let versioned = base.path.isEmpty || base.path == "/" ? base.appendingPathComponent("v1") : base
        let customEndpoint = (channel.endpoint ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let target: URL
        if customEndpoint.isEmpty {
            target = versioned.appendingPathComponent("images/generations")
        } else if customEndpoint.contains("://") {
            guard let explicit = URL(string: customEndpoint), explicit.scheme == "https" else {
                return .failure("图片端点地址无效")
            }
            target = explicit
        } else {
            target = base.appendingPathComponent(customEndpoint.trimmingCharacters(in: CharacterSet(charactersIn: "/")))
        }
        var upstream = URLRequest(url: target, timeoutInterval: 120)
        upstream.httpMethod = "POST"
        upstream.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if !channel.key.isEmpty { upstream.setValue("Bearer " + channel.key, forHTTPHeaderField: "Authorization") }
        var body: [String: Any] = ["model": channel.model, "prompt": prompt, "n": 1, "response_format": "url"]
        if let size = ["16:9":"1536x864", "9:16":"864x1536", "1:1":"1024x1024", "4:3":"1280x960", "3:4":"960x1280"][ratio] {
            body["size"] = size
        }
        if let size = options["size"] as? String, !size.isEmpty { body["size"] = size }
        if let quality = options["quality"] as? String, !quality.isEmpty { body["quality"] = quality }
        if let negative = options["negative_prompt"] as? String, !negative.isEmpty { body["negative_prompt"] = negative }
        if let refs = options["reference_images"] as? [String] {
            let images = refs.map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty && $0 != "null" }
            if !images.isEmpty { body["image"] = images }
        } else if let ref = options["reference_images"] as? String, !ref.isEmpty, ref != "null" {
            body["image"] = [ref]
        }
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
                guard let remote = URL(string:url), remote.scheme == "https", remote.user == nil else { return .failure("无效的图片地址") }
                let (bytes, download) = try await URLSession.shared.data(from: remote)
                guard let http = download as? HTTPURLResponse, http.statusCode == 200, http.url?.scheme == "https",
                      let ext = ["image/png":"png","image/jpeg":"jpg","image/webp":"webp"][http.mimeType ?? ""],
                      let saved = MediaFiles.save(filename:"image."+ext, data:bytes) else { return .failure("生成图片未保存到本机") }
                return .success(saved)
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
        let platformRoute = request.url?.path == "/api/v1/platform-tools"
        let action = platformRoute ? body["action"] as? String ?? "" : "discover"
        var protocolName = (config["api_protocol"] as? String) ?? (config["protocol"] as? String) ?? ""
        if protocolName.isEmpty || protocolName == "auto" {
            let lowered = base.lowercased()
            protocolName = lowered.contains("anthropic") ? "anthropic"
                : lowered.contains("generativelanguage") ? "gemini" : "chat"
        }
        let key = config["api_key"] as? String ?? config["key"] as? String ?? ""
        var path = url.path.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        if path.hasSuffix("/models") { path = String(path.dropLast(7)) }
        else if path == "models" { path = "" }
        if path.isEmpty { path = protocolName == "gemini" ? "v1beta" : protocolName == "h3" ? "api/h3" : "v1" }
        if action == "discover", protocolName == "h3", path == "api/h3" { path = "api/open/v1" }
        var endpointPath = "models"
        var payload: [String: Any]?
        let kind = body["kind"] as? String ?? ""
        if action == "probe" {
            guard let model = body["id"] as? String, !model.isEmpty else {
                return failure(400, "MODEL_REQUIRED", "请填写模型 ID")
            }
            if kind == "text" {
                let message = [["role": "user", "content": "Reply OK."]]
                switch protocolName {
                case "responses":
                    endpointPath = "responses"; payload = ["model": model, "input": message]
                case "anthropic":
                    endpointPath = "messages"; payload = ["model": model, "messages": message, "max_tokens": 64]
                case "gemini":
                    endpointPath = "models/" + model + ":generateContent"
                    payload = ["contents": [["parts": [["text": "Reply OK."]]]]]
                default:
                    endpointPath = "chat/completions"; payload = ["model": model, "messages": message]
                }
            } else if kind == "image", protocolName != "h3" {
                endpointPath = "images/generations"; payload = ["model": model, "prompt": "A blue circle", "n": 1]
            } else if kind == "video", protocolName == "h3" {
                guard !model.lowercased().contains("frames") else {
                    return failure(400, "REFERENCE_REQUIRED", "首尾帧模型需要参考图，请在分镜页测试")
                }
                endpointPath = "v2/video_generation"
                payload = ["model": model, "content": [["type": "text", "text": "A still landscape"]]]
            } else if kind == "video" {
                endpointPath = "videos"; payload = ["model": model, "prompt": "A still landscape"]
            } else if kind == "audio" {
                endpointPath = "audio/speech"; payload = ["model": model, "input": "Hello", "voice": "alloy"]
            } else { return failure(400, "BAD_REQUEST", "请先选择模型用途") }
        } else if action != "discover" { return failure(400, "BAD_REQUEST", "未知操作") }
        var parts = URLComponents(url: url, resolvingAgainstBaseURL: false)
        parts?.path = "/" + path + "/" + endpointPath
        guard let endpoint = parts?.url else { return failure(400, "BAD_REQUEST", "接口地址无效") }
        var upstream = URLRequest(url: endpoint, timeoutInterval: action == "probe" ? 180 : 25)
        if protocolName == "anthropic" {
            upstream.setValue(key, forHTTPHeaderField: "x-api-key")
            upstream.setValue("2023-06-01", forHTTPHeaderField: "anthropic-version")
        } else if protocolName == "gemini" {
            upstream.setValue(key, forHTTPHeaderField: "x-goog-api-key")
        } else if !key.isEmpty { upstream.setValue("Bearer " + key, forHTTPHeaderField: "Authorization") }
        if let payload {
            upstream.httpMethod = "POST"
            upstream.setValue("application/json", forHTTPHeaderField: "Content-Type")
            upstream.httpBody = try? JSONSerialization.data(withJSONObject: payload)
        }
        let session = URLSession(configuration: .ephemeral, delegate: NoRedirect(), delegateQueue: nil)
        defer { session.finishTasksAndInvalidate() }
        do {
            let (data, raw) = try await session.data(for: upstream)
            guard let response = raw as? HTTPURLResponse else { return failure(502, "CONNECTION_FAILED", "模型服务未返回 HTTP 响应") }
            guard (200..<300).contains(response.statusCode) else {
                return failure(502, "CONNECTION_FAILED", "模型服务返回 HTTP \(response.statusCode)")
            }
            if kind == "audio", action == "probe", response.mimeType?.hasPrefix("audio/") == true, !data.isEmpty {
                return encode(200, ["success": true, "data": "语音接口返回了音频"])
            }
            let json = try JSONSerialization.jsonObject(with: data)
            let envelope = json as? [String: Any] ?? [:]
            if action == "probe" {
                let first = (envelope["data"] as? [[String: Any]])?.first ?? [:]
                let choice = (envelope["choices"] as? [[String: Any]])?.first
                let message = choice?["message"] as? [String: Any]
                let task = envelope["task_id"] ?? envelope["id"]
                if kind == "text", message?["content"] != nil || envelope["output"] != nil || envelope["content"] != nil || envelope["candidates"] != nil {
                    return encode(200, ["success": true, "data": "文本生成通过"])
                }
                if kind == "image", first["url"] != nil || first["b64_json"] != nil {
                    return encode(200, ["success": true, "data": "生成图片通过"])
                }
                if kind == "video", let task {
                    return encode(200, ["success": true, "data": "视频任务已提交 \(task)，尚未验证成片"])
                }
                return failure(502, "PROBE_FAILED", "模型服务未返回对应的生成结果")
            }
            let nested = envelope["data"] as? [String: Any]
            guard let models = envelope["models"] as? [Any] ?? nested?["models"] as? [Any] ?? envelope["data"] as? [Any] ?? json as? [Any] else {
                return failure(502, "CONNECTION_FAILED", "服务响应不是兼容的模型列表")
            }
            let rows = models.compactMap { raw -> [String: Any]? in
                let model = raw as? [String: Any] ?? [:]
                guard var id = (model["id"] ?? model["key"] ?? model["model_key"] ?? model["name"] ?? raw) as? String, !id.isEmpty else { return nil }
                if id.hasPrefix("models/") { id = String(id.dropFirst(7)) }
                let hint = (id + " " + String(describing: model["output_modalities"] ?? model["type"] ?? "")).lowercased()
                let kind = hint.range(of: "video|seedance|kling|veo", options: .regularExpression) != nil ? "video"
                    : hint.range(of: "image|img-[0-9]|seedream|flux", options: .regularExpression) != nil ? "image"
                    : hint.range(of: "tts|audio|speech", options: .regularExpression) != nil ? "audio"
                    : hint.range(of: "deepseek|gpt|claude|qwen|gemini|text", options: .regularExpression) != nil ? "text" : "unknown"
                return ["id": id, "kind": kind, "modalities": [], "price": ""]
            }
            let result: Any = platformRoute ? rows : ["ok": true, "models": rows, "model_count": rows.count] as [String: Any]
            return encode(200, ["success": true, "data": result])
        } catch { return failure(502, "CONNECTION_FAILED", "模型服务连接失败、返回格式无效或超时") }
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
extension ModelProbe {
    static func cleanJSON(_ text: String) -> String {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.hasPrefix("```"), trimmed.hasSuffix("```"), let split = trimmed.firstIndex(of:"\n") else { return trimmed }
        return String(trimmed[split...].dropLast(3)).trimmingCharacters(in:.whitespacesAndNewlines)
    }

    /// 宽松解析模型返回的 JSON 对象数组：兼容 markdown 围栏、前后解释文字、对象包一层数组字段、单个对象等。
    static func parseJSONArray(_ raw: String) -> [[String: Any]]? {
        let cleaned = cleanJSON(raw)
        guard !cleaned.isEmpty else { return nil }
        func decode(_ text: String) -> Any? {
            guard let data = text.data(using: .utf8) else { return nil }
            return try? JSONSerialization.jsonObject(with: data)
        }
        func rows(from any: Any) -> [[String: Any]]? {
            if let array = any as? [[String: Any]] { return array.isEmpty ? nil : array }
            if let object = any as? [String: Any] {
                // 例如 {"characters":[...]} / {"episodes":[...]}：取第一个非空对象数组
                for value in object.values {
                    if let array = value as? [[String: Any]], !array.isEmpty { return array }
                }
                // 模型只返回单个对象时，当作一行处理
                if object.values.contains(where: { $0 is String || $0 is NSNumber }) { return [object] }
            }
            return nil
        }
        if let any = decode(cleaned), let result = rows(from: any) { return result }
        if let start = cleaned.firstIndex(of: "[") {
            var searchEnd = cleaned.endIndex
            while let end = cleaned[..<searchEnd].lastIndex(of: "]"), end > start {
                if let any = decode(String(cleaned[start...end])), let result = rows(from: any) { return result }
                searchEnd = end
            }
        }
        if let start = cleaned.firstIndex(of: "{"), let end = cleaned.lastIndex(of: "}"), start < end,
           let any = decode(String(cleaned[start...end])), let result = rows(from: any) { return result }
        return nil
    }

    /// 结构化提取（角色/场景/道具/分镜/帧提示词）。解析失败或空内容时最多再试一次，尽量不让任务无声失败。
    static func extract(channel: LocalAPIStore.TextChannel, instruction: String, input: Data) async throws -> [[String: Any]] {
        guard let base = URL(string: channel.base), base.scheme == "https", base.host != nil, base.user == nil else { throw URLError(.badURL) }
        let root = base.path.isEmpty || base.path == "/" ? base.appendingPathComponent("v1") : base
        let userText = String(decoding: input, as: UTF8.self)
        func call(budget: Int, jsonMode: Bool) async throws -> String {
            var req = URLRequest(url: root.appendingPathComponent("chat/completions"), timeoutInterval: 90)
            req.httpMethod = "POST"
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            if !channel.key.isEmpty { req.setValue("Bearer " + channel.key, forHTTPHeaderField: "Authorization") }
            let messages = [
                ["role": "system", "content": instruction + "。只返回一个 JSON 对象数组，不要 markdown 代码块或解释。"],
                ["role": "user", "content": userText]
            ]
            var payload: [String: Any] = ["model": channel.model, "messages": messages,
                                          "temperature": 0.3, "max_tokens": budget, "stream": false]
            if jsonMode { payload["response_format"] = ["type": "json_object"] }
            req.httpBody = try JSONSerialization.data(withJSONObject: payload)
            let session = URLSession(configuration: .ephemeral, delegate: NoRedirect(), delegateQueue: nil)
            defer { session.finishTasksAndInvalidate() }
            let (data, response) = try await session.data(for: req)
            guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode),
                  let j = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
                  let choice = (j["choices"] as? [[String: Any]])?.first,
                  let message = choice["message"] as? [String: Any],
                  let content = message["content"] as? String else { throw URLError(.cannotParseResponse) }
            return content
        }
        let budget = 6144
        var text = try await call(budget: budget, jsonMode: false)
        var parsed = parseJSONArray(text)
        if parsed == nil {
            if text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                // 推理模型把预算耗在思考上 → 加大预算再试一次
                text = try await call(budget: min(12288, budget * 2), jsonMode: false)
            } else {
                // 输出格式不对 → 用 JSON 模式再试一次（上游不支持时忽略）
                if let retry = try? await call(budget: budget, jsonMode: true) { text = retry }
            }
            parsed = parseJSONArray(text)
        }
        guard let rows = parsed, !rows.isEmpty else { throw URLError(.cannotParseResponse) }
        return Array(rows.prefix(150))
    }
}


extension ModelProbe {
    static func generateVideo(prompt: String, channel: LocalAPIStore.TextChannel, options: [String: Any]) async -> ImageOutcome {
        guard let base = URL(string: channel.base), base.scheme == "https", base.host != nil,
              base.user == nil, base.password == nil, base.query == nil, base.fragment == nil else {
            return .failure("请输入有效的 HTTPS 视频渠道地址")
        }
        let h3 = base.path.split(separator: "/").suffix(2).joined(separator: "/") == "api/h3"
        let session = URLSession(configuration: .ephemeral, delegate: NoRedirect(), delegateQueue: nil)
        defer { session.finishTasksAndInvalidate() }
        let key = channel.key
        func call(_ root: URL, _ path: String, _ payload: [String: Any]? = nil) async throws -> [String: Any] {
            guard path.hasPrefix("/"), !path.hasPrefix("//"), !path.contains(".."), !path.contains("?"), !path.contains("#") else {
                throw URLError(.badURL)
            }
            var request = URLRequest(url: root.appendingPathComponent(String(path.dropFirst())), timeoutInterval: 90)
            request.setValue("Bearer " + key, forHTTPHeaderField: "Authorization")
            if let payload {
                request.httpMethod = "POST"
                request.setValue("application/json", forHTTPHeaderField: "Content-Type")
                request.httpBody = try JSONSerialization.data(withJSONObject: payload)
            }
            let (data, response) = try await session.data(for: request)
            guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode),
                  let json = try JSONSerialization.jsonObject(with: data) as? [String: Any], json["error"] == nil || json["error"] is NSNull else {
                throw URLError(.badServerResponse)
            }
            return json["data"] as? [String: Any] ?? json
        }
        do {
            let duration = options["duration"] as? Int ?? 6
            let ratio = options["aspect_ratio"] as? String ?? "16:9"
            let reference = options["first_frame_url"] as? String ?? options["image_url"] as? String
            var payload: [String: Any] = ["model": channel.model, "prompt": prompt, "seconds": duration]
            let configured = channel.endpoint ?? ""
            let endpoint = configured.isEmpty ? (h3 ? "/v2/video_generation" : "/videos") : configured
            if h3 {
                let frames = channel.model.lowercased().contains("frames")
                var content: [[String: Any]] = [["type": "text", "text": prompt]]
                if let reference, !reference.isEmpty {
                    if let local = MediaFiles.fileURL(forRelativePath: reference) {
                        let host = base.deletingLastPathComponent().deletingLastPathComponent()
                        let uploads = host.appendingPathComponent("api/open/v1")
                        let bytes = try Data(contentsOf: local)
                        let mime = MediaFiles.mimeType(forExtension: local.pathExtension)
                        let created = try await call(uploads, "/uploads", ["filename": local.lastPathComponent, "content_type": mime, "byte_length": bytes.count, "sha256": SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()])
                        guard let id = (created["asset_id"] ?? created["id"]) as? String,
                              id.range(of: "^[A-Za-z0-9_-]+$", options: .regularExpression) != nil else { throw URLError(.cannotParseResponse) }
                        if (created["state"] as? String)?.uppercased() != "READY" {
                            guard let upload = created["upload"] as? [String: Any], let link = upload["url"] as? String,
                                  let url = URL(string: link), url.scheme == "https" else { throw URLError(.badURL) }
                            var put = URLRequest(url: url)
                            put.httpMethod = "PUT"
                            for (name, value) in upload["headers"] as? [String: String] ?? [:] { put.setValue(value, forHTTPHeaderField: name) }
                            let (_, response) = try await session.upload(for: put, from: bytes)
                            guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else { throw URLError(.badServerResponse) }
                            _ = try await call(uploads, "/uploads/" + id + "/complete", [:])
                        }
                        var ready = false
                        for _ in 0..<20 {
                            let asset = try await call(uploads, "/assets/" + id)
                            let state = ((asset["state"] ?? asset["status"]) as? String)?.uppercased()
                            if state == "READY" { ready = true; break }
                            if state == "FAILED" { break }
                            try await Task.sleep(nanoseconds: 2_000_000_000)
                        }
                        guard ready else { return .failure("BYY 参考图未就绪") }
                        payload[frames ? "first_frame_asset_id" : "reference_image_asset_ids"] = frames ? id as Any : [id]
                    } else if let link = URL(string: reference), link.scheme == "https" {
                        content.append(["type": "image_url", "image_url": ["url": reference], "role": frames ? "first_frame" : "reference_image"])
                    } else { return .failure("找不到分镜参考图") }
                } else if frames { return .failure("首尾帧模型至少需要一张参考图") }
                payload["content"] = content
                payload["prompt"] = nil
                payload["seconds"] = nil
                payload["duration"] = duration
                payload["ratio"] = ratio
                payload["resolution"] = options["resolution"] as? String ?? "768p"
            } else if let reference, !reference.isEmpty {
                return .failure("参考图视频请配置 BYY H3 兼容渠道")
            }
            let sent = try await call(base, endpoint, payload)
            guard let id = (sent["task_id"] ?? sent["id"]) as? String,
                  id.range(of: "^[A-Za-z0-9_-]+$", options: .regularExpression) != nil else { return .failure("视频服务未返回任务编号") }
            let template = channel.queryEndpoint ?? ""
            let path = template.isEmpty ? (h3 ? "/v2/query/video_generation/" : "/videos/") + id : template.replacingOccurrences(of: "{taskId}", with: id).replacingOccurrences(of: "{id}", with: id)
            for _ in 0..<120 {
                try await Task.sleep(nanoseconds: 5_000_000_000)
                let report = try await call(base, path)
                let task = report["task"] as? [String: Any] ?? report
                let status = (task["status"] as? String ?? "").lowercased()
                if ["failed","error","cancelled","canceled","expired"].contains(status) { return .failure("视频服务生成失败") }
                if ["succeeded","completed"].contains(status) {
                    let content = task["content"] as? [String: Any]
                    let outputs = (task["sparkcine"] as? [String: Any])?["outputs"] as? [[String: Any]]
                    let link = (content?["url"] ?? content?["video_url"] ?? outputs?.first?["download_url"] ?? task["video_url"]) as? String
                    guard let link, let url = URL(string: link), url.scheme == "https" else {
                        return .failure("视频已完成，但没有返回可下载的地址")
                    }
                    let (file, response) = try await URLSession.shared.download(from: url)
                    guard let http = response as? HTTPURLResponse, http.statusCode == 200, http.url?.scheme == "https",
                          let saved = MediaFiles.save(filename: "generated.mp4", data: try Data(contentsOf: file, options: .mappedIfSafe)) else {
                        return .failure("视频下载或保存失败")
                    }
                    return .success(saved)
                }
            }
            return .failure("等待视频服务超时")
        } catch { return .failure("视频服务请求失败，请检查渠道、模型与素材") }
    }
}

extension ModelProbe {
    static func generateSpeech(_ text: String, voice: String?, channel: LocalAPIStore.TextChannel) async -> ImageOutcome {
        guard let base = URL(string: channel.base), base.scheme == "https", base.host != nil,
              base.user == nil, base.password == nil, base.query == nil, base.fragment == nil else {
            return .failure("语音渠道需要有效的 HTTPS 地址")
        }
        let root = base.path.isEmpty || base.path == "/" ? base.appendingPathComponent("v1") : base
        let path = channel.endpoint.flatMap { $0.isEmpty ? nil : $0 } ?? "/audio/speech"
        guard path.hasPrefix("/"), !path.hasPrefix("//"), !path.contains(".."), !path.contains("?"), !path.contains("#") else {
            return .failure("语音渠道的生成路径无效")
        }
        var request = URLRequest(url: root.appendingPathComponent(String(path.dropFirst())), timeoutInterval: 90)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("Bearer " + channel.key, forHTTPHeaderField: "Authorization")
        request.httpBody = try? JSONSerialization.data(withJSONObject: [
            "model": channel.model, "input": text,
            "voice": voice.flatMap { $0.isEmpty ? nil : $0 } ?? "alloy", "response_format": "mp3"
        ])
        let session = URLSession(configuration: .ephemeral, delegate: NoRedirect(), delegateQueue: nil)
        defer { session.finishTasksAndInvalidate() }
        do {
            let (bytes, response) = try await session.data(for: request)
            guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
                return .failure("语音模型拒绝了请求，请检查模型、音色和额度")
            }
            let extensions = ["audio/mpeg": "mp3", "audio/mp3": "mp3", "audio/wav": "wav", "audio/x-wav": "wav",
                              "audio/mp4": "m4a", "audio/aac": "aac"]
            guard let ext = extensions[http.mimeType ?? ""],
                  let saved = MediaFiles.save(filename: "speech." + ext, data: bytes) else {
                return .failure("语音服务未返回可保存的音频")
            }
            return .success(saved)
        } catch { return .failure("语音生成失败或超时") }
    }
}

extension ModelProbe {
    static func describeImage(_ reference: String, input: [String: Any], channel: LocalAPIStore.TextChannel) async -> ImageOutcome {
        guard let base = URL(string: channel.base), base.scheme == "https", base.host != nil,
              base.user == nil, base.password == nil, base.query == nil, base.fragment == nil else {
            return .failure("请检查文本模型的 HTTPS 地址")
        }
        let image: String
        if let url = URL(string: reference), url.scheme == "https", url.user == nil, url.password == nil {
            image = reference
        } else {
            var relative = reference
            if let url = URL(string: reference), url.scheme == "douju", url.host == "app" { relative = url.path }
            guard relative.hasPrefix("/static/") || relative.hasPrefix("uploads/"),
                  let file = MediaFiles.fileURL(forRelativePath: relative),
                  ["png", "jpg", "jpeg", "webp"].contains(file.pathExtension.lowercased()),
                  let size = try? file.resourceValues(forKeys: [.fileSizeKey]).fileSize, size <= 10_000_000,
                  let bytes = try? Data(contentsOf: file, options: .mappedIfSafe) else {
                return .failure("找不到参考图，或参考图格式、大小不受支持")
            }
            image = "data:" + MediaFiles.mimeType(forExtension: file.pathExtension) + ";base64," + bytes.base64EncodedString()
        }
        let root = base.path.isEmpty || base.path == "/" ? base.appendingPathComponent("v1") : base
        let type = input["entity_type"] as? String ?? "character"
        let label = ["character":"角色", "scene":"场景", "prop":"道具"][type] ?? "主体"
        let name = String((input["entity_name"] as? String ?? "").prefix(100))
        let prompt = "用中文描述图片中" + label + "「" + name + "」的外观、颜色、材质等可见细节，供后续生图复用。只返回包含 description 字段的 JSON 对象。"
        let content: [[String: Any]] = [["type": "text", "text": prompt], ["type": "image_url", "image_url": ["url": image]]]
        let messages: [[String: Any]] = [["role": "user", "content": content]]
        var request = URLRequest(url: root.appendingPathComponent("chat/completions"), timeoutInterval: 100)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("Bearer " + channel.key, forHTTPHeaderField: "Authorization")
        request.httpBody = try? JSONSerialization.data(withJSONObject: ["model": channel.model, "messages": messages])
        let session = URLSession(configuration: .ephemeral, delegate: NoRedirect(), delegateQueue: nil)
        defer { session.finishTasksAndInvalidate() }
        do {
            let (data, response) = try await session.data(for: request)
            guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode),
                  let json = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let choice = (json["choices"] as? [[String: Any]])?.first,
                  let message = choice["message"] as? [String: Any],
                  let raw = message["content"] as? String else {
                return .failure("模型未返回图片描述，请检查该模型是否支持图片输入")
            }
            let decoded = (try? JSONSerialization.jsonObject(with: Data(cleanJSON(raw).utf8))) as? [String: Any]
            let description = ((decoded?["description"] as? String) ?? raw).trimmingCharacters(in: .whitespacesAndNewlines)
            guard !description.isEmpty else { return .failure("模型返回了空描述") }
            return .success(["description": description])
        } catch { return .failure("图片描述生成失败或超时") }
    }
}
