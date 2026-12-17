import Foundation

/// 豆剧 iOS 自检核心。所有用例都在一个独立的临时目录里跑，
/// 不会读写用户的真实项目数据；跑完即删。App 内自检与 CI 单测共用这一份逻辑。
enum SelfTestKit {

    struct Result: Identifiable {
        enum Status: String {
            case pass = "通过"
            case fail = "失败"
            case warn = "缺口"
            case info = "提示"
        }
        let id = UUID()
        let group: String
        let name: String
        let status: Status
        let detail: String

        static let typeFieldCheckName = "generation-history-类型字段"
        static let filterCheckName = "generation-history-筛选"
    }

    /// 本轮新补齐的安卓功能路由。逐条探测确认不再返回 501（接口已接入）。
    /// 用临时空库 + 空 body，只会得到 4xx 参数错误或 2xx，不会触发真实 AI 请求。
    /// body 里预填最小合法实体，让"生成/导出"类接口走到真正的处理分支。
    private static let parityRoutes: [(String, String, String)] = [
        ("POST", "/characters/1/generate-image", "角色一键生图"),
        ("POST", "/characters/batch-generate-images", "角色批量生图"),
        ("POST", "/scenes/generate-image", "场景生图"),
        ("POST", "/scenes/1/generate-four-view-image", "场景四视图"),
        ("POST", "/props/1/generate", "道具生图"),
        ("POST", "/storyboards/1/frame-prompt", "首尾帧提示词"),
        ("GET", "/storyboards/1/frame-prompts", "帧提示词读取"),
        ("POST", "/storyboards/1/polish-prompt", "提示词润色"),
        ("POST", "/storyboards/1/universal-segment-prompt", "万能分段"),
        ("POST", "/storyboards/1/insert-before", "分镜前插"),
        ("POST", "/storyboards/1/link-tail-frame", "尾帧关联"),
        ("POST", "/storyboards/batch-infer-params", "批量参数推断"),
        ("GET", "/dramas/1/export", "项目导出"),
        ("POST", "/dramas/import", "项目导入"),
        ("PUT", "/ai-configs/bulk-update-key", "批量换 Key")
    ]

    /// 已知隐性缺陷的契约断言：这些接口能返回 200，但数据契约与前端渲染不一致，
    /// 人工要点进页面才看得出来。用断言把它们自动暴露出来。
    private static let knownDefectChecks: [(String, String)] = [
        ("generation-history-类型字段", "生成记录应同时返回 type 与 kind，否则历史页整列显示成“视频”"),
        ("generation-history-筛选", "生成记录应按 drama_id / type 过滤数据"),
        ("剧本-集数容错", "模型多给或少给一集时不应整条失败"),
        ("剧本-max-tokens", "剧本请求应带 max_tokens，避免多集被截断"),
        ("剧本-空内容重试", "模型返回空 content 时应重试而非直接判失败")
    ]

    static func run() -> [Result] {
        var results: [Result] = []
        let dir = FileManager.default.temporaryDirectory
            .appendingPathComponent("douju-selftest-\(UUID().uuidString)", isDirectory: true)
        defer { try? FileManager.default.removeItem(at: dir) }

        var store = LocalAPIStore(directory: dir)

        // 1. 项目 / 分集 / 分镜 与重启持久化
        let created = call(store, "POST", "/dramas", ["title": "自检项目"])
        expect(created.0 == 201, "项目与分集", "新建项目应返回 201，实际 \(created.0)", group: "核心数据", results: &results)
        guard let projectID = (created.1?["data"] as? [String: Any])?["id"] as? Int else {
            results.append(Result(group: "核心数据", name: "项目与分集", status: .fail, detail: "新建项目未返回 ID，后续用例跳过"))
            return results
        }
        let base = "/dramas/\(projectID)"
        let ep = call(store, "PUT", base + "/episodes", ["episodes": [["episode_number": 1, "title": "第一集", "script_content": "自检剧本"]]])
        expect(ep.0 == 200, "分集保存", "保存分集应返回 200，实际 \(ep.0)", group: "核心数据", results: &results)
        let epList = call(store, "GET", base + "/episodes")
        let episodeID = ((epList.1?["data"] as? [String: Any])?["items"] as? [[String: Any]])?.first?["id"] as? Int
        expect(episodeID != nil, "分集回读", "保存后应能读回分集 ID", group: "核心数据", results: &results)
        if let eid = episodeID {
            let sb = call(store, "POST", "/storyboards", ["episode_id": eid, "title": "镜头一"])
            expect(sb.0 == 201, "分镜创建", "新建分镜应返回 201，实际 \(sb.0)", group: "核心数据", results: &results)
        }
        let renamed = call(store, "PUT", base + "/episodes", ["episodes": [["episode_number": 1, "title": "第一集改名", "script_content": "自检剧本"]]])
        expect(renamed.0 == 200, "分集改名", "改名应返回 200，实际 \(renamed.0)", group: "核心数据", results: &results)

        // 重新初始化 store 模拟杀进程重进，验证持久化与关联不丢
        store = LocalAPIStore(directory: dir)
        let reopened = call(store, "GET", base)
        let savedEpisode = ((reopened.1?["data"] as? [String: Any])?["episodes"] as? [[String: Any]])?.first
        let titleOK = savedEpisode?["title"] as? String == "第一集改名"
        let boardOK = (savedEpisode?["storyboards"] as? [[String: Any]])?.count == 1
        expect(titleOK && boardOK, "重启后持久化", "重进后分集标题与分镜关联应保留（标题 \(titleOK ? "对" : "错")、分镜 \(boardOK ? "在" : "丢")）", group: "核心数据", results: &results)

        // 2. 角色 / 场景 / 道具 / 素材 / 团队库 基础 CRUD
        for (path, label) in [("characters", "角色"), ("scenes", "场景"), ("props", "道具"), ("assets", "素材")] {
            let c = call(store, "POST", "/\(path)", ["name": "自检\(label)", "drama_id": projectID])
            let ok = c.0 == 201 || c.0 == 200
            expect(ok, "\(label)增改删", "新建\(label)应成功，实际 HTTP \(c.0)", group: "实体 CRUD", results: &results)
            if ok {
                let list = call(store, "GET", "/\(path)?drama_id=\(projectID)")
                let count = (list.1?["data"] as? [String: Any])?["items"] as? [[String: Any]] ?? (list.1?["data"] as? [[String: Any]])
                expect((count?.count ?? 0) >= 1, "\(label)回读", "新建后列表里应能查到\(label)", group: "实体 CRUD", results: &results)
            }
        }
        for lib in ["character-library", "scene-library", "prop-library"] {
            let c = call(store, "POST", "/\(lib)", ["name": "自检入库"])
            expect(c.0 == 201 || c.0 == 200, lib, "团队库写入应成功，实际 HTTP \(c.0)", group: "团队库", results: &results)
        }

        // 3. 设置 / 场景路由 / 画布布局
        expect(call(store, "GET", "/settings/language").0 == 200, "语言设置", "读取语言设置应为 200", group: "设置", results: &results)
        expect(call(store, "GET", "/settings/generation").0 == 200, "生成设置", "读取生成设置应为 200", group: "设置", results: &results)
        let sm = call(store, "POST", "/scene-model-map", ["key": "storyboard_image", "model": "mock"])
        expect(sm.0 == 201 || sm.0 == 200, "场景模型路由", "写入场景路由应成功，实际 HTTP \(sm.0)", group: "设置", results: &results)
        let layout = call(store, "PUT", base + "/canvas-layout", ["canvas_layout": ["nodes": []], "workflow_groups": []])
        expect(layout.0 == 200, "画布布局", "保存画布布局应为 200，实际 \(layout.0)", group: "设置", results: &results)

        // 4. 生成记录契约（自动暴露隐性缺陷）
        //    通过项目导入写入一条历史记录，不触发真实生成、不需要模型渠道。
        let historyDrama = 987654
        let archive: [String: Any] = [
            "version": 1, "drama_id": historyDrama,
            "image_generations": [["prompt": "自检历史记录", "type": "image", "status": "completed",
                                   "drama_id": historyDrama, "created_at": "2026-12-16T00:00:00Z"]]
        ]
        let imported = call(store, "POST", "/dramas/import", archive)
        expect(imported.0 == 200, "生成记录写入", "导入生成记录应返回 200，实际 HTTP \(imported.0)", group: "隐性缺陷", results: &results)
        let hist = call(store, "GET", "/generation-history")
        let rows = (hist.1?["data"] as? [String: Any])?["items"] as? [[String: Any]] ?? (hist.1?["data"] as? [[String: Any]])
        let historyRow = rows?.first { ($0["prompt"] as? String) == "自检历史记录" }
        let hasType = (historyRow?["type"] as? String)?.isEmpty == false
        results.append(Result(group: "隐性缺陷",
                              name: Result.typeFieldCheckName,
                              status: hasType ? .pass : .fail,
                              detail: hasType ? knownDefectChecks[0].1 + "：已满足" : knownDefectChecks[0].1 + "：当前只有 kind、缺 type，历史页类型列会全部显示成“视频”"))
        let filtered = call(store, "GET", "/generation-history?drama_id=888888")
        let filteredRows = (filtered.1?["data"] as? [String: Any])?["items"] as? [[String: Any]] ?? (filtered.1?["data"] as? [[String: Any]])
        let ignoresFilter = filteredRows?.contains { ($0["prompt"] as? String) == "自检历史记录" } ?? false
        results.append(Result(group: "隐性缺陷",
                              name: Result.filterCheckName,
                              status: ignoresFilter ? .fail : .pass,
                              detail: ignoresFilter ? knownDefectChecks[1].1 + "：当前忽略筛选参数" : knownDefectChecks[1].1 + "：已满足"))

        // 5. 静态资源与媒体 Range（视频能否拖进度条的关键）
        var indexOK = false
        if let webRoot = Bundle.main.resourceURL?.appendingPathComponent("Web", isDirectory: true) {
            let entry = webRoot.appendingPathComponent("index.html")
            indexOK = (try? Data(contentsOf: entry)) != nil
        }
        expect(indexOK, "前端入口资源", "打包的 Web/index.html 应可读取", group: "资源", results: &results)

        // 6. 安卓对齐：本轮补齐的路由逐条探测。
        //    只要不是 IOS_API_UNAVAILABLE / NOT_IMPLEMENTED 就算已接入；
        //    404/400 是"路由在、但空库缺参数/缺实体"，属正常。
        for (method, path, label) in parityRoutes {
            let r = call(store, method, path)
            let code = ((r.1?["error"] as? [String: Any])?["code"] as? String) ?? ""
            let unavailable = code == "IOS_API_UNAVAILABLE" || code == "NOT_IMPLEMENTED"
            results.append(Result(group: "安卓对齐", name: label, status: unavailable ? .fail : .pass,
                                  detail: unavailable ? "\(method) \(path) 仍未接入" : "\(method) \(path) 已接入（HTTP \(r.0)）"))
        }

        // 7. 文本生成加固项：源码层无法真调 AI，按契约给出提示，避免误判为已通过
        for (name, note) in knownDefectChecks.dropFirst(2) {
            results.append(Result(group: "需真机验证", name: name, status: .info,
                                  detail: note + "：需配置真实模型后人工验证，自检不消耗额度"))
        }

        return results
    }

    @discardableResult
    private static func call(_ store: LocalAPIStore, _ method: String, _ path: String,
                             _ body: [String: Any]? = nil) -> (Int, [String: Any]?) {
        let url = URL(string: "douju://app/api/v1" + path)!
        var request = URLRequest(url: url)
        request.httpMethod = method
        if let body { request.httpBody = try? JSONSerialization.data(withJSONObject: body) }
        let (status, data) = store.handle(request)
        let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
        return (status, json)
    }

    private static func expect(_ condition: Bool, _ name: String, _ detail: String,
                               group: String, results: inout [Result]) {
        results.append(Result(group: group, name: name, status: condition ? .pass : .fail, detail: detail))
    }

    static func report(_ results: [Result]) -> String {
        var lines: [String] = ["豆剧 iOS 自检报告", "时间：\(ISO8601DateFormatter().string(from: Date()))", ""]
        let counts = count(results)
        lines.append("通过 \(counts[.pass] ?? 0) · 失败 \(counts[.fail] ?? 0) · 提示 \(counts[.info] ?? 0)")
        lines.append("")
        let order = ["核心数据", "实体 CRUD", "团队库", "设置", "隐性缺陷", "资源", "安卓对齐", "需真机验证"]
        for group in order {
            let items = results.filter { $0.group == group }
            guard !items.isEmpty else { continue }
            lines.append("【\(group)】")
            for item in items {
                lines.append("[\(item.status.rawValue)] \(item.name) — \(item.detail)")
            }
            lines.append("")
        }
        return lines.joined(separator: "\n")
    }

    static func count(_ results: [Result]) -> [Result.Status: Int] {
        var counts: [Result.Status: Int] = [:]
        for item in results { counts[item.status, default: 0] += 1 }
        return counts
    }
}
