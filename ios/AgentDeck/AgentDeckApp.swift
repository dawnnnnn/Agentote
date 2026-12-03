import SwiftUI

@main
struct AgentDeckApp: App {
    @State private var store = AppStore()

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(store)
                .tint(DeckTheme.accent)
                .task {
                    if !store.token.isEmpty {
                        await store.reconnect()
                    }
                }
                .onOpenURL { url in
                    Task { await store.handleDeepLink(url) }
                }
        }
    }
}
