import SwiftUI

struct MissionControlView: View {
    @Environment(AppStore.self) private var store
    let onNewSession: () -> Void
    let onOpenSettings: () -> Void

    enum FilterTab: String, CaseIterable, Identifiable {
        case all = "All"
        case attention = "Attention"
        case claude = "Claude"
        case codex = "Codex"
        case antigravity = "AGY"
        var id: String { rawValue }
    }

    @State private var filter: FilterTab = .all

    private func matchesFilter(_ s: SessionSummary) -> Bool {
        switch filter {
        case .all: return true
        case .attention: return s.status.needsAttention || s.pendingApprovalCount > 0
        case .claude: return s.agent == .claude
        case .codex: return s.agent == .codex
        case .antigravity: return s.agent == .antigravity
        }
    }

    var body: some View {
        @Bindable var bindableStore = store

        List(selection: $bindableStore.selectedSessionId) {
            // Connection status header card
            Section {
                HStack(spacing: 10) {
                    Circle()
                        .fill(store.isConnected ? DeckTheme.success : DeckTheme.attention)
                        .frame(width: 9, height: 9)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(store.isConnected ? "Mac mini Connected" : "Not Connected")
                            .font(.subheadline.weight(.semibold))
                        Text(store.connectionError ?? store.hubURL)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                    Spacer()
                    Button(store.isConnected ? "Settings" : "Pair") {
                        onOpenSettings()
                    }
                    .font(.caption.weight(.semibold))
                    .buttonStyle(.bordered)
                    .controlSize(.small)
                }
                .padding(.vertical, 4)
            }

            // Filter bar
            Section {
                Picker("Filter", selection: $filter) {
                    ForEach(FilterTab.allCases) { tab in
                        Text(tab.rawValue).tag(tab)
                    }
                }
                .pickerStyle(.segmented)
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets(top: 0, leading: 0, bottom: 0, trailing: 0))
            }

            let attention = store.attentionSessions.filter(matchesFilter)
            if !attention.isEmpty {
                Section {
                    ForEach(attention) { session in
                        SessionRowCard(session: session)
                            .tag(session.id)
                    }
                } header: {
                    Label("Needs Attention (\(attention.count))", systemImage: "exclamationmark.triangle.fill")
                        .foregroundStyle(DeckTheme.attention)
                }
            }

            let active = store.activeSessions.filter(matchesFilter)
            if !active.isEmpty {
                Section("Running") {
                    ForEach(active) { session in
                        SessionRowCard(session: session)
                            .tag(session.id)
                    }
                }
            }

            let recent = store.recentSessions.filter(matchesFilter)
            if !recent.isEmpty {
                Section("Recent") {
                    ForEach(recent) { session in
                        SessionRowCard(session: session)
                            .tag(session.id)
                    }
                }
            }

            if attention.isEmpty && active.isEmpty && recent.isEmpty {
                Section {
                    ContentUnavailableView(
                        "No Sessions Yet",
                        systemImage: "sparkles.rectangle.stack",
                        description: Text("Connect your Mac mini Hub or tap + to launch Claude Code.")
                    )
                    .listRowBackground(Color.clear)
                }
            }
        }
        .listStyle(.insetGrouped)
        .navigationTitle("AgentDeck")
        .refreshable {
            await store.refreshSessions()
        }
        .onChange(of: store.selectedSessionId) { _, newValue in
            if let id = newValue {
                Task { await store.openSession(id) }
            }
        }
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                Button(action: onOpenSettings) {
                    Image(systemName: "gearshape")
                }
            }
            ToolbarItem(placement: .topBarTrailing) {
                Button(action: onNewSession) {
                    Image(systemName: "plus.circle.fill")
                        .font(.title3)
                }
            }
        }
    }
}

private struct SessionRowCard: View {
    let session: SessionSummary

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 6) {
                AgentBadge(agent: session.agent)
                if session.readOnly {
                    Text("Live Mirror")
                        .font(.caption2.weight(.medium))
                        .foregroundStyle(.secondary)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 2)
                        .background(.quaternary, in: Capsule())
                }
                Spacer()
                StatusPill(status: session.status)
            }

            Text(session.title)
                .font(.headline)
                .lineLimit(2)

            if let preview = session.lastMessagePreview, !preview.isEmpty {
                Text(preview)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .lineLimit(2)
            }

            HStack(spacing: 10) {
                Label(session.workspaceName, systemImage: "folder")
                if let branch = session.branch {
                    Label(branch, systemImage: "arrow.triangle.branch")
                }
                if session.changedFilesCount > 0 {
                    Label("+\(session.changedFilesCount)", systemImage: "doc.badge.plus")
                        .foregroundStyle(DeckTheme.accent)
                }
                Spacer()
            }
            .font(.caption2)
            .foregroundStyle(.secondary)
        }
        .padding(.vertical, 4)
    }
}
