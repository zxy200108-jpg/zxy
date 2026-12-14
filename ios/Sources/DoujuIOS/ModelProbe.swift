import Foundation

enum ModelProbe {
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
