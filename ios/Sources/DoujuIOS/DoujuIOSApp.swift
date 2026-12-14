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

        if urlSchemeTask.request.httpMethod == "POST",
           ["/api/v1/ai-configs/test", "/api/v1/ai-configs/fetch-models", "/api/v1/generation/story"].contains(url.path) {
            let id = ObjectIdentifier(urlSchemeTask as AnyObject)
            let request = urlSchemeTask.request
            probes[id] = Task { @MainActor [weak self] in
                let result: (Int, Data)
                if url.path == "/api/v1/generation/story" {
                    result = await ModelProbe.generateStory(request, channel: self?.apiStore.textChannel())
                } else {
                    result = await ModelProbe.discover(request)
                }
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

