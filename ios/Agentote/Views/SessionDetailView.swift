import SwiftUI

struct SessionDetailView: View {
    @Environment(AppStore.self) private var store
    let session: SessionSummary
    var onToggleSidebar: (() -> Void)? = nil

    @State private var showDiff = false
    @State private var showArtifacts = false
    @State private var showFiles = false
    @State private var showTerminal = false
    @State private var showReader = false
    @State private var readerMarkdown = ""
    @State private var readerFilePath: String? = nil
    @State private var readerURL: URL? = nil
    @State private var isTakingOver = false
    @State private var dictation = SpeechDictation()
    @State private var workspaceFiles: [FileEntry] = []

    private var entries: [TimelineEntry] {
        store.timelineBySession[session.id] ?? []
    }

    private var approvals: [ApprovalRequest] {
        store.pendingApprovalsBySession[session.id] ?? []
    }

    private var suggestions: [String] {
        store.suggestionsBySession[session.id] ?? []
    }

    private var currentDraft: String {
        store.draftBySession[session.id] ?? ""
    }

    private var slashItems: [(cmd: String, label: String)] {
        guard currentDraft.hasPrefix("/"), !currentDraft.contains(where: { $0.isWhitespace }) else { return [] }
        let q = String(currentDraft.dropFirst()).lowercased()
        let all: [(String, String)] = [
            ("/diff", store.l("代码变更", "Diff")),
            ("/files", store.l("文件浏览", "Files")),
            ("/terminal", store.l("终端", "Terminal")),
            ("/clear", store.l("清空输入", "Clear")),
            ("/status", store.l("任务状态", "Status")),
            ("/compact", store.l("压缩上下文", "Compact")),
        ]
        return all.filter { $0.0.dropFirst().contains(q) || q.isEmpty }
    }

    private var fileMatches: [FileEntry] {
        guard let atRange = currentDraft.range(of: "@", options: .backwards) else { return [] }
        if atRange.lowerBound > currentDraft.startIndex {
            let prev = currentDraft[currentDraft.index(before: atRange.lowerBound)]
            if !prev.isWhitespace { return [] }
        }
        let tail = String(currentDraft[atRange.upperBound...])
        guard !tail.contains(where: { $0.isWhitespace }) else { return [] }
        let q = tail.lowercased()
        return Array(workspaceFiles.filter { q.isEmpty || $0.name.lowercased().contains(q) }.prefix(8))
    }

    @ViewBuilder
    private var composerAutocompleteBar: some View {
        let slashes = slashItems
        let files = fileMatches
        if !slashes.isEmpty || !files.isEmpty {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(slashes, id: \.cmd) { item in
                        Button {
                            applySlashCommand(item.cmd)
                        } label: {
                            HStack(spacing: 4) {
                                Text(item.cmd)
                                    .font(.caption.monospaced().weight(.semibold))
                                    .foregroundStyle(DeckTheme.accent)
                                Text(item.label)
                                    .font(.caption2)
                                    .foregroundStyle(.secondary)
                            }
                            .padding(.horizontal, 10)
                            .padding(.vertical, 6)
                            .background(Color(.secondarySystemBackground), in: Capsule())
                        }
                        .buttonStyle(.plain)
                    }

                    ForEach(files) { file in
                        Button {
                            applyFileMention(file)
                        } label: {
                            HStack(spacing: 4) {
                                Image(systemName: file.isDirectory ? "folder.fill" : "doc.text")
                                    .font(.caption2)
                                    .foregroundStyle(DeckTheme.accent)
                                Text(file.name)
                                    .font(.caption.monospaced())
                            }
                            .padding(.horizontal, 10)
                            .padding(.vertical, 6)
                            .background(Color(.secondarySystemBackground), in: Capsule())
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, 16)
            }
            .padding(.bottom, 2)
        }
    }

    private func applySlashCommand(_ cmd: String) {
        switch cmd {
        case "/diff":
            store.draftBySession[session.id] = nil
            showDiff = true
        case "/files":
            store.draftBySession[session.id] = nil
            showFiles = true
        case "/terminal":
            store.draftBySession[session.id] = nil
            showTerminal = true
        case "/clear":
            store.draftBySession[session.id] = nil
        default:
            store.draftBySession[session.id] = "\(cmd) "
        }
    }

    private func applyFileMention(_ file: FileEntry) {
        if let atRange = currentDraft.range(of: "@", options: .backwards) {
            let prefix = String(currentDraft[..<atRange.lowerBound])
            let suffix = file.isDirectory ? "/" : ""
            store.draftBySession[session.id] = "\(prefix)@\(file.name)\(suffix) "
        }
    }

    private var draftBinding: Binding<String> {
        Binding(
            get: { store.draftBySession[session.id] ?? "" },
            set: { store.draftBySession[session.id] = $0.isEmpty ? nil : $0 }
        )
    }

    var body: some View {
        VStack(spacing: 0) {
            // Liquid Glass Sticky Top App Bar matching Stitch mobile design
            HStack(spacing: 10) {
                if let onToggleSidebar {
                    Button(action: onToggleSidebar) {
                        Image(systemName: "line.3.horizontal")
                            .font(.subheadline.weight(.medium))
                            .foregroundStyle(.secondary)
                            .frame(width: 36, height: 36)
                            .background(DeckTheme.surfaceContainer.opacity(0.85), in: Circle())
                    }
                    .buttonStyle(.plain)
                }

                VStack(alignment: .leading, spacing: 2) {
                    Text(session.title)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(.primary)
                        .lineLimit(1)
                    HStack(spacing: 5) {
                        Circle()
                            .fill(DeckTheme.color(for: session.status == .idle || session.status == .completed ? .completed : session.status))
                            .frame(width: 7, height: 7)
                        Text("\(store.deviceDisplayName) / \(session.agent.displayName)")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                }

                Spacer(minLength: 6)

                Button {
                    let latestAssistant = entries.reversed().first {
                        if case .assistantMessage = $0.kind { return true }
                        return false
                    }
                    if case .assistantMessage(let text, _) = latestAssistant?.kind {
                        readerMarkdown = text
                    } else {
                        readerMarkdown = "# \(session.title)\n\n暂无可阅读的 Markdown 内容。"
                    }
                    readerFilePath = nil
                    readerURL = nil
                    showReader = true
                } label: {
                    Image(systemName: "doc.text")
                        .font(.subheadline.weight(.medium))
                        .foregroundStyle(.secondary)
                        .frame(width: 36, height: 36)
                        .background(DeckTheme.surfaceContainer.opacity(0.85), in: Circle())
                }
                .buttonStyle(.plain)
                .contextMenu {
                    Button {
                        showFiles = true
                    } label: {
                        Label(store.l("浏览工作区文件", "Browse Files"), systemImage: "folder")
                    }
                    Button {
                        showDiff = true
                    } label: {
                        Label(store.l("代码变更 (Diff)", "Code Diff"), systemImage: "chevron.left.forwardslash.chevron.right")
                    }
                    Button {
                        showTerminal = true
                    } label: {
                        Label(store.l("快捷终端", "Quick Terminal"), systemImage: "terminal")
                    }
                    if session.agent == .antigravity {
                        Button {
                            showArtifacts = true
                        } label: {
                            Label(store.l("产物", "Artifacts"), systemImage: "doc.richtext")
                        }
                    }
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 10)
            .background {
                Rectangle()
                    .fill(.ultraThinMaterial)
                    .overlay(DeckTheme.surface.opacity(0.75))
                    .ignoresSafeArea(edges: .top)
            }
            .simultaneousGesture(TapGesture().onEnded { dismissKeyboard() })

            if entries.isEmpty && store.loadingSessionIds.contains(session.id) {
                VStack(spacing: 12) {
                    ProgressView()
                        .controlSize(.regular)
                    Text("Syncing session...")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if entries.isEmpty, let loadErr = store.sessionLoadError[session.id] {
                VStack(spacing: 10) {
                    Image(systemName: "exclamationmark.triangle")
                        .font(.title3)
                        .foregroundStyle(DeckTheme.attention)
                    Text("Failed to sync session")
                        .font(.subheadline.weight(.medium))
                    Text(loadErr)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .multilineTextAlignment(.center)
                        .padding(.horizontal, 24)
                    Button("Retry") {
                        Task { await store.openSession(session.id) }
                    }
                    .buttonStyle(.bordered)
                    .controlSize(.small)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                ScrollViewReader { proxy in
                    ScrollView {
                        if entries.isEmpty {
                            Text("No messages yet")
                                .font(.subheadline)
                                .foregroundStyle(.secondary)
                                .frame(maxWidth: .infinity)
                                .padding(.top, 48)
                        } else {
                            let blocks = groupTimelineBlocks(entries)
                            LazyVStack(alignment: .leading, spacing: 18) {
                                ForEach(blocks) { block in
                                    switch block {
                                    case .entry(let entry):
                                        TimelineRowView(
                                            entry: entry,
                                            agentName: session.agent.displayName,
                                            onOpenReader: { md, file in
                                                readerMarkdown = md
                                                readerFilePath = file
                                                readerURL = nil
                                                showReader = true
                                            }
                                        )
                                        .id(entry.id)
                                    case .activityGroup(let id, let thinkings, let tools):
                                        ActivityGroupRowView(thinkings: thinkings, tools: tools)
                                            .id(id)
                                    }
                                }
                            }
                            .padding(16)
                        }
                    }
                    .scrollDismissesKeyboard(.interactively)
                    .contentShape(Rectangle())
                    .onTapGesture {
                        dismissKeyboard()
                    }
                    .onChange(of: entries.count) { _, _ in
                        if let lastId = entries.last?.id {
                            withAnimation(.easeOut(duration: 0.2)) {
                                proxy.scrollTo(lastId, anchor: .bottom)
                            }
                        }
                    }
                }
            }

            if let firstApproval = approvals.first {
                ApprovalBarView(approval: firstApproval) { decision in
                    Task {
                        await store.respondApproval(
                            sessionId: session.id,
                            approvalId: firstApproval.id,
                            decision: decision
                        )
                    }
                }
                .padding(.bottom, 8)
                .transition(.move(edge: .bottom).combined(with: .opacity))
            }

            if !suggestions.isEmpty && !session.readOnly {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(suggestions, id: \.self) { text in
                            Button {
                                Task { await store.sendMessage(sessionId: session.id, text: text) }
                            } label: {
                                Label(text, systemImage: "arrow.up.right.circle")
                                    .font(.caption.weight(.medium))
                                    .lineLimit(1)
                            }
                            .buttonStyle(.bordered)
                            .controlSize(.small)
                        }
                    }
                    .padding(.horizontal, 14)
                    .padding(.vertical, 6)
                }
            } else if !session.readOnly && session.status != .running {
                let quickFollowUps = [
                    store.l("继续执行", "Continue"),
                    store.l("先跑测试验证", "Run tests to verify"),
                    store.l("总结当前改动", "Summarize changes"),
                    store.l("只改当前文件", "Only edit current file"),
                ]
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(quickFollowUps, id: \.self) { text in
                            Button {
                                Task { await store.sendMessage(sessionId: session.id, text: text) }
                            } label: {
                                Text(text)
                                    .font(.caption.weight(.medium))
                                    .lineLimit(1)
                            }
                            .buttonStyle(.bordered)
                            .controlSize(.small)
                        }
                    }
                    .padding(.horizontal, 14)
                    .padding(.vertical, 4)
                }
            }

            if !session.readOnly {
                composerAutocompleteBar
            }

            // Floating Liquid Glass Composer matching Stitch mobile design
            VStack(spacing: 10) {
                if session.readOnly {
                    Text("当前为只读镜像，点击下方「接管」可继续对话…")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.vertical, 4)
                } else {
                    TextField(
                        dictation.isRecording ? "正在聆听…" : "输入指令、@引用文件或 / 快捷命令...",
                        text: draftBinding,
                        axis: .vertical
                    )
                    .lineLimit(1...5)
                    .textFieldStyle(.plain)
                }

                HStack(spacing: 10) {
                    HStack(spacing: 6) {
                        Circle()
                            .fill(session.readOnly ? DeckTheme.attention : DeckTheme.success)
                            .frame(width: 7, height: 7)
                        Text(session.readOnly ? "只读镜像" : "权限已同步")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }

                    if !session.readOnly {
                        Button {
                            dictation.toggle { spoken in
                                store.draftBySession[session.id] = spoken
                            }
                        } label: {
                            Image(systemName: dictation.isRecording ? "waveform.circle.fill" : "mic.circle.fill")
                                .font(.body)
                                .foregroundStyle(dictation.isRecording ? DeckTheme.danger : .secondary)
                        }
                        .buttonStyle(.plain)
                    }

                    Spacer()

                    Menu {
                        Button {
                            Task { await takeOver(with: .claude) }
                        } label: {
                            Label("Claude Code 接管", systemImage: "sparkles")
                        }
                        Button {
                            Task { await takeOver(with: .codex) }
                        } label: {
                            Label("Codex 接管", systemImage: "terminal.fill")
                        }
                        Button {
                            Task { await takeOver(with: .antigravity) }
                        } label: {
                            Label("Antigravity 接管", systemImage: "bolt.fill")
                        }
                        Button {
                            Task { await takeOver(with: .deepseek) }
                        } label: {
                            Label("DeepSeek Harness 接管", systemImage: "waveform.path")
                        }
                    } label: {
                        HStack(spacing: 5) {
                            Circle()
                                .fill(DeckTheme.accent)
                                .frame(width: 7, height: 7)
                            Text(isTakingOver ? "接管中…" : "接管")
                                .font(.caption.weight(.medium))
                                .foregroundStyle(.primary)
                        }
                        .padding(.horizontal, 10)
                        .padding(.vertical, 6)
                        .background(DeckTheme.surfaceContainer.opacity(0.85), in: Capsule())
                    }
                    .disabled(isTakingOver)

                    if session.status == .running {
                        Button {
                            Task { await store.cancelSession(sessionId: session.id) }
                        } label: {
                            Image(systemName: "stop.fill")
                                .font(.caption.weight(.bold))
                                .foregroundStyle(.white)
                                .frame(width: 32, height: 32)
                                .background(DeckTheme.danger, in: Circle())
                        }
                    } else if !session.readOnly {
                        let currentDraft = store.draftBySession[session.id] ?? ""
                        let isEmpty = currentDraft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                        Button {
                            let text = currentDraft.trimmingCharacters(in: .whitespacesAndNewlines)
                            guard !text.isEmpty else { return }
                            store.draftBySession[session.id] = nil
                            Task { await store.sendMessage(sessionId: session.id, text: text) }
                        } label: {
                            Image(systemName: "arrow.up")
                                .font(.subheadline.weight(.semibold))
                                .foregroundStyle(isEmpty ? Color.secondary : DeckTheme.onAccent)
                                .frame(width: 32, height: 32)
                                .background(
                                    isEmpty ? DeckTheme.outlineVariant.opacity(0.35) : DeckTheme.accent,
                                    in: Circle()
                                )
                        }
                        .disabled(isEmpty)
                    }
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
            .background(DeckTheme.surfaceContainerLow.opacity(0.96), in: RoundedRectangle(cornerRadius: 28, style: .continuous))
            .shadow(color: .black.opacity(0.08), radius: 12, y: 3)
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
        }
        .background(DeckTheme.surface.ignoresSafeArea())
        .toolbar(.hidden, for: .navigationBar)
        .task(id: session.id) {
            workspaceFiles = []
            guard !session.readOnly else { return }
            if let res = try? await store.browseFiles(sessionId: session.id, path: "") {
                workspaceFiles = res.entries ?? []
            }
        }
        .sheet(isPresented: $showDiff) {
            DiffSheetView(sessionId: session.id)
        }
        .sheet(isPresented: $showArtifacts) {
            ArtifactsSheetView(sessionId: session.id)
        }
        .sheet(isPresented: $showTerminal) {
            QuickTerminalSheetView(sessionId: session.id)
        }
        .navigationDestination(isPresented: $showFiles) {
            FilesSheetView(sessionId: session.id)
        }
        .navigationDestination(isPresented: $showReader) {
            MarkdownReaderSheetView(
                sessionId: session.id,
                deviceName: store.deviceDisplayName,
                initialFilePath: readerFilePath,
                initialMarkdown: readerMarkdown,
                initialTitle: readerFilePath ?? session.title,
                initialURL: readerURL
            )
        }
        .task(id: session.id) {
            await store.openSession(session.id)
        }
    }

    private func takeOver(with targetAgent: AgentKind) async {
        guard !isTakingOver else { return }
        isTakingOver = true
        defer { isTakingOver = false }

        let turns = entries.compactMap { entry -> String? in
            switch entry.kind {
            case .userMessage(let text):
                return "User: \(text.prefix(700))"
            case .assistantMessage(let text, _):
                return "Assistant: \(text.prefix(700))"
            default:
                return nil
            }
        }
        .suffix(6)
        .joined(separator: "\n\n")

        let prompt = """
        You are taking over the \(session.agent.displayName) session "\(session.title)" in \(session.cwd).

        Recent conversation context:
        \(turns)

        Please briefly confirm you have the context and wait for my next instruction.
        """

        _ = try? await store.createSession(
            agent: targetAgent,
            cwd: session.cwd,
            title: "Takeover: \(session.title)",
            model: nil,
            prompt: prompt,
            worktree: false,
            permissionMode: "default"
        )
    }

    struct ToolItem: Identifiable {
        let id: String
        let name: String
        let inputSummary: String
        let output: String?
        let status: String
    }

    private enum RenderBlock: Identifiable {
        case entry(TimelineEntry)
        case activityGroup(id: String, thinkings: [String], tools: [ToolItem])

        var id: String {
            switch self {
            case .entry(let e): return e.id
            case .activityGroup(let id, _, _): return id
            }
        }
    }

    private func groupTimelineBlocks(_ entries: [TimelineEntry]) -> [RenderBlock] {
        var out: [RenderBlock] = []
        var thinkBuf: [String] = []
        var toolBuf: [ToolItem] = []
        var firstId = ""

        func flushActivity() {
            if !thinkBuf.isEmpty || !toolBuf.isEmpty {
                out.append(.activityGroup(id: "act_\(firstId)", thinkings: thinkBuf, tools: toolBuf))
                thinkBuf.removeAll()
                toolBuf.removeAll()
                firstId = ""
            }
        }

        for entry in entries {
            switch entry.kind {
            case .thinking(let text):
                if firstId.isEmpty { firstId = entry.id }
                thinkBuf.append(text)
            case .toolCall(_, let name, let inputSummary, let output, let status):
                if firstId.isEmpty { firstId = entry.id }
                toolBuf.append(ToolItem(id: entry.id, name: name, inputSummary: inputSummary, output: output, status: status))
            default:
                flushActivity()
                out.append(.entry(entry))
            }
        }
        flushActivity()
        return out
    }
}

private struct ActivityGroupRowView: View {
    let thinkings: [String]
    let tools: [SessionDetailView.ToolItem]
    @State private var isOuterExpanded = false
    @State private var isToolsExpanded = false
    @State private var expandedToolIds: Set<String> = []

    var body: some View {
        let hasError = tools.contains { $0.status == "error" }
        let hasRunning = tools.contains { $0.status == "running" }
        let outerLabel: String = {
            if hasRunning { return "思考中 · \(tools.count) 个工具" }
            if !tools.isEmpty { return "思考过程 · \(tools.count) 个工具调用" }
            return "思考过程"
        }()

        VStack(alignment: .leading, spacing: 8) {
            Button {
                withAnimation(.easeInOut(duration: 0.15)) {
                    isOuterExpanded.toggle()
                }
            } label: {
                HStack(spacing: 6) {
                    Text(outerLabel)
                        .font(DeckTypography.labelMd)
                    Image(systemName: "chevron.right")
                        .font(.caption2.weight(.semibold))
                        .rotationEffect(.degrees(isOuterExpanded ? 90 : 0))
                }
                .foregroundStyle(
                    hasError ? DeckTheme.danger
                        : hasRunning ? DeckTheme.accent
                        : .secondary
                )
            }
            .buttonStyle(.plain)

            if isOuterExpanded {
                VStack(alignment: .leading, spacing: 8) {
                    ForEach(Array(thinkings.enumerated()), id: \.offset) { _, txt in
                        Text(txt)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .lineSpacing(3)
                    }

                    if !tools.isEmpty {
                        Button {
                            withAnimation(.easeInOut(duration: 0.15)) {
                                isToolsExpanded.toggle()
                            }
                        } label: {
                            HStack(spacing: 6) {
                                Text("调用了 \(tools.count) 个工具")
                                    .font(DeckTypography.labelMd)
                                Image(systemName: "chevron.right")
                                    .font(.caption2.weight(.semibold))
                                    .rotationEffect(.degrees(isToolsExpanded ? 90 : 0))
                            }
                            .foregroundStyle(.secondary)
                        }
                        .buttonStyle(.plain)

                        if isToolsExpanded {
                            VStack(alignment: .leading, spacing: 6) {
                                ForEach(tools) { t in
                                    let isToolOpen = expandedToolIds.contains(t.id)
                                    VStack(alignment: .leading, spacing: 4) {
                                        Button {
                                            withAnimation(.easeInOut(duration: 0.15)) {
                                                if isToolOpen { expandedToolIds.remove(t.id) }
                                                else { expandedToolIds.insert(t.id) }
                                            }
                                        } label: {
                                            HStack(spacing: 6) {
                                                Image(systemName: "wrench.and.screwdriver")
                                                    .font(.caption2)
                                                Text(formatToolLine(t))
                                                    .font(DeckTypography.labelMd)
                                                    .lineLimit(1)
                                                Image(systemName: "chevron.right")
                                                    .font(.system(size: 10, weight: .semibold))
                                                    .rotationEffect(.degrees(isToolOpen ? 90 : 0))
                                            }
                                            .foregroundStyle(
                                                t.status == "error" ? DeckTheme.danger
                                                    : t.status == "running" ? DeckTheme.accent
                                                    : .secondary
                                            )
                                        }
                                        .buttonStyle(.plain)

                                        if isToolOpen {
                                            VStack(alignment: .leading, spacing: 4) {
                                                if !t.inputSummary.isEmpty {
                                                    Text(t.inputSummary)
                                                        .font(.caption2.monospaced())
                                                        .foregroundStyle(.secondary)
                                                }
                                                if let output = t.output, !output.isEmpty {
                                                    Text(output)
                                                        .font(.caption2.monospaced())
                                                        .foregroundStyle(.primary)
                                                }
                                            }
                                            .frame(maxWidth: .infinity, alignment: .leading)
                                            .padding(10)
                                            .background(DeckTheme.surfaceContainerLow, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                                            .padding(.leading, 14)
                                        }
                                    }
                                }
                            }
                            .padding(.leading, 14)
                        }
                    }
                }
                .padding(.leading, 14)
            }
        }
    }

    private func formatToolLine(_ t: SessionDetailView.ToolItem) -> String {
        let clean = t.inputSummary.replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression).trimmingCharacters(in: .whitespaces)
        guard !clean.isEmpty else { return t.name }
        if let regex = try? NSRegularExpression(pattern: #""?(?:Path|TargetFile|file_path|path|CommandLine|command)"?\s*:\s*"([^"]+)""#, options: .caseInsensitive),
           let match = regex.firstMatch(in: clean, range: NSRange(location: 0, length: (clean as NSString).length)) {
            let val = (clean as NSString).substring(with: match.range(at: 1))
            let short = (val as NSString).lastPathComponent
            return "\(t.name) \(short)"
        }
        return "\(t.name) \(clean.prefix(48))"
    }
}

private struct TimelineRowView: View {
    let entry: TimelineEntry
    let agentName: String
    let onOpenReader: (String, String?) -> Void
    @State private var isExpanded = false
    @State private var showFullToolOutput = false
    @State private var isLiked = false
    @State private var isCopied = false

    var body: some View {
        switch entry.kind {
        case .userMessage(let text):
            let parsedUser = parseUserBubble(text)
            HStack {
                Spacer(minLength: 44)
                VStack(alignment: .leading, spacing: 8) {
                    if !parsedUser.body.isEmpty {
                        Text(LocalizedStringKey(parsedUser.body))
                            .font(DeckTypography.bodyMd)
                            .lineSpacing(4)
                            .foregroundStyle(DeckTheme.onPrimaryContainer)
                    }

                    ForEach(Array(parsedUser.images.enumerated()), id: \.offset) { _, src in
                        userImageView(src: src)
                    }

                    if !parsedUser.files.isEmpty {
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 6) {
                                ForEach(parsedUser.files, id: \.self) { file in
                                    Button {
                                        onOpenReader("", file)
                                    } label: {
                                        HStack(spacing: 5) {
                                            Image(systemName: "doc.text")
                                                .font(.caption2)
                                            Text((file as NSString).lastPathComponent)
                                                .font(DeckTypography.monoSm)
                                                .lineLimit(1)
                                        }
                                        .foregroundStyle(DeckTheme.onPrimaryContainer)
                                        .padding(.horizontal, 10)
                                        .padding(.vertical, 5)
                                        .background(DeckTheme.surface.opacity(0.65), in: Capsule())
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                        }
                    }
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 12)
                .background(
                    DeckTheme.primaryContainer.opacity(0.85),
                    in: UnevenRoundedRectangle(
                        topLeadingRadius: 24,
                        bottomLeadingRadius: 24,
                        bottomTrailingRadius: 6,
                        topTrailingRadius: 24,
                        style: .continuous
                    )
                )
                .shadow(color: .black.opacity(0.06), radius: 6, y: 2)
            }

        case .assistantMessage(let text, let isStreaming):
            VStack(alignment: .leading, spacing: 12) {
                HStack(spacing: 6) {
                    Image(systemName: "sparkles")
                        .font(.caption)
                        .foregroundStyle(DeckTheme.accent)
                    Text(agentName)
                        .font(.caption.weight(.medium))
                        .foregroundStyle(.secondary)
                }

                let mdBlocks = parseAssistantMarkdown(text)
                ForEach(Array(mdBlocks.enumerated()), id: \.offset) { _, block in
                    renderAssistantBlock(block)
                }

                let mdChips = extractMarkdownFileChips(from: text)
                if !mdChips.isEmpty {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            ForEach(mdChips, id: \.self) { file in
                                Button {
                                    onOpenReader(text, file)
                                } label: {
                                    HStack(spacing: 5) {
                                        Image(systemName: "doc.text")
                                            .font(.caption)
                                        Text(file)
                                            .font(.caption.monospaced())
                                    }
                                    .foregroundStyle(DeckTheme.accent)
                                    .padding(.horizontal, 12)
                                    .padding(.vertical, 6)
                                    .background(DeckTheme.surfaceContainer.opacity(0.85), in: Capsule())
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                }

                if isStreaming {
                    ProgressView()
                        .controlSize(.mini)
                } else {
                    HStack(spacing: 16) {
                        Button {
                            UIPasteboard.general.string = text
                            isCopied = true
                        } label: {
                            Image(systemName: isCopied ? "checkmark" : "doc.on.doc")
                                .font(.subheadline)
                                .foregroundStyle(isCopied ? DeckTheme.accent : .secondary)
                        }
                        .buttonStyle(.plain)

                        Button {
                            isLiked.toggle()
                        } label: {
                            Image(systemName: isLiked ? "hand.thumbsup.fill" : "hand.thumbsup")
                                .font(.subheadline)
                                .foregroundStyle(isLiked ? DeckTheme.accent : .secondary)
                        }
                        .buttonStyle(.plain)

                        ShareLink(item: text) {
                            Image(systemName: "square.and.arrow.up")
                                .font(.subheadline)
                                .foregroundStyle(.secondary)
                        }
                        .buttonStyle(.plain)
                    }
                    .padding(.top, 2)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.vertical, 4)

        case .thinking(let text):
            VStack(alignment: .leading, spacing: 6) {
                Button {
                    withAnimation(.easeInOut(duration: 0.15)) {
                        isExpanded.toggle()
                    }
                } label: {
                    HStack(spacing: 6) {
                        Image(systemName: "sparkles")
                            .font(.caption)
                        Text("思考过程")
                            .font(DeckTypography.labelMd)
                        Image(systemName: "chevron.right")
                            .font(.caption2.weight(.semibold))
                            .rotationEffect(.degrees(isExpanded ? 90 : 0))
                    }
                    .foregroundStyle(.secondary)
                }
                .buttonStyle(.plain)

                if isExpanded {
                    Text(text)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .padding(.leading, 18)
                }
            }

        case .toolCall(_, let name, let inputSummary, let output, let status):
            DisclosureGroup(isExpanded: $isExpanded) {
                VStack(alignment: .leading, spacing: 8) {
                    if !inputSummary.isEmpty {
                        Text(inputSummary)
                            .font(.caption2.monospaced())
                            .foregroundStyle(.secondary)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    if let output, !output.isEmpty {
                        Divider()
                        let lines = output.components(separatedBy: .newlines)
                        let isLong = lines.count > 8 || output.count > 450
                        let preview = isLong && !showFullToolOutput
                            ? lines.prefix(6).joined(separator: "\n") + "\n… (\(lines.count) lines)"
                            : output
                        Text(preview)
                            .font(.caption2.monospaced())
                            .foregroundStyle(.primary)
                            .frame(maxWidth: .infinity, alignment: .leading)
                        if isLong {
                            Button {
                                showFullToolOutput.toggle()
                            } label: {
                                Text(showFullToolOutput ? "收起输出" : "展开完整输出 (\(lines.count) 行)")
                                    .font(.caption2.weight(.medium))
                                    .foregroundStyle(DeckTheme.accent)
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
                .padding(.top, 6)
            } label: {
                HStack(spacing: 8) {
                    Image(systemName: status == "error" ? "xmark.circle.fill" : (status == "running" ? "bolt.circle.fill" : "checkmark.circle.fill"))
                        .foregroundStyle(status == "error" ? DeckTheme.danger : (status == "running" ? DeckTheme.running : DeckTheme.success))
                    Text(name)
                        .font(.caption.monospaced().weight(.semibold))
                    if !inputSummary.isEmpty {
                        Text(inputSummary.replacingOccurrences(of: "\n", with: " "))
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 9)
            .background(DeckTheme.surfaceContainerLow, in: RoundedRectangle(cornerRadius: 16, style: .continuous))

        case .systemNotice(let text, let isError):
            Label(text, systemImage: isError ? "exclamationmark.octagon.fill" : "info.circle")
                .font(.caption)
                .foregroundStyle(isError ? DeckTheme.danger : .secondary)
                .padding(10)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background((isError ? DeckTheme.danger : Color.secondary).opacity(0.1), in: RoundedRectangle(cornerRadius: 10))
        }
    }

    private enum AssistantMarkdownBlock {
        case heading(level: Int, text: String)
        case bullet(text: String)
        case ordered(index: String, text: String)
        case code(lang: String, content: String)
        case quote(text: String)
        case table(headers: [String], rows: [[String]])
        case hr
        case paragraph(text: String)
    }

    private func parseAssistantMarkdown(_ raw: String) -> [AssistantMarkdownBlock] {
        var blocks: [AssistantMarkdownBlock] = []
        let lines = raw.components(separatedBy: .newlines)
        var i = 0
        var paraBuf: [String] = []

        func flushPara() {
            let joined = paraBuf.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
            if !joined.isEmpty { blocks.append(.paragraph(text: joined)) }
            paraBuf.removeAll()
        }

        while i < lines.count {
            let line = lines[i]
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            if line.hasPrefix("```") {
                flushPara()
                let lang = String(line.dropFirst(3)).trimmingCharacters(in: .whitespaces)
                var codeLines: [String] = []
                i += 1
                while i < lines.count && !lines[i].hasPrefix("```") {
                    codeLines.append(lines[i])
                    i += 1
                }
                blocks.append(.code(lang: lang.isEmpty ? "code" : lang, content: codeLines.joined(separator: "\n")))
            } else if trimmed == "---" || trimmed == "***" {
                flushPara()
                blocks.append(.hr)
            } else if line.hasPrefix("#") {
                flushPara()
                let level = line.prefix(while: { $0 == "#" }).count
                let text = String(line.dropFirst(level)).trimmingCharacters(in: .whitespaces)
                if !text.isEmpty { blocks.append(.heading(level: min(level, 4), text: text)) }
            } else if line.hasPrefix("- ") || line.hasPrefix("* ") {
                flushPara()
                let text = String(line.dropFirst(2)).trimmingCharacters(in: .whitespaces)
                if !text.isEmpty { blocks.append(.bullet(text: text)) }
            } else if let dotRange = line.range(of: #"^\d+\.\s+"#, options: .regularExpression) {
                flushPara()
                let num = String(line[..<dotRange.lowerBound])
                let numLabel = num.isEmpty ? String(line[dotRange]).trimmingCharacters(in: .whitespaces) : num
                let text = String(line[dotRange.upperBound...]).trimmingCharacters(in: .whitespaces)
                if !text.isEmpty { blocks.append(.ordered(index: numLabel, text: text)) }
            } else if trimmed.hasPrefix("|") && i + 1 < lines.count && lines[i + 1].trimmingCharacters(in: .whitespaces).contains("---") {
                flushPara()
                let headers = splitTableRow(trimmed)
                i += 2
                var rows: [[String]] = []
                while i < lines.count && lines[i].trimmingCharacters(in: .whitespaces).hasPrefix("|") {
                    rows.append(splitTableRow(lines[i]))
                    i += 1
                }
                blocks.append(.table(headers: headers, rows: rows))
                continue
            } else if line.hasPrefix(">") {
                flushPara()
                let text = String(line.dropFirst()).trimmingCharacters(in: .whitespaces)
                if !text.isEmpty { blocks.append(.quote(text: text)) }
            } else if trimmed.isEmpty {
                flushPara()
            } else {
                paraBuf.append(line)
            }
            i += 1
        }
        flushPara()
        return blocks
    }

    private func splitTableRow(_ line: String) -> [String] {
        var s = line.trimmingCharacters(in: .whitespaces)
        if s.hasPrefix("|") { s.removeFirst() }
        if s.hasSuffix("|") { s.removeLast() }
        return s.components(separatedBy: "|").map { $0.trimmingCharacters(in: .whitespaces) }
    }

    @ViewBuilder
    private func renderAssistantBlock(_ block: AssistantMarkdownBlock) -> some View {
        switch block {
        case .heading(let level, let text):
            Text(LocalizedStringKey(text))
                .font(
                    level == 1 ? DeckTypography.headlineLg
                        : level == 2 ? DeckTypography.headlineMd
                        : level == 3 ? DeckTypography.titleLg
                        : DeckTypography.titleMd
                )
                .foregroundStyle(level >= 4 ? .secondary : .primary)
                .padding(.top, 2)

        case .bullet(let text):
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text("•")
                    .font(DeckTypography.bodyMd.weight(.semibold))
                    .foregroundStyle(.secondary)
                Text(LocalizedStringKey(text))
                    .font(DeckTypography.bodyMd)
                    .lineSpacing(4)
                    .textSelection(.enabled)
            }
            .padding(.leading, 4)

        case .ordered(let index, let text):
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(index)
                    .font(DeckTypography.bodyMd.weight(.semibold).monospacedDigit())
                    .foregroundStyle(DeckTheme.accent)
                Text(LocalizedStringKey(text))
                    .font(DeckTypography.bodyMd)
                    .lineSpacing(4)
                    .textSelection(.enabled)
            }
            .padding(.leading, 4)

        case .code(let lang, let content):
            if lang.lowercased() == "mermaid" {
                MermaidFlowchartView(source: content)
            } else if lang.lowercased() == "diff" {
                VStack(alignment: .leading, spacing: 0) {
                    HStack {
                        Text("diff · 差异对比")
                            .font(DeckTypography.monoSm)
                            .foregroundStyle(.secondary)
                        Spacer()
                    }
                    .padding(.horizontal, 12)
                    .padding(.vertical, 8)
                    .background(DeckTheme.surfaceContainer)

                    VStack(alignment: .leading, spacing: 2) {
                        ForEach(Array(content.components(separatedBy: .newlines).enumerated()), id: \.offset) { _, line in
                            let isAdd = line.hasPrefix("+") && !line.hasPrefix("+++")
                            let isDel = line.hasPrefix("-") && !line.hasPrefix("---")
                            Text(line.isEmpty ? " " : line)
                                .font(DeckTypography.monoSm)
                                .foregroundStyle(isDel ? DeckTheme.onErrorContainer : .primary)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .padding(.horizontal, 12)
                                .padding(.vertical, 2)
                                .background(
                                    isAdd ? DeckTheme.success.opacity(0.16)
                                        : isDel ? DeckTheme.errorContainer.opacity(0.6)
                                        : Color.clear
                                )
                        }
                    }
                    .padding(.vertical, 6)
                    .background(DeckTheme.surfaceContainerLow)
                }
                .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
            } else {
                VStack(alignment: .leading, spacing: 0) {
                    HStack {
                        Text(lang)
                            .font(DeckTypography.monoSm)
                            .foregroundStyle(.secondary)
                        Spacer()
                        Button("复制") {
                            UIPasteboard.general.string = content
                        }
                        .font(DeckTypography.labelMd)
                        .foregroundStyle(DeckTheme.accent)
                    }
                    .padding(.horizontal, 12)
                    .padding(.vertical, 8)
                    .background(DeckTheme.surfaceContainer)

                    ScrollView(.horizontal, showsIndicators: false) {
                        Text(content)
                            .font(DeckTypography.monoSm)
                            .foregroundStyle(.primary)
                            .padding(12)
                            .textSelection(.enabled)
                    }
                    .background(DeckTheme.surfaceContainerLow)
                }
                .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
            }

        case .table(let headers, let rows):
            VStack(spacing: 0) {
                HStack(spacing: 8) {
                    ForEach(Array(headers.enumerated()), id: \.offset) { _, h in
                        Text(h)
                            .font(DeckTypography.labelMd)
                            .foregroundStyle(.secondary)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
                .background(DeckTheme.surfaceContainer)

                ForEach(Array(rows.enumerated()), id: \.offset) { rIdx, row in
                    if rIdx > 0 {
                        Rectangle().fill(DeckTheme.outlineVariant.opacity(0.3)).frame(height: 1)
                    }
                    HStack(spacing: 8) {
                        ForEach(Array(row.enumerated()), id: \.offset) { _, cell in
                            Text(LocalizedStringKey(cell))
                                .font(DeckTypography.bodySm)
                                .foregroundStyle(.primary)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                    }
                    .padding(.horizontal, 12)
                    .padding(.vertical, 8)
                }
            }
            .background(DeckTheme.surfaceContainerLow)
            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))

        case .hr:
            Rectangle()
                .fill(DeckTheme.outlineVariant.opacity(0.45))
                .frame(height: 1)
                .padding(.vertical, 4)

        case .quote(let text):
            let upper = text.uppercased()
            let isTip = upper.hasPrefix("TIP") || upper.hasPrefix("[!TIP]")
            let isWarn = upper.hasPrefix("WARNING") || upper.hasPrefix("[!WARNING]")
            let isNote = upper.hasPrefix("NOTE") || upper.hasPrefix("[!NOTE]")
            let barColor = isTip ? DeckTheme.success : (isWarn ? DeckTheme.danger : DeckTheme.accent)
            let bgColor = isTip
                ? DeckTheme.success.opacity(0.14)
                : isWarn ? DeckTheme.errorContainer.opacity(0.5) : DeckTheme.primaryContainer.opacity(0.4)
            let badge = isTip ? "TIP" : (isWarn ? "WARNING" : (isNote ? "NOTE" : nil))
            let cleaned = text
                .replacingOccurrences(of: #"^\[!(?:NOTE|TIP|WARNING|IMPORTANT)\]\s*"#, with: "", options: .regularExpression)
                .replacingOccurrences(of: #"^(?:NOTE|TIP|WARNING|IMPORTANT)\s*[:：]?\s*"#, with: "", options: .regularExpression)

            HStack(spacing: 12) {
                RoundedRectangle(cornerRadius: 2)
                    .fill(barColor)
                    .frame(width: 4)
                VStack(alignment: .leading, spacing: 4) {
                    if let badge {
                        Text(badge)
                            .font(DeckTypography.labelMd.weight(.semibold))
                            .foregroundStyle(barColor)
                    }
                    Text(LocalizedStringKey(cleaned))
                        .font(DeckTypography.bodySm)
                        .foregroundStyle(isWarn ? DeckTheme.onErrorContainer : .primary)
                }
                .padding(.vertical, 10)
            }
            .padding(.trailing, 12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(bgColor, in: RoundedRectangle(cornerRadius: 14, style: .continuous))

        case .paragraph(let text):
            Text(LocalizedStringKey(text))
                .font(DeckTypography.bodyMd)
                .lineSpacing(4)
                .foregroundStyle(.primary)
                .textSelection(.enabled)
        }
    }

    private func parseUserBubble(_ raw: String) -> (body: String, images: [String], files: [String]) {
        var images: [String] = []
        var body = raw

        if let imgRegex = try? NSRegularExpression(pattern: #"!\[[^\]]*\]\(([^)]+)\)"#) {
            let ns = body as NSString
            let matches = imgRegex.matches(in: body, range: NSRange(location: 0, length: ns.length))
            for m in matches.reversed() {
                images.insert(ns.substring(with: m.range(at: 1)).trimmingCharacters(in: .whitespaces), at: 0)
                body = (body as NSString).replacingCharacters(in: m.range, with: "")
            }
        }

        var files: [String] = []
        var seen = Set<String>()
        if let fileRegex = try? NSRegularExpression(pattern: #"(?:@|file://)?([A-Za-z0-9_./-]+\.[A-Za-z0-9]{1,8})\b"#) {
            let ns = body as NSString
            for m in fileRegex.matches(in: body, range: NSRange(location: 0, length: ns.length)) {
                let path = ns.substring(with: m.range(at: 1))
                if seen.insert(path).inserted {
                    files.append(path)
                }
            }
        }

        return (body.trimmingCharacters(in: .whitespacesAndNewlines), images, files)
    }

    @ViewBuilder
    private func userImageView(src: String) -> some View {
        if src.hasPrefix("data:image/"),
           let comma = src.firstIndex(of: ","),
           let data = Data(base64Encoded: String(src[src.index(after: comma)...])),
           let uiImg = UIImage(data: data) {
            Image(uiImage: uiImg)
                .resizable()
                .scaledToFill()
                .frame(maxWidth: 220, maxHeight: 170)
                .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        } else if let url = URL(string: src), src.hasPrefix("http") {
            AsyncImage(url: url) { phase in
                if case .success(let image) = phase {
                    image
                        .resizable()
                        .scaledToFill()
                        .frame(maxWidth: 220, maxHeight: 170)
                        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                }
            }
        }
    }

    private func extractMarkdownFileChips(from text: String) -> [String] {
        guard let regex = try? NSRegularExpression(pattern: "([A-Za-z0-9_./-]+\\.md)\\b") else { return [] }
        let ns = text as NSString
        let matches = regex.matches(in: text, range: NSRange(location: 0, length: ns.length))
        var seen = Set<String>()
        var out: [String] = []
        for m in matches {
            let s = ns.substring(with: m.range(at: 1))
            if seen.insert(s).inserted { out.append(s) }
            if out.count >= 4 { break }
        }
        return out
    }
}
