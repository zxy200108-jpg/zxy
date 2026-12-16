import Foundation

@main
struct LocalAPISmoke {
    static func main() throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        var store = LocalAPIStore(directory: directory)

        func request(_ method: String, _ path: String, _ payload: [String: Any]? = nil,
                     expected: Int = 200) throws -> Any {
            var request = URLRequest(url: URL(string: "douju://app/api/v1" + path)!)
            request.httpMethod = method
            if let payload { request.httpBody = try JSONSerialization.data(withJSONObject: payload) }
            let (status, data) = store.handle(request)
            let envelope = try JSONSerialization.jsonObject(with: data) as? [String: Any]
            guard status == expected, let result = envelope?["data"] else {
                throw CheckFailure(message: "\(method) \(path): HTTP \(status), \(String(decoding: data, as: UTF8.self))")
            }
            return result
        }

        let project = try request("POST", "/dramas", ["title": "样片项目"], expected: 201) as? [String: Any]
        guard let projectID = project?["id"] as? Int else { throw CheckFailure(message: "项目未返回 ID") }
        let path = "/dramas/\(projectID)"
        _ = try request("PUT", path + "/episodes", ["episodes": [["episode_number": 1, "title": "第一集"]]])
        let page = try request("GET", path + "/episodes") as? [String: Any]
        guard let episodeID = (page?["items"] as? [[String: Any]])?.first?["id"] as? Int else {
            throw CheckFailure(message: "分集未保存")
        }
        _ = try request("POST", "/storyboards", ["episode_id": episodeID, "title": "镜头一"], expected: 201)
        _ = try request("PUT", path + "/episodes", ["episodes": [["episode_number": 1, "title": "第一集修改后"]]])
        store = LocalAPIStore(directory: directory)
        let saved = try request("GET", path) as? [String: Any]
        let episode = (saved?["episodes"] as? [[String: Any]])?.first
        guard episode?["id"] as? Int == episodeID,
              episode?["title"] as? String == "第一集修改后",
              (episode?["storyboards"] as? [[String: Any]])?.count == 1 else {
            throw CheckFailure(message: "重启后分集或分镜关联丢失")
        }
        print("项目、分集、分镜及重启后持久化检查通过")

        // Canvas layout is stored with the project so every entry point sees the same graph.
        let layout = ["nodes": [["id": "board-1", "position": ["x": 240, "y": 160]]]] as [String: Any]
        let groups = [["id": "group-1", "title": "第一幕"]]
        _ = try request("PUT", path + "/canvas-layout", ["canvas_layout": layout, "workflow_groups": groups])
        let canvasProject = try request("GET", path) as? [String: Any]
        let metadata = canvasProject?["metadata"] as? [String: Any]
        guard metadata?["canvas_layout"] != nil,
              (metadata?["workflow_groups"] as? [[String: Any]])?.count == 1 else {
            throw CheckFailure(message: "画布布局没有保存在项目中")
        }

        // The same generated media URL must appear once in the shared material library.
        let media = ["name": "共享图片", "type": "image", "url": "/static/uploads/shared.png", "drama_id": projectID] as [String: Any]
        _ = try request("POST", "/assets", media, expected: 201)
        _ = try request("POST", "/assets/collect", ["items": [media]])
        let library = try request("GET", "/assets?drama_id=\(projectID)&page_size=100") as? [String: Any]
        let libraryItems = library?["items"] as? [[String: Any]] ?? []
        guard libraryItems.filter({ $0["url"] as? String == media["url"] as? String }).count == 1 else {
            throw CheckFailure(message: "生成媒体重复加入共享素材库")
        }
        print("画布布局、项目关联素材同步检查通过")

        // 本轮补入的接口：团队库、场景模型路由、生成记录、素材与任务。
        _ = try request("GET", "/character-library")
        _ = try request("POST", "/character-library", ["name": "团队角色"], expected: 201)
        _ = try request("GET", "/scene-library")
        _ = try request("POST", "/scene-model-map", ["key": "storyboard_image", "model": "mock"], expected: 201)
        _ = try request("GET", "/scene-model-map/storyboard_image")
        _ = try request("GET", "/images")
        _ = try request("GET", "/videos")
        _ = try request("GET", "/generation-history")
        _ = try request("GET", "/video-merges")
        _ = try request("GET", "/dramas/examples")
        _ = try request("POST", "/assets", ["name": "素材", "type": "image", "url": "/static/uploads/a.png"], expected: 201)
        _ = try request("GET", "/assets")

        let record = store.createTask(resourceID: "1", kind: "story", message: "自检任务")
        guard let recordID = record["id"] as? String else { throw CheckFailure(message: "任务未创建") }
        let running = try request("GET", "/tasks/" + recordID) as? [String: Any]
        guard running?["status"] as? String == "processing" else {
            throw CheckFailure(message: "任务状态未写入")
        }
        store = LocalAPIStore(directory: directory)
        let orphaned = try request("GET", "/tasks/" + recordID) as? [String: Any]
        guard orphaned?["status"] as? String == "failed" else {
            throw CheckFailure(message: "重启后未清理中断任务")
        }
        print("库表、场景路由、生成记录、素材与任务中断恢复检查通过")
    }

    struct CheckFailure: Error {
        let message: String
    }
}
