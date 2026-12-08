import SwiftUI
import UIKit

struct SettingsView: View {
    @Environment(AppStore.self) private var store
    @Environment(\.dismiss) private var dismiss

    @State private var isTesting = false
    @State private var showScanner = false
    @State private var showToken = false
    @State private var copiedToken = false
    @State private var showManualConfig = false

    private var appVersion: String {
        let short = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "0.1.0"
        let build = Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "1"
        return "v\(short) (\(build))"
    }

    var body: some View {
        @Bindable var bindableStore = store

        NavigationStack {
            Form {
                // Hero Connection Status Card
                Section {
                    VStack(alignment: .leading, spacing: 14) {
                        HStack(spacing: 12) {
                            ZStack {
                                RoundedRectangle(cornerRadius: 12, style: .continuous)
                                    .fill(
                                        store.isConnected
                                            ? DeckTheme.success.opacity(0.14)
                                            : DeckTheme.primaryContainer
                                    )
                                    .frame(width: 44, height: 44)
                                if store.isConnecting || isTesting {
                                    ProgressView()
                                } else {
                                    Image(systemName: "macmini.fill")
                                        .font(.title3)
                                        .foregroundStyle(store.isConnected ? DeckTheme.success : DeckTheme.accent)
                                }
                            }

                            VStack(alignment: .leading, spacing: 3) {
                                HStack(spacing: 8) {
                                    Text(store.deviceDisplayName)
                                        .font(.headline)
                                    Spacer()
                                    statusBadge
                                }

                                Text(store.hubURL)
                                    .font(.caption.monospaced())
                                    .foregroundStyle(.secondary)
                                    .lineLimit(1)
                                    .truncationMode(.middle)

                                if !store.lanURL.isEmpty {
                                    Text("LAN: \(store.lanURL)")
                                        .font(.caption2.monospaced())
                                        .foregroundStyle(.tertiary)
                                        .lineLimit(1)
                                        .truncationMode(.middle)
                                }
                            }
                        }

                        if let error = store.connectionError, !store.isConnected {
                            HStack(spacing: 6) {
                                Image(systemName: "exclamationmark.triangle.fill")
                                    .font(.caption)
                                    .foregroundStyle(DeckTheme.danger)
                                Text(error)
                                    .font(.caption)
                                    .foregroundStyle(DeckTheme.danger)
                                    .lineLimit(2)
                            }
                            .padding(8)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(DeckTheme.danger.opacity(0.08), in: RoundedRectangle(cornerRadius: 8))
                        }

                        if store.isConnected {
                            HStack(spacing: 16) {
                                Label(
                                    store.l("\(store.sessions.count) 个会话", "\(store.sessions.count) sessions"),
                                    systemImage: "bubble.left.and.bubble.right"
                                )
                                Label(
                                    store.l("\(store.workspaces.count) 个工作区", "\(store.workspaces.count) workspaces"),
                                    systemImage: "folder"
                                )
                            }
                            .font(.caption)
                            .foregroundStyle(.secondary)
                        }

                        HStack(spacing: 10) {
                            Button {
                                showScanner = true
                            } label: {
                                Label(store.l("扫码配对", "Scan QR"), systemImage: "qrcode.viewfinder")
                                    .font(.subheadline.weight(.semibold))
                                    .frame(maxWidth: .infinity)
                            }
                            .buttonStyle(.borderedProminent)
                            .controlSize(.regular)

                            Button {
                                Task {
                                    isTesting = true
                                    await store.reconnect()
                                    isTesting = false
                                }
                            } label: {
                                Label(
                                    (isTesting || store.isConnecting)
                                        ? store.l("连接中…", "Connecting…")
                                        : store.l("测试连接", "Reconnect"),
                                    systemImage: "arrow.triangle.2.circlepath"
                                )
                                .font(.subheadline.weight(.medium))
                                .frame(maxWidth: .infinity)
                            }
                            .buttonStyle(.bordered)
                            .controlSize(.regular)
                            .disabled(isTesting || store.isConnecting)
                        }
                    }
                    .padding(.vertical, 4)
                }

                // Saved Hosts
                if !store.hosts.isEmpty {
                    Section(store.l("已保存设备", "Saved Devices")) {
                        ForEach(store.hosts) { host in
                            let isActive = host.id == store.activeHostId
                            Button {
                                Task { await store.switchHost(host) }
                            } label: {
                                HStack(spacing: 10) {
                                    Image(systemName: "desktopcomputer")
                                        .foregroundStyle(isActive ? DeckTheme.accent : .secondary)
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(host.name)
                                            .font(.subheadline.weight(isActive ? .semibold : .regular))
                                            .foregroundStyle(.primary)
                                        Text(host.hubURL)
                                            .font(.caption2.monospaced())
                                            .foregroundStyle(.secondary)
                                            .lineLimit(1)
                                            .truncationMode(.middle)
                                    }
                                    Spacer()
                                    if isActive {
                                        Image(systemName: "checkmark.circle.fill")
                                            .foregroundStyle(DeckTheme.accent)
                                    }
                                }
                            }
                            .swipeActions(edge: .trailing) {
                                Button(role: .destructive) {
                                    Task { await store.removeHost(host.id) }
                                } label: {
                                    Label(store.l("删除", "Delete"), systemImage: "trash")
                                }
                            }
                        }
                    }
                }

                // Manual Hub Configuration
                Section {
                    DisclosureGroup(
                        store.l("手动配置 Hub 连接", "Manual Hub Configuration"),
                        isExpanded: $showManualConfig
                    ) {
                        VStack(alignment: .leading, spacing: 4) {
                            Text("Hub URL")
                                .font(.caption2)
                                .foregroundStyle(.secondary)
                            TextField("http://mac-mini.tailnet.ts.net:8787", text: $bindableStore.hubURL)
                                .keyboardType(.URL)
                                .autocorrectionDisabled()
                                .textInputAutocapitalization(.never)
                                .font(.subheadline.monospaced())
                        }

                        VStack(alignment: .leading, spacing: 4) {
                            Text(store.l("局域网直连地址（可选）", "LAN URL (Optional)"))
                                .font(.caption2)
                                .foregroundStyle(.secondary)
                            TextField("http://192.168.x.x:8787", text: $bindableStore.lanURL)
                                .keyboardType(.URL)
                                .autocorrectionDisabled()
                                .textInputAutocapitalization(.never)
                                .font(.subheadline.monospaced())
                        }

                        VStack(alignment: .leading, spacing: 4) {
                            Text("Pairing Token")
                                .font(.caption2)
                                .foregroundStyle(.secondary)
                            HStack(spacing: 8) {
                                Group {
                                    if showToken {
                                        TextField("Pairing Token", text: $bindableStore.token)
                                    } else {
                                        SecureField("Pairing Token", text: $bindableStore.token)
                                    }
                                }
                                .autocorrectionDisabled()
                                .textInputAutocapitalization(.never)
                                .font(.subheadline.monospaced())

                                Button {
                                    showToken.toggle()
                                } label: {
                                    Image(systemName: showToken ? "eye.slash" : "eye")
                                        .foregroundStyle(.secondary)
                                }
                                .buttonStyle(.plain)

                                Button {
                                    UIPasteboard.general.string = store.token
                                    copiedToken = true
                                    DispatchQueue.main.asyncAfter(deadline: .now() + 1.6) {
                                        copiedToken = false
                                    }
                                } label: {
                                    Image(systemName: copiedToken ? "checkmark" : "doc.on.doc")
                                        .foregroundStyle(copiedToken ? DeckTheme.success : .secondary)
                                }
                                .buttonStyle(.plain)
                                .disabled(store.token.isEmpty)
                            }
                        }
                    }
                } footer: {
                    Text(store.l(
                        "支持 Tailscale MagicDNS 或同局域网直连；若同时配置 LAN 地址，App 将优先探测局域网以降低延迟。",
                        "Supports Tailscale MagicDNS or direct LAN. When LAN URL is set, the app probes LAN first for lower latency."
                    ))
                }

                // Agent Adapters
                if let health = store.health {
                    Section(store.l("Agent 引擎状态", "Agent Engines")) {
                        ForEach(health.adapters) { adapter in
                            HStack(spacing: 10) {
                                AgentBadge(agent: adapter.kind)
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(adapter.mode)
                                        .font(.caption.weight(.medium))
                                    if let detail = adapter.version ?? adapter.detail {
                                        Text(detail)
                                            .font(.caption2)
                                            .foregroundStyle(.secondary)
                                            .lineLimit(1)
                                    }
                                }
                                Spacer()
                                Text(adapter.available ? store.l("就绪", "Ready") : store.l("未检测到", "Unavailable"))
                                    .font(.caption2.weight(.medium))
                                    .foregroundStyle(adapter.available ? DeckTheme.success : .secondary)
                                Image(systemName: adapter.available ? "checkmark.circle.fill" : "minus.circle")
                                    .foregroundStyle(adapter.available ? DeckTheme.success : .secondary)
                            }
                        }
                    }
                }

                // Appearance & Language
                Section(store.l("外观与语言", "Appearance & Language")) {
                    Picker(store.l("外观模式", "Appearance"), selection: $bindableStore.colorMode) {
                        Text(store.l("跟随系统", "System")).tag("system")
                        Text(store.l("深色", "Dark")).tag("dark")
                        Text(store.l("浅色", "Light")).tag("light")
                    }

                    Picker(store.l("界面语言", "Language"), selection: $bindableStore.appLocale) {
                        Text(store.l("跟随系统", "System")).tag("system")
                        Text("简体中文").tag("zh-CN")
                        Text("English").tag("en")
                    }
                }

                // Security & Storage
                Section {
                    Toggle(isOn: $bindableStore.appLockEnabled) {
                        Label(
                            store.l("需要 Face ID / 密码解锁", "Require Face ID / Passcode"),
                            systemImage: "faceid"
                        )
                    }

                    Button(role: .destructive) {
                        store.draftBySession.removeAll()
                    } label: {
                        HStack {
                            Label(
                                store.l("清理本地草稿缓存", "Clear Local Drafts"),
                                systemImage: "trash"
                            )
                            Spacer()
                            Text("\(store.draftBySession.count)")
                                .font(.caption.monospacedDigit())
                                .foregroundStyle(.secondary)
                        }
                    }
                    .disabled(store.draftBySession.isEmpty)
                } header: {
                    Text(store.l("安全与存储", "Security & Storage"))
                } footer: {
                    HStack {
                        Spacer()
                        Text("Agentote iOS \(appVersion)")
                            .font(.caption2)
                            .foregroundStyle(.tertiary)
                        Spacer()
                    }
                    .padding(.top, 8)
                }
            }
            .navigationTitle(store.l("连接与设置", "Settings"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button(store.l("完成", "Done")) { dismiss() }
                        .fontWeight(.semibold)
                }
            }
            .sheet(isPresented: $showScanner) {
                QRScannerSheet { payload in
                    Task { await store.applyPairing(payload) }
                }
            }
        }
    }

    @ViewBuilder
    private var statusBadge: some View {
        let (label, color): (String, Color) = {
            if store.isConnecting || isTesting {
                return (store.l("连接中", "Connecting"), DeckTheme.attention)
            } else if store.isConnected {
                return (store.l("已连接", "Connected"), DeckTheme.success)
            } else {
                return (store.l("未连接", "Offline"), DeckTheme.danger)
            }
        }()

        HStack(spacing: 4) {
            Circle()
                .fill(color)
                .frame(width: 6, height: 6)
            Text(label)
                .font(.caption2.weight(.semibold))
                .foregroundStyle(color)
        }
        .padding(.horizontal, 8)
        .padding(.vertical, 3)
        .background(color.opacity(0.12), in: Capsule())
    }
}
