import AppKit
import SwiftUI

struct HomeComposerView: View {
    @Environment(MacStore.self) private var store
    @Binding var cwd: String

    @State private var prompt = ""
    @State private var agent: AgentKind = .claude
    @State private var permissionMode = "default"
    @State private var model = ""
    @State private var isSubmitting = false
    @State private var errorMessage: String?

    var body: some View {
        VStack(spacing: 22) {
            Spacer()

            Text("Agent 应该从哪里开始？")
                .font(.system(size: 30, weight: .semibold))
                .foregroundStyle(.primary)

            VStack(alignment: .leading, spacing: 12) {
                // Composer card
                VStack(spacing: 0) {
                    ZStack(alignment: .topLeading) {
                        if prompt.isEmpty {
                            Text("描述任务...")
                                .font(.body)
                                .foregroundStyle(.tertiary)
                                .padding(.top, 8)
                                .padding(.leading, 5)
                                .allowsHitTesting(false)
                        }
                        TextEditor(text: $prompt)
                            .font(.body)
                            .scrollContentBackground(.hidden)
                            .frame(minHeight: 74, maxHeight: 160)
                    }
                    .padding(.horizontal, 14)
                    .padding(.top, 12)

                    HStack(spacing: 12) {
                        // Device + Agent picker
                        Menu {
                            ForEach(AgentKind.allCases) { kind in
                                Button {
                                    agent = kind
                                } label: {
                                    Label(kind.displayName, systemImage: kind.symbolName)
                                }
                            }
                        } label: {
                            HStack(spacing: 6) {
                                Image(systemName: "desktopcomputer")
                                    .font(.caption)
                                Text(store.deviceDisplayName.replacingOccurrences(of: " (本机)", with: ""))
                                Text("·")
                                Image(systemName: agent.symbolName)
                                    .foregroundStyle(MacTheme.color(for: agent))
                                Text(agent.displayName)
                                Image(systemName: "chevron.down")
                                    .font(.caption2)
                            }
                            .font(.caption.weight(.medium))
                            .foregroundStyle(.secondary)
                        }
                        .menuStyle(.borderlessButton)

                        if agent == .claude {
                            Menu {
                                Button("询问权限") { permissionMode = "default" }
                                Button("自动接受编辑") { permissionMode = "acceptEdits" }
                                Button("仅规划 (Plan)") { permissionMode = "plan" }
                            } label: {
                                HStack(spacing: 4) {
                                    Circle()
                                        .fill(.secondary)
                                        .frame(width: 5, height: 5)
                                    Text(permissionLabel)
                                    Image(systemName: "chevron.down")
                                        .font(.caption2)
                                }
                                .font(.caption)
                                .foregroundStyle(.secondary)
                            }
                            .menuStyle(.borderlessButton)

                            Menu {
                                Button("Default (recommended)") { model = "" }
                                Button("Sonnet") { model = "sonnet" }
                                Button("Opus") { model = "opus" }
                                Button("Haiku") { model = "haiku" }
                            } label: {
                                HStack(spacing: 4) {
                                    Text(model.isEmpty ? "Default (recommended)" : model)
                                    Image(systemName: "chevron.down")
                                        .font(.caption2)
                                }
                                .font(.caption)
                                .foregroundStyle(.secondary)
                            }
                            .menuStyle(.borderlessButton)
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
                                        .font(.subheadline.weight(.bold))
                                }
                            }
                            .foregroundStyle(canSubmit ? Color(.windowBackgroundColor) : Color.secondary)
                            .frame(width: 30, height: 30)
                            .background(canSubmit ? Color.primary : Color.primary.opacity(0.12), in: Circle())
                        }
                        .buttonStyle(.plain)
                        .disabled(!canSubmit || isSubmitting)
                        .keyboardShortcut(.return, modifiers: .command)
                    }
                    .padding(.horizontal, 14)
                    .padding(.bottom, 12)
                    .padding(.top, 6)
                }
                .background(Color.primary.opacity(0.05), in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 16, style: .continuous)
                        .stroke(Color.primary.opacity(0.12), lineWidth: 1)
                )

                // Directory picker pill below composer
                HStack(spacing: 8) {
                    Menu {
                        ForEach(store.workspaces) { ws in
                            Button {
                                cwd = ws.path
                            } label: {
                                Label(ws.name, systemImage: "folder")
                            }
                        }
                        Divider()
                        Button("选择其他文件夹…") {
                            pickFolder()
                        }
                    } label: {
                        HStack(spacing: 6) {
                            Image(systemName: "folder")
                            Text("项目目录")
                                .fontWeight(.medium)
                            Text(cwd)
                                .foregroundStyle(.secondary)
                                .lineLimit(1)
                            Image(systemName: "chevron.down")
                                .font(.caption2)
                                .foregroundStyle(.secondary)
                        }
                        .font(.caption)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 6)
                        .background(Color.primary.opacity(0.05), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                        .overlay(
                            RoundedRectangle(cornerRadius: 8, style: .continuous)
                                .stroke(Color.primary.opacity(0.1), lineWidth: 1)
                        )
                    }
                    .menuStyle(.borderlessButton)

                    if let errorMessage {
                        Text(errorMessage)
                            .font(.caption)
                            .foregroundStyle(MacTheme.danger)
                            .lineLimit(1)
                    }
                }
            }
            .frame(maxWidth: 660)
            .padding(.horizontal, 32)

            Spacer()
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private var canSubmit: Bool {
        !prompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !cwd.isEmpty
    }

    private var permissionLabel: String {
        switch permissionMode {
        case "acceptEdits": return "自动接受编辑"
        case "plan": return "仅规划"
        default: return "询问权限"
        }
    }

    private func pickFolder() {
        let panel = NSOpenPanel()
        panel.canChooseFiles = false
        panel.canChooseDirectories = true
        panel.allowsMultipleSelection = false
        if panel.runModal() == .OK, let url = panel.url {
            cwd = url.path
        }
    }

    private func submit() async {
        let text = prompt.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        isSubmitting = true
        errorMessage = nil
        do {
            _ = try await store.createSession(
                agent: agent,
                cwd: cwd,
                title: nil,
                model: model.isEmpty ? nil : model,
                prompt: text,
                worktree: false,
                permissionMode: permissionMode
            )
            prompt = ""
        } catch {
            errorMessage = error.localizedDescription
        }
        isSubmitting = false
    }
}
