import SwiftUI

struct RootView: View {
    @Environment(AppStore.self) private var store
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.horizontalSizeClass) private var sizeClass

    @State private var isSidebarOpen = false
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
                                store.selectedSessionId = nil
                                withAnimation(.spring(response: 0.28, dampingFraction: 0.9)) {
                                    isSidebarOpen = false
                                }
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
            } else if newPhase == .active {
                Task { await store.handleSceneActive() }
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
                HomeNewSessionView(
                    initialCwd: newSessionCwd,
                    onToggleSidebar: showMenuButton ? {
                        withAnimation(.spring(response: 0.3, dampingFraction: 0.88)) {
                            isSidebarOpen.toggle()
                        }
                    } : nil,
                    onOpenSettings: { showSettings = true }
                )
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
                            dismissKeyboard()
                            withAnimation(.spring(response: 0.28, dampingFraction: 0.9)) {
                                isOpen = false
                            }
                        }
                        .allowsHitTesting(isOpen)
                }
                .onChange(of: isOpen) { _, open in
                    if open {
                        dismissKeyboard()
                    }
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
