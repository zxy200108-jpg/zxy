import SwiftUI
import UniformTypeIdentifiers

struct VideoExportView: View {
    @Environment(\.dismiss) private var dismiss
    @State private var clips: [URL] = []
    @State private var showsFiles = false
    @State private var narration: URL?
    @State private var showsNarration = false
    @State private var output: URL?
    @State private var pending: Task<Void, Never>?
    @State private var error: String?

    var body: some View {
        NavigationStack {
            List {
                Section("视频顺序") {
                    if clips.isEmpty { Text("从「文件」选择视频，再拖动调整顺序。") }
                    ForEach(Array(clips.enumerated()), id: \.offset) { index, clip in
                        Text("\(index + 1). \(clip.lastPathComponent)")
                    }
                    .onMove { offsets, target in
                        clips.move(fromOffsets: offsets, toOffset: target)
                        output = nil
                    }
                    Button("选择视频") { showsFiles = true }
                        .disabled(pending != nil)
                }
                Section("旁白") {
                    Button(narration?.lastPathComponent ?? "选择旁白音频") { showsNarration = true }
                        .disabled(pending != nil)
                    if narration != nil {
                        Button("移除旁白") {
                            narration = nil
                            output = nil
                        }
                        .disabled(pending != nil)
                    }
                }
                if let error { Text(error).foregroundStyle(.red) }
                if pending != nil {
                    ProgressView("正在合成")
                    Button("取消合成") { pending?.cancel() }
                } else if let output {
                    ShareLink(item: output) { Label("分享或保存 MP4", systemImage: "square.and.arrow.up") }
                } else {
                    Button("导出 MP4", action: export).disabled(clips.isEmpty)
                }
            }
            .navigationTitle("视频合成")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("关闭") { dismiss() }.disabled(pending != nil) }
                ToolbarItem(placement: .primaryAction) { EditButton().disabled(pending != nil) }
            }
            .interactiveDismissDisabled(pending != nil)
            .fileImporter(isPresented: $showsFiles, allowedContentTypes: [.movie], allowsMultipleSelection: true) { result in
                switch result {
                case .success(let urls):
                    clips = urls
                    output = nil
                    error = nil
                case .failure(let failure):
                    error = failure.localizedDescription
                }
            }
        }
        .fileImporter(isPresented: $showsNarration, allowedContentTypes: [.audio]) { result in
            switch result {
            case .success(let url):
                narration = url
                output = nil
                error = nil
            case .failure(let failure):
                error = failure.localizedDescription
            }
        }
    }

    private func export() {
        let inputs = clips
        let voice = narration
        let target = FileManager.default.temporaryDirectory.appendingPathComponent("豆剧-\(UUID().uuidString).mp4")
        error = nil
        pending = Task { @MainActor in
            let scoped = (inputs + [voice].compactMap { $0 }).filter { $0.startAccessingSecurityScopedResource() }
            defer {
                scoped.forEach { $0.stopAccessingSecurityScopedResource() }
                pending = nil
            }
            do {
                try await VideoComposer.compose(inputs, narration: voice, output: target)
                try Task.checkCancellation()
                output = target
            } catch {
                try? FileManager.default.removeItem(at: target)
                if !Task.isCancelled {
                    self.error = error.localizedDescription
                    NSLog("[Douju iOS] video export failed: %@", error.localizedDescription)
                }
            }
        }
    }
}
