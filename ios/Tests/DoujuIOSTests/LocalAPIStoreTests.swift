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

    func testParseJSONArrayHandlesWrappedAndPrefixedOutput() {
        // 模型常带 markdown 围栏、解释文字或包一层对象；宽松解析都应取出数组，
        // 否则提取任务会在解析阶段整批失败（前端却可能仍提示成功）。
        XCTAssertEqual(ModelProbe.parseJSONArray("```json\n[{\"name\":\"A\"}]\n```")?.count, 1)
        XCTAssertEqual(ModelProbe.parseJSONArray("好的，以下是提取结果：\n[{\"name\":\"A\"},{\"name\":\"B\"}]\n希望有帮助")?.count, 2)
        XCTAssertEqual(ModelProbe.parseJSONArray("{\"characters\":[{\"name\":\"A\"}]}")?.count, 1)
        XCTAssertEqual(ModelProbe.parseJSONArray("{\"name\":\"A\"}")?.count, 1)
        XCTAssertNil(ModelProbe.parseJSONArray("完全无法解析的文本"))
    }

    func testReportIsReadable() {
        let results = SelfTestKit.run()
        let report = SelfTestKit.report(results)
        XCTAssertTrue(report.contains("通过"), "报告缺少汇总")
        XCTAssertTrue(report.contains("安卓对齐"), "报告缺少安卓对齐清单")
        XCTAssertFalse(results.isEmpty, "自检没有产生任何结果")
    }
}
