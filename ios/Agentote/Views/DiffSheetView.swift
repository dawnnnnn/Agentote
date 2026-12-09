import SwiftUI

struct DiffSheetView: View {
    @Environment(AppStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    let sessionId: String

    @State private var diff: WorkspaceDiff?
    @State private var selectedFile: String?
    @State private var errorMessage: String?
    @State private var isCleaning = false

    private var session: SessionSummary? {
        store.sessions.first { $0.id == sessionId }
    }

    var body: some View {
        NavigationStack {
            Group {
                if let errorMessage {
                    ContentUnavailableView("Unable to Load Diff", systemImage: "exclamationmark.triangle", description: Text(errorMessage))
                } else if let diff {
                    VStack(spacing: 0) {
                        if let wtPath = session?.worktreePath, !wtPath.isEmpty {
                            HStack(spacing: 8) {
                                Image(systemName: "arrow.triangle.branch")
                                    .font(.caption)
                                    .foregroundStyle(DeckTheme.accent)
                                Text(session?.worktreeBranch ?? diff.branch)
                                    .font(.caption.weight(.medium))
                                    .lineLimit(1)
                                Spacer()
                                Menu {
                                    Button(store.l("清理 Worktree 目录（保留分支）", "Remove Worktree (Keep Branch)")) {
                                        Task { await runCleanup(deleteBranch: false) }
                                    }
                                    Button(store.l("清理并删除临时分支", "Remove Worktree & Delete Branch"), role: .destructive) {
                                        Task { await runCleanup(deleteBranch: true) }
                                    }
                                } label: {
                                    Text(isCleaning ? store.l("清理中...", "Cleaning...") : store.l("清理 Worktree", "Cleanup"))
                                        .font(.caption.weight(.medium))
                                }
                                .disabled(isCleaning)
                            }
                            .padding(.horizontal, 12)
                            .padding(.vertical, 8)
                            .background(DeckTheme.accent.opacity(0.08))
                            Divider()
                        }

                        if diff.files.isEmpty {
                            ContentUnavailableView("Clean Working Tree", systemImage: "checkmark.seal", description: Text("No uncommitted changes on \(diff.branch)."))
                                .frame(maxWidth: .infinity, maxHeight: .infinity)
                        } else {
                        VStack(spacing: 0) {
                            ScrollView(.horizontal, showsIndicators: false) {
                                HStack(spacing: 8) {
                                    ForEach(diff.files) { file in
                                        let isSelected = (selectedFile ?? diff.files.first?.path) == file.path
                                        Button {
                                            selectedFile = file.path
                                        } label: {
                                            HStack(spacing: 5) {
                                                Text(URL(fileURLWithPath: file.path).lastPathComponent)
                                                    .font(.caption.weight(.medium))
                                                Text("+\(file.additions)")
                                                    .font(.caption2.monospaced())
                                                    .foregroundStyle(DeckTheme.success)
                                                if file.deletions > 0 {
                                                    Text("-\(file.deletions)")
                                                        .font(.caption2.monospaced())
                                                        .foregroundStyle(DeckTheme.danger)
                                                }
                                            }
                                            .padding(.horizontal, 10)
                                            .padding(.vertical, 6)
                                            .background(isSelected ? DeckTheme.accent.opacity(0.16) : Color(.secondarySystemGroupedBackground), in: Capsule())
                                        }
                                        .buttonStyle(.plain)
                                    }
                                }
                                .padding(12)
                            }
                            Divider()

                            if let current = diff.files.first(where: { $0.path == (selectedFile ?? diff.files.first?.path) }) {
                                ScrollView([.vertical, .horizontal]) {
                                    LazyVStack(alignment: .leading, spacing: 2) {
                                        ForEach(Array(current.patch.components(separatedBy: "\n").enumerated()), id: \.offset) { _, line in
                                            Text(line.isEmpty ? " " : line)
                                                .font(.caption2.monospaced())
                                                .frame(maxWidth: .infinity, alignment: .leading)
                                                .padding(.horizontal, 10)
                                                .padding(.vertical, 1)
                                                .background(lineBackground(line))
                                                .foregroundStyle(lineForeground(line))
                                        }
                                    }
                                    .padding(.vertical, 8)
                                }
                            }
                        }
                        }
                    }
                } else {
                    ProgressView("Loading Git Diff…")
                }
            }
            .navigationTitle(diff?.branch ?? "Git Diff")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Done") { dismiss() }
                }
            }
            .task {
                do {
                    diff = try await store.fetchDiff(sessionId: sessionId)
                } catch {
                    errorMessage = error.localizedDescription
                }
            }
        }
    }

    private func runCleanup(deleteBranch: Bool) async {
        isCleaning = true
        defer { isCleaning = false }
        do {
            try await store.cleanupWorktree(sessionId: sessionId, deleteBranch: deleteBranch)
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func lineBackground(_ line: String) -> Color {
        if line.hasPrefix("+") && !line.hasPrefix("+++") { return DeckTheme.success.opacity(0.16) }
        if line.hasPrefix("-") && !line.hasPrefix("---") { return DeckTheme.danger.opacity(0.16) }
        if line.hasPrefix("@@") { return DeckTheme.accent.opacity(0.12) }
        return .clear
    }

    private func lineForeground(_ line: String) -> Color {
        if line.hasPrefix("+") && !line.hasPrefix("+++") { return DeckTheme.success }
        if line.hasPrefix("-") && !line.hasPrefix("---") { return DeckTheme.danger }
        if line.hasPrefix("@@") { return DeckTheme.accent }
        return .primary
    }
}
