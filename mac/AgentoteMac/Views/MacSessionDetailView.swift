import SwiftUI

struct MacSessionDetailView: View {
    @Environment(MacStore.self) private var store
    let session: SessionSummary

    @State private var draft = ""
    @State private var showDiff = false
    @State private var showFiles = false
    @State private var showTerminal = false
    @State private var showArtifacts = false

    private var entries: [TimelineEntry] {
        store.timelineBySession[session.id] ?? []
    }

    private var approvals: [ApprovalRequest] {
        store.pendingApprovalsBySession[session.id] ?? []
    }

    private var suggestions: [String] {
        store.suggestionsBySession[session.id] ?? []
    }

    var body: some View {
        VStack(spacing: 0) {
            // Top bar
            HStack(spacing: 10) {
                MacAgentBadge(agent: session.agent)
                MacStatusPill(status: session.status)
                if let branch = session.branch {
                    Label(branch, systemImage: "arrow.triangle.branch")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                Text(session.cwd)
                    .font(.caption.monospaced())
                    .foregroundStyle(.tertiary)
                    .lineLimit(1)

                Spacer()

                Button {
                    showFiles = true
                } label: {
                    Label("文件", systemImage: "folder")
                }
                .controlSize(.small)

                Button {
                    showTerminal = true
                } label: {
                    Label("终端", systemImage: "terminal")
                }
                .controlSize(.small)

                if session.agent == .antigravity {
                    Button {
                        showArtifacts = true
                    } label: {
                        Label("产物", systemImage: "doc.richtext")
                    }
                    .controlSize(.small)
                }

                Button {
                    showDiff = true
                } label: {
                    Label("Diff", systemImage: "chevron.left.forwardslash.chevron.right")
                }
                .controlSize(.small)
            }
            .padding(.horizontal, 18)
            .padding(.vertical, 10)
            .background(.bar)

            Divider()

            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 14) {
                        ForEach(entries) { entry in
                            MacTimelineRow(entry: entry)
                                .id(entry.id)
                        }
                    }
                    .padding(20)
                    .frame(maxWidth: 860)
                    .frame(maxWidth: .infinity)
                }
                .onChange(of: entries.count) { _, _ in
                    if let lastId = entries.last?.id {
                        withAnimation(.easeOut(duration: 0.2)) {
                            proxy.scrollTo(lastId, anchor: .bottom)
                        }
                    }
                }
            }

            if let firstApproval = approvals.first {
                MacApprovalBar(approval: firstApproval) { decision in
                    Task {
                        await store.respondApproval(
                            sessionId: session.id,
                            approvalId: firstApproval.id,
                            decision: decision
                        )
                    }
                }
                .frame(maxWidth: 860)
                .padding(.bottom, 10)
            }

            if !suggestions.isEmpty && !session.readOnly {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(suggestions, id: \.self) { text in
                            Button(text) {
                                Task { await store.sendMessage(sessionId: session.id, text: text) }
                            }
                            .buttonStyle(.bordered)
                            .controlSize(.small)
                        }
                    }
                    .padding(.horizontal, 20)
                    .padding(.vertical, 6)
                }
                .frame(maxWidth: 860)
            }

            Divider()

            if session.readOnly {
                HStack(spacing: 8) {
                    Image(systemName: "eye.fill")
                        .foregroundStyle(MacTheme.antigravityColor)
                    Text("Antigravity 桌面端实时镜像 · 自动同步本地对话与产物")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    Spacer()
                    Button("查看 Artifacts") { showArtifacts = true }
                        .controlSize(.small)
                }
                .padding(.horizontal, 20)
                .padding(.vertical, 12)
                .background(.bar)
            } else {
                HStack(alignment: .bottom, spacing: 10) {
                    TextField("给 \(session.agent.displayName) 发送指令…", text: $draft, axis: .vertical)
                        .lineLimit(1...5)
                        .textFieldStyle(.plain)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 9)
                        .background(Color.primary.opacity(0.06), in: RoundedRectangle(cornerRadius: 12))
                        .onSubmit {
                            sendDraft()
                        }

                    if session.status == .running {
                        Button {
                            Task { await store.cancelSession(sessionId: session.id) }
                        } label: {
                            Image(systemName: "stop.circle.fill")
                                .font(.title2)
                                .foregroundStyle(MacTheme.danger)
                        }
                        .buttonStyle(.plain)
                    } else {
                        Button {
                            sendDraft()
                        } label: {
                            Image(systemName: "arrow.up.circle.fill")
                                .font(.title2)
                        }
                        .buttonStyle(.plain)
                        .disabled(draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    }
                }
                .padding(.horizontal, 20)
                .padding(.vertical, 12)
                .frame(maxWidth: 880)
                .frame(maxWidth: .infinity)
                .background(.bar)
            }
        }
        .navigationTitle(session.title)
        .sheet(isPresented: $showDiff) { MacDiffSheet(sessionId: session.id) }
        .sheet(isPresented: $showFiles) { MacFilesSheet(sessionId: session.id) }
        .sheet(isPresented: $showTerminal) { MacQuickTerminalSheet(sessionId: session.id) }
        .sheet(isPresented: $showArtifacts) { MacArtifactsSheet(sessionId: session.id) }
        .task(id: session.id) {
            await store.openSession(session.id)
        }
    }

    private func sendDraft() {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        draft = ""
        Task { await store.sendMessage(sessionId: session.id, text: text) }
    }
}

private struct MacTimelineRow: View {
    let entry: TimelineEntry
    @State private var isExpanded = false

    var body: some View {
        switch entry.kind {
        case .userMessage(let text):
            HStack {
                Spacer(minLength: 80)
                Text(text)
                    .font(.body)
                    .foregroundStyle(.white)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 10)
                    .background(MacTheme.accent, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .textSelection(.enabled)
            }

        case .assistantMessage(let text, let isStreaming):
            VStack(alignment: .leading, spacing: 6) {
                Text(LocalizedStringKey(text))
                    .font(.body)
                    .textSelection(.enabled)
                if isStreaming {
                    ProgressView().controlSize(.mini)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(14)
            .background(Color.primary.opacity(0.05), in: RoundedRectangle(cornerRadius: 14, style: .continuous))

        case .thinking(let text):
            DisclosureGroup(isExpanded: $isExpanded) {
                Text(text)
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.top, 6)
                    .textSelection(.enabled)
            } label: {
                Label("Thinking", systemImage: "brain.head.profile")
                    .font(.caption.weight(.medium))
                    .foregroundStyle(.secondary)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .background(Color.primary.opacity(0.03), in: RoundedRectangle(cornerRadius: 10))

        case .toolCall(_, let name, let inputSummary, let output, let status):
            DisclosureGroup(isExpanded: $isExpanded) {
                VStack(alignment: .leading, spacing: 8) {
                    if !inputSummary.isEmpty {
                        Text(inputSummary)
                            .font(.caption.monospaced())
                            .foregroundStyle(.secondary)
                            .textSelection(.enabled)
                    }
                    if let output, !output.isEmpty {
                        Divider()
                        Text(output)
                            .font(.caption.monospaced())
                            .textSelection(.enabled)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.top, 6)
            } label: {
                HStack(spacing: 8) {
                    Image(systemName: status == "error" ? "xmark.circle.fill" : (status == "running" ? "bolt.circle.fill" : "checkmark.circle.fill"))
                        .foregroundStyle(status == "error" ? MacTheme.danger : (status == "running" ? MacTheme.running : MacTheme.success))
                    Text(name)
                        .font(.caption.monospaced().weight(.semibold))
                    if !inputSummary.isEmpty {
                        Text(inputSummary.replacingOccurrences(of: "\n", with: " "))
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .background(Color.primary.opacity(0.04), in: RoundedRectangle(cornerRadius: 10))

        case .systemNotice(let text, let isError):
            Label(text, systemImage: isError ? "exclamationmark.octagon.fill" : "info.circle")
                .font(.caption)
                .foregroundStyle(isError ? MacTheme.danger : .secondary)
                .padding(10)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background((isError ? MacTheme.danger : Color.secondary).opacity(0.1), in: RoundedRectangle(cornerRadius: 10))
        }
    }
}

private struct MacApprovalBar: View {
    let approval: ApprovalRequest
    let onDecision: (ApprovalDecision) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Image(systemName: "hand.raised.fill")
                    .foregroundStyle(MacTheme.attention)
                Text(approval.title)
                    .font(.subheadline.weight(.semibold))
                Spacer()
                Text(approval.toolName)
                    .font(.caption2.monospaced().weight(.semibold))
                    .padding(.horizontal, 8)
                    .padding(.vertical, 3)
                    .background(MacTheme.attention.opacity(0.18), in: Capsule())
            }

            Text(approval.summary)
                .font(.caption.monospaced())
                .lineLimit(4)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(10)
                .background(Color.primary.opacity(0.06), in: RoundedRectangle(cornerRadius: 8))

            HStack {
                Spacer()
                Button("拒绝", role: .destructive) { onDecision(.deny) }
                Button("本会话始终允许") { onDecision(.always) }
                Button("允许") { onDecision(.allow) }
                    .buttonStyle(.borderedProminent)
                    .tint(MacTheme.success)
            }
        }
        .padding(14)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .stroke(MacTheme.attention.opacity(0.45), lineWidth: 1)
        )
        .padding(.horizontal, 20)
    }
}

private struct MacDiffSheet: View {
    @Environment(MacStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    let sessionId: String

    @State private var diff: WorkspaceDiff?
    @State private var selectedFile: String?
    @State private var errorMessage: String?

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text("Git Diff · \(diff?.branch ?? "")")
                    .font(.headline)
                Spacer()
                Button("关闭") { dismiss() }
            }
            .padding()

            Divider()

            if let errorMessage {
                ContentUnavailableView("无法加载 Diff", systemImage: "exclamationmark.triangle", description: Text(errorMessage))
            } else if let diff {
                if diff.files.isEmpty {
                    ContentUnavailableView("工作区干净", systemImage: "checkmark.seal", description: Text("当前分支无未提交改动。"))
                } else {
                    HSplitView {
                        List(diff.files, selection: $selectedFile) { file in
                            HStack {
                                Text(file.path).font(.caption).lineLimit(1)
                                Spacer()
                                Text("+\(file.additions)").font(.caption2.monospaced()).foregroundStyle(MacTheme.success)
                                Text("-\(file.deletions)").font(.caption2.monospaced()).foregroundStyle(MacTheme.danger)
                            }
                            .tag(file.path)
                        }
                        .frame(minWidth: 220, maxWidth: 280)

                        if let current = diff.files.first(where: { $0.path == (selectedFile ?? diff.files.first?.path) }) {
                            ScrollView([.vertical, .horizontal]) {
                                Text(current.patch)
                                    .font(.caption.monospaced())
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .padding()
                                    .textSelection(.enabled)
                            }
                        }
                    }
                }
            } else {
                ProgressView("加载中…").frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .frame(width: 780, height: 520)
        .task {
            do { diff = try await store.fetchDiff(sessionId: sessionId) }
            catch { errorMessage = error.localizedDescription }
        }
    }
}

private struct MacFilesSheet: View {
    @Environment(MacStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    let sessionId: String

    @State private var currentPath = ""
    @State private var result: FileBrowserResult?
    @State private var errorMessage: String?

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                if !currentPath.isEmpty {
                    Button("返回上级") {
                        let parent = (currentPath as NSString).deletingLastPathComponent
                        Task { await load(path: parent == "." ? "" : parent) }
                    }
                }
                Text(currentPath.isEmpty ? "工作区文件" : currentPath)
                    .font(.headline)
                    .lineLimit(1)
                Spacer()
                Button("关闭") { dismiss() }
            }
            .padding()

            Divider()

            if let errorMessage {
                ContentUnavailableView("加载失败", systemImage: "exclamationmark.triangle", description: Text(errorMessage))
            } else if let result {
                if let entries = result.entries {
                    List(entries) { entry in
                        Button {
                            Task { await load(path: entry.path) }
                        } label: {
                            HStack {
                                Image(systemName: entry.isDirectory ? "folder.fill" : "doc.text")
                                    .foregroundStyle(entry.isDirectory ? MacTheme.accent : .secondary)
                                Text(entry.name)
                                Spacer()
                                if !entry.isDirectory {
                                    Text(ByteCountFormatter.string(fromByteCount: Int64(entry.sizeBytes), countStyle: .file))
                                        .font(.caption2)
                                        .foregroundStyle(.secondary)
                                }
                            }
                        }
                        .buttonStyle(.plain)
                    }
                } else if let content = result.fileContent {
                    ScrollView([.vertical, .horizontal]) {
                        Text(content)
                            .font(.caption.monospaced())
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding()
                            .textSelection(.enabled)
                    }
                } else {
                    ContentUnavailableView("二进制文件", systemImage: "doc.zipper", description: Text(result.currentPath))
                }
            } else {
                ProgressView("加载中…").frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .frame(width: 720, height: 500)
        .task { await load(path: "") }
    }

    private func load(path: String) async {
        do {
            let res = try await store.browseFiles(sessionId: sessionId, path: path)
            currentPath = res.currentPath
            result = res
            errorMessage = nil
        } catch {
            errorMessage = error.localizedDescription
        }
    }
}

private struct MacQuickTerminalSheet: View {
    @Environment(MacStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    let sessionId: String

    @State private var command = ""
    @State private var history: [QuickExecResult] = []
    @State private var isRunning = false

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text("快捷终端")
                    .font(.headline)
                Spacer()
                Button("关闭") { dismiss() }
            }
            .padding()

            Divider()

            ScrollView {
                LazyVStack(alignment: .leading, spacing: 10) {
                    ForEach(Array(history.enumerated()), id: \.offset) { _, item in
                        VStack(alignment: .leading, spacing: 6) {
                            HStack {
                                Text("$ \(item.command)").font(.caption.monospaced().weight(.semibold))
                                Spacer()
                                Text(item.exitCode == 0 ? "0 · \(item.durationMs)ms" : "exit \(item.exitCode)")
                                    .font(.caption2.monospaced())
                                    .foregroundStyle(item.exitCode == 0 ? MacTheme.success : MacTheme.danger)
                            }
                            if !item.stdout.isEmpty {
                                Text(item.stdout).font(.caption.monospaced()).textSelection(.enabled)
                            }
                            if !item.stderr.isEmpty {
                                Text(item.stderr).font(.caption.monospaced()).foregroundStyle(MacTheme.danger).textSelection(.enabled)
                            }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(10)
                        .background(Color.primary.opacity(0.05), in: RoundedRectangle(cornerRadius: 8))
                    }
                }
                .padding()
            }

            Divider()

            HStack {
                TextField("输入命令在工作区执行…", text: $command)
                    .textFieldStyle(.roundedBorder)
                    .font(.subheadline.monospaced())
                    .onSubmit { runCurrent() }
                Button("运行") { runCurrent() }
                    .disabled(command.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || isRunning)
            }
            .padding()
        }
        .frame(width: 680, height: 460)
    }

    private func runCurrent() {
        let cmd = command.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cmd.isEmpty else { return }
        command = ""
        isRunning = true
        Task {
            if let res = try? await store.execCommand(sessionId: sessionId, command: cmd) {
                history.insert(res, at: 0)
            }
            isRunning = false
        }
    }
}

private struct MacArtifactsSheet: View {
    @Environment(MacStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    let sessionId: String

    @State private var artifacts: [ArtifactItem] = []
    @State private var selected: ArtifactItem?

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text("Antigravity Artifacts")
                    .font(.headline)
                Spacer()
                Button("关闭") { dismiss() }
            }
            .padding()

            Divider()

            if artifacts.isEmpty {
                ContentUnavailableView("暂无产物", systemImage: "doc.text", description: Text("Antigravity 生成的计划或报告会同步在此处。"))
            } else {
                HSplitView {
                    List(artifacts, selection: Binding(
                        get: { selected?.id },
                        set: { id in selected = artifacts.first { $0.id == id } }
                    )) { item in
                        Text(item.name).tag(item.id)
                    }
                    .frame(minWidth: 180, maxWidth: 240)

                    ScrollView {
                        if let item = selected ?? artifacts.first {
                            Text(LocalizedStringKey(item.content ?? "(文件过大)"))
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .padding()
                                .textSelection(.enabled)
                        }
                    }
                }
            }
        }
        .frame(width: 740, height: 500)
        .task {
            artifacts = (try? await store.fetchArtifacts(sessionId: sessionId)) ?? []
            selected = artifacts.first
        }
    }
}
