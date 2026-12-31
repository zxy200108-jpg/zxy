import Foundation

enum APIError: LocalizedError {
    case message(String)
    var errorDescription: String? {
        switch self { case .message(let m): return m }
    }
}

enum APIClient {
    // MARK: 文本模型（OpenAI 兼容，默认 token01）
    static func chat(system: String, user: String) async throws -> String {
        let key = Settings.token01Key
        guard !key.isEmpty else { throw APIError.message("还没填 token01 Key，去「设置」页填。") }
        guard let url = URL(string: Settings.textBase + "/chat/completions") else {
            throw APIError.message("文本接口地址不对")
        }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("Bearer \(key)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.timeoutInterval = 180
        let body: [String: Any] = [
            "model": Settings.textModel,
            "messages": [
                ["role": "system", "content": system],
                ["role": "user", "content": user]
            ],
            "temperature": 0.4
        ]
        req.httpBody = try JSONSerialization.data(withJSONObject: body)
        let (data, resp) = try await URLSession.shared.data(for: req)
        let text = String(decoding: data, as: UTF8.self)
        guard let http = resp as? HTTPURLResponse, http.statusCode == 200 else {
            throw APIError.message("文本接口报错：\(String(text.prefix(300)))")
        }
        guard let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let choices = obj["choices"] as? [[String: Any]],
              let msg = choices.first?["message"] as? [String: Any],
              let content = msg["content"] as? String else {
            throw APIError.message("文本接口返回格式看不懂：\(String(text.prefix(300)))")
        }
        return content
    }

    // MARK: BYY H3 视频：提交 + 轮询
    static func submitVideo(prompt: String, model: String, duration: Int,
                            ratio: String, resolution: String) async throws -> String {
        let key = Settings.byyKey
        guard !key.isEmpty else { throw APIError.message("还没填 BYY Key，去「设置」页填。") }
        guard let url = URL(string: Settings.byyBase + "/api/h3/v2/video_generation") else {
            throw APIError.message("BYY 地址不对")
        }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("Bearer \(key)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.timeoutInterval = 60
        let body: [String: Any] = [
            "model": model,
            "prompt": prompt,
            "duration": duration,
            "ratio": ratio,
            "resolution": resolution
        ]
        req.httpBody = try JSONSerialization.data(withJSONObject: body)
        let (data, resp) = try await URLSession.shared.data(for: req)
        let text = String(decoding: data, as: UTF8.self)
        guard let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode) else {
            throw APIError.message("BYY 提交报错：\(String(text.prefix(400)))")
        }
        if let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            if let id = obj["task_id"] as? String { return id }
            if let id = obj["id"] as? String { return id }
            if let inner = obj["data"] as? [String: Any] {
                if let id = inner["task_id"] as? String { return id }
                if let id = inner["id"] as? String { return id }
            }
        }
        throw APIError.message("BYY 没返回 task_id：\(String(text.prefix(400)))")
    }

    /// 轮询到出片，onStatus 回报状态文字
    static func pollVideo(taskID: String,
                          onStatus: @escaping (String) -> Void) async throws -> String {
        let key = Settings.byyKey
        for i in 0..<300 {
            try Task.checkCancellation()
            guard let url = URL(string: Settings.byyBase + "/api/h3/v2/query/video_generation/\(taskID)") else {
                throw APIError.message("BYY 地址不对")
            }
            var req = URLRequest(url: url)
            req.setValue("Bearer \(key)", forHTTPHeaderField: "Authorization")
            req.timeoutInterval = 30
            let (data, _) = try await URLSession.shared.data(for: req)
            let text = String(decoding: data, as: UTF8.self)
            if let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                let root = (obj["data"] as? [String: Any]) ?? obj
                let status = (root["status"] as? String ?? "").lowercased()
                onStatus("第 \(i + 1) 次查询：\(status.isEmpty ? "处理中" : status)")
                if status == "succeeded" || status == "success" || status == "completed" {
                    if let content = root["content"] as? [String: Any],
                       let u = content["url"] as? String { return u }
                    if let u = root["url"] as? String { return u }
                    if let u = root["video_url"] as? String { return u }
                    throw APIError.message("任务成功但没找到视频地址：\(String(text.prefix(400)))")
                }
                if ["failed", "cancelled", "canceled", "expired", "error"].contains(status) {
                    throw APIError.message("生成失败（\(status)）：\(String(text.prefix(400)))")
                }
            }
            try await Task.sleep(nanoseconds: UInt64(i < 6 ? 5 : 10) * 1_000_000_000)
        }
        throw APIError.message("轮询超时，任务ID：\(taskID)，可稍后再查。")
    }

    static func testBYY() async throws -> String {
        let key = Settings.byyKey
        guard !key.isEmpty else { throw APIError.message("还没填 BYY Key") }
        guard let url = URL(string: Settings.byyBase + "/api/open/v1/models") else {
            throw APIError.message("BYY 地址不对")
        }
        var req = URLRequest(url: url)
        req.setValue("Bearer \(key)", forHTTPHeaderField: "Authorization")
        let (data, resp) = try await URLSession.shared.data(for: req)
        let code = (resp as? HTTPURLResponse)?.statusCode ?? -1
        guard code == 200 else {
            throw APIError.message("BYY 返回 \(code)：\(String(String(decoding: data, as: UTF8.self).prefix(200)))")
        }
        return "BYY 连接正常"
    }
}
