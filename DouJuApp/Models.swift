import Foundation

struct Shot: Codable, Identifiable, Equatable {
    var id = UUID()
    var title: String = "镜头"
    var prompt: String = ""
    var dialogue: String = ""
    var duration: Int = 6
    var videoURL: String = ""
}

struct Project: Codable, Identifiable, Equatable {
    var id = UUID()
    var name: String
    var story: String = ""
    var script: String = ""
    var reviewResult: String = ""
    var shots: [Shot] = []
    var updatedAt = Date()
}

@MainActor
final class AppStore: ObservableObject {
    @Published var projects: [Project] = [] { didSet { save() } }
    @Published var currentID: UUID?

    private var fileURL: URL {
        FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("projects.json")
    }

    init() {
        if let data = try? Data(contentsOf: fileURL),
           let decoded = try? JSONDecoder().decode([Project].self, from: data) {
            projects = decoded
        }
        if projects.isEmpty {
            projects = [Project(name: "我的第一部短剧",
                                story: "在这里写故事，或直接去剧本页粘贴现成剧本。",
                                script: "")]
        }
        currentID = projects.first?.id
    }

    var currentIndex: Int? { projects.firstIndex { $0.id == currentID } }

    func addProject() {
        let p = Project(name: "新项目 \(projects.count + 1)")
        projects.insert(p, at: 0)
        currentID = p.id
    }

    func deleteProject(_ p: Project) {
        projects.removeAll { $0.id == p.id }
        if currentID == p.id { currentID = projects.first?.id }
    }

    private func save() {
        if let data = try? JSONEncoder().encode(projects) {
            try? data.write(to: fileURL, options: .atomic)
        }
    }
}
