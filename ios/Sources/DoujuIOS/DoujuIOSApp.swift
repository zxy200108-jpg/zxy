import SwiftUI
import WebKit

@main
struct DoujuIOSApp: App {
    private enum ActiveSheet: String, Identifiable {
        case video, selfTest
        var id: String { rawValue }
    }

    @State private var activeSheet: ActiveSheet?

    var body: some Scene {
        WindowGroup {
            NavigationStack {
                DoujuWebView()
                    .ignoresSafeArea(.container, edges: [.bottom])
                    .toolbar {
                        // 长按进入隐藏自检入口，正常界面不额外露出调试按钮。
                        // 用 highPriorityGesture 让长按优先于按钮点击，避免两者同时触发。
                        ToolbarItem(placement: .topBarTrailing) {
                            Button("视频合成") { activeSheet = .video }
                                .accessibilityLabel("视频合成（长按进入自检）")
                                .highPriorityGesture(
                                    LongPressGesture(minimumDuration: 1.2).onEnded { _ in
                                        activeSheet = .selfTest
                                    }
                                )
                        }
                    }
                    .sheet(item: $activeSheet) { sheet in
                        switch sheet {
                        case .video:
                            VideoExportView()
                        case .selfTest:
                            SelfTestView(onDismiss: { activeSheet = nil })
                        }
                    }
            }
        }
    }
}

private struct DoujuWebView: UIViewRepresentable {
    func makeCoordinator() -> MediaShareBridge { MediaShareBridge() }

    func makeUIView(context: Context) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.setURLSchemeHandler(DoujuSchemeHandler(), forURLScheme: "douju")
        configuration.allowsInlineMediaPlayback = true
        let controller = configuration.userContentController
        controller.add(context.coordinator, name: "doujuShare")
        controller.addUserScript(WKUserScript(source: """
            document.addEventListener('click', (event) => {
                const link = event.target instanceof Element && event.target.closest('a[download]');
                if (!link) return;
                const url = new URL(link.href);
                if (url.protocol !== 'douju:' || url.hostname !== 'app' || !url.pathname.startsWith('/static/')) return;
                event.preventDefault();
                window.webkit.messageHandlers.doujuShare.postMessage(url.pathname);
            }, true);
            """, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        let view = WKWebView(frame: .zero, configuration: configuration)
        view.accessibilityIdentifier = "douju.webview"
        view.isAccessibilityElement = true
        context.coordinator.webView = view
        view.scrollView.contentInsetAdjustmentBehavior = .never
        view.load(URLRequest(url: URL(string: "douju://app/index.html")!))
        return view
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}
}

private final class MediaShareBridge: NSObject, WKScriptMessageHandler {
    weak var webView: WKWebView?

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, message.frameInfo.request.url?.scheme == "douju",
              message.frameInfo.request.url?.host == "app",
              let path = message.body as? String, path.hasPrefix("/static/"),
              let decoded = path.removingPercentEncoding,
              let file = MediaFiles.fileURL(forRelativePath: decoded) else { return }
        DispatchQueue.main.async { [weak self] in
            guard let view = self?.webView, let root = view.window?.rootViewController else { return }
            var presenter = root
            while let next = presenter.presentedViewController { presenter = next }
            guard !(presenter is UIActivityViewController) else { return }
            let share = UIActivityViewController(activityItems: [file], applicationActivities: nil)
            share.popoverPresentationController?.sourceView = view
            share.popoverPresentationController?.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 1, height: 1)
            presenter.present(share, animated: true)
        }
    }
}

private final class DoujuSchemeHandler: NSObject, WKURLSchemeHandler {
    private let apiStore = LocalAPIStore()
    private var probes: [ObjectIdentifier: Task<Void, Never>] = [:]

    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        guard let url = urlSchemeTask.request.url else {
            finish(urlSchemeTask, status: 400, body: Data("invalid URL".utf8), mime: "text/plain")
            return
        }

        if urlSchemeTask.request.httpMethod == "POST", url.path == "/api/v1/audio/extract" {
            handleSpeech(urlSchemeTask)
            return
        }
        if urlSchemeTask.request.httpMethod == "POST", url.path == "/api/v1/extract-description-from-image" {
            handleImageDescription(urlSchemeTask)
            return
        }
        let segments = url.path.split(separator: "/")
        if urlSchemeTask.request.httpMethod == "POST", segments.count == 5,
           segments[0] == "api", segments[1] == "v1", segments[2] == "episodes",
           segments[4] == "finalize", let episode = Int(segments[3]) {
            finalizeEpisode(episode, task: urlSchemeTask)
            return
        }
        if urlSchemeTask.request.httpMethod == "POST", url.path == "/api/v1/generation/story" {
            handleStory(urlSchemeTask)
            return
        }
        if urlSchemeTask.request.httpMethod == "POST",
           ["/api/v1/platform-tools", "/api/v1/ai-configs/test", "/api/v1/ai-configs/fetch-models"].contains(url.path) {
            let id = ObjectIdentifier(urlSchemeTask as AnyObject)
            let request = urlSchemeTask.request
            probes[id] = Task { @MainActor [weak self] in
                let result = await ModelProbe.discover(request)
                guard let self, self.probes.removeValue(forKey: id) != nil, !Task.isCancelled else { return }
                self.finish(urlSchemeTask, status: result.0, body: result.1, mime: "application/json")
            }
            return
        }
        // 分镜 NDJSON 流式接口：一次性生成后拆帧回传，前端 getReader() 可解析。
        if urlSchemeTask.request.httpMethod == "POST", StreamProxy.handles(url.path) {
            let streamStore = apiStore
            let id = ObjectIdentifier(urlSchemeTask as AnyObject)
            probes[id] = Task { @MainActor [weak self] in
                let result = await StreamProxy.generate(request: urlSchemeTask.request, store: streamStore)
                guard let self, self.probes.removeValue(forKey: id) != nil, !Task.isCancelled else { return }
                self.finish(urlSchemeTask, status: result.0, body: result.1, mime: "application/x-ndjson")
            }
            return
        }
        // 同步润色/万能分段：必须同步返回文本字段（前端直接读 polished_prompt）。
        if urlSchemeTask.request.httpMethod == "POST", PromptSyncProxy.handles(url.path) {
            let syncStore = apiStore
            let id = ObjectIdentifier(urlSchemeTask as AnyObject)
            probes[id] = Task { @MainActor [weak self] in
                let result = await PromptSyncProxy.handle(request: urlSchemeTask.request, store: syncStore)
                guard let self, self.probes.removeValue(forKey: id) != nil, !Task.isCancelled else { return }
                self.finish(urlSchemeTask, status: result.0, body: result.1, mime: "application/json")
            }
            return
        }
        // 妙笔画布的 OpenAI 兼容层：/v1/* 无 /api/ 前缀，需单独分派。
        if url.path.hasPrefix("/v1/") {
            if url.path == "/v1/models" && urlSchemeTask.request.httpMethod != "POST" {
                let result = apiStore.v1ModelsResponse()
                finish(urlSchemeTask, status: result.0, body: result.1, mime: "application/json")
                return
            }
            let id = ObjectIdentifier(urlSchemeTask as AnyObject)
            let v1Store = apiStore
            probes[id] = Task { @MainActor [weak self] in
                let result = await V1Proxy.handle(urlSchemeTask.request, store: v1Store)
                guard let self, self.probes.removeValue(forKey: id) != nil, !Task.isCancelled else { return }
                if let result {
                    self.finish(urlSchemeTask, status: result.0, body: result.1, mime: "application/json")
                } else {
                    let body = Data("{\"error\":{\"message\":\"接口不存在\",\"type\":\"invalid_request_error\",\"code\":\"not_found\"}}".utf8)
                    self.finish(urlSchemeTask, status: 404, body: body, mime: "application/json")
                }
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
               let data = try? Data(contentsOf: fileURL, options: .mappedIfSafe) {
                serveMedia(urlSchemeTask, data: data, mime: MediaFiles.mimeType(forExtension: fileURL.pathExtension))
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

    private func handleImageDescription(_ task: WKURLSchemeTask) {
        guard let input = try? LocalAPIStore.jsonBody(task.request),
              let reference = input["image_url"] as? String, !reference.isEmpty else {
            sendJSON(task, error: "请先选择参考图片", status: 400)
            return
        }
        guard let channel = apiStore.textChannel() else {
            sendJSON(task, error: "请先启用支持图片输入的文本模型", status: 400)
            return
        }
        let identifier = ObjectIdentifier(task as AnyObject)
        probes[identifier] = Task { @MainActor [weak self] in
            let result = await ModelProbe.describeImage(reference, input: input, channel: channel)
            guard let self, self.probes.removeValue(forKey: identifier) != nil, !Task.isCancelled else { return }
            switch result {
            case .success(let payload): self.sendJSON(task, data: payload)
            case .failure(let message): self.sendJSON(task, error: message, status: 502)
            }
        }
    }

    private func handleSpeech(_ task: WKURLSchemeTask) {
        guard let input = try? LocalAPIStore.jsonBody(task.request),
              let id = input["storyboard_id"] as? Int,
              let text = (input["text"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines),
              !text.isEmpty else {
            sendJSON(task, error: "请选择分镜并填写配音文本", status: 400)
            return
        }
        let boardURL = URL(string: "douju://app/api/v1/storyboards/" + String(id))!
        guard apiStore.handle(URLRequest(url: boardURL)).0 == 200 else {
            sendJSON(task, error: "分镜不存在", status: 404)
            return
        }
        guard let channel = apiStore.channel(service: "tts") ?? apiStore.channel(service: "audio") else {
            sendJSON(task, error: "请先在 AI 配置中启用语音模型", status: 400)
            return
        }
        let identifier = ObjectIdentifier(task as AnyObject)
        let field = input["tts_kind"] as? String == "narration" ? "narration_audio_local_path" : "audio_local_path"
        probes[identifier] = Task { @MainActor [weak self] in
            let result = await ModelProbe.generateSpeech(text, voice: input["voice"] as? String, channel: channel)
            guard let self, self.probes.removeValue(forKey: identifier) != nil, !Task.isCancelled else { return }
            switch result {
            case .success(let saved):
                guard let local = saved["local_path"] as? String else {
                    self.sendJSON(task, error: "音频保存失败", status: 500)
                    return
                }
                self.apiStore.updateRow(table: "storyboards", id: id, patch: [field: local])
                self.sendJSON(task, data: saved)
            case .failure(let message):
                self.sendJSON(task, error: message, status: 502)
            }
        }
    }

    private func finalizeEpisode(_ episode: Int, task: WKURLSchemeTask) {
        guard let options = try? LocalAPIStore.jsonBody(task.request),
              let inputs = apiStore.compositionInputs(episode) else {
            sendJSON(task, error: "请先为本集全部分镜生成视频", status: 400)
            return
        }
        let narration = options["burn_narration_subtitles"] as? Bool == true
        let dialogue = options["burn_dialogue_audio"] as? Bool == true
        let record = apiStore.createTask(resourceID: String(episode), kind: "episode_merge", message: "正在合成视频")
        guard let id = record["id"] as? String else { sendJSON(task, error: "任务创建失败", status: 500); return }
        sendJSON(task, data: ["task_id": id, "status": "processing"])
        Task { @MainActor [weak self] in
            guard let self else { return }
            let target = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".mp4")
            defer { try? FileManager.default.removeItem(at: target) }
            do {
                var files: [URL] = []
                for clip in inputs.clips {
                    guard let local = MediaFiles.fileURL(forRelativePath: clip) else { throw URLError(.fileDoesNotExist) }
                    files.append(local)
                }
                let watermark = String((options["watermark_text"] as? String ?? "")
                    .trimmingCharacters(in: .whitespacesAndNewlines).prefix(200))
                let voiceFiles = try inputs.voices.map { paths -> [URL] in
                    let selected = [(narration, paths[0]), (dialogue, paths[1])]
                    return try selected.compactMap { enabled, path in
                        guard enabled, !path.isEmpty else { return nil }
                        guard let file = MediaFiles.fileURL(forRelativePath: path) else { throw URLError(.fileDoesNotExist) }
                        return file
                    }
                }
                try await VideoComposer.compose(files, watermark: watermark,
                    captions: narration ? inputs.captions : [], voices: voiceFiles, output: target)
                guard let saved = MediaFiles.save(filename: "episode.mp4", data: try Data(contentsOf: target, options: .mappedIfSafe)),
                      let local = saved["local_path"] as? String, let url = saved["url"] as? String else {
                    throw URLError(.cannotCreateFile)
                }
                self.apiStore.updateRow(table: "episodes", id: episode, patch: ["video_url": local])
                self.apiStore.syncMedia(url, type: "video", project: inputs.project, name: "第 \(episode) 集成片", board: nil)
                self.apiStore.updateTask(id: id, patch: ["status": "completed", "progress": 100, "result": ["video_url": url]])
            } catch {
                self.apiStore.updateTask(id: id, patch: ["status": "failed", "error": "合成失败，请检查本机分镜视频及其规格"])
            }
        }
    }

    private func handleStory(_ task: WKURLSchemeTask) {
        guard let input = try? LocalAPIStore.jsonBody(task.request) else {
            sendJSON(task, error: "剧本请求格式无效", status: 400)
            return
        }
        let channel = apiStore.textChannel(model: input["model"] as? String)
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

    private func serveMedia(_ task: WKURLSchemeTask, data: Data, mime: String) {
        var headers = ["Accept-Ranges": "bytes", "Content-Length": String(data.count)]
        let head = task.request.httpMethod == "HEAD"
        guard let range = task.request.value(forHTTPHeaderField: "Range"),
              range.hasPrefix("bytes="), !range.contains(",") else {
            finish(task, status: 200, body: head ? Data() : data, mime: mime, headers: headers)
            return
        }
        let parts = range.dropFirst(6).split(separator: "-", omittingEmptySubsequences: false)
        var bounds: Range<Int>?
        if parts.count == 2, !data.isEmpty {
            if parts[0].isEmpty, let suffix = Int(parts[1]), suffix > 0 {
                bounds = (data.count - min(suffix, data.count))..<data.count
            } else if let start = Int(parts[0]), start >= 0, start < data.count,
                      let end = parts[1].isEmpty ? data.count - 1 : Int(parts[1]), end >= start {
                bounds = start..<(min(end, data.count - 1) + 1)
            }
        }
        guard let bounds else {
            headers["Content-Range"] = "bytes */" + String(data.count)
            headers["Content-Length"] = "0"
            finish(task, status: 416, body: Data(), mime: mime, headers: headers)
            return
        }
        headers["Content-Range"] = "bytes " + String(bounds.lowerBound) + "-" + String(bounds.upperBound - 1) + "/" + String(data.count)
        headers["Content-Length"] = String(bounds.count)
        finish(task, status: 206, body: head ? Data() : data.subdata(in: bounds), mime: mime, headers: headers)
    }

    private func finish(_ task: WKURLSchemeTask, status: Int, body: Data, mime: String, headers: [String: String] = [:]) {
        let response = HTTPURLResponse(
            url: task.request.url!,
            statusCode: status,
            httpVersion: "HTTP/1.1",
            headerFields: ["Content-Type": "\(mime); charset=utf-8", "Access-Control-Allow-Origin": "*"].merging(headers) { _, value in value }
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


