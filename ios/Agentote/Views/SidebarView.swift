import SwiftUI

private enum SharedDateFormatters {
    static let isoFractional: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f
    }()

    static let isoStandard: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime]
        return f
    }()
}

private func relativeTimeLabel(_ iso: String) -> String {
    let date = SharedDateFormatters.isoFractional.date(from: iso)
        ?? SharedDateFormatters.isoStandard.date(from: iso)
    guard let date else { return "" }
    let sec = max(0, Int(Date().timeIntervalSince(date)))
    if sec < 60 { return "\(sec)s" }
    let min = sec / 60
    if min < 60 { return "\(min)m" }
    let hr = min / 60
    if hr < 24 { return "\(hr)h" }
    return "\(hr / 24)d"
}

struct SidebarView: View {
    @Environment(AppStore.self) private var store
    let onSelectSession: (String) -> Void
    let onNewSession: (String?) -> Void
    let onOpenSettings: () -> Void
    var onCloseSidebar: (() -> Void)? = nil

    @State private var expandedProjects: Set<String> = []
    @State private var showAllInProject: Set<String> = []
    @State private var didAutoExpand = false
    @State private var searchQuery = ""

    private let previewLimit = 8

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            // Brand header matching Stitch mobile drawer
            HStack(spacing: 8) {
                Circle()
                    .fill(DeckTheme.accent)
                    .frame(width: 12, height: 12)
                Text("Agentote")
                    .font(.system(size: 17, weight: .semibold, design: .rounded))
                    .foregroundStyle(.primary)
                Spacer()
                if let onCloseSidebar {
                    Button(action: onCloseSidebar) {
                        Image(systemName: "chevron.left")
                            .font(.subheadline.weight(.medium))
                            .foregroundStyle(.secondary)
                            .frame(width: 32, height: 32)
                            .background(DeckTheme.surfaceContainer.opacity(0.6), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 14)
            .padding(.bottom, 16)

            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    // Connected Devices Section
                    VStack(alignment: .leading, spacing: 8) {
                        HStack {
                            Text(store.l("已连接设备", "Connected Devices"))
                                .font(.caption.weight(.medium))
                                .foregroundStyle(.secondary)
                            if store.isConnected {
                                HStack(spacing: 4) {
                                    if store.isE2eeActive {
                                        Image(systemName: "lock.fill")
                                            .font(.system(size: 9))
                                            .foregroundStyle(DeckTheme.success)
                                    }
                                    if !store.connectionRoute.isEmpty {
                                        Text(store.connectionRoute)
                                            .font(.system(size: 9, weight: .semibold))
                                            .foregroundStyle(store.isE2eeActive ? DeckTheme.success : .secondary)
                                    }
                                }
                                .padding(.horizontal, 6)
                                .padding(.vertical, 2)
                                .background(DeckTheme.surfaceContainerLow, in: Capsule())
                            }
                            Spacer()
                            Button {
                                onOpenSettings()
                            } label: {
                                HStack(spacing: 3) {
                                    Image(systemName: "plus")
                                        .font(.caption.weight(.semibold))
                                    Text(store.l("配对设备", "Pair"))
                                        .font(.caption.weight(.medium))
                                }
                                .foregroundStyle(DeckTheme.accent)
                            }
                            .buttonStyle(.plain)
                        }
                        .padding(.horizontal, 16)

                        if store.hosts.isEmpty {
                            Button {
                                onOpenSettings()
                            } label: {
                                deviceRow(
                                    name: store.deviceDisplayName,
                                    tag: store.isConnected ? store.l("本机", "Local") : store.l("未连接", "Offline"),
                                    dotColor: store.isConnected ? DeckTheme.success : (store.isConnecting ? DeckTheme.attention : .secondary),
                                    isActive: true,
                                    isConnecting: store.isConnecting
                                )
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
                                    deviceRow(
                                        name: isActive ? store.deviceDisplayName : host.name,
                                        tag: isActive ? (store.isConnected ? store.l("本机", "Online") : store.l("离线", "Offline")) : "Hub",
                                        dotColor: isActive
                                            ? (store.isConnected ? DeckTheme.success : (store.isConnecting ? DeckTheme.attention : DeckTheme.danger))
                                            : .secondary.opacity(0.45),
                                        isActive: isActive,
                                        isConnecting: isActive && store.isConnecting
                                    )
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

                    Rectangle()
                        .fill(DeckTheme.outlineVariant.opacity(0.45))
                        .frame(height: 1)
                        .padding(.horizontal, 16)

                    // Projects & Sessions Section
                    VStack(alignment: .leading, spacing: 10) {
                        HStack {
                            Text(store.l("项目与会话", "Projects & Sessions"))
                                .font(.caption.weight(.medium))
                                .foregroundStyle(.secondary)
                            Spacer()
                            Text(store.l("\(store.sessions.count) 个会话", "\(store.sessions.count)"))
                                .font(.caption.weight(.medium).monospacedDigit())
                                .foregroundStyle(DeckTheme.accent)
                        }
                        .padding(.horizontal, 16)

                        HStack(spacing: 6) {
                            Image(systemName: "magnifyingglass")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                            TextField(store.l("搜索会话或项目…", "Search sessions…"), text: $searchQuery)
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
                        .padding(.horizontal, 12)
                        .padding(.vertical, 7)
                        .background(DeckTheme.surfaceContainerLow, in: Capsule())
                        .padding(.horizontal, 14)

                        let q = searchQuery.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()

                        if store.sessionMode == "time" {
                            let sorted = store.sessions
                                .filter { q.isEmpty || $0.title.lowercased().contains(q) || $0.cwd.lowercased().contains(q) }
                                .sorted { $0.updatedAt > $1.updatedAt }
                            ForEach(sorted) { session in
                                SidebarSessionRow(
                                    session: session,
                                    isSelected: session.id == store.selectedSessionId,
                                    showHarnessIcons: store.showHarnessIcons,
                                    onTap: { onSelectSession(session.id) }
                                )
                            }
                        } else if store.sessionMode == "model" {
                            ForEach(AgentKind.allCases) { kind in
                                let filtered = store.sessions
                                    .filter { $0.agent == kind && (q.isEmpty || $0.title.lowercased().contains(q)) }
                                    .sorted { $0.updatedAt > $1.updatedAt }
                                if !filtered.isEmpty {
                                    VStack(alignment: .leading, spacing: 4) {
                                        HStack(spacing: 6) {
                                            AgentIconView(agent: kind, size: 13)
                                            Text(kind.displayName)
                                                .font(.caption.weight(.medium))
                                                .foregroundStyle(.secondary)
                                        }
                                        .padding(.horizontal, 18)
                                        .padding(.top, 4)

                                        ForEach(filtered) { session in
                                            SidebarSessionRow(
                                                session: session,
                                                isSelected: session.id == store.selectedSessionId,
                                                showHarnessIcons: store.showHarnessIcons,
                                                onTap: { onSelectSession(session.id) }
                                            )
                                        }
                                    }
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
                                Text(q.isEmpty ? store.l("暂无项目，点击右下角设置配对主机", "No projects yet. Pair your Mac to load workspaces.") : store.l("无匹配结果", "No matching projects."))
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                                    .padding(.horizontal, 18)
                                    .padding(.vertical, 8)
                            } else {
                                ForEach(groups) { group in
                                    ProjectGroupRow(
                                        group: group,
                                        isExpanded: !q.isEmpty || expandedProjects.contains(group.cwd),
                                        showAll: showAllInProject.contains(group.cwd),
                                        previewLimit: previewLimit,
                                        selectedSessionId: store.selectedSessionId,
                                        showHarnessIcons: store.showHarnessIcons,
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
                .padding(.bottom, 20)
            }
            .refreshable {
                await store.refreshSessions()
            }

            // Bottom Drawer Liquid Glass Pill Action + Settings
            HStack(spacing: 10) {
                Button {
                    onNewSession(nil)
                } label: {
                    HStack(spacing: 8) {
                        Image(systemName: "square.and.pencil")
                            .font(.subheadline.weight(.semibold))
                        Text(store.l("新建会话", "New Session"))
                            .font(.subheadline.weight(.semibold))
                    }
                    .foregroundStyle(DeckTheme.onAccent)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 11)
                    .background(DeckTheme.accent, in: Capsule())
                    .shadow(color: DeckTheme.accent.opacity(0.25), radius: 8, y: 3)
                }
                .buttonStyle(.plain)

                Button(action: onOpenSettings) {
                    Image(systemName: "gearshape")
                        .font(.body)
                        .foregroundStyle(.secondary)
                        .frame(width: 40, height: 40)
                        .background(DeckTheme.surfaceContainer.opacity(0.85), in: Circle())
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
            .background(DeckTheme.surfaceContainerLowest)
        }
        .background(DeckTheme.surfaceContainerLowest)
        .onAppear {
            autoExpandFirstProjectIfNeeded()
        }
        .onChange(of: store.projectGroups.map(\.cwd)) { _, _ in
            autoExpandFirstProjectIfNeeded()
        }
    }

    private func deviceRow(name: String, tag: String, dotColor: Color, isActive: Bool, isConnecting: Bool) -> some View {
        HStack(spacing: 10) {
            Circle()
                .fill(dotColor)
                .frame(width: 8, height: 8)
            Text(name)
                .font(.subheadline.weight(isActive ? .semibold : .regular))
                .foregroundStyle(isActive ? DeckTheme.onPrimaryContainer : .primary)
                .lineLimit(1)
            Spacer()
            if isConnecting {
                ProgressView().controlSize(.mini)
            } else {
                Text(tag)
                    .font(.caption2.weight(.medium))
                    .foregroundStyle(isActive ? DeckTheme.onPrimaryContainer.opacity(0.8) : .secondary)
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .background(
            isActive ? DeckTheme.primaryContainer : Color.clear,
            in: Capsule()
        )
        .padding(.horizontal, 12)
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
    let showHarnessIcons: Bool
    let onToggleExpand: () -> Void
    let onToggleShowAll: () -> Void
    let onSelectSession: (String) -> Void
    let onNewInProject: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 8) {
                Button(action: onToggleExpand) {
                    HStack(spacing: 8) {
                        Image(systemName: isExpanded ? "folder.fill" : "folder")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                        Text(group.name)
                            .font(.caption.weight(.medium))
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                        Spacer()
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)

                Button(action: onNewInProject) {
                    Image(systemName: "square.and.pencil")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .padding(4)
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 18)
            .padding(.vertical, 6)

            if isExpanded {
                if group.sessions.isEmpty {
                    Text("暂无会话")
                        .font(.caption)
                        .foregroundStyle(.tertiary)
                        .padding(.leading, 38)
                        .padding(.vertical, 4)
                } else {
                    let visible = showAll ? group.sessions : Array(group.sessions.prefix(previewLimit))
                    ForEach(visible) { session in
                        SidebarSessionRow(
                            session: session,
                            isSelected: session.id == selectedSessionId,
                            showHarnessIcons: showHarnessIcons,
                            onTap: { onSelectSession(session.id) }
                        )
                    }

                    let remaining = group.sessions.count - visible.count
                    if remaining > 0 {
                        Button(action: onToggleShowAll) {
                            Text("展开其余 \(remaining) 个")
                                .font(.caption.weight(.medium))
                                .foregroundStyle(.secondary)
                                .padding(.leading, 40)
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
    let showHarnessIcons: Bool
    let onTap: () -> Void

    var body: some View {
        Button(action: onTap) {
            HStack(spacing: 8) {
                if showHarnessIcons {
                    AgentIconView(agent: session.agent, size: 15)
                        .frame(width: 18, alignment: .center)
                } else {
                    Circle()
                        .fill(Color.secondary.opacity(0.5))
                        .frame(width: 6, height: 6)
                        .frame(width: 18, alignment: .center)
                }

                VStack(alignment: .leading, spacing: 2) {
                    Text(session.title)
                        .font(.subheadline)
                        .foregroundStyle(isSelected ? Color.primary : Color.secondary)
                        .lineLimit(1)
                    if let wtPath = session.worktreePath, !wtPath.isEmpty,
                       let wtBranch = session.worktreeBranch ?? session.branch {
                        Text("⎇ \(wtBranch)")
                            .font(.caption2.monospaced())
                            .foregroundStyle(DeckTheme.accent)
                            .lineLimit(1)
                    }
                }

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
                } else if session.hasUnread && !isSelected {
                    Circle()
                        .fill(Color.accentColor)
                        .frame(width: 7, height: 7)
                }

                let time = relativeTimeLabel(session.updatedAt)
                if !time.isEmpty {
                    Text(time)
                        .font(.caption2.monospacedDigit())
                        .foregroundStyle(.secondary)
                }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 9)
            .background(
                isSelected ? DeckTheme.surfaceContainerHighest : Color.clear,
                in: Capsule()
            )
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .padding(.horizontal, 12)
    }
}
