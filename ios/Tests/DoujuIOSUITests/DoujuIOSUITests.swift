import XCTest

/// 云端模拟器上的 UI 冒烟：只断言 App 外壳与自检入口，不依赖任何 AI 额度或真实数据。
/// 这些用例能在每次构建时自动发现"启动白屏 / WebView 没加载 / 自检打不开"这类问题。
final class DoujuIOSUITests: XCTestCase {

    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    func testAppLaunchesAndWebViewAppears() {
        let app = XCUIApplication()
        app.launch()

        let webView = app.webViews["douju.webview"]
        XCTAssertTrue(webView.waitForExistence(timeout: 15), "首页 WebView 未加载")
    }

    func testVideoExportButtonExists() {
        let app = XCUIApplication()
        app.launch()

        let button = app.buttons["视频合成（长按进入自检）"]
        XCTAssertTrue(button.waitForExistence(timeout: 10), "顶部视频合成按钮缺失")
    }

    func testSelfTestRunsOnDevice() {
        let app = XCUIApplication()
        app.launch()

        let button = app.buttons["视频合成（长按进入自检）"]
        guard button.waitForExistence(timeout: 10) else {
            XCTFail("找不到自检入口按钮")
            return
        }
        // 长按 2 秒进入隐藏自检
        button.press(forDuration: 2.5)

        let start = app.buttons["开始自检"]
        XCTAssertTrue(start.waitForExistence(timeout: 5), "自检介绍页未出现")
        start.tap()

        let report = app.buttons["复制完整报告"]
        XCTAssertTrue(report.waitForExistence(timeout: 20), "自检未完成或未出报告")
    }
}
