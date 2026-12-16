import Foundation

/// 三条分镜 NDJSON 流式接口的 iOS 等价实现。
/// WKWebView 自定义 scheme 无法真正边生成边推，因此先完整生成，
/// 再拆成 meta + delta + done 帧一次性写入；前端 fetch + getReader() 能正确解析。
enum StreamProxy {

    struct StreamFailure: Error { let message: String }

    /// 返回 nil 表示这条路径不是流式接口。
    static func handles(_ path: String) -> Bool {
        path.hasSuffix("/universal-segment-prompt-stream") ||
        path.hasSuffix("/universal-segment-polish-stream") ||
        path.hasSuffix("/classic-video-prompt-polish-stream")
    }

    /// 生成 NDJSON 数据（含结尾换行），供 WKURLSchemeTask 回传。
    static func generate(request: URLRequest, store: LocalAPIStore) async -> (Int, Data) {
        let url = request.url!
        let parts = url.path.split(separator: "/").map(String.init)
        guard let sid = parts.first(where: { Int($0) != nil }).flatMap({ Int($0) }) else {
            return errorResult("分镜 ID 无效")
        }
        let body = (try? LocalAPIStore.jsonBody(request)) ?? [:]

        // 读取分镜：通过本地 API（store.handle 接受 /api/ 前缀）
        let boardURL = URL(string: "douju://app/api/v1/storyboards/\(sid)")!
        let boardResult = store.handle(URLRequest(url: boardURL))
        guard boardResult.0 == 200,
              let board = ((try? JSONSerialization.jsonObject(with: boardResult.1)) as? [String: Any])?["data"] as? [String: Any] else {
            return errorResult("分镜不存在")
        }
        guard let ch = store.textChannel() else { return errorResult("请先启用文本模型渠道") }

        let kind: String
        let system: String
        var user = ""
        var column = "video_prompt"
        var minLength = 12

        if url.path.hasSuffix("universal-segment-prompt-stream") {
            kind = "universal"
            system = "You write the main prompt for multi-reference video in Chinese. Use the multi-beat block: line 1 style tags, line 2 M beats, line 3 required verbatim, lines 4..3+M each beat with Tk seconds, camera motion, image slots, light and dialogue. Sum of Tk equals total clip seconds; keep dialogue verbatim. 直接输出提示词正文。"
            user = storyboardBlock(board)
            column = "universal_segment_text"
            minLength = 20
        } else if url.path.hasSuffix("universal-segment-polish-stream") {
            kind = "universal-polish"
            let draft = (body["draft_universal_segment_text"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            guard !draft.isEmpty, draft != "null" else { return errorResult("请先填写或生成全能片段描述后再润色") }
            system = "Polish mode: preserve facts and total seconds; rephrase Chinese substantially; output the polished prompt only."
            user = storyboardBlock(board) + "\n\nCURRENT_OMNI_DRAFT:\n" + draft
            column = "universal_segment_text"
            minLength = 20
        } else {
            kind = "classic-polish"
            if (board["creation_mode"] as? String) == "universal" { return errorResult("当前为全能模式，请使用「润色全能提示词」") }
            var draft = (body["draft_video_prompt"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            if draft == "null" { draft = "" }
            if draft.isEmpty { draft = (board["video_prompt"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines) }
            guard draft.count >= 4 else { return errorResult("请先填写分镜的动作/对白/场景等字段，或手写视频提示词后再润色") }
            system = "你是专业短剧分镜视频提示词润色师。保留事实、对白含义与时长，输出专业提示词正文，不要解释。"
            user = storyboardBlock(board) + "\n\nCURRENT_VIDEO_DRAFT:\n" + draft
            column = "video_prompt"
            minLength = 12
        }

        do {
            let text = try await ModelProbe.completeText(system: system, user: user, channel: ch,
                                                          maxTokens: 8192, temperature: kind.contains("polish") ? 0.52 : 0.28)
            guard text.count >= minLength else { return errorResult("AI 返回内容过短，请检查文本模型配置") }
            // 写回分镜字段
            var patch = URLRequest(url: URL(string: "douju://app/api/v1/storyboards/\(sid)")!)
            patch.httpMethod = "PUT"
            patch.httpBody = try? JSONSerialization.data(withJSONObject: [column: text])
            _ = store.handle(patch)

            // 拆成 NDJSON 帧：meta → 分段 delta → done
            var lines: [String] = []
            lines.append(frame(["type": "meta", "message": "已生成提示词"]))
            let chunks = splitText(text, size: 80)
            for chunk in chunks { lines.append(frame(["type": "delta", "text": chunk])) }
            lines.append(frame(["type": "done", column: text]))
            let data = (lines.joined(separator: "\n") + "\n").data(using: .utf8) ?? Data()
            return (200, data)
        } catch {
            return errorResult("提示词生成失败，请检查模型配置或额度")
        }
    }

    private static func storyboardBlock(_ board: [String: Any]) -> String {
        let fields = ["title", "description", "action", "dialogue", "location", "time",
                      "shot_type", "angle", "movement", "duration", "image_prompt", "narration"]
        return fields.compactMap { key in
            guard let v = board[key] else { return nil }
            return "\(key): \(v)"
        }.joined(separator: "\n")
    }

    private static func splitText(_ text: String, size: Int) -> [String] {
        var result: [String] = []
        var current = ""
        for ch in text {
            current.append(ch)
            if current.count >= size { result.append(current); current = "" }
        }
        if !current.isEmpty { result.append(current) }
        return result
    }

    private static func frame(_ object: [String: Any]) -> String {
        (try? String(decoding: JSONSerialization.data(withJSONObject: object), as: UTF8.self)) ?? "{}"
    }

    private static func errorResult(_ message: String) -> (Int, Data) {
        let obj = ["type": "error", "message": message]
        return (400, frame(obj).data(using: .utf8) ?? Data())
    }
}
