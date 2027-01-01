// 回声 — macOS 原生壳（WKWebView）
// 用法：EchoNative [index.html 路径]；不传则找 app 包内 Resources/index.html
// 数据（IndexedDB / localStorage）存 WKWebsiteDataStore.default，持久化在本机。
import Cocoa
import WebKit

final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate {
    var window: NSWindow!
    var webView: WKWebView!

    func applicationDidFinishLaunching(_ notification: Notification) {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = WKWebsiteDataStore.default()
        // 允许 file 页面使用 IndexedDB / localStorage 并持久化
        config.preferences.setValue(true, forKey: "allowFileAccessFromFileURLs")
        if #available(macOS 11.0, *) {
            config.defaultWebpagePreferences.allowsContentJavaScript = true
        }

        webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = self
        webView.allowsBackForwardNavigationGestures = false

        window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 1280, height: 820),
            styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
            backing: .buffered, defer: false)
        window.title = "回声"
        window.minSize = NSSize(width: 900, height: 600)
        window.center()
        window.contentView = webView
        window.setFrameAutosaveName("HuishengMainWindow")
        window.makeKeyAndOrderFront(nil)

        // HTML 路径（热更新结构）：命令行参数 > 热更新目录 > app 包 Resources
        // 以后改界面/功能只替换 ~/Library/Application Support/回声/index.html，
        // 不用重新编译；只有改原生壳（窗口/菜单/系统能力）才需要重编。
        let args = CommandLine.arguments
        var htmlURL: URL? = nil
        let hotDir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first?
            .appendingPathComponent("回声", isDirectory: true)
        if let hotDir = hotDir {
            try? FileManager.default.createDirectory(at: hotDir, withIntermediateDirectories: true)
        }
        let hotHTML = hotDir?.appendingPathComponent("index.html")
        if args.count > 1 {
            htmlURL = URL(fileURLWithPath: args[1])
        } else if let hotHTML = hotHTML, FileManager.default.fileExists(atPath: hotHTML.path) {
            htmlURL = hotHTML
        } else if let res = Bundle.main.resourceURL {
            htmlURL = res.appendingPathComponent("index.html")
        }
        if let url = htmlURL, FileManager.default.fileExists(atPath: url.path) {
            webView.loadFileURL(url, allowingReadAccessTo: url.deletingLastPathComponent())
        } else {
            webView.loadHTMLString("<h2 style='font-family:sans-serif'>回声：找不到 index.html</h2>", baseURL: nil)
        }

        NSApp.activate(ignoringOtherApps: true)
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    // 外部链接（http/https）交给系统浏览器，不在壳里跳走
    func webView(_ webView: WKWebView,
                 decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if let url = navigationAction.request.url,
           let scheme = url.scheme, scheme == "http" || scheme == "https",
           navigationAction.navigationType == .linkActivated {
            NSWorkspace.shared.open(url)
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)

// 基础菜单（退出/编辑），保证 Cmd+Q、Cmd+C/V 可用
let mainMenu = NSMenu()
let appMenuItem = NSMenuItem()
mainMenu.addItem(appMenuItem)
let appMenu = NSMenu(title: "回声")
appMenu.addItem(withTitle: "退出回声", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
appMenuItem.submenu = appMenu
let editMenuItem = NSMenuItem()
mainMenu.addItem(editMenuItem)
let editMenu = NSMenu(title: "编辑")
editMenu.addItem(withTitle: "剪切", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
editMenu.addItem(withTitle: "复制", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
editMenu.addItem(withTitle: "粘贴", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
editMenu.addItem(withTitle: "全选", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
editMenuItem.submenu = editMenu
app.mainMenu = mainMenu

app.run()
