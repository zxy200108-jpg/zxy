import Foundation

/// 同步提示词接口（与安卓 StoryboardPromptApi.polishPrompt / universalPrompt 对齐）。
/// 安卓是同步返回 {polished_prompt} / {universal_segment_text}，前端直接读字段；
/// 之前 iOS 把这两条做成异步任务只回 task_id，前端拿不到字段，点了润色界面没有任何变化。
enum PromptSyncProxy {

    static func handles(_ path: String) -> Bool {
        path.hasSuffix("/polish-prompt") || path.hasSuffix("/universal-segment-prompt")
    }

    static func handle(request: URLRequest, store: LocalAPIStore) async -> (Int, Data) {
        guard let url = request.url else { return failure(400, "BAD_REQUEST", "请求地址无效") }
        let parts = url.path.split(separator: "/").map(String.init)
        // /api/v1/storyboards/:id/{polish-prompt|universal-segment-prompt}
        guard parts.count >= 5, parts[0] == "api", parts[1] == "v1", parts[2] == "storyboards",
              let sid = Int(parts[3]) else { return failure(404, "NOT_FOUND", "接口不存在") }
        let action = parts[4]

        let read = store.handle(URLRequest(url: URL(string: "douju://app/api/v1/storyboards/\(sid)")!))
        guard read.0 == 200,
              let board = ((try? JSONSerialization.jsonObject(with: read.1)) as? [String: Any])?["data"] as? [String: Any] else {
            return failure(404, "NOT_FOUND", "分镜不存在")
        }
        guard let channel = store.textChannel() else {
            return failure(501, "NO_CHANNEL", "尚未配置文本模型渠道")
        }
        let universalMode = (board["creation_mode"] as? String) == "universal"
        let episodeID = (board["episode_id"] as? Int) ?? 0
        let script = episodeID > 0 ? store.episodeScript(episodeID) : ""

        if action == "polish-prompt" {
            let draft: String
            if universalMode {
                draft = (board["universal_segment_text"] as? String) ?? ""
            } else {
                draft = (board["image_prompt"] as? String) ?? (board["polished_prompt"] as? String) ?? ""
            }
            let trimmed = draft.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmed.isEmpty else {
                return failure(400, "BAD_REQUEST", "请先生成/填写提示词后再润色")
            }
            let system = "你是专业影视分镜提示词润色师。对给定提示词做专业化润色：保持事实、人物、场景、时长、对白不变，"
                + "只提升画面描述的专业度与可生成性。直接输出润色后的完整提示词文本，不要解释、不要 JSON、不要 markdown。"
            let user = block(board) + "\n\nEPISODE_SCRIPT:\n" + (script.isEmpty ? "(本集剧本为空)" : script)
                + "\n\nCURRENT_DRAFT:\n" + trimmed
            do {
                let out = try await ModelProbe.completeText(system: system, user: user, channel: channel,
                                                            maxTokens: 8000, temperature: 0.5)
                guard out.count >= 10 else { return failure(502, "BAD_UPSTREAM", "AI 返回内容过短，请检查文本模型配置") }
                let patch: [String: Any] = universalMode
                    ? ["universal_segment_text": out, "polished_prompt": out]
                    : ["image_prompt": out, "polished_prompt": out]
                store.updateRow(table: "storyboards", id: sid, patch: patch)
                return success(["polished_prompt": out, "storyboard_id": sid])
            } catch {
                return failure(502, "UPSTREAM_FAILED", "润色失败，请检查模型配置或额度")
            }
        }

        // POST /storyboards/:id/universal-segment-prompt（同步返回 universal_segment_text）
        let system = "You write the main prompt for multi-reference video in Chinese. "
            + "Use the multi-beat block: line 1 style tags, line 2 M beats, line 3 required verbatim, "
            + "lines 4..3+M each beat with Tk seconds, camera motion, image slots, light and dialogue. "
            + "Sum of Tk equals total clip seconds; keep dialogue verbatim; use @图片N only for reference slots. "
            + "直接输出提示词正文，不要解释或 JSON 包裹。"
        let user = block(board) + "\n\nEPISODE_SCRIPT:\n" + (script.isEmpty ? "(本集剧本为空)" : script)
        do {
            let out = try await ModelProbe.completeText(system: system, user: user, channel: channel,
                                                        maxTokens: 8000, temperature: 0.28)
            guard out.count >= 20 else { return failure(502, "BAD_UPSTREAM", "AI 返回内容过短，请检查文本模型配置") }
            store.updateRow(table: "storyboards", id: sid, patch: ["universal_segment_text": out])
            return success(["universal_segment_text": out, "storyboard_id": sid])
        } catch {
            return failure(502, "UPSTREAM_FAILED", "生成失败，请检查模型配置或额度")
        }
    }

    private static func block(_ board: [String: Any]) -> String {
        let fields = ["storyboard_number", "title", "description", "action", "dialogue", "location", "time",
                      "shot_type", "angle", "movement", "duration", "image_prompt", "video_prompt",
                      "universal_segment_text", "narration", "creation_mode"]
        return "STORYBOARD FIELDS:\n" + fields.compactMap { key in
            guard let value = board[key], !(value is NSNull) else { return nil }
            return "\(key): \(value)"
        }.joined(separator: "\n")
    }

    private static func success(_ data: [String: Any]) -> (Int, Data) {
        let payload: [String: Any] = ["success": true, "data": data]
        return (200, (try? JSONSerialization.data(withJSONObject: payload)) ?? Data())
    }

    private static func failure(_ status: Int, _ code: String, _ message: String) -> (Int, Data) {
        let payload: [String: Any] = ["success": false, "error": ["code": code, "message": message]]
        return (status, (try? JSONSerialization.data(withJSONObject: payload)) ?? Data())
    }
}
