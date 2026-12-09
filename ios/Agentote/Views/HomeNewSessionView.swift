import SwiftUI

struct HomeNewSessionView: View {
    @Environment(AppStore.self) private var store

    var initialCwd: String? = nil
    var onToggleSidebar: (() -> Void)? = nil
    var onOpenSettings: () -> Void

    @State private var agent: AgentKind = .claude
    @State private var cwd: String = ""
    @State private var model: String = ""
    @State private var prompt: String = ""
    @State private var worktree: Bool = false
    @State private var baseBranch: String = ""
    @State private var branches: [String] = []
    @State private var permissionMode: String = "default"
    @State private var isSubmitting: Bool = false
    @State private var errorMessage: String? = nil

    @State private var showCustomCwdAlert: Bool = false
    @State private var customCwdDraft: String = ""
    @FocusState private var isPromptFocused: Bool

    private var effectiveCwd: String {
        if !cwd.isEmpty { return cwd }
        return store.workspaces.first?.path ?? ""
    }

    private var modelOptions: [(value: String, label: String)] {
        switch agent {
        case .claude:
            return [
                ("", "Default (recommended)"),
                ("opus", "Claude Opus 4"),
                ("sonnet", "Claude Sonnet 4"),
                ("haiku", "Claude Haiku"),
            ]
        case .codex:
            return [
                ("", "Codex Default"),
                ("o3", "o3"),
                ("gpt-5", "GPT-5"),
            ]
        case .antigravity:
            return [
                ("", "Antigravity Default"),
                ("gemini-2.5-pro", "Gemini 2.5 Pro"),
            ]
        case .deepseek:
            return [
                ("", "DeepSeek Default"),
                ("deepseek-reasoner", "DeepSeek Reasoner"),
                ("deepseek-chat", "DeepSeek Chat"),
            ]
        }
    }

    private var selectedModelLabel: String {
        modelOptions.first(where: { $0.value == model })?.label ?? (model.isEmpty ? "Default" : model)
    }

    private var canSubmit: Bool {
        !isSubmitting
            && !effectiveCwd.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            && !prompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    var body: some View {
        VStack(spacing: 0) {
            // Top Liquid Glass Floating Controls matching Stitch node_7622347159726029360
            HStack(spacing: 10) {
                if let onToggleSidebar {
                    Button(action: onToggleSidebar) {
                        Image(systemName: "line.3.horizontal")
                            .font(.subheadline.weight(.medium))
                            .foregroundStyle(.secondary)
                            .frame(width: 40, height: 40)
                            .background(DeckTheme.surfaceContainer.opacity(0.85), in: Circle())
                            .shadow(color: .black.opacity(0.05), radius: 6, y: 2)
                    }
                    .buttonStyle(.plain)
                }

                Spacer()

                // Right Pill Action Capsule (Folder + More)
                HStack(spacing: 4) {
                    Menu {
                        ForEach(store.workspaces) { ws in
                            Button {
                                cwd = ws.path
                            } label: {
                                if effectiveCwd == ws.path {
                                    Label(ws.name, systemImage: "checkmark")
                                } else {
                                    Text(ws.name)
                                }
                            }
                        }
                        if !store.workspaces.isEmpty {
                            Divider()
                        }
                        Button {
                            customCwdDraft = effectiveCwd
                            showCustomCwdAlert = true
                        } label: {
                            Label("输入自定义路径…", systemImage: "folder.badge.plus")
                        }
                    } label: {
                        Image(systemName: "folder")
                            .font(.subheadline.weight(.medium))
                            .foregroundStyle(.secondary)
                            .frame(width: 36, height: 36)
                    }

                    Menu {
                        Toggle(isOn: $worktree) {
                            Label("Git Worktree 隔离", systemImage: "arrow.triangle.branch")
                        }
                        Menu("权限模式") {
                            Button {
                                permissionMode = "default"
                            } label: {
                                Label("询问权限", systemImage: permissionMode == "default" ? "checkmark" : "")
                            }
                            Button {
                                permissionMode = "acceptEdits"
                            } label: {
                                Label("自动接受编辑", systemImage: permissionMode == "acceptEdits" ? "checkmark" : "")
                            }
                            Button {
                                permissionMode = "plan"
                            } label: {
                                Label("仅规划 (Plan)", systemImage: permissionMode == "plan" ? "checkmark" : "")
                            }
                        }
                        Divider()
                        Button(action: onOpenSettings) {
                            Label("设置与配对", systemImage: "gearshape")
                        }
                    } label: {
                        Image(systemName: "ellipsis")
                            .font(.subheadline.weight(.medium))
                            .foregroundStyle(.secondary)
                            .frame(width: 36, height: 36)
                    }
                }
                .padding(.horizontal, 4)
                .padding(.vertical, 3)
                .background(DeckTheme.surfaceContainer.opacity(0.85), in: Capsule())
                .shadow(color: .black.opacity(0.05), radius: 6, y: 2)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 10)
            .background {
                Rectangle()
                    .fill(.ultraThinMaterial)
                    .overlay(DeckTheme.surface.opacity(0.75))
                    .ignoresSafeArea(edges: .top)
            }
            .simultaneousGesture(TapGesture().onEnded { isPromptFocused = false })

            // Center Hero: Device Identity & Empty State Prompt
            VStack(spacing: 0) {
                Spacer(minLength: 16)

                VStack(alignment: .leading, spacing: 10) {
                    RoundedRectangle(cornerRadius: 14, style: .continuous)
                        .fill(DeckTheme.primaryContainer.opacity(0.7))
                        .frame(width: 40, height: 40)
                        .overlay {
                            Image(systemName: "sparkles")
                                .font(.system(size: 18, weight: .semibold))
                                .foregroundStyle(DeckTheme.accent)
                        }

                    Text(store.deviceDisplayName.isEmpty ? "Agentote" : store.deviceDisplayName)
                        .font(.system(size: 28, weight: .semibold, design: .rounded))
                        .foregroundStyle(.primary)
                        .overlay(alignment: .bottomLeading) {
                            Rectangle()
                                .fill(DeckTheme.accent.opacity(0.45))
                                .frame(height: 2)
                                .offset(y: 6)
                        }
                        .padding(.bottom, 4)

                    if store.token.isEmpty {
                        Text("尚未连接桌面端或 Hub，请先扫码配对设备后开始。")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                            .padding(.top, 2)

                        Button(action: onOpenSettings) {
                            Label("配对设备", systemImage: "qrcode.viewfinder")
                                .font(.subheadline.weight(.medium))
                                .padding(.horizontal, 14)
                                .padding(.vertical, 8)
                                .background(DeckTheme.primaryContainer, in: Capsule())
                                .foregroundStyle(DeckTheme.onPrimaryContainer)
                        }
                        .buttonStyle(.plain)
                        .padding(.top, 4)
                    } else {
                        Text("选择工作目录、Agent Harness 与模型，立即发起新会话。")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                            .padding(.top, 2)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 24)

                Spacer(minLength: 16)
            }
            .contentShape(Rectangle())
            .onTapGesture {
                isPromptFocused = false
            }

            // Bottom Docked Workspace Controls + Liquid Glass Composer
            VStack(alignment: .leading, spacing: 12) {
                // 1. Working Directory Selector (Flat Dropdown)
                Menu {
                    ForEach(store.workspaces) { ws in
                        Button {
                            cwd = ws.path
                        } label: {
                            Label(
                                "\(ws.name)  (\(ws.path))",
                                systemImage: effectiveCwd == ws.path ? "checkmark" : "folder"
                            )
                        }
                    }
                    if !store.workspaces.isEmpty {
                        Divider()
                    }
                    Button {
                        customCwdDraft = effectiveCwd
                        showCustomCwdAlert = true
                    } label: {
                        Label("输入自定义路径…", systemImage: "pencil")
                    }
                } label: {
                    HStack(spacing: 6) {
                        Image(systemName: "folder")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                        Text("工作目录")
                            .font(.subheadline.weight(.medium))
                            .foregroundStyle(.primary)
                        Text(effectiveCwd.isEmpty ? "请选择目录" : effectiveCwd)
                            .font(.caption.monospaced())
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                            .truncationMode(.middle)
                        Image(systemName: "chevron.down")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(.secondary)
                    }
                    .padding(.horizontal, 6)
                    .padding(.vertical, 4)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)

                // 2. Harness & Model Selectors
                HStack(spacing: 8) {
                    // Harness Selector
                    Menu {
                        ForEach(AgentKind.allCases, id: \.self) { kind in
                            Button {
                                agent = kind
                                model = ""
                            } label: {
                                if agent == kind {
                                    Label(kind.displayName, systemImage: "checkmark")
                                } else {
                                    Text(kind.displayName)
                                }
                            }
                        }
                    } label: {
                        HStack(spacing: 6) {
                            Circle()
                                .fill(DeckTheme.color(for: agent))
                                .frame(width: 8, height: 8)
                            Text(agent.displayName)
                                .font(.caption.weight(.medium))
                                .foregroundStyle(.primary)
                            Image(systemName: "chevron.down")
                                .font(.caption2.weight(.semibold))
                                .foregroundStyle(.secondary)
                        }
                        .padding(.horizontal, 12)
                        .padding(.vertical, 7)
                        .background(DeckTheme.surfaceContainer, in: Capsule())
                    }
                    .buttonStyle(.plain)

                    // Model Selector
                    Menu {
                        ForEach(modelOptions, id: \.value) { opt in
                            Button {
                                model = opt.value
                            } label: {
                                if model == opt.value {
                                    Label(opt.label, systemImage: "checkmark")
                                } else {
                                    Text(opt.label)
                                }
                            }
                        }
                    } label: {
                        HStack(spacing: 5) {
                            Image(systemName: "brain.head.profile")
                                .font(.caption)
                                .foregroundStyle(DeckTheme.accent)
                            Text(selectedModelLabel)
                                .font(.caption.weight(.medium))
                                .foregroundStyle(DeckTheme.onPrimaryContainer)
                                .lineLimit(1)
                            Image(systemName: "chevron.down")
                                .font(.caption2.weight(.semibold))
                                .foregroundStyle(DeckTheme.onPrimaryContainer.opacity(0.8))
                        }
                        .padding(.horizontal, 12)
                        .padding(.vertical, 7)
                        .background(DeckTheme.primaryContainer.opacity(0.75), in: Capsule())
                    }
                    .buttonStyle(.plain)

                    if worktree {
                        Text("Worktree")
                            .font(.caption2.weight(.medium))
                            .foregroundStyle(DeckTheme.accent)
                            .padding(.horizontal, 8)
                            .padding(.vertical, 5)
                            .background(DeckTheme.primaryContainer.opacity(0.45), in: Capsule())

                        if !branches.isEmpty {
                            Menu {
                                Button(store.l("基于当前 HEAD", "From current HEAD")) {
                                    baseBranch = ""
                                }
                                Divider()
                                ForEach(branches, id: \.self) { b in
                                    Button(b) { baseBranch = b }
                                }
                            } label: {
                                Text(baseBranch.isEmpty ? "HEAD" : baseBranch)
                                    .font(.caption2.weight(.medium))
                                    .foregroundStyle(.secondary)
                                    .padding(.horizontal, 8)
                                    .padding(.vertical, 5)
                                    .background(DeckTheme.surfaceContainerLow, in: Capsule())
                            }
                        }
                    }
                }

                if store.hasActiveSessionConflict(cwd: cwd) && !worktree {
                    HStack(spacing: 6) {
                        Image(systemName: "exclamationmark.triangle.fill")
                            .font(.caption)
                            .foregroundStyle(DeckTheme.attention)
                        Text(store.l("当前目录已有运行中会话，建议开启 Worktree 隔离", "Active session in this folder; enable Worktree to isolate"))
                            .font(.caption)
                            .foregroundStyle(.secondary)
                        Spacer()
                        Button(store.l("开启", "Enable")) {
                            worktree = true
                        }
                        .font(.caption.weight(.medium))
                    }
                    .padding(.horizontal, 4)
                }

                if let errorMessage {
                    Text(errorMessage)
                        .font(.caption)
                        .foregroundStyle(DeckTheme.danger)
                        .padding(.horizontal, 4)
                }

                // 3. Liquid Glass Task Composer Card
                VStack(alignment: .leading, spacing: 8) {
                    TextField("描述你的任务...", text: $prompt, axis: .vertical)
                        .focused($isPromptFocused)
                        .lineLimit(2...6)
                        .font(.body)
                        .submitLabel(.send)
                        .onSubmit {
                            if canSubmit {
                                Task { await submit() }
                            }
                        }

                    HStack {
                        Menu {
                            Toggle(isOn: $worktree) {
                                Label("Git Worktree 隔离", systemImage: "arrow.triangle.branch")
                            }
                            Divider()
                            Button {
                                permissionMode = "default"
                            } label: {
                                Label("询问权限", systemImage: permissionMode == "default" ? "checkmark" : "")
                            }
                            Button {
                                permissionMode = "acceptEdits"
                            } label: {
                                Label("自动接受编辑", systemImage: permissionMode == "acceptEdits" ? "checkmark" : "")
                            }
                            Button {
                                permissionMode = "plan"
                            } label: {
                                Label("仅规划 (Plan)", systemImage: permissionMode == "plan" ? "checkmark" : "")
                            }
                        } label: {
                            Image(systemName: "plus")
                                .font(.subheadline.weight(.medium))
                                .foregroundStyle(.primary)
                                .frame(width: 36, height: 36)
                                .background(DeckTheme.surfaceContainer.opacity(0.75), in: Circle())
                        }

                        Spacer()

                        Button {
                            Task { await submit() }
                        } label: {
                            Group {
                                if isSubmitting {
                                    ProgressView()
                                        .controlSize(.small)
                                } else {
                                    Image(systemName: "arrow.up")
                                        .font(.subheadline.weight(.semibold))
                                        .foregroundStyle(canSubmit ? DeckTheme.onAccent : Color.secondary)
                                }
                            }
                            .frame(width: 36, height: 36)
                            .background(
                                canSubmit ? DeckTheme.accent : DeckTheme.surfaceContainerHighest,
                                in: Circle()
                            )
                        }
                        .disabled(!canSubmit)
                    }
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 12)
                .background(
                    DeckTheme.surfaceContainerLow.opacity(0.94),
                    in: RoundedRectangle(cornerRadius: 28, style: .continuous)
                )
                .shadow(color: .black.opacity(0.08), radius: 12, y: 3)
            }
            .padding(.horizontal, 16)
            .padding(.bottom, 12)
        }
        .background(DeckTheme.surface.ignoresSafeArea())
        .toolbar(.hidden, for: .navigationBar)
        .onAppear {
            if let initialCwd, !initialCwd.isEmpty {
                cwd = initialCwd
            } else if cwd.isEmpty, let first = store.workspaces.first {
                cwd = first.path
            }
        }
        .onChange(of: initialCwd) { _, newValue in
            if let newValue, !newValue.isEmpty {
                cwd = newValue
            }
        }
        .onChange(of: worktree) { _, enabled in
            if enabled {
                let target = effectiveCwd
                Task { branches = await store.fetchBranches(cwd: target) }
            }
        }
        .alert("输入工作目录路径", isPresented: $showCustomCwdAlert) {
            TextField("/Users/you/project", text: $customCwdDraft)
                .autocorrectionDisabled()
                .textInputAutocapitalization(.never)
            Button("取消", role: .cancel) {}
            Button("确定") {
                let trimmed = customCwdDraft.trimmingCharacters(in: .whitespacesAndNewlines)
                if !trimmed.isEmpty {
                    cwd = trimmed
                }
            }
        }
    }

    private func submit() async {
        let targetCwd = effectiveCwd.trimmingCharacters(in: .whitespacesAndNewlines)
        let text = prompt.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !targetCwd.isEmpty, !text.isEmpty else { return }

        isSubmitting = true
        errorMessage = nil
        do {
            _ = try await store.createSession(
                agent: agent,
                cwd: targetCwd,
                title: nil,
                model: model,
                prompt: text,
                worktree: worktree,
                baseBranch: baseBranch.isEmpty ? nil : baseBranch,
                permissionMode: permissionMode
            )
            prompt = ""
        } catch {
            errorMessage = error.localizedDescription
        }
        isSubmitting = false
    }
}
