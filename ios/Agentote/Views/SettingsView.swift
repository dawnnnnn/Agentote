import SwiftUI

struct SettingsView: View {
    @Environment(AppStore.self) private var store
    @Environment(\.dismiss) private var dismiss

    @State private var isTesting = false
    @State private var showScanner = false

    var body: some View {
        @Bindable var bindableStore = store

        NavigationStack {
            Form {
                Section {
                    HStack(spacing: 12) {
                        if store.isConnecting || isTesting {
                            ProgressView()
                        } else {
                            Image(systemName: store.isConnected ? "checkmark.circle.fill" : "exclamationmark.triangle.fill")
                                .font(.title3)
                                .foregroundStyle(store.isConnected ? DeckTheme.success : (store.connectionError != nil ? DeckTheme.danger : DeckTheme.attention))
                        }

                        VStack(alignment: .leading, spacing: 2) {
                            Text(
                                (store.isConnecting || isTesting)
                                    ? "Connecting to Hub..."
                                    : (store.isConnected ? "Connected to \(store.deviceDisplayName)" : "Not Connected")
                            )
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(store.isConnected ? DeckTheme.success : .primary)

                            Text(store.connectionError ?? store.hubURL)
                                .font(.caption)
                                .foregroundStyle(store.connectionError != nil ? DeckTheme.danger : .secondary)
                                .lineLimit(2)
                        }
                        Spacer()
                    }
                    .padding(.vertical, 4)
                } header: {
                    Text("Status")
                }

                Section {
                    Button {
                        showScanner = true
                    } label: {
                        Label("Scan Mac mini QR Code", systemImage: "qrcode.viewfinder")
                            .font(.headline)
                            .frame(maxWidth: .infinity, alignment: .center)
                            .padding(.vertical, 4)
                    }
                    .buttonStyle(.borderedProminent)
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets(top: 6, leading: 0, bottom: 6, trailing: 0))
                }

                Section {
                    TextField("http://mac-mini.tailnet.ts.net:8787", text: $bindableStore.hubURL)
                        .keyboardType(.URL)
                        .autocorrectionDisabled()
                        .textInputAutocapitalization(.never)
                    SecureField("Pairing Token", text: $bindableStore.token)
                        .autocorrectionDisabled()
                        .textInputAutocapitalization(.never)
                } header: {
                    Text("Mac mini Hub")
                } footer: {
                    Text("Run `bun run dev` on your Mac mini and copy the printed Pairing Token. Over Tailscale, use your Mac mini's MagicDNS address.")
                }

                Section {
                    Button {
                        Task {
                            isTesting = true
                            await store.reconnect()
                            isTesting = false
                        }
                    } label: {
                        HStack {
                            Text("Test & Connect")
                            Spacer()
                            if isTesting || store.isConnecting {
                                ProgressView()
                            } else if store.isConnected {
                                Text("Connected")
                                    .font(.caption.weight(.semibold))
                                    .foregroundStyle(DeckTheme.success)
                                Image(systemName: "checkmark.circle.fill")
                                    .foregroundStyle(DeckTheme.success)
                            }
                        }
                    }
                }

                Section("Security") {
                    Toggle(isOn: $bindableStore.appLockEnabled) {
                        Label("Require Face ID / Passcode", systemImage: "faceid")
                    }
                }

                if let error = store.connectionError {
                    Section("Connection Error") {
                        Text(error)
                            .font(.caption)
                            .foregroundStyle(DeckTheme.danger)
                    }
                }

                if let health = store.health {
                    Section("Adapters on Mac mini") {
                        ForEach(health.adapters) { adapter in
                            HStack {
                                AgentBadge(agent: adapter.kind)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(adapter.mode)
                                        .font(.caption.weight(.medium))
                                    if let detail = adapter.version ?? adapter.detail {
                                        Text(detail)
                                            .font(.caption2)
                                            .foregroundStyle(.secondary)
                                    }
                                }
                                Spacer()
                                Image(systemName: adapter.available ? "checkmark.circle.fill" : "minus.circle")
                                    .foregroundStyle(adapter.available ? DeckTheme.success : .secondary)
                            }
                        }
                    }
                }
            }
            .navigationTitle("Connection")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Done") { dismiss() }
                }
            }
            .sheet(isPresented: $showScanner) {
                QRScannerSheet { payload in
                    Task { await store.applyPairing(payload) }
                }
            }
        }
    }
}
