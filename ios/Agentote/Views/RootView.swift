import SwiftUI

struct RootView: View {
    @Environment(AppStore.self) private var store
    @Environment(\.scenePhase) private var scenePhase
    @State private var showNewSession = false
    @State private var showSettings = false
    @State private var isUnlocked = false

    var body: some View {
        @Bindable var bindableStore = store

        ZStack {
            NavigationSplitView {
                MissionControlView(
                    onNewSession: { showNewSession = true },
                    onOpenSettings: { showSettings = true }
                )
            } detail: {
                if let session = store.selectedSession {
                    SessionDetailView(session: session)
                } else {
                    ContentUnavailableView {
                        Label("Select a Session", systemImage: "rectangle.stack.badge.play")
                    } description: {
                        Text("Pick an active Claude Code, Codex, or Antigravity session, or tap + to dispatch a new task to your Mac mini.")
                    } actions: {
                        if store.token.isEmpty {
                            Button("Pair Mac mini") { showSettings = true }
                                .buttonStyle(.borderedProminent)
                        } else {
                            Button("New Agent Session") { showNewSession = true }
                                .buttonStyle(.borderedProminent)
                        }
                    }
                }
            }
            .sheet(isPresented: $showNewSession) {
                NewSessionSheet()
            }
            .sheet(isPresented: $showSettings) {
                SettingsView()
            }

            if store.appLockEnabled && !isUnlocked {
                AppLockOverlay {
                    withAnimation { isUnlocked = true }
                }
            }
        }
        .onChange(of: scenePhase) { _, newPhase in
            if newPhase == .background && store.appLockEnabled {
                isUnlocked = false
            }
        }
    }
}
