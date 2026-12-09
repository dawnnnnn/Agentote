import SwiftUI

struct RootView: View {
    @Environment(AppStore.self) private var store
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.horizontalSizeClass) private var sizeClass

    @State private var isSidebarOpen = true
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
                GeometryReader { safeGeo in
                    let topInset = safeGeo.safeAreaInsets.top
                    let bottomInset = safeGeo.safeAreaInsets.bottom
                    let fullWidth = safeGeo.size.width
                    let fullHeight = safeGeo.size.height + topInset + bottomInset
                    let sidebarWidth = min(fullWidth * 0.82, 320)

                    PushDrawerContainer(
                        isOpen: $isSidebarOpen,
                        sidebarWidth: sidebarWidth,
                        fullWidth: fullWidth,
                        fullHeight: fullHeight,
                        sidebar: SidebarView(
                            onSelectSession: { sid in
                                Task { await store.openSession(sid) }
                                withAnimation(.spring(response: 0.28, dampingFraction: 0.9)) {
                                    isSidebarOpen = false
                                }
                            },
                            onNewSession: { cwd in
                                newSessionCwd = cwd
                                showNewSession = true
                            },
                            onOpenSettings: { showSettings = true },
                            onCloseSidebar: {
                                withAnimation(.spring(response: 0.28, dampingFraction: 0.9)) {
                                    isSidebarOpen = false
                                }
                            }
                        )
                        .safeAreaPadding(.top, topInset)
                        .safeAreaPadding(.bottom, bottomInset),
                        detail: mainDetailContent(showMenuButton: true)
                            .safeAreaPadding(.top, topInset)
                            .safeAreaPadding(.bottom, bottomInset)
                    )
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
                    .background {
                        Rectangle()
                            .fill(.ultraThinMaterial)
                            .overlay(DeckTheme.surface.opacity(0.75))
                            .ignoresSafeArea(edges: .top)
                    }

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
                .background(DeckTheme.surface.ignoresSafeArea())
                .toolbar(.hidden, for: .navigationBar)
            }
        }
    }
}

private struct PushDrawerContainer<Sidebar: View, Detail: View>: View {
    @Binding var isOpen: Bool
    let sidebarWidth: CGFloat
    let fullWidth: CGFloat
    let fullHeight: CGFloat
    let sidebar: Sidebar
    let detail: Detail

    @State private var dragOffset: CGFloat = 0

    var body: some View {
        let baseOffset = isOpen ? sidebarWidth : 0
        let currentOffset = max(0, min(sidebarWidth, baseOffset + dragOffset))
        let progress = sidebarWidth > 0 ? (currentOffset / sidebarWidth) : 0
        let leftCornerRadius = 28 * progress

        ZStack(alignment: .leading) {
            DeckTheme.surfaceContainerLowest
                .ignoresSafeArea()

            sidebar
                .frame(width: sidebarWidth, height: fullHeight)

            detail
                .frame(width: fullWidth, height: fullHeight)
                .background(DeckTheme.surface)
                .overlay {
                    Color.clear
                        .contentShape(Rectangle())
                        .onTapGesture {
                            withAnimation(.spring(response: 0.28, dampingFraction: 0.9)) {
                                isOpen = false
                            }
                        }
                        .allowsHitTesting(isOpen)
                }
                .clipShape(
                    UnevenRoundedRectangle(
                        topLeadingRadius: leftCornerRadius,
                        bottomLeadingRadius: leftCornerRadius,
                        bottomTrailingRadius: 0,
                        topTrailingRadius: 0,
                        style: .continuous
                    )
                )
                .shadow(
                    color: .black.opacity(0.045 * progress),
                    radius: 10,
                    x: -3,
                    y: 0
                )
                .offset(x: currentOffset)
                .simultaneousGesture(
                    DragGesture(minimumDistance: 20, coordinateSpace: .global)
                        .onChanged { value in
                            let dx = value.translation.width
                            let dy = value.translation.height
                            guard abs(dx) > abs(dy) * 1.25 else { return }
                            if !isOpen && value.startLocation.x < 44 && dx > 0 {
                                dragOffset = dx
                            } else if isOpen && dx < 0 {
                                dragOffset = dx
                            }
                        }
                        .onEnded { value in
                            let dx = value.translation.width
                            let predicted = value.predictedEndTranslation.width
                            withAnimation(.spring(response: 0.28, dampingFraction: 0.9)) {
                                if !isOpen && value.startLocation.x < 44 && (dx > 70 || predicted > 140) {
                                    isOpen = true
                                } else if isOpen && (dx < -70 || predicted < -140) {
                                    isOpen = false
                                }
                                dragOffset = 0
                            }
                        }
                )
        }
        .frame(width: fullWidth, height: fullHeight)
        .ignoresSafeArea()
    }
}
