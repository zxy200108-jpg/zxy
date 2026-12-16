import XCTest
@testable import DoujuIOS

/// 云端每次构建自动跑的核心回归。用 SelfTestKit 在临时目录里执行，
/// 不依赖真机、不消耗模型额度、不碰用户数据。
final class LocalAPIStoreTests: XCTestCase {

    func testCoreDataNeverRegresses() {
        let results = SelfTestKit.run()
        let coreGroups = ["核心数据", "实体 CRUD", "团队库", "设置"]
        let failures = results.filter { coreGroups.contains($0.group) && $0.status == .fail }
        XCTAssertTrue(failures.isEmpty, "核心数据回归失败：\n" + failures.map { "\($0.name)：\($0.detail)" }.joined(separator: "\n"))
    }

    func testGenerationHistoryHasTypeField() {
        // 已修复：/generation-history 同时返回 type 与 kind，历史页类型列正确。
        let results = SelfTestKit.run()
        let item = results.first { $0.name == SelfTestKit.Result.typeFieldCheckName }
        XCTAssertEqual(item?.status, .pass, "生成记录缺 type 字段，类型列会显示错误")
    }

    func testGenerationHistoryRespectsFilter() {
        // 已修复：生成记录按 drama_id / type 筛选。
        let results = SelfTestKit.run()
        let item = results.first { $0.name == SelfTestKit.Result.filterCheckName }
        XCTAssertEqual(item?.status, .pass, "生成记录仍忽略筛选参数")
    }

    func testAndroidParityRoutesAreWired() {
        // 本轮补齐的安卓功能路由必须全部接入（不再返回 501）。
        let results = SelfTestKit.run()
        let parity = results.filter { $0.group == "安卓对齐" }
        let notWired = parity.filter { $0.status == .fail }
        XCTAssertFalse(parity.isEmpty, "没有探测到安卓对齐路由")
        XCTAssertTrue(notWired.isEmpty, "仍有以下路由未接入：\n" + notWired.map { $0.name }.joined(separator: "、"))
    }

    func testReportIsReadable() {
        let results = SelfTestKit.run()
        let report = SelfTestKit.report(results)
        XCTAssertTrue(report.contains("通过"), "报告缺少汇总")
        XCTAssertTrue(report.contains("安卓对齐"), "报告缺少安卓对齐清单")
        XCTAssertFalse(results.isEmpty, "自检没有产生任何结果")
    }
}
