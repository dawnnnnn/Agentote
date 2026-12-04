import SwiftUI

@main
struct AgentoteMacApp: App {
    @State private var store = MacStore()

    var body: some Scene {
        WindowGroup {
            MacRootView()
                .environment(store)
                .preferredColorScheme(.dark)
                .tint(MacTheme.accent)
                .frame(minWidth: 920, minHeight: 600)
                .task {
                    await store.bootstrap()
                }
        }
        .windowStyle(.titleBar)
        .defaultSize(width: 1180, height: 760)
    }
}
