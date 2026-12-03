import SwiftUI

struct QuickTerminalSheetView: View {
    @Environment(AppStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    let sessionId: String

    @State private var command = ""
    @State private var history: [QuickExecResult] = []
    @State private var isRunning = false
    @State private var errorMessage: String?

    private let presets = ["git status -sb", "git log -5 --oneline", "ls -la", "bun test"]

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(presets, id: \.self) { cmd in
                            Button(cmd) {
                                Task { await run(cmd) }
                            }
                            .font(.caption.monospaced())
                            .buttonStyle(.bordered)
                            .controlSize(.small)
                            .disabled(isRunning)
                        }
                    }
                    .padding(12)
                }

                Divider()

                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 12) {
                        if let errorMessage {
                            Text(errorMessage)
                                .font(.caption)
                                .foregroundStyle(DeckTheme.danger)
                        }
                        ForEach(Array(history.enumerated()), id: \.offset) { _, item in
                            VStack(alignment: .leading, spacing: 6) {
                                HStack {
                                    Text("$ \(item.command)")
                                        .font(.caption.monospaced().weight(.semibold))
                                    Spacer()
                                    Text(item.exitCode == 0 ? "0 · \(item.durationMs)ms" : "exit \(item.exitCode)")
                                        .font(.caption2.monospaced())
                                        .foregroundStyle(item.exitCode == 0 ? DeckTheme.success : DeckTheme.danger)
                                }
                                if !item.stdout.isEmpty {
                                    Text(item.stdout)
                                        .font(.caption2.monospaced())
                                        .textSelection(.enabled)
                                }
                                if !item.stderr.isEmpty {
                                    Text(item.stderr)
                                        .font(.caption2.monospaced())
                                        .foregroundStyle(DeckTheme.danger)
                                        .textSelection(.enabled)
                                }
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(12)
                            .background(Color(.secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 12))
                        }
                    }
                    .padding(14)
                }

                Divider()

                HStack(spacing: 10) {
                    TextField("Run shell command on Mac mini…", text: $command)
                        .font(.subheadline.monospaced())
                        .autocorrectionDisabled()
                        .textInputAutocapitalization(.never)
                        .onSubmit {
                            let cmd = command.trimmingCharacters(in: .whitespacesAndNewlines)
                            guard !cmd.isEmpty else { return }
                            command = ""
                            Task { await run(cmd) }
                        }

                    if isRunning {
                        ProgressView()
                    } else {
                        Button("Run") {
                            let cmd = command.trimmingCharacters(in: .whitespacesAndNewlines)
                            guard !cmd.isEmpty else { return }
                            command = ""
                            Task { await run(cmd) }
                        }
                        .buttonStyle(.borderedProminent)
                        .controlSize(.small)
                        .disabled(command.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    }
                }
                .padding(12)
                .background(.bar)
            }
            .background(Color(.systemGroupedBackground))
            .navigationTitle("Quick Terminal")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Done") { dismiss() }
                }
            }
        }
    }

    private func run(_ cmd: String) async {
        isRunning = true
        errorMessage = nil
        do {
            let res = try await store.execCommand(sessionId: sessionId, command: cmd)
            history.insert(res, at: 0)
        } catch {
            errorMessage = error.localizedDescription
        }
        isRunning = false
    }
}
