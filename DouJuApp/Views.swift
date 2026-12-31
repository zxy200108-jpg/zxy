import SwiftUI
import AVKit

enum Tab: String, CaseIterable {
    case projects = "项目", script = "剧本", review = "审核官",
         storyboard = "分镜", generate = "生成", film = "成片", settings = "设置"
    var icon: String {
        switch self {
        case .projects: return "folder"
        case .script: return "doc.text"
        case .review: return "checkmark.shield"
        case .storyboard: return "rectangle.stack"
        case .generate: return "wand.and.stars"
        case .film: return "play.rectangle"
        case .settings: return "gearshape"
        }
    }
}

struct ContentView: View {
    @EnvironmentObject var store: AppStore
    @State private var tab: Tab = .projects

    var body: some View {
        VStack(spacing: 0) {
            Group {
                switch tab {
                case .projects: ProjectsView()
                case .script: ScriptView()
                case .review: ReviewView()
                case .storyboard: StoryboardView()
                case .generate: GenerateView()
                case .film: FilmView()
                case .settings: SettingsView()
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)

            Divider()
            HStack(spacing: 0) {
                ForEach(Tab.allCases, id: \.self) { t in
                    Button {
                        tab = t
                    } label: {
                        VStack(spacing: 2) {
                            Image(systemName: t.icon).font(.system(size: 18))
                            Text(t.rawValue).font(.system(size: 10))
                        }
                        .foregroundColor(tab == t ? .accentColor : .secondary)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 6)
                    }
                }
            }
            .background(Color(.systemBackground))
        }
    }
}

// MARK: 项目
struct ProjectsView: View {
    @EnvironmentObject var store: AppStore
    var body: some View {
        NavigationStack {
            List {
                ForEach(store.projects) { p in
                    Button {
                        store.currentID = p.id
                    } label: {
                        HStack {
                            VStack(alignment: .leading, spacing: 4) {
                                Text(p.name).foregroundColor(.primary)
                                Text("\(p.shots.count) 个镜头 · 剧本 \(p.script.count) 字")
                                    .font(.caption).foregroundColor(.secondary)
                            }
                            Spacer()
                            if store.currentID == p.id {
                                Image(systemName: "checkmark.circle.fill")
                                    .foregroundColor(.accentColor)
                            }
                        }
                    }
                }
                .onDelete { idx in
                    idx.map { store.projects[$0] }.forEach(store.deleteProject)
                }
            }
            .navigationTitle("项目")
            .toolbar {
                Button { store.addProject() } label: { Image(systemName: "plus") }
            }
            .overlay {
                if store.projects.isEmpty {
                    Text("点右上角 + 新建项目").foregroundColor(.secondary)
                }
            }
        }
    }
}

// MARK: 剧本
struct ScriptView: View {
    @EnvironmentObject var store: AppStore
    var body: some View {
        NavigationStack {
            Group {
                if let i = store.currentIndex {
                    Form {
                        Section("项目名") {
                            TextField("项目名", text: $store.projects[i].name)
                        }
                        Section("故事（可跳过）") {
                            TextEditor(text: $store.projects[i].story)
                                .frame(minHeight: 90)
                        }
                        Section("剧本（粘贴进来不会自动审核，去审核官页点「审核」）") {
                            TextEditor(text: $store.projects[i].script)
                                .frame(minHeight: 260)
                        }
                    }
                } else {
                    Text("先去项目页选一个项目").foregroundColor(.secondary)
                }
            }
            .navigationTitle("剧本")
        }
    }
}

// MARK: 审核官
struct ReviewView: View {
    @EnvironmentObject var store: AppStore
    @State private var busy = ""
    @State private var rewriteDraft = ""
    @State private var error = ""

    var body: some View {
        NavigationStack {
            Group {
                if let i = store.currentIndex {
                    ScrollView {
                        VStack(alignment: .leading, spacing: 14) {
                            Text("剧本 \(store.projects[i].script.count) 字。粘贴不自动审，点下面「审核」才审；审核只挑刺不代改。")
                                .font(.footnote).foregroundColor(.secondary)

                            HStack(spacing: 12) {
                                Button {
                                    runReview(i)
                                } label: {
                                    Label("审核", systemImage: "checkmark.shield")
                                        .frame(maxWidth: .infinity)
                                }
                                .buttonStyle(.borderedProminent)
                                .disabled(!busy.isEmpty || store.projects[i].script.isEmpty)

                                Button {
                                    runRewrite(i)
                                } label: {
                                    Label("代改", systemImage: "pencil.and.scribble")
                                        .frame(maxWidth: .infinity)
                                }
                                .buttonStyle(.bordered)
                                .disabled(!busy.isEmpty || store.projects[i].script.isEmpty)
                            }

                            if !busy.isEmpty {
                                HStack { ProgressView(); Text(busy).font(.footnote) }
                            }
                            if !error.isEmpty {
                                Text(error).font(.footnote).foregroundColor(.red)
                            }

                            if !store.projects[i].reviewResult.isEmpty {
                                Text("审核意见").font(.headline)
                                Text(store.projects[i].reviewResult)
                                    .font(.callout)
                                    .textSelection(.enabled)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .padding(10)
                                    .background(Color(.secondarySystemBackground))
                                    .cornerRadius(10)
                            }

                            if !rewriteDraft.isEmpty {
                                Text("代改稿（不会自动覆盖原稿）").font(.headline)
                                Text(rewriteDraft)
                                    .font(.callout)
                                    .textSelection(.enabled)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .padding(10)
                                    .background(Color(.secondarySystemBackground))
                                    .cornerRadius(10)
                                Button("用代改稿替换剧本") {
                                    store.projects[i].script = rewriteDraft
                                    rewriteDraft = ""
                                }
                                .buttonStyle(.bordered)
                            }
                        }
                        .padding()
                    }
                } else {
                    Text("先去项目页选一个项目").foregroundColor(.secondary)
                }
            }
            .navigationTitle("AI 审核官")
        }
    }

    private func runReview(_ i: Int) {
        busy = "审核中…"; error = ""
        let script = store.projects[i].script
        Task {
            do {
                let r = try await APIClient.chat(system: Prompts.reviewer, user: script)
                if store.projects.indices.contains(i) { store.projects[i].reviewResult = r }
            } catch let e { error = e.localizedDescription }
            busy = ""
        }
    }

    private func runRewrite(_ i: Int) {
        busy = "代改中…"; error = ""
        let p = store.projects[i]
        let user = "剧本：\n\(p.script)\n\n审核意见：\n\(p.reviewResult.isEmpty ? "（无）" : p.reviewResult)"
        Task {
            do { rewriteDraft = try await APIClient.chat(system: Prompts.rewriter, user: user) }
            catch let e { error = e.localizedDescription }
            busy = ""
        }
    }
}

// MARK: 分镜
struct StoryboardView: View {
    @EnvironmentObject var store: AppStore
    var body: some View {
        NavigationStack {
            Group {
                if let i = store.currentIndex {
                    List {
                        ForEach($store.projects[i].shots) { $shot in
                            VStack(alignment: .leading, spacing: 8) {
                                TextField("镜头名", text: $shot.title).font(.headline)
                                TextField("画面提示词", text: $shot.prompt, axis: .vertical)
                                    .font(.callout)
                                TextField("台词", text: $shot.dialogue)
                                    .font(.callout)
                                Stepper("时长 \(shot.duration) 秒", value: $shot.duration, in: 4...15)
                                    .font(.callout)
                                if !shot.videoURL.isEmpty {
                                    Label("已出片", systemImage: "checkmark.circle")
                                        .font(.caption).foregroundColor(.green)
                                }
                            }
                            .padding(.vertical, 4)
                        }
                        .onDelete { idx in
                            store.projects[i].shots.remove(atOffsets: idx)
                        }
                    }
                    .toolbar {
                        Button {
                            store.projects[i].shots.append(
                                Shot(title: "镜头\(store.projects[i].shots.count + 1)"))
                        } label: { Image(systemName: "plus") }
                    }
                    .overlay {
                        if store.projects[i].shots.isEmpty {
                            Text("点右上角 + 加镜头").foregroundColor(.secondary)
                        }
                    }
                } else {
                    Text("先去项目页选一个项目").foregroundColor(.secondary)
                }
            }
            .navigationTitle("分镜")
        }
    }
}

// MARK: 生成
struct GenerateView: View {
    @EnvironmentObject var store: AppStore
    @State private var shotID: UUID?
    @State private var model = "h3-video"
    @State private var resolution = "768p"
    @State private var status = ""
    @State private var error = ""
    @State private var running = false
    @State private var task: Task<Void, Never>?

    private let models = ["h3-video", "h3-video-flex", "h3-video-prism", "h3-video-frames"]
    private let resolutions = ["480p", "720p", "768p", "1080p"]

    var body: some View {
        NavigationStack {
            Group {
                if let i = store.currentIndex {
                    Form {
                        Section("选镜头") {
                            if store.projects[i].shots.isEmpty {
                                Text("先去分镜页加镜头").foregroundColor(.secondary)
                            } else {
                                Picker("镜头", selection: $shotID) {
                                    ForEach(store.projects[i].shots) { s in
                                        Text(s.title).tag(Optional(s.id))
                                    }
                                }
                            }
                        }
                        Section("参数") {
                            Picker("模型", selection: $model) {
                                ForEach(models, id: \.self) { Text($0) }
                            }
                            Picker("分辨率", selection: $resolution) {
                                ForEach(resolutions, id: \.self) { Text($0) }
                            }
                            Text("竖屏 9:16，时长取镜头设置。提交即花 BYY 额度，点之前想清楚。")
                                .font(.footnote).foregroundColor(.secondary)
                        }
                        Section {
                            if running {
                                HStack { ProgressView(); Text(status).font(.footnote) }
                                Button("取消等待（任务已提交的不会退额度）", role: .destructive) {
                                    task?.cancel(); running = false; status = "已停止等待"
                                }
                            } else {
                                Button {
                                    start(i)
                                } label: {
                                    Label("提交生成", systemImage: "wand.and.stars")
                                }
                                .disabled(shotID == nil)
                            }
                            if !error.isEmpty {
                                Text(error).font(.footnote).foregroundColor(.red)
                            }
                            if !status.isEmpty && !running {
                                Text(status).font(.footnote).foregroundColor(.secondary)
                            }
                        }
                    }
                    .onAppear {
                        if shotID == nil { shotID = store.projects[i].shots.first?.id }
                    }
                } else {
                    Text("先去项目页选一个项目").foregroundColor(.secondary)
                }
            }
            .navigationTitle("生成")
        }
    }

    private func start(_ i: Int) {
        guard let sid = shotID,
              let sIdx = store.projects[i].shots.firstIndex(where: { $0.id == sid }) else { return }
        let shot = store.projects[i].shots[sIdx]
        var prompt = shot.prompt
        if !shot.dialogue.isEmpty {
            prompt += "\n台词（说话人是画面焦点，口型对齐）：「\(shot.dialogue)」"
        }
        running = true; error = ""; status = "提交中…"
        task = Task {
            do {
                let taskID = try await APIClient.submitVideo(
                    prompt: prompt, model: model, duration: shot.duration,
                    ratio: "9:16", resolution: resolution)
                status = "已提交，任务 \(taskID)，轮询中…"
                let url = try await APIClient.pollVideo(taskID: taskID) { s in
                    Task { @MainActor in status = s }
                }
                if store.projects.indices.contains(i),
                   let j = store.projects[i].shots.firstIndex(where: { $0.id == sid }) {
                    store.projects[i].shots[j].videoURL = url
                }
                status = "出片了，去「成片」页看。"
            } catch is CancellationError {
                status = "已停止等待"
            } catch let e {
                error = e.localizedDescription
            }
            running = false
        }
    }
}

// MARK: 成片
struct FilmView: View {
    @EnvironmentObject var store: AppStore
    @State private var playing: PlayItem?

    var body: some View {
        NavigationStack {
            Group {
                if let i = store.currentIndex {
                    let done = store.projects[i].shots.filter { !$0.videoURL.isEmpty }
                    if done.isEmpty {
                        VStack(spacing: 8) {
                            Image(systemName: "play.rectangle").font(.largeTitle)
                                .foregroundColor(.secondary)
                            Text("还没有成片，去生成页提交一个镜头")
                                .foregroundColor(.secondary)
                        }
                    } else {
                        List(done) { s in
                            Button {
                                if let u = URL(string: s.videoURL) { playing = PlayItem(url: u) }
                            } label: {
                                HStack {
                                    Image(systemName: "play.circle.fill")
                                        .foregroundColor(.accentColor)
                                    VStack(alignment: .leading) {
                                        Text(s.title).foregroundColor(.primary)
                                        Text(s.videoURL).font(.caption2)
                                            .foregroundColor(.secondary).lineLimit(1)
                                    }
                                }
                            }
                        }
                    }
                } else {
                    Text("先去项目页选一个项目").foregroundColor(.secondary)
                }
            }
            .navigationTitle("成片")
            .sheet(item: $playing) { item in
                VideoPlayer(player: AVPlayer(url: item.url))
                    .ignoresSafeArea()
            }
        }
    }
}

struct PlayItem: Identifiable {
    let id = UUID()
    let url: URL
}

// MARK: 设置
struct SettingsView: View {
    @State private var byyKey = ""
    @State private var token01Key = ""
    @State private var textModel = ""
    @State private var textBase = ""
    @State private var byyBase = ""
    @State private var msg = ""

    var body: some View {
        NavigationStack {
            Form {
                Section("API Key（只存本机钥匙串）") {
                    SecureField("BYY Key", text: $byyKey)
                    SecureField("token01 Key", text: $token01Key)
                }
                Section("接口（一般不用改）") {
                    TextField("文本模型", text: $textModel)
                        .autocapitalization(.none).autocorrectionDisabled()
                    TextField("文本接口地址", text: $textBase)
                        .autocapitalization(.none).autocorrectionDisabled()
                        .keyboardType(.URL)
                    TextField("BYY 地址", text: $byyBase)
                        .autocapitalization(.none).autocorrectionDisabled()
                        .keyboardType(.URL)
                }
                Section {
                    Button("保存") { save() }
                    Button("测试 BYY 连接") {
                        save()
                        Task {
                            do { msg = try await APIClient.testBYY() }
                            catch { msg = error.localizedDescription }
                        }
                    }
                    if !msg.isEmpty { Text(msg).font(.footnote) }
                }
                Section {
                    Text("审核走 token01 文本模型，生成走 BYY H3。Key 只存在这台 iPhone 的钥匙串里，不上传。")
                        .font(.footnote).foregroundColor(.secondary)
                }
            }
            .navigationTitle("设置")
            .onAppear {
                byyKey = Keychain.get("byyKey")
                token01Key = Keychain.get("token01Key")
                textModel = Settings.textModel
                textBase = Settings.textBase
                byyBase = Settings.byyBase
            }
        }
    }

    private func save() {
        Keychain.set(byyKey.trimmingCharacters(in: .whitespacesAndNewlines), for: "byyKey")
        Keychain.set(token01Key.trimmingCharacters(in: .whitespacesAndNewlines), for: "token01Key")
        UserDefaults.standard.set(textModel, forKey: "textModel")
        UserDefaults.standard.set(textBase, forKey: "textBase")
        UserDefaults.standard.set(byyBase, forKey: "byyBase")
        msg = "已保存"
    }
}
