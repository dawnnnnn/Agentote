import SwiftUI

struct SessionDetailView: View {
    @Environment(AppStore.self) private var store
    let session: SessionSummary
    var onToggleSidebar: (() -> Void)? = nil

    @State private var showDiff = false
    @State private var showArtifacts = false
    @State private var showFiles = false
    @State private var showTerminal = false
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
            // Compact metadata ribbon
            HStack(spacing: 8) {
                AgentBadge(agent: session.agent)
                StatusPill(status: session.status)
                if let branch = session.branch {
                    Label(branch, systemImage: "arrow.triangle.branch")
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                }
                Spacer()
                if store.loadingSessionIds.contains(session.id) {
                    HStack(spacing: 4) {
                        ProgressView()
                            .controlSize(.mini)
                        Text("Syncing")
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                    }
                } else if let model = session.model {
                    Text(model)
                        .font(.caption2.monospaced())
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 8)
            .background(.bar)

            Divider()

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
                            LazyVStack(alignment: .leading, spacing: 12) {
                                ForEach(entries) { entry in
                                    TimelineRowView(entry: entry)
                                        .id(entry.id)
                                }
                            }
                            .padding(16)
                        }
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
            }

            Divider()

            if session.readOnly {
                HStack(spacing: 8) {
                    Image(systemName: "eye.fill")
                        .foregroundStyle(DeckTheme.antigravityColor)
                    Text("Live desktop mirror")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    Spacer()
                    Button("Artifacts") { showArtifacts = true }
                        .font(.caption.weight(.semibold))
                        .buttonStyle(.bordered)
                        .controlSize(.small)

                    Menu {
                        Button {
                            Task { await takeOver(with: .antigravity) }
                        } label: {
                            Label("Take Over with Antigravity", systemImage: "bolt.fill")
                        }
                        Button {
                            Task { await takeOver(with: .claude) }
                        } label: {
                            Label("Take Over with Claude", systemImage: "sparkles")
                        }
                        Button {
                            Task { await takeOver(with: .codex) }
                        } label: {
                            Label("Take Over with Codex", systemImage: "terminal.fill")
                        }
                    } label: {
                        if isTakingOver {
                            ProgressView().controlSize(.small)
                        } else {
                            Text("Take Over")
                                .font(.caption.weight(.semibold))
                        }
                    }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.small)
                    .disabled(isTakingOver)
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 12)
                .background(.bar)
            } else {
                composerAutocompleteBar

                HStack(alignment: .bottom, spacing: 10) {
                    Button {
                        dictation.toggle { spoken in
                            store.draftBySession[session.id] = spoken
                        }
                    } label: {
                        Image(systemName: dictation.isRecording ? "waveform.circle.fill" : "mic.circle.fill")
                            .font(.title3)
                            .foregroundStyle(dictation.isRecording ? DeckTheme.danger : .secondary)
                    }

                    TextField(
                        dictation.isRecording ? "Listening…" : "输入指令、@引用文件或 / 快捷命令…",
                        text: draftBinding,
                        axis: .vertical
                    )
                    .lineLimit(1...5)
                    .textFieldStyle(.plain)
                    .padding(.vertical, 6)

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
                    } else {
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
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
                .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 22, style: .continuous)
                        .strokeBorder(DeckTheme.outlineVariant.opacity(0.5), lineWidth: 0.75)
                )
                .shadow(color: .black.opacity(0.08), radius: 12, y: 4)
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
            }
        }
        .background(DeckTheme.surface)
        .task(id: session.id) {
            workspaceFiles = []
            guard !session.readOnly else { return }
            if let res = try? await store.browseFiles(sessionId: session.id, path: "") {
                workspaceFiles = res.entries ?? []
            }
        }
        .navigationTitle(session.title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if let onToggleSidebar {
                ToolbarItem(placement: .topBarLeading) {
                    Button(action: onToggleSidebar) {
                        Image(systemName: "line.3.horizontal")
                            .font(.body.weight(.medium))
                    }
                }
            }
            ToolbarItemGroup(placement: .topBarTrailing) {
                Menu {
                    Button {
                        showFiles = true
                    } label: {
                        Label("Browse Files", systemImage: "folder")
                    }
                    Button {
                        showTerminal = true
                    } label: {
                        Label("Quick Terminal", systemImage: "terminal")
                    }
                    if session.agent == .antigravity {
                        Button {
                            showArtifacts = true
                        } label: {
                            Label("Artifacts", systemImage: "doc.richtext")
                        }
                    }
                } label: {
                    Image(systemName: "ellipsis.circle")
                }

                Button {
                    showDiff = true
                } label: {
                    Image(systemName: "chevron.left.forwardslash.chevron.right")
                }
            }
        }
        .sheet(isPresented: $showDiff) {
            DiffSheetView(sessionId: session.id)
        }
        .sheet(isPresented: $showArtifacts) {
            ArtifactsSheetView(sessionId: session.id)
        }
        .sheet(isPresented: $showFiles) {
            FilesSheetView(sessionId: session.id)
        }
        .sheet(isPresented: $showTerminal) {
            QuickTerminalSheetView(sessionId: session.id)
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
}

private struct TimelineRowView: View {
    let entry: TimelineEntry
    @State private var isExpanded = false

    var body: some View {
        switch entry.kind {
        case .userMessage(let text):
            HStack {
                Spacer(minLength: 44)
                Text(text)
                    .font(.body)
                    .foregroundStyle(DeckTheme.onPrimaryContainer)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 11)
                    .background(
                        DeckTheme.primaryContainer.opacity(0.88),
                        in: UnevenRoundedRectangle(
                            topLeadingRadius: 20,
                            bottomLeadingRadius: 20,
                            bottomTrailingRadius: 6,
                            topTrailingRadius: 20,
                            style: .continuous
                        )
                    )
                    .overlay(
                        UnevenRoundedRectangle(
                            topLeadingRadius: 20,
                            bottomLeadingRadius: 20,
                            bottomTrailingRadius: 6,
                            topTrailingRadius: 20,
                            style: .continuous
                        )
                        .strokeBorder(DeckTheme.accent.opacity(0.18), lineWidth: 0.75)
                    )
            }

        case .assistantMessage(let text, let isStreaming):
            VStack(alignment: .leading, spacing: 6) {
                Text(LocalizedStringKey(text))
                    .font(.body)
                    .lineSpacing(3)
                    .textSelection(.enabled)
                if isStreaming {
                    ProgressView()
                        .controlSize(.mini)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.vertical, 4)

        case .thinking(let text):
            DisclosureGroup(isExpanded: $isExpanded) {
                Text(text)
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.top, 6)
            } label: {
                Label("Thinking", systemImage: "brain.head.profile")
                    .font(.caption.weight(.medium))
                    .foregroundStyle(.secondary)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .background(Color(.tertiarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 12))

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
                        Text(output)
                            .font(.caption2.monospaced())
                            .foregroundStyle(.primary)
                            .frame(maxWidth: .infinity, alignment: .leading)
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
            .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 12))
            .overlay(
                RoundedRectangle(cornerRadius: 12)
                    .stroke(Color.primary.opacity(0.06), lineWidth: 0.5)
            )

        case .systemNotice(let text, let isError):
            Label(text, systemImage: isError ? "exclamationmark.octagon.fill" : "info.circle")
                .font(.caption)
                .foregroundStyle(isError ? DeckTheme.danger : .secondary)
                .padding(10)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background((isError ? DeckTheme.danger : Color.secondary).opacity(0.1), in: RoundedRectangle(cornerRadius: 10))
        }
    }
}
