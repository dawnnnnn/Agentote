import SwiftUI

struct MacSidebarView: View {
    @Environment(MacStore.self) private var store
    let onNewSession: (String?) -> Void
    let onOpenPairPhone: () -> Void
    let onOpenHubSettings: () -> Void

    @State private var expandedProjects: Set<String> = []
    @State private var showAllInProject: Set<String> = []
    @State private var didAutoExpand = false

    private let previewLimit = 8

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            // Brand header
            Text("Agentote")
                .font(.system(size: 20, weight: .semibold, design: .serif))
                .italic()
                .foregroundStyle(.primary)
                .padding(.horizontal, 16)
                .padding(.top, 10)
                .padding(.bottom, 14)

            // Primary actions: + 新会话 & 手机连接
            VStack(spacing: 6) {
                Button {
                    onNewSession(nil)
                } label: {
                    HStack(spacing: 8) {
                        Image(systemName: "plus")
                            .font(.subheadline.weight(.semibold))
                        Text("新会话")
                            .font(.subheadline.weight(.medium))
                        Spacer()
                    }
                    .padding(.horizontal, 12)
                    .padding(.vertical, 8)
                    .background(Color.primary.opacity(0.08), in: Capsule())
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)

                Button {
                    onOpenPairPhone()
                } label: {
                    HStack(spacing: 8) {
                        Image(systemName: "iphone")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                        Text("手机连接")
                            .font(.subheadline)
                            .foregroundStyle(.primary.opacity(0.9))
                        Spacer()
                    }
                    .padding(.horizontal, 12)
                    .padding(.vertical, 7)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 12)
            .padding(.bottom, 16)

            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    // 设备 section
                    VStack(alignment: .leading, spacing: 8) {
                        HStack {
                            Text("设备")
                                .font(.caption.weight(.medium))
                                .foregroundStyle(.secondary)
                            Spacer()
                            Button {
                                Task { await store.bootstrap() }
                            } label: {
                                Image(systemName: "arrow.clockwise")
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }
                            .buttonStyle(.plain)
                            .help("重连本地 Hub 服务")
                        }
                        .padding(.horizontal, 16)

                        HStack(spacing: 8) {
                            Circle()
                                .fill(store.isConnected ? MacTheme.success : MacTheme.attention)
                                .frame(width: 7, height: 7)
                            Text(store.deviceDisplayName)
                                .font(.subheadline)
                                .lineLimit(1)
                            Spacer()
                            if !store.isConnected {
                                Button("启动") {
                                    Task { await store.bootstrap() }
                                }
                                .font(.caption2)
                                .buttonStyle(.bordered)
                                .controlSize(.mini)
                            }
                        }
                        .padding(.horizontal, 16)
                    }

                    // 项目 section
                    VStack(alignment: .leading, spacing: 6) {
                        HStack {
                            Text("项目")
                                .font(.caption.weight(.medium))
                                .foregroundStyle(.secondary)
                            Spacer()
                            Button {
                                onNewSession(nil)
                            } label: {
                                Image(systemName: "plus")
                                    .font(.caption.weight(.semibold))
                                    .foregroundStyle(.secondary)
                            }
                            .buttonStyle(.plain)
                            .help("新建会话")
                        }
                        .padding(.horizontal, 16)

                        let groups = store.projectGroups
                        if groups.isEmpty {
                            Text("暂无项目，点击上方启动 Hub 或新建会话。")
                                .font(.caption)
                                .foregroundStyle(.tertiary)
                                .padding(.horizontal, 16)
                                .padding(.vertical, 6)
                        } else {
                            ForEach(groups) { group in
                                MacProjectGroupRow(
                                    group: group,
                                    isExpanded: expandedProjects.contains(group.cwd),
                                    showAll: showAllInProject.contains(group.cwd),
                                    previewLimit: previewLimit,
                                    selectedSessionId: store.selectedSessionId,
                                    onToggleExpand: {
                                        withAnimation(.easeInOut(duration: 0.18)) {
                                            if expandedProjects.contains(group.cwd) {
                                                expandedProjects.remove(group.cwd)
                                            } else {
                                                expandedProjects.insert(group.cwd)
                                            }
                                        }
                                    },
                                    onToggleShowAll: {
                                        showAllInProject.insert(group.cwd)
                                    },
                                    onSelectSession: { sid in
                                        Task { await store.openSession(sid) }
                                    },
                                    onNewInProject: {
                                        onNewSession(group.cwd)
                                    }
                                )
                            }
                        }
                    }
                }
                .padding(.bottom, 16)
            }

            Divider()

            // Bottom user/hub bar
            HStack(spacing: 10) {
                Circle()
                    .fill(Color.primary.opacity(0.14))
                    .frame(width: 28, height: 28)
                    .overlay {
                        Text(String(NSUserName().prefix(2)).uppercased())
                            .font(.caption2.weight(.bold))
                    }

                VStack(alignment: .leading, spacing: 1) {
                    Text(NSUserName())
                        .font(.caption.weight(.semibold))
                        .lineLimit(1)
                    Text(store.isConnected ? "Hub 运行中 · :8787" : "Hub 未连接")
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                }

                Spacer()

                Button {
                    onOpenHubSettings()
                } label: {
                    Image(systemName: "gearshape")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                }
                .buttonStyle(.plain)
                .help("Hub 状态与日志")
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
        }
        .onAppear {
            autoExpandFirst()
        }
        .onChange(of: store.projectGroups.map(\.cwd)) { _, _ in
            autoExpandFirst()
        }
    }

    private func autoExpandFirst() {
        guard !didAutoExpand else { return }
        if let first = store.projectGroups.first(where: { !$0.sessions.isEmpty }) {
            expandedProjects.insert(first.cwd)
            didAutoExpand = true
        }
    }
}

private struct MacProjectGroupRow: View {
    let group: ProjectGroup
    let isExpanded: Bool
    let showAll: Bool
    let previewLimit: Int
    let selectedSessionId: String?
    let onToggleExpand: () -> Void
    let onToggleShowAll: () -> Void
    let onSelectSession: (String) -> Void
    let onNewInProject: () -> Void

    @State private var isHovered = false

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 8) {
                Button(action: onToggleExpand) {
                    HStack(spacing: 8) {
                        Image(systemName: isExpanded ? "folder.fill" : "folder")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                        Text(group.name)
                            .font(.subheadline)
                            .foregroundStyle(.primary.opacity(0.92))
                            .lineLimit(1)
                        Spacer()
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)

                if isHovered {
                    Button(action: onNewInProject) {
                        Image(systemName: "square.and.pencil")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                    .buttonStyle(.plain)
                    .help("在此项目下新建会话")
                }
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 5)
            .onHover { isHovered = $0 }

            if isExpanded {
                if group.sessions.isEmpty {
                    Text("暂无会话")
                        .font(.caption2)
                        .foregroundStyle(.tertiary)
                        .padding(.leading, 36)
                        .padding(.vertical, 3)
                } else {
                    let visible = showAll ? group.sessions : Array(group.sessions.prefix(previewLimit))
                    ForEach(visible) { session in
                        Button {
                            onSelectSession(session.id)
                        } label: {
                            HStack(spacing: 8) {
                                Image(systemName: session.agent.symbolName)
                                    .font(.caption.weight(.medium))
                                    .foregroundStyle(MacTheme.color(for: session.agent))
                                    .frame(width: 16)
                                Text(session.title)
                                    .font(.caption)
                                    .foregroundStyle(session.id == selectedSessionId ? Color.primary : Color.primary.opacity(0.82))
                                    .lineLimit(1)
                                Spacer(minLength: 4)
                                if session.status == .waitingApproval || session.pendingApprovalCount > 0 {
                                    Circle().fill(MacTheme.attention).frame(width: 6, height: 6)
                                } else if session.status == .running {
                                    Circle().fill(MacTheme.running).frame(width: 6, height: 6)
                                }
                            }
                            .padding(.horizontal, 10)
                            .padding(.vertical, 6)
                            .background(
                                session.id == selectedSessionId ? Color.primary.opacity(0.1) : Color.clear,
                                in: RoundedRectangle(cornerRadius: 7, style: .continuous)
                            )
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .padding(.leading, 22)
                        .padding(.trailing, 10)
                    }

                    let remaining = group.sessions.count - visible.count
                    if remaining > 0 {
                        Button(action: onToggleShowAll) {
                            Text("展开其余 \(remaining) 个")
                                .font(.caption2)
                                .foregroundStyle(.secondary)
                                .padding(.leading, 36)
                                .padding(.vertical, 4)
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
        }
    }
}
