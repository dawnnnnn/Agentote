import SwiftUI

struct RootView: View {
    @Environment(AppStore.self) private var store
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.horizontalSizeClass) private var sizeClass

    @State private var isSidebarOpen = true
    @State private var dragOffset: CGFloat = 0
    @State private var showNewSession = false
    @State private var newSessionCwd: String?
    @State private var showSettings = false
    @State private var isUnlocked = false

    private var isRegularWidth: Bool { sizeClass == .regular }

    var body: some View {
        ZStack {
            if isRegularWidth {
                NavigationSplitView {
                    SidebarView(
                        onSelectSession: { sid in
                            Task { await store.openSession(sid) }
                        },
                        onNewSession: { cwd in
                            newSessionCwd = cwd
                            showNewSession = true
                        },
                        onOpenSettings: { showSettings = true }
                    )
                } detail: {
                    mainDetailContent(showMenuButton: false)
                }
            } else {
                GeometryReader { geo in
                    let sidebarWidth = min(geo.size.width * 0.82, 320)
                    let baseOffset = isSidebarOpen ? sidebarWidth : 0
                    let currentOffset = max(0, min(sidebarWidth, baseOffset + dragOffset))
                    let progress = sidebarWidth > 0 ? currentOffset / sidebarWidth : 0

                    ZStack(alignment: .leading) {
                        SidebarView(
                            onSelectSession: { sid in
                                Task { await store.openSession(sid) }
                                withAnimation(.spring(response: 0.3, dampingFraction: 0.88)) {
                                    isSidebarOpen = false
                                }
                            },
                            onNewSession: { cwd in
                                newSessionCwd = cwd
                                showNewSession = true
                            },
                            onOpenSettings: { showSettings = true },
                            onCloseSidebar: {
                                withAnimation(.spring(response: 0.3, dampingFraction: 0.88)) {
                                    isSidebarOpen = false
                                }
                            }
                        )
                        .frame(width: sidebarWidth)
                        .frame(maxHeight: .infinity)

                        mainDetailContent(showMenuButton: true)
                            .frame(width: geo.size.width, height: geo.size.height)
                            .clipShape(RoundedRectangle(cornerRadius: progress * 28, style: .continuous))
                            .overlay {
                                if progress > 0.01 {
                                    Color.clear
                                        .contentShape(Rectangle())
                                        .onTapGesture {
                                            withAnimation(.spring(response: 0.3, dampingFraction: 0.88)) {
                                                isSidebarOpen = false
                                            }
                                        }
                                }
                            }
                            .shadow(color: .black.opacity(0.18 * progress), radius: 22, x: -6)
                            .offset(x: currentOffset)
                            .gesture(
                                DragGesture(minimumDistance: 16)
                                    .onChanged { value in
                                        let dx = value.translation.width
                                        if !isSidebarOpen && value.startLocation.x < 48 && dx > 0 {
                                            dragOffset = dx
                                        } else if isSidebarOpen && dx < 0 {
                                            dragOffset = dx
                                        }
                                    }
                                    .onEnded { value in
                                        let dx = value.translation.width
                                        withAnimation(.spring(response: 0.3, dampingFraction: 0.88)) {
                                            if !isSidebarOpen && value.startLocation.x < 48 && dx > 70 {
                                                isSidebarOpen = true
                                            } else if isSidebarOpen && dx < -70 {
                                                isSidebarOpen = false
                                            }
                                            dragOffset = 0
                                        }
                                    }
                            )
                    }
                }
            }

            if store.appLockEnabled && !isUnlocked {
                AppLockOverlay {
                    withAnimation { isUnlocked = true }
                }
            }
        }
        .sheet(isPresented: $showNewSession) {
            NewSessionSheet(initialCwd: newSessionCwd)
        }
        .sheet(isPresented: $showSettings) {
            SettingsView()
        }
        .onChange(of: scenePhase) { _, newPhase in
            if newPhase == .background && store.appLockEnabled {
                isUnlocked = false
            }
        }
        .onChange(of: store.sessions.first?.id) { _, firstId in
            if store.selectedSessionId == nil, let firstId {
                Task { await store.openSession(firstId) }
            }
        }
    }

    @ViewBuilder
    private func mainDetailContent(showMenuButton: Bool) -> some View {
        NavigationStack {
            if let session = store.selectedSession {
                SessionDetailView(
                    session: session,
                    onToggleSidebar: showMenuButton ? {
                        withAnimation(.spring(response: 0.3, dampingFraction: 0.88)) {
                            isSidebarOpen.toggle()
                        }
                    } : nil
                )
            } else {
                VStack(spacing: 0) {
                    HStack(spacing: 10) {
                        if showMenuButton {
                            Button {
                                withAnimation(.spring(response: 0.3, dampingFraction: 0.88)) {
                                    isSidebarOpen.toggle()
                                }
                            } label: {
                                Image(systemName: "line.3.horizontal")
                                    .font(.subheadline.weight(.medium))
                                    .foregroundStyle(.secondary)
                                    .frame(width: 36, height: 36)
                                    .background(DeckTheme.surfaceContainer.opacity(0.85), in: Circle())
                            }
                            .buttonStyle(.plain)
                        }
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Agentote")
                                .font(.subheadline.weight(.semibold))
                                .foregroundStyle(.primary)
                            HStack(spacing: 5) {
                                Circle()
                                    .fill(store.isConnected ? DeckTheme.success : (store.isConnecting ? DeckTheme.attention : DeckTheme.danger))
                                    .frame(width: 7, height: 7)
                                Text(store.isConnecting ? "Connecting" : (store.isConnected ? store.deviceDisplayName : "Offline"))
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }
                        }
                        Spacer()
                        Button {
                            showSettings = true
                        } label: {
                            Image(systemName: "gearshape")
                                .font(.subheadline.weight(.medium))
                                .foregroundStyle(.secondary)
                                .frame(width: 36, height: 36)
                                .background(DeckTheme.surfaceContainer.opacity(0.85), in: Circle())
                        }
                        .buttonStyle(.plain)
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 10)
                    .background(.ultraThinMaterial)

                    ContentUnavailableView {
                        Label("Agentote", systemImage: "rectangle.stack.badge.play")
                    } description: {
                        Text("从左侧抽屉选择一个项目会话，或点击下方按钮新建任务。")
                    } actions: {
                        if store.token.isEmpty {
                            Button("配对设备") { showSettings = true }
                                .buttonStyle(.borderedProminent)
                        } else {
                            Button("新建会话") {
                                newSessionCwd = nil
                                showNewSession = true
                            }
                            .buttonStyle(.borderedProminent)
                        }
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                }
                .background(DeckTheme.surface)
                .toolbar(.hidden, for: .navigationBar)
            }
        }
    }
}
