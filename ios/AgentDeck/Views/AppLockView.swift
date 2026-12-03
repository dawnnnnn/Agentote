import LocalAuthentication
import SwiftUI

struct AppLockOverlay: View {
    let onUnlocked: () -> Void
    @State private var authError: String?

    var body: some View {
        VStack(spacing: 20) {
            Image(systemName: "lock.shield.fill")
                .font(.system(size: 54))
                .foregroundStyle(DeckTheme.accent)

            Text("AgentDeck Locked")
                .font(.title2.bold())

            Text("Authenticate to access your Mac mini agents and workspace.")
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
                .padding(.horizontal, 32)

            Button {
                authenticate()
            } label: {
                Label("Unlock with Face ID", systemImage: "faceid")
                    .font(.headline)
                    .padding(.horizontal, 18)
                    .padding(.vertical, 6)
            }
            .buttonStyle(.borderedProminent)

            if let authError {
                Text(authError)
                    .font(.caption)
                    .foregroundStyle(DeckTheme.danger)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(.ultraThickMaterial)
        .onAppear {
            authenticate()
        }
    }

    private func authenticate() {
        let context = LAContext()
        var error: NSError?
        guard context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &error) else {
            onUnlocked()
            return
        }
        context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: "Unlock AgentDeck") { success, err in
            Task { @MainActor in
                if success {
                    onUnlocked()
                } else {
                    authError = err?.localizedDescription
                }
            }
        }
    }
}
