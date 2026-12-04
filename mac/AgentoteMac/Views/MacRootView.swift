import SwiftUI

struct MacRootView: View {
    @Environment(MacStore.self) private var store
    @State private var showPairPhone = false
    @State private var showHubSettings = false
    @State private var homeCwd = FileManager.default.homeDirectoryForCurrentUser.path

    var body: some View {
        NavigationSplitView {
            MacSidebarView(
                onNewSession: { cwd in
                    if let cwd, !cwd.isEmpty {
                        homeCwd = cwd
                    }
                    store.selectedSessionId = nil
                },
                onOpenPairPhone: { showPairPhone = true },
                onOpenHubSettings: { showHubSettings = true }
            )
            .navigationSplitViewColumnWidth(min: 230, ideal: 260, max: 320)
        } detail: {
            if let session = store.selectedSession {
                MacSessionDetailView(session: session)
            } else {
                HomeComposerView(cwd: $homeCwd)
            }
        }
        .sheet(isPresented: $showPairPhone) {
            PairPhoneSheet()
        }
        .sheet(isPresented: $showHubSettings) {
            HubSettingsSheet()
        }
        .onChange(of: store.selectedWorkspaceCwd) { _, newVal in
            if let newVal, !newVal.isEmpty {
                homeCwd = newVal
            }
        }
        .onAppear {
            if let first = store.workspaces.first?.path {
                homeCwd = first
            }
        }
    }
}
