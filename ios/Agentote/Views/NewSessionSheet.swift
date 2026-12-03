import SwiftUI

struct NewSessionSheet: View {
    @Environment(AppStore.self) private var store
    @Environment(\.dismiss) private var dismiss

    var initialCwd: String? = nil

    @State private var agent: AgentKind = .claude
    @State private var cwd = ""
    @State private var title = ""
    @State private var prompt = ""
    @State private var model = ""
    @State private var worktree = false
    @State private var permissionMode = "default"
    @State private var isSubmitting = false
    @State private var errorMessage: String?

    var body: some View {
        NavigationStack {
            Form {
                Section("Agent") {
                    Picker("Engine", selection: $agent) {
                        Text("Claude").tag(AgentKind.claude)
                        Text("Codex").tag(AgentKind.codex)
                        Text("AGY").tag(AgentKind.antigravity)
                    }
                    .pickerStyle(.segmented)
                }

                Section("Mac mini Workspace") {
                    if !store.workspaces.isEmpty {
                        Picker("Quick Pick", selection: $cwd) {
                            ForEach(store.workspaces) { ws in
                                Text(ws.name).tag(ws.path)
                            }
                        }
                    }
                    TextField("/Users/you/project", text: $cwd)
                        .font(.footnote.monospaced())
                        .autocorrectionDisabled()
                        .textInputAutocapitalization(.never)
                }

                Section("Task") {
                    TextField("Title (optional)", text: $title)
                    TextField("Initial prompt…", text: $prompt, axis: .vertical)
                        .lineLimit(3...6)
                }

                if agent == .claude {
                    Section("Claude Code Options") {
                        TextField("Model alias (e.g. sonnet, opus)", text: $model)
                            .autocorrectionDisabled()
                            .textInputAutocapitalization(.never)
                        Picker("Permission Mode", selection: $permissionMode) {
                            Text("Ask on iPhone (Host)").tag("default")
                            Text("Accept Edits").tag("acceptEdits")
                            Text("Plan Only").tag("plan")
                        }
                        Toggle("Isolate in Git Worktree", isOn: $worktree)
                    }
                }

                if let errorMessage {
                    Section {
                        Text(errorMessage)
                            .font(.caption)
                            .foregroundStyle(DeckTheme.danger)
                    }
                }
            }
            .navigationTitle("New Session")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Launch") {
                        Task { await submit() }
                    }
                    .disabled(cwd.trimmingCharacters(in: .whitespaces).isEmpty || isSubmitting)
                }
            }
            .onAppear {
                if let initialCwd, !initialCwd.isEmpty {
                    cwd = initialCwd
                } else if cwd.isEmpty, let first = store.workspaces.first {
                    cwd = first.path
                }
            }
        }
    }

    private func submit() async {
        isSubmitting = true
        errorMessage = nil
        do {
            _ = try await store.createSession(
                agent: agent,
                cwd: cwd.trimmingCharacters(in: .whitespaces),
                title: title,
                model: model,
                prompt: prompt,
                worktree: worktree,
                permissionMode: permissionMode
            )
            dismiss()
        } catch {
            errorMessage = error.localizedDescription
        }
        isSubmitting = false
    }
}
