import SwiftUI

@main
struct AgentoteApp: App {
    @State private var store = AppStore()

    private var resolvedColorScheme: ColorScheme? {
        switch store.colorMode {
        case "dark": return .dark
        case "light": return .light
        default: return nil
        }
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(store)
                .tint(DeckTheme.accent)
                .preferredColorScheme(resolvedColorScheme)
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
