import SwiftUI
import WebKit

@main
struct DoujuIOSApp: App {
    @State private var showsVideoExport = false

    var body: some Scene {
        WindowGroup {
            NavigationStack {
                DoujuWebView()
                    .ignoresSafeArea(.container, edges: [.bottom])
                    .toolbar {
                        Button("视频合成") { showsVideoExport = true }
                    }
                    .sheet(isPresented: $showsVideoExport) { VideoExportView() }
            }
        }
    }
}

private struct DoujuWebView: UIViewRepresentable {
    func makeUIView(context: Context) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.setURLSchemeHandler(DoujuSchemeHandler(), forURLScheme: "douju")
        configuration.allowsInlineMediaPlayback = true
        let view = WKWebView(frame: .zero, configuration: configuration)
        view.scrollView.contentInsetAdjustmentBehavior = .never
        view.load(URLRequest(url: URL(string: "douju://app/index.html")!))
        return view
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}
}

private final class DoujuSchemeHandler: NSObject, WKURLSchemeHandler {
    private let apiStore = LocalAPIStore()
    private var probes: [ObjectIdentifier: Task<Void, Never>] = [:]

    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        guard let url = urlSchemeTask.request.url else {
            finish(urlSchemeTask, status: 400, body: Data("invalid URL".utf8), mime: "text/plain")
            return
        }

        if urlSchemeTask.request.httpMethod == "POST", url.path == "/api/v1/generation/story" {
            handleStory(urlSchemeTask)
            return
        }
        if urlSchemeTask.request.httpMethod == "POST",
           ["/api/v1/ai-configs/test", "/api/v1/ai-configs/fetch-models"].contains(url.path) {
            let id = ObjectIdentifier(urlSchemeTask as AnyObject)
            let request = urlSchemeTask.request
            probes[id] = Task { @MainActor [weak self] in
                let result = await ModelProbe.discover(request)
                guard let self, self.probes.removeValue(forKey: id) != nil, !Task.isCancelled else { return }
                self.finish(urlSchemeTask, status: result.0, body: result.1, mime: "application/json")
            }
            return
        }
        if url.path.hasPrefix("/api/") {
            let result = apiStore.handle(urlSchemeTask.request)
            NSLog("[Douju iOS API] %@ %@ -> %d", urlSchemeTask.request.httpMethod ?? "GET", url.path, result.0)
            finish(urlSchemeTask, status: result.0, body: result.1, mime: "application/json")
            return
        }

        // Uploaded and generated media is served from Application Support, not the bundle.
        if url.path.hasPrefix("/static/") {
            let relative = String(url.path.dropFirst("/static/".count))
            if let fileURL = MediaFiles.fileURL(forRelativePath: relative),
               let data = try? Data(contentsOf: fileURL) {
                finish(urlSchemeTask, status: 200, body: data, mime: Self.mimeType(for: fileURL.pathExtension))
            } else {
                finish(urlSchemeTask, status: 404, body: Data("media not found".utf8), mime: "text/plain")
            }
            return
        }

        var relativePath = url.path.removingPercentEncoding?.trimmingCharacters(in: CharacterSet(charactersIn: "/")) ?? ""
        // Let client-side routes resolve to the packaged SPA entry point, including `/`.
        if relativePath.isEmpty || URL(fileURLWithPath: relativePath).pathExtension.isEmpty {
            relativePath = "index.html"
        }
        guard !relativePath.isEmpty, !relativePath.split(separator: "/").contains(".."),
              let resourceRoot = Bundle.main.resourceURL?.appendingPathComponent("Web", isDirectory: true) else {
            finish(urlSchemeTask, status: 400, body: Data("invalid resource path".utf8), mime: "text/plain")
            return
        }
        let fileURL = resourceRoot.appendingPathComponent(relativePath).standardizedFileURL
        guard fileURL.path.hasPrefix(resourceRoot.standardizedFileURL.path + "/"),
              let data = try? Data(contentsOf: fileURL) else {
            finish(urlSchemeTask, status: 404, body: Data("resource not found".utf8), mime: "text/plain")
            return
        }

        finish(urlSchemeTask, status: 200, body: data, mime: Self.mimeType(for: fileURL.pathExtension))
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {
        probes.removeValue(forKey: ObjectIdentifier(urlSchemeTask as AnyObject))?.cancel()
    }

    private func handleStory(_ task: WKURLSchemeTask) {
        guard let input = try? LocalAPIStore.jsonBody(task.request) else {
            sendJSON(task, error: "剧本请求格式无效", status: 400)
            return
        }
        let channel = apiStore.textChannel()
        let projectID = input["drama_id"] as? Int ?? 0
        guard projectID > 0 else {
            let id = ObjectIdentifier(task as AnyObject)
            probes[id] = Task { @MainActor [weak self] in
                let result = await ModelProbe.generateStory(input, channel: channel)
                guard let self, self.probes.removeValue(forKey: id) != nil, !Task.isCancelled else { return }
                self.finish(task, status: result.0, body: result.1, mime: "application/json")
            }
            return
        }
        let project = URL(string: "douju://app/api/v1/dramas/\(projectID)")!
        guard apiStore.handle(URLRequest(url: project)).0 == 200 else {
            sendJSON(task, error: "项目不存在", status: 404)
            return
        }
        // Persist the task so /api/v1/tasks keeps answering after a relaunch.
        let record = apiStore.createTask(resourceID: String(projectID), kind: "story", message: "正在生成剧本")
        let taskID = record["id"] as? String ?? ""
        sendJSON(task, data: ["task_id": taskID, "status": "pending"])
        Task { @MainActor [weak self] in
            guard let self else { return }
            let (status, data) = await ModelProbe.generateStory(input, channel: channel)
            let envelope = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
            let payload = envelope?["data"] as? [String: Any]
            guard status == 200, let episodes = payload?["episodes"] as? [[String: Any]] else {
                let error = envelope?["error"] as? [String: Any]
                self.apiStore.updateTask(id: taskID, patch: [
                    "status": "failed",
                    "error": error?["message"] as? String ?? "剧本生成失败"
                ])
                return
            }
            let rows = episodes.map { ["episode_number": $0["episode"]!, "title": $0["title"]!, "script_content": $0["content"]!] }
            var save = URLRequest(url: project.appendingPathComponent("episodes"))
            save.httpMethod = "PUT"
            save.httpBody = try? JSONSerialization.data(withJSONObject: ["episodes": rows])
            guard self.apiStore.handle(save).0 == 200 else {
                self.apiStore.updateTask(id: taskID, patch: ["status": "failed", "error": "生成成功，但保存分集失败"])
                return
            }
            self.apiStore.updateTask(id: taskID, patch: [
                "status": "completed", "progress": 100,
                "result": ["drama_id": projectID, "episode_count": rows.count]
            ])
        }
    }

    private func sendJSON(_ task: WKURLSchemeTask, data: Any = NSNull(), error: String? = nil, status: Int = 200) {
        var payload: [String: Any] = ["success": error == nil, "timestamp": ISO8601DateFormatter().string(from: Date())]
        if let error { payload["error"] = ["code": "STORY_REQUEST_FAILED", "message": error] }
        else { payload["data"] = data }
        finish(task, status: status, body: (try? JSONSerialization.data(withJSONObject: payload)) ?? Data(), mime: "application/json")
    }

    private func finish(_ task: WKURLSchemeTask, status: Int, body: Data, mime: String) {
        let response = HTTPURLResponse(
            url: task.request.url!,
            statusCode: status,
            httpVersion: "HTTP/1.1",
            headerFields: ["Content-Type": "\(mime); charset=utf-8", "Access-Control-Allow-Origin": "*"]
        )!
        task.didReceive(response)
        task.didReceive(body)
        task.didFinish()
    }

    private static func mimeType(for ext: String) -> String {
        switch ext.lowercased() {
        case "html", "htm": return "text/html"
        case "js", "mjs": return "text/javascript"
        case "css": return "text/css"
        case "svg": return "image/svg+xml"
        case "png": return "image/png"
        case "jpg", "jpeg": return "image/jpeg"
        case "gif": return "image/gif"
        case "webp": return "image/webp"
        case "ico": return "image/x-icon"
        case "woff": return "font/woff"
        case "woff2": return "font/woff2"
        case "ttf": return "font/ttf"
        case "otf": return "font/otf"
        case "json": return "application/json"
        default: return "application/octet-stream"
        }
    }
}
