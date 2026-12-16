import SwiftUI
import UIKit

/// 真机一键自检界面。从"关于"页长按版本号进入，避免在正常界面露出调试入口。
/// 点一次跑完所有本地用例，结果按组展示并可复制/分享，代替逐项人工点击。
struct SelfTestView: View {
    let onDismiss: () -> Void
    @State private var results: [SelfTestKit.Result] = []
    @State private var isRunning = false
    @State private var didRun = false
    @State private var showShare = false

    private var counts: [SelfTestKit.Result.Status: Int] { SelfTestKit.count(results) }
    private var grouped: [(String, [SelfTestKit.Result])] {
        let order = ["核心数据", "实体 CRUD", "团队库", "设置", "隐性缺陷", "资源", "安卓对齐", "需真机验证"]
        return order.compactMap { name in
            let items = results.filter { $0.group == name }
            return items.isEmpty ? nil : (name, items)
        }
    }

    var body: some View {
        NavigationStack {
            Group {
                if isRunning {
                    ProgressView("正在自检…（不会消耗模型额度）")
                        .font(.body)
                        .accessibilityLabel("正在执行自检")
                } else if didRun {
                    resultList
                } else {
                    intro
                }
            }
            .navigationTitle("一键自检")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .navigationBarTrailing) {
                    Button("关闭") { dismiss() }
                        .accessibilityLabel("关闭自检")
                }
            }
        }
    }

    private var intro: some View {
        VStack(spacing: 16) {
            Image(systemName: "checkmark.shield")
                .font(.system(size: 44))
                .foregroundStyle(.tint)
                .accessibilityHidden(true)
            Text("一次点完，替代逐项手点")
                .font(.headline)
            Text("自检在独立临时目录里跑，不碰你的项目数据、不调用 AI、不消耗额度。跑完给出通过 / 失败 / 缺口清单。")
                .font(.body)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
            Button {
                run()
            } label: {
                Label("开始自检", systemImage: "play.fill")
                    .frame(maxWidth: .infinity)
            }
            .buttonStyle(.borderedProminent)
            .controlSize(.large)
            .accessibilityLabel("开始自检")
        }
        .padding(24)
    }

    private var resultList: some View {
        List {
            Section {
                HStack(spacing: 12) {
                    stat("通过", counts[.pass] ?? 0, role: .pass)
                    stat("失败", counts[.fail] ?? 0, role: .fail)
                    stat("缺口", counts[.warn] ?? 0, role: .warn)
                    stat("提示", counts[.info] ?? 0, role: .info)
                }
                .accessibilityElement(children: .combine)
            }
            ForEach(grouped, id: \.0) { group, items in
                Section(group) {
                    ForEach(items) { item in
                        resultRow(item)
                    }
                }
            }
            Section {
                Button {
                    UIPasteboard.general.string = SelfTestKit.report(results)
                } label: {
                    Label("复制完整报告", systemImage: "doc.on.doc")
                }
                .accessibilityLabel("复制完整自检报告")
                Button {
                    showShare = true
                } label: {
                    Label("分享报告", systemImage: "square.and.arrow.up")
                }
                .accessibilityLabel("分享自检报告")
                Button {
                    run()
                } label: {
                    Label("再跑一次", systemImage: "arrow.clockwise")
                }
                .accessibilityLabel("重新自检")
            }
        }
        .sheet(isPresented: $showShare) {
            ShareSheet(items: [SelfTestKit.report(results)])
        }
    }

    @ViewBuilder
    private func resultRow(_ item: SelfTestKit.Result) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Image(systemName: symbol(item.status))
                .foregroundStyle(roleColor(item.status))
                .frame(width: 18)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 4) {
                Text(item.name)
                    .font(.body)
                Text(item.detail)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(item.status.rawValue)：\(item.name)。\(item.detail)")
    }

    private func stat(_ label: String, _ value: Int, role: SelfTestKit.Result.Status) -> some View {
        VStack(spacing: 4) {
            Text("\(value)")
                .font(.title3)
                .fontWeight(.medium)
                .foregroundStyle(roleColor(role))
            Text(label)
                .font(.caption)
                .foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity)
    }

    private func run() {
        isRunning = true
        didRun = false
        // 让 ProgressView 先上屏，再跑同步用例。
        DispatchQueue.global(qos: .userInitiated).async {
            let output = SelfTestKit.run()
            DispatchQueue.main.async {
                self.results = output
                self.isRunning = false
                self.didRun = true
            }
        }
    }

    private func symbol(_ status: SelfTestKit.Result.Status) -> String {
        switch status {
        case .pass: return "checkmark.circle.fill"
        case .fail: return "xmark.circle.fill"
        case .warn: return "exclamationmark.triangle.fill"
        case .info: return "info.circle.fill"
        }
    }

    private func roleColor(_ status: SelfTestKit.Result.Status) -> Color {
        switch status {
        case .pass: return .green
        case .fail: return .red
        case .warn: return .orange
        case .info: return .blue
        }
    }

    private func dismiss() {
        onDismiss()
    }
}

private struct ShareSheet: UIViewControllerRepresentable {
    let items: [Any]

    func makeUIViewController(context: Context) -> UIActivityViewController {
        let controller = UIActivityViewController(activityItems: items, applicationActivities: nil)
        // iPad 上弹窗需要锚点，否则运行时崩溃。
        if let popover = controller.popoverPresentationController {
            popover.sourceView = context.coordinator.source
            popover.sourceRect = CGRect(x: 0, y: 0, width: 1, height: 1)
        }
        return controller
    }

    func makeCoordinator() -> Coordinator { Coordinator() }

    final class Coordinator {
        let source = UIView(frame: CGRect(x: 0, y: 0, width: 1, height: 1))
    }

    func updateUIViewController(_ uiViewController: UIActivityViewController, context: Context) {}
}
