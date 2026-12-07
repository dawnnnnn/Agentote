import SwiftUI

struct QuickTerminalSheetView: View {
    @Environment(AppStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    let sessionId: String

    enum Mode: String, CaseIterable, Identifiable {
        case pty = "Interactive PTY"
        case quick = "Quick Exec"
        var id: String { rawValue }
    }

    @State private var mode: Mode = .pty

    // Quick Exec state
    @State private var command = ""
    @State private var history: [QuickExecResult] = []
    @State private var isRunning = false
    @State private var errorMessage: String?

    // PTY state
    @State private var ptyTask: URLSessionWebSocketTask?
    @State private var ptyConnected = false
    @State private var ptyOutput = ""
    @State private var ptyInput = ""

    private let presets = ["git status -sb", "git log -5 --oneline", "ls -la", "bun test"]

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                Picker("Mode", selection: $mode) {
                    ForEach(Mode.allCases) { m in
                        Text(m.rawValue).tag(m)
                    }
                }
                .pickerStyle(.segmented)
                .padding(.horizontal, 14)
                .padding(.vertical, 8)

                if mode == .pty {
                    ptyView
                } else {
                    quickExecView
                }
            }
            .background(Color(.systemGroupedBackground))
            .navigationTitle("Terminal")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Done") {
                        disconnectPty()
                        dismiss()
                    }
                }
            }
            .onAppear {
                if mode == .pty { connectPty() }
            }
            .onDisappear {
                disconnectPty()
            }
            .onChange(of: mode) { _, next in
                if next == .pty {
                    connectPty()
                } else {
                    disconnectPty()
                }
            }
        }
    }

    @ViewBuilder
    private var ptyView: some View {
        VStack(spacing: 0) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    HStack(spacing: 5) {
                        Circle()
                            .fill(ptyConnected ? DeckTheme.success : DeckTheme.attention)
                            .frame(width: 7, height: 7)
                        Text(ptyConnected ? "Live" : "Offline")
                            .font(.caption2.weight(.semibold))
                    }
                    .padding(.horizontal, 8)
                    .padding(.vertical, 4)
                    .background(Color(.secondarySystemGroupedBackground), in: Capsule())

                    Button("Ctrl+C") { sendPtyRaw("\u{03}") }
                    Button("Tab") { sendPtyRaw("\t") }
                    Button("Esc") { sendPtyRaw("\u{1B}") }
                    Button("Clear") { ptyOutput = "" }
                    Button("Reconnect") { connectPty() }
                }
                .font(.caption.monospaced())
                .buttonStyle(.bordered)
                .controlSize(.small)
                .padding(.horizontal, 12)
                .padding(.bottom, 8)
            }

            Divider()

            ScrollViewReader { proxy in
                ScrollView {
                    Text(ptyOutput.isEmpty ? (ptyConnected ? "PTY connected. Enter a command below…" : "Connecting PTY…") : ptyOutput)
                        .font(.caption.monospaced())
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .textSelection(.enabled)
                        .padding(12)
                        .id("pty_bottom")
                }
                .onChange(of: ptyOutput.count) { _, _ in
                    proxy.scrollTo("pty_bottom", anchor: .bottom)
                }
            }

            Divider()

            HStack(spacing: 10) {
                TextField("Send to PTY…", text: $ptyInput)
                    .font(.subheadline.monospaced())
                    .autocorrectionDisabled()
                    .textInputAutocapitalization(.never)
                    .onSubmit { sendPtyLine() }

                Button("Send") { sendPtyLine() }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.small)
                    .disabled(!ptyConnected)
            }
            .padding(12)
            .background(.bar)
        }
    }

    @ViewBuilder
    private var quickExecView: some View {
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
    }

    private func connectPty() {
        disconnectPty()
        guard let task = store.makePtyWebSocket(sessionId: sessionId) else { return }
        ptyTask = task
        ptyConnected = true
        task.resume()
        receivePtyLoop(task)
    }

    private func disconnectPty() {
        ptyTask?.cancel(with: .normalClosure, reason: nil)
        ptyTask = nil
        ptyConnected = false
    }

    private func receivePtyLoop(_ task: URLSessionWebSocketTask) {
        task.receive { result in
            Task { @MainActor in
                switch result {
                case .success(let message):
                    if case .string(let text) = message,
                       let data = text.data(using: .utf8),
                       let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                        if let type = json["type"] as? String, type == "output",
                           let out = json["data"] as? String {
                            let clean = out.replacingOccurrences(
                                of: "\\u001B\\[[0-9;?]*[ -/]*[@-~]",
                                with: "",
                                options: .regularExpression
                            )
                            ptyOutput = String((ptyOutput + clean).suffix(18000))
                        } else if let type = json["type"] as? String, type == "exit" {
                            ptyConnected = false
                        }
                    }
                    if ptyTask === task {
                        receivePtyLoop(task)
                    }
                case .failure:
                    if ptyTask === task {
                        ptyConnected = false
                    }
                }
            }
        }
    }

    private func sendPtyLine() {
        sendPtyRaw(ptyInput + "\n")
        ptyInput = ""
    }

    private func sendPtyRaw(_ data: String) {
        guard let task = ptyTask, ptyConnected,
              let payload = try? JSONSerialization.data(withJSONObject: ["type": "input", "data": data]),
              let text = String(data: payload, encoding: .utf8) else { return }
        task.send(.string(text)) { _ in }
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
