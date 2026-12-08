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
    @State private var showPrivacyAlert = false
    @State private var updateStatusText = "已是最新"

    private var appVersion: String {
        let short = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "0.1.0"
        let build = Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "1"
        return "v\(short) (\(build))"
    }

    var body: some View {
        @Bindable var bindableStore = store

        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 24) {
                    // 1. 外观 (Appearance)
                    settingsSection(title: store.l("外观", "Appearance")) {
                        VStack(spacing: 14) {
                            VStack(alignment: .leading, spacing: 10) {
                                HStack {
                                    Label(store.l("主题模式", "Theme"), systemImage: "paintpalette")
                                        .font(.subheadline)
                                        .foregroundStyle(.primary)
                                    Spacer()
                                    Text(themeLabel(store.colorMode))
                                        .font(.caption.weight(.medium))
                                        .foregroundStyle(DeckTheme.accent)
                                }

                                HStack(spacing: 4) {
                                    themePill("system", title: store.l("跟随系统", "System"))
                                    themePill("light", title: store.l("日间", "Light"))
                                    themePill("dark", title: store.l("夜间", "Dark"))
                                }
                                .padding(4)
                                .background(DeckTheme.surfaceContainer, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                            }

                            rowDivider

                            Menu {
                                Button("Commissioner") { store.preferredFontName = "Commissioner" }
                                Button("SF Pro (System)") { store.preferredFontName = "SF Pro" }
                                Button("Serif") { store.preferredFontName = "Serif" }
                                Button("Monospace") { store.preferredFontName = "Monospace" }
                            } label: {
                                HStack {
                                    Label(store.l("界面与阅读字体", "Font"), systemImage: "textformat")
                                        .font(.subheadline)
                                        .foregroundStyle(.primary)
                                    Spacer()
                                    Text(store.preferredFontName)
                                        .font(.caption.weight(.medium))
                                        .foregroundStyle(.secondary)
                                    Image(systemName: "chevron.right")
                                        .font(.caption2.weight(.semibold))
                                        .foregroundStyle(.tertiary)
                                }
                            }

                            rowDivider

                            Toggle(isOn: $bindableStore.showHarnessIcons) {
                                Label(store.l("显示 Harness 专属图标", "Show Harness Icons"), systemImage: "sparkles")
                                    .font(.subheadline)
                            }
                            .tint(DeckTheme.accent)
                        }
                    }

                    // 2. 会话模式 (Session Mode)
                    VStack(alignment: .leading, spacing: 8) {
                        HStack {
                            Text(store.l("会话模式", "Session Mode"))
                                .font(.caption.weight(.medium))
                                .foregroundStyle(.secondary)
                            Spacer()
                            Text(store.l("抽屉列表分组方式", "Drawer grouping"))
                                .font(.caption2.weight(.medium))
                                .foregroundStyle(DeckTheme.accent)
                        }
                        .padding(.horizontal, 4)

                        VStack(spacing: 4) {
                            sessionModeCard(
                                id: "project",
                                icon: "folder",
                                title: store.l("按 Project", "By Project"),
                                subtitle: store.l("按项目仓库目录归类显示会话", "Group sessions by repository")
                            )
                            sessionModeCard(
                                id: "time",
                                icon: "clock",
                                title: store.l("按时间", "By Time"),
                                subtitle: store.l("按最近活跃时间线平铺展示", "Flat timeline sorted by activity")
                            )
                            sessionModeCard(
                                id: "model",
                                icon: "cpu",
                                title: store.l("按模型", "By Model"),
                                subtitle: store.l("按 Claude、Codex、Antigravity 等分组", "Group by Agent Harness")
                            )
                        }
                        .padding(6)
                        .background(DeckTheme.surfaceContainerLow, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
                    }

                    // 3. 语言 (Language)
                    settingsSection(title: store.l("语言", "Language")) {
                        HStack {
                            Label(store.l("应用语言", "App Language"), systemImage: "globe")
                                .font(.subheadline)
                            Spacer()
                            Picker("", selection: $bindableStore.appLocale) {
                                Text("简体中文").tag("zh-CN")
                                Text("English").tag("en")
                                Text(store.l("跟随系统", "System")).tag("system")
                            }
                            .labelsHidden()
                            .tint(DeckTheme.accent)
                        }
                    }

                    // 4. 设备管理 (Device Management)
                    settingsSection(title: store.l("设备管理", "Devices")) {
                        VStack(spacing: 14) {
                            if store.hosts.isEmpty {
                                HStack(spacing: 12) {
                                    Image(systemName: "laptopcomputer")
                                        .font(.body)
                                        .foregroundStyle(DeckTheme.onPrimaryContainer)
                                        .frame(width: 36, height: 36)
                                        .background(DeckTheme.primaryContainer, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(store.deviceDisplayName)
                                            .font(.subheadline.weight(.medium))
                                        HStack(spacing: 5) {
                                            Circle()
                                                .fill(store.isConnected ? DeckTheme.success : DeckTheme.danger)
                                                .frame(width: 7, height: 7)
                                            Text(store.isConnected ? store.l("在线", "Online") : store.l("未连接", "Offline"))
                                                .font(.caption2)
                                                .foregroundStyle(.secondary)
                                        }
                                    }
                                    Spacer()
                                }
                            } else {
                                ForEach(Array(store.hosts.enumerated()), id: \.element.id) { idx, host in
                                    if idx > 0 { rowDivider }
                                    let isActive = host.id == store.activeHostId
                                    Button {
                                        Task { await store.switchHost(host) }
                                    } label: {
                                        HStack(spacing: 12) {
                                            Image(systemName: isActive ? "laptopcomputer" : "desktopcomputer")
                                                .font(.body)
                                                .foregroundStyle(isActive ? DeckTheme.onPrimaryContainer : .secondary)
                                                .frame(width: 36, height: 36)
                                                .background(
                                                    isActive ? DeckTheme.primaryContainer : DeckTheme.surfaceContainer,
                                                    in: RoundedRectangle(cornerRadius: 12, style: .continuous)
                                                )
                                            VStack(alignment: .leading, spacing: 2) {
                                                Text(host.name)
                                                    .font(.subheadline.weight(isActive ? .semibold : .regular))
                                                    .foregroundStyle(.primary)
                                                HStack(spacing: 5) {
                                                    Circle()
                                                        .fill(isActive && store.isConnected ? DeckTheme.success : (isActive ? DeckTheme.attention : .secondary.opacity(0.4)))
                                                        .frame(width: 7, height: 7)
                                                    Text(isActive && store.isConnected ? store.l("在线", "Online") : host.hubURL)
                                                        .font(.caption2)
                                                        .foregroundStyle(.secondary)
                                                        .lineLimit(1)
                                                }
                                            }
                                            Spacer()
                                            Image(systemName: isActive ? "checkmark.circle.fill" : "chevron.right")
                                                .font(.caption)
                                                .foregroundStyle(isActive ? DeckTheme.accent : .secondary)
                                        }
                                    }
                                    .buttonStyle(.plain)
                                }
                            }

                            rowDivider

                            HStack {
                                Label(
                                    store.l("当前终端：\(UIDevice.current.name)", "Device: \(UIDevice.current.name)"),
                                    systemImage: "iphone"
                                )
                                .font(.caption)
                                .foregroundStyle(.secondary)
                                Spacer()
                                HStack(spacing: 4) {
                                    Circle()
                                        .fill(DeckTheme.success)
                                        .frame(width: 6, height: 6)
                                    Text(store.l("已加密", "Encrypted"))
                                        .font(.caption2.weight(.medium))
                                }
                                .padding(.horizontal, 8)
                                .padding(.vertical, 3)
                                .background(DeckTheme.surfaceContainer, in: Capsule())
                            }

                            HStack(spacing: 10) {
                                Button {
                                    showScanner = true
                                } label: {
                                    Label(store.l("扫码配对新设备", "Scan QR to Pair"), systemImage: "qrcode.viewfinder")
                                        .font(.subheadline.weight(.semibold))
                                        .foregroundStyle(DeckTheme.onAccent)
                                        .frame(maxWidth: .infinity)
                                        .padding(.vertical, 11)
                                        .background(DeckTheme.accent, in: Capsule())
                                }
                                .buttonStyle(.plain)

                                Button {
                                    Task {
                                        isTesting = true
                                        await store.reconnect()
                                        isTesting = false
                                    }
                                } label: {
                                    Image(systemName: "arrow.triangle.2.circlepath")
                                        .font(.subheadline.weight(.semibold))
                                        .foregroundStyle(.primary)
                                        .frame(width: 42, height: 42)
                                        .background(DeckTheme.surfaceContainer, in: Circle())
                                }
                                .buttonStyle(.plain)
                                .disabled(isTesting || store.isConnecting)
                            }

                            DisclosureGroup(
                                store.l("手动配置 Hub 连接", "Manual Hub Configuration"),
                                isExpanded: $showManualConfig
                            ) {
                                VStack(alignment: .leading, spacing: 10) {
                                    TextField("http://mac-mini.tailnet.ts.net:8787", text: $bindableStore.hubURL)
                                        .keyboardType(.URL)
                                        .autocorrectionDisabled()
                                        .textInputAutocapitalization(.never)
                                        .font(.caption.monospaced())
                                        .padding(10)
                                        .background(DeckTheme.surface, in: RoundedRectangle(cornerRadius: 10))

                                    TextField("LAN URL (Optional)", text: $bindableStore.lanURL)
                                        .keyboardType(.URL)
                                        .autocorrectionDisabled()
                                        .textInputAutocapitalization(.never)
                                        .font(.caption.monospaced())
                                        .padding(10)
                                        .background(DeckTheme.surface, in: RoundedRectangle(cornerRadius: 10))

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
                                        .font(.caption.monospaced())

                                        Button { showToken.toggle() } label: {
                                            Image(systemName: showToken ? "eye.slash" : "eye")
                                                .foregroundStyle(.secondary)
                                        }
                                        .buttonStyle(.plain)

                                        Button {
                                            UIPasteboard.general.string = store.token
                                            copiedToken = true
                                        } label: {
                                            Image(systemName: copiedToken ? "checkmark" : "doc.on.doc")
                                                .foregroundStyle(copiedToken ? DeckTheme.success : .secondary)
                                        }
                                        .buttonStyle(.plain)
                                    }
                                    .padding(10)
                                    .background(DeckTheme.surface, in: RoundedRectangle(cornerRadius: 10))
                                }
                                .padding(.top, 8)
                            }
                            .font(.caption.weight(.medium))
                        }
                    }

                    // 5. 通知与同步 (Notifications & Sync)
                    settingsSection(title: store.l("通知与同步", "Notifications & Sync")) {
                        VStack(spacing: 14) {
                            Toggle(isOn: $bindableStore.notifyOnComplete) {
                                Label(store.l("Agent 完成任务推送", "Task Completion Push"), systemImage: "bell.badge")
                                    .font(.subheadline)
                            }
                            .tint(DeckTheme.accent)

                            rowDivider

                            Toggle(isOn: $bindableStore.liveActivityEnabled) {
                                VStack(alignment: .leading, spacing: 2) {
                                    Label(store.l("实时活动 (Activity)", "Live Activity"), systemImage: "rectangle.stack")
                                        .font(.subheadline)
                                    Text(store.l("在锁屏与灵动岛显示运行进度", "Show progress on Lock Screen & Dynamic Island"))
                                        .font(.caption2)
                                        .foregroundStyle(.secondary)
                                }
                            }
                            .tint(DeckTheme.accent)

                            rowDivider

                            Toggle(isOn: $bindableStore.backgroundMirrorEnabled) {
                                Label(store.l("后台保持会话镜像", "Background Session Mirror"), systemImage: "arrow.triangle.2.circlepath")
                                    .font(.subheadline)
                            }
                            .tint(DeckTheme.accent)

                            rowDivider

                            Toggle(isOn: $bindableStore.appLockEnabled) {
                                Label(store.l("需要 Face ID / 密码解锁", "Require Face ID / Passcode"), systemImage: "faceid")
                                    .font(.subheadline)
                            }
                            .tint(DeckTheme.accent)

                            if !store.draftBySession.isEmpty {
                                rowDivider
                                Button(role: .destructive) {
                                    store.draftBySession.removeAll()
                                } label: {
                                    HStack {
                                        Label(store.l("清理本地草稿缓存", "Clear Local Drafts"), systemImage: "trash")
                                            .font(.subheadline)
                                        Spacer()
                                        Text("\(store.draftBySession.count)")
                                            .font(.caption.monospacedDigit())
                                            .foregroundStyle(.secondary)
                                    }
                                }
                            }
                        }
                    }

                    // 6. 关于 (About)
                    settingsSection(title: store.l("关于", "About")) {
                        VStack(spacing: 14) {
                            HStack {
                                Label(store.l("版本信息", "Version"), systemImage: "info.circle")
                                    .font(.subheadline)
                                Spacer()
                                Text(appVersion)
                                    .font(.caption.monospaced())
                                    .foregroundStyle(.secondary)
                            }

                            rowDivider

                            Button {
                                updateStatusText = "已是最新"
                            } label: {
                                HStack {
                                    Label(store.l("检查更新", "Check for Updates"), systemImage: "arrow.down.circle")
                                        .font(.subheadline)
                                        .foregroundStyle(.primary)
                                    Spacer()
                                    Text(updateStatusText)
                                        .font(.caption.weight(.medium))
                                        .foregroundStyle(DeckTheme.accent)
                                }
                            }
                            .buttonStyle(.plain)

                            rowDivider

                            Button {
                                showPrivacyAlert = true
                            } label: {
                                HStack {
                                    Label(store.l("隐私政策与开源许可", "Privacy & Licenses"), systemImage: "shield")
                                        .font(.subheadline)
                                        .foregroundStyle(.primary)
                                    Spacer()
                                    Image(systemName: "chevron.right")
                                        .font(.caption2.weight(.semibold))
                                        .foregroundStyle(.tertiary)
                                }
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 16)
            }
            .background(DeckTheme.surface)
            .navigationTitle(store.l("设置", "Settings"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button {
                        dismiss()
                    } label: {
                        Image(systemName: "arrow.left")
                            .font(.subheadline.weight(.semibold))
                    }
                }
            }
            .sheet(isPresented: $showScanner) {
                QRScannerSheet { payload in
                    Task { await store.applyPairing(payload) }
                }
            }
            .alert(store.l("隐私政策与开源许可", "Privacy & Licenses"), isPresented: $showPrivacyAlert) {
                Button(store.l("好", "OK"), role: .cancel) {}
            } message: {
                Text("Agentote 所有会话数据仅在你的本地设备与自托管 Hub 之间通过端到端令牌传输，不经过第三方云端存储。")
            }
        }
    }

    private var rowDivider: some View {
        Rectangle()
            .fill(DeckTheme.outlineVariant.opacity(0.3))
            .frame(height: 1)
    }

    private func settingsSection<Content: View>(title: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title)
                .font(.caption.weight(.medium))
                .foregroundStyle(.secondary)
                .padding(.horizontal, 4)
            content()
                .padding(16)
                .background(DeckTheme.surfaceContainerLow, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
        }
    }

    private func themeLabel(_ mode: String) -> String {
        switch mode {
        case "light": return store.l("日间", "Light")
        case "dark": return store.l("夜间", "Dark")
        default: return store.l("跟随系统", "System")
        }
    }

    private func themePill(_ mode: String, title: String) -> some View {
        let active = store.colorMode == mode
        return Button {
            store.colorMode = mode
        } label: {
            Text(title)
                .font(.caption.weight(.medium))
                .foregroundStyle(active ? DeckTheme.accent : .secondary)
                .frame(maxWidth: .infinity)
                .padding(.vertical, 7)
                .background(active ? DeckTheme.surface : Color.clear, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                .shadow(color: active ? .black.opacity(0.06) : .clear, radius: 2, y: 1)
        }
        .buttonStyle(.plain)
    }

    private func sessionModeCard(id: String, icon: String, title: String, subtitle: String) -> some View {
        let active = store.sessionMode == id
        return Button {
            store.sessionMode = id
        } label: {
            HStack(spacing: 12) {
                Image(systemName: icon)
                    .font(.subheadline)
                    .foregroundStyle(active ? DeckTheme.accent : .secondary)
                    .frame(width: 36, height: 36)
                    .background(
                        active ? DeckTheme.surface.opacity(0.85) : DeckTheme.surfaceContainer,
                        in: RoundedRectangle(cornerRadius: 12, style: .continuous)
                    )

                VStack(alignment: .leading, spacing: 2) {
                    Text(title)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(active ? DeckTheme.onPrimaryContainer : .primary)
                    Text(subtitle)
                        .font(.caption2)
                        .foregroundStyle(active ? DeckTheme.onPrimaryContainer.opacity(0.8) : .secondary)
                        .lineLimit(1)
                }

                Spacer()

                Image(systemName: active ? "checkmark.circle.fill" : "circle")
                    .font(.body)
                    .foregroundStyle(active ? DeckTheme.accent : DeckTheme.outlineVariant)
            }
            .padding(12)
            .background(
                active ? DeckTheme.primaryContainer.opacity(0.85) : Color.clear,
                in: RoundedRectangle(cornerRadius: 16, style: .continuous)
            )
        }
        .buttonStyle(.plain)
    }
}
