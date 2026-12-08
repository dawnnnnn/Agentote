import SwiftUI

struct SidebarView: View {
    @Environment(AppStore.self) private var store
    let onSelectSession: (String) -> Void
    let onNewSession: (String?) -> Void
    let onOpenSettings: () -> Void

    @State private var expandedProjects: Set<String> = []
    @State private var showAllInProject: Set<String> = []
    @State private var didAutoExpand = false
    @State private var searchQuery = ""
    @State private var sortByRecent = false

    private let previewLimit = 8

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            // Brand header
            Text("Agentote")
                .font(.system(size: 24, weight: .semibold, design: .serif))
                .italic()
                .foregroundStyle(.primary)
                .padding(.horizontal, 20)
                .padding(.top, 16)
                .padding(.bottom, 18)

            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    // Quick Actions
                    VStack(spacing: 8) {
                        Button {
                            onNewSession(nil)
                        } label: {
                            HStack(spacing: 8) {
                                Image(systemName: "plus")
                                    .font(.subheadline.weight(.semibold))
                                Text(store.l("新建会话", "New Session"))
                                    .font(.subheadline.weight(.medium))
                                Spacer()
                            }
                            .foregroundStyle(DeckTheme.onPrimaryContainer)
                            .padding(.horizontal, 14)
                            .padding(.vertical, 10)
                            .background(DeckTheme.primaryContainer, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                        }
                        .buttonStyle(.plain)

                        Button {
                            onOpenSettings()
                        } label: {
                            HStack(spacing: 8) {
                                Image(systemName: "iphone")
                                    .font(.subheadline.weight(.medium))
                                Text(store.l("配对设备", "Pair device"))
                                    .font(.subheadline.weight(.medium))
                                Spacer()
                            }
                            .foregroundStyle(.secondary)
                            .padding(.horizontal, 14)
                            .padding(.vertical, 8)
                        }
                        .buttonStyle(.plain)
                    }
                    .padding(.horizontal, 16)

                    // Devices section
                    VStack(alignment: .leading, spacing: 10) {
                        Text(store.l("设备", "Devices"))
                            .font(.subheadline.weight(.medium))
                            .foregroundStyle(.secondary)
                            .padding(.horizontal, 20)

                        if store.hosts.isEmpty {
                            Button {
                                onOpenSettings()
                            } label: {
                                HStack(spacing: 10) {
                                    Circle()
                                        .fill(store.isConnected ? DeckTheme.success : (store.isConnecting ? DeckTheme.attention : Color.secondary))
                                        .frame(width: 8, height: 8)
                                    Text(store.deviceDisplayName)
                                        .font(.body.weight(.medium))
                                        .foregroundStyle(.primary)
                                        .lineLimit(1)
                                    Spacer()
                                    Text(store.isConnected ? "Connected" : "Offline")
                                        .font(.caption2.weight(.semibold))
                                        .foregroundStyle(store.isConnected ? DeckTheme.success : .secondary)
                                }
                                .padding(.horizontal, 20)
                            }
                            .buttonStyle(.plain)
                        } else {
                            ForEach(store.hosts) { host in
                                let isActive = host.id == store.activeHostId
                                Button {
                                    if isActive {
                                        onOpenSettings()
                                    } else {
                                        Task { await store.switchHost(host) }
                                    }
                                } label: {
                                    HStack(spacing: 10) {
                                        Circle()
                                            .fill(
                                                isActive
                                                    ? (store.isConnected ? DeckTheme.success : (store.isConnecting ? DeckTheme.attention : DeckTheme.danger))
                                                    : Color.secondary.opacity(0.45)
                                            )
                                            .frame(width: 8, height: 8)
                                        Text(isActive ? store.deviceDisplayName : host.name)
                                            .font(.body.weight(isActive ? .semibold : .medium))
                                            .foregroundStyle(isActive ? DeckTheme.onPrimaryContainer : .primary)
                                            .lineLimit(1)
                                        Spacer()
                                        if isActive {
                                            if store.isConnecting {
                                                ProgressView().controlSize(.mini)
                                            } else {
                                                Text(store.isConnected ? "Connected" : "Offline")
                                                    .font(.caption2.weight(.semibold))
                                                    .foregroundStyle(store.isConnected ? DeckTheme.success : DeckTheme.danger)
                                            }
                                        }
                                    }
                                    .padding(.horizontal, 14)
                                    .padding(.vertical, 8)
                                    .background(
                                        isActive ? DeckTheme.primaryContainer : Color.clear,
                                        in: RoundedRectangle(cornerRadius: 12, style: .continuous)
                                    )
                                    .padding(.horizontal, 12)
                                }
                                .buttonStyle(.plain)
                                .contextMenu {
                                    Button(role: .destructive) {
                                        Task { await store.removeHost(host.id) }
                                    } label: {
                                        Label("Remove Host", systemImage: "trash")
                                    }
                                }
                            }
                        }
                    }

                    // Projects section
                    VStack(alignment: .leading, spacing: 8) {
                        HStack {
                            Text(sortByRecent ? "Recent Sessions" : "Projects")
                                .font(.subheadline.weight(.medium))
                                .foregroundStyle(.secondary)
                            Spacer()
                            Button {
                                withAnimation(.easeInOut(duration: 0.15)) {
                                    sortByRecent.toggle()
                                }
                            } label: {
                                Image(systemName: sortByRecent ? "folder" : "clock")
                                    .font(.subheadline)
                                    .foregroundStyle(sortByRecent ? DeckTheme.accent : .secondary)
                            }
                            .buttonStyle(.plain)

                            Button {
                                Task { await store.refreshSessions() }
                            } label: {
                                Image(systemName: "arrow.clockwise")
                                    .font(.subheadline)
                                    .foregroundStyle(.secondary)
                            }
                            .buttonStyle(.plain)
                            .padding(.leading, 10)

                            Button {
                                onNewSession(nil)
                            } label: {
                                Image(systemName: "plus")
                                    .font(.body.weight(.medium))
                                    .foregroundStyle(.secondary)
                            }
                            .buttonStyle(.plain)
                            .padding(.leading, 10)
                        }
                        .padding(.horizontal, 20)
                        .padding(.bottom, 2)

                        HStack(spacing: 6) {
                            Image(systemName: "magnifyingglass")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                            TextField("Search sessions…", text: $searchQuery)
                                .font(.caption)
                                .textFieldStyle(.plain)
                            if !searchQuery.isEmpty {
                                Button {
                                    searchQuery = ""
                                } label: {
                                    Image(systemName: "xmark.circle.fill")
                                        .font(.caption)
                                        .foregroundStyle(.secondary)
                                }
                                .buttonStyle(.plain)
                            }
                        }
                        .padding(.horizontal, 10)
                        .padding(.vertical, 6)
                        .background(DeckTheme.surfaceContainer, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                        .padding(.horizontal, 16)
                        .padding(.bottom, 4)

                        let q = searchQuery.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
                        if sortByRecent {
                            let recentList = store.sessions
                                .filter { s in
                                    q.isEmpty || s.title.lowercased().contains(q) || s.cwd.lowercased().contains(q)
                                }
                                .sorted { $0.updatedAt > $1.updatedAt }
                            if recentList.isEmpty {
                                Text(q.isEmpty ? "No sessions yet." : "No matching sessions.")
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                                    .padding(.horizontal, 20)
                                    .padding(.vertical, 8)
                            } else {
                                ForEach(recentList) { session in
                                    Button {
                                        onSelectSession(session.id)
                                    } label: {
                                        HStack(spacing: 8) {
                                            AgentIconView(agent: session.agent, size: 13)
                                            Text(session.title)
                                                .font(.subheadline)
                                                .lineLimit(1)
                                            Spacer()
                                        }
                                        .foregroundStyle(store.selectedSessionId == session.id ? DeckTheme.onPrimaryContainer : .primary)
                                        .padding(.horizontal, 12)
                                        .padding(.vertical, 7)
                                        .background(
                                            store.selectedSessionId == session.id ? DeckTheme.primaryContainer : Color.clear,
                                            in: RoundedRectangle(cornerRadius: 10, style: .continuous)
                                        )
                                        .padding(.horizontal, 14)
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                        } else {
                            let groups = store.projectGroups.compactMap { group -> ProjectGroup? in
                                guard !q.isEmpty else { return group }
                                let matchProj = group.name.lowercased().contains(q)
                                let filtered = matchProj ? group.sessions : group.sessions.filter { $0.title.lowercased().contains(q) }
                                if !matchProj && filtered.isEmpty { return nil }
                                return ProjectGroup(name: group.name, cwd: group.cwd, sessions: filtered)
                            }
                            if groups.isEmpty {
                                Text(q.isEmpty ? "No projects yet. Pair your Mac mini to load workspaces." : "No matching projects.")
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                                    .padding(.horizontal, 20)
                                    .padding(.vertical, 8)
                            } else {
                                ForEach(groups) { group in
                                    ProjectGroupRow(
                                        group: group,
                                        isExpanded: !q.isEmpty || expandedProjects.contains(group.cwd),
                                        showAll: showAllInProject.contains(group.cwd),
                                        previewLimit: previewLimit,
                                        selectedSessionId: store.selectedSessionId,
                                        onToggleExpand: {
                                            withAnimation(.easeInOut(duration: 0.2)) {
                                                if expandedProjects.contains(group.cwd) {
                                                    expandedProjects.remove(group.cwd)
                                                } else {
                                                    expandedProjects.insert(group.cwd)
                                                }
                                            }
                                        },
                                        onToggleShowAll: {
                                            withAnimation(.easeInOut(duration: 0.2)) {
                                                showAllInProject.insert(group.cwd)
                                            }
                                        },
                                        onSelectSession: onSelectSession,
                                        onNewInProject: { onNewSession(group.cwd) }
                                    )
                                }
                            }
                        }
                    }
                }
                .padding(.bottom, 24)
            }
            .refreshable {
                await store.refreshSessions()
            }

            // Bottom action bar
            HStack(spacing: 12) {
                Button {
                    onNewSession(nil)
                } label: {
                    HStack(spacing: 8) {
                        Image(systemName: "square.and.pencil")
                            .font(.subheadline.weight(.semibold))
                        Text("New session")
                            .font(.subheadline.weight(.semibold))
                    }
                    .foregroundStyle(Color(.systemBackground))
                    .padding(.horizontal, 18)
                    .padding(.vertical, 12)
                    .background(Color.primary, in: Capsule())
                }
                .buttonStyle(.plain)

                Spacer()

                Button {
                    onOpenSettings()
                } label: {
                    Image(systemName: "gearshape.fill")
                        .font(.body)
                        .foregroundStyle(.primary)
                        .frame(width: 42, height: 42)
                        .background(Color(.secondarySystemGroupedBackground), in: Circle())
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 18)
            .padding(.vertical, 12)
            .background(Color(.systemBackground))
        }
        .background(Color(.systemBackground))
        .onAppear {
            autoExpandFirstProjectIfNeeded()
        }
        .onChange(of: store.projectGroups.map(\.cwd)) { _, _ in
            autoExpandFirstProjectIfNeeded()
        }
    }

    private func autoExpandFirstProjectIfNeeded() {
        guard !didAutoExpand else { return }
        if let active = store.projectGroups.first(where: { !$0.sessions.isEmpty }) {
            expandedProjects.insert(active.cwd)
            didAutoExpand = true
        }
    }
}

private struct ProjectGroupRow: View {
    let group: ProjectGroup
    let isExpanded: Bool
    let showAll: Bool
    let previewLimit: Int
    let selectedSessionId: String?
    let onToggleExpand: () -> Void
    let onToggleShowAll: () -> Void
    let onSelectSession: (String) -> Void
    let onNewInProject: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            // Project header row
            HStack(spacing: 10) {
                Button(action: onToggleExpand) {
                    HStack(spacing: 10) {
                        Image(systemName: isExpanded ? "folder.fill" : "folder")
                            .font(.body)
                            .foregroundStyle(.primary.opacity(0.85))
                        Text(group.name)
                            .font(.body.weight(.medium))
                            .foregroundStyle(.primary)
                            .lineLimit(1)
                        Spacer()
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)

                Button(action: onNewInProject) {
                    Image(systemName: "square.and.pencil")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .padding(6)
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 20)
            .padding(.vertical, 8)

            if isExpanded {
                if group.sessions.isEmpty {
                    Text("No sessions yet")
                        .font(.caption)
                        .foregroundStyle(.tertiary)
                        .padding(.leading, 44)
                        .padding(.vertical, 4)
                } else {
                    let visible = showAll ? group.sessions : Array(group.sessions.prefix(previewLimit))
                    ForEach(visible) { session in
                        SidebarSessionRow(
                            session: session,
                            isSelected: session.id == selectedSessionId,
                            onTap: { onSelectSession(session.id) }
                        )
                    }

                    let remaining = group.sessions.count - visible.count
                    if remaining > 0 {
                        Button(action: onToggleShowAll) {
                            Text("Show \(remaining) more")
                                .font(.caption.weight(.medium))
                                .foregroundStyle(.secondary)
                                .padding(.leading, 46)
                                .padding(.vertical, 6)
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
        }
    }
}

private struct SidebarSessionRow: View {
    let session: SessionSummary
    let isSelected: Bool
    let onTap: () -> Void

    var body: some View {
        Button(action: onTap) {
            HStack(spacing: 10) {
                AgentIconView(agent: session.agent, size: 16)
                    .frame(width: 20, alignment: .center)

                Text(session.title)
                    .font(.subheadline)
                    .foregroundStyle(isSelected ? Color.primary : Color.primary.opacity(0.88))
                    .lineLimit(1)

                Spacer(minLength: 4)

                if session.status == .waitingApproval || session.pendingApprovalCount > 0 {
                    Circle()
                        .fill(DeckTheme.attention)
                        .frame(width: 7, height: 7)
                } else if session.status == .running {
                    Circle()
                        .fill(DeckTheme.running)
                        .frame(width: 7, height: 7)
                } else if session.status == .error {
                    Circle()
                        .fill(DeckTheme.danger)
                        .frame(width: 7, height: 7)
                }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 9)
            .background(
                isSelected ? Color(.secondarySystemGroupedBackground) : Color.clear,
                in: RoundedRectangle(cornerRadius: 10, style: .continuous)
            )
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .padding(.horizontal, 12)
    }
}
