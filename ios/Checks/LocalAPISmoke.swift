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
    }

    struct CheckFailure: Error {
        let message: String
    }
}
