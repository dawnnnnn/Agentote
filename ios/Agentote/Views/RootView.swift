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
                            onOpenSettings: { showSettings = true }
                        )
                        .frame(width: sidebarWidth)
                        .frame(maxHeight: .infinity)

                        mainDetailContent(showMenuButton: true)
                            .frame(width: geo.size.width, height: geo.size.height)
                            .clipShape(RoundedRectangle(cornerRadius: progress * 24, style: .continuous))
                            .overlay {
                                if progress > 0.01 {
                                    Color.black.opacity(0.32 * progress)
                                        .clipShape(RoundedRectangle(cornerRadius: progress * 24, style: .continuous))
                                        .onTapGesture {
                                            withAnimation(.spring(response: 0.3, dampingFraction: 0.88)) {
                                                isSidebarOpen = false
                                            }
                                        }
                                }
                            }
                            .shadow(color: .black.opacity(0.28 * progress), radius: 16, x: -4)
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
                ContentUnavailableView {
                    Label("Agentote", systemImage: "rectangle.stack.badge.play")
                } description: {
                    Text("Select a project session from the sidebar, or tap + to dispatch a new task to your Mac mini.")
                } actions: {
                    if store.token.isEmpty {
                        Button("Pair Mac mini") { showSettings = true }
                            .buttonStyle(.borderedProminent)
                    } else {
                        Button("New Session") {
                            newSessionCwd = nil
                            showNewSession = true
                        }
                        .buttonStyle(.borderedProminent)
                    }
                }
                .toolbar {
                    if showMenuButton {
                        ToolbarItem(placement: .topBarLeading) {
                            Button {
                                withAnimation(.spring(response: 0.3, dampingFraction: 0.88)) {
                                    isSidebarOpen.toggle()
                                }
                            } label: {
                                Image(systemName: "line.3.horizontal")
                                    .font(.body.weight(.medium))
                            }
                        }
                    }
                    ToolbarItem(placement: .topBarTrailing) {
                        Button {
                            showSettings = true
                        } label: {
                            HStack(spacing: 6) {
                                Circle()
                                    .fill(store.isConnected ? DeckTheme.success : (store.isConnecting ? DeckTheme.attention : DeckTheme.danger))
                                    .frame(width: 7, height: 7)
                                Text(store.isConnecting ? "Connecting" : (store.isConnected ? store.deviceDisplayName : "Offline"))
                                    .font(.caption.weight(.medium))
                            }
                        }
                    }
                }
            }
        }
    }
}
