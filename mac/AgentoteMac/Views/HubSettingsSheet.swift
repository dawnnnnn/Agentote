import SwiftUI

struct HubSettingsSheet: View {
    @Environment(MacStore.self) private var store
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack {
                Text("本地 Hub 服务与状态")
                    .font(.title3.weight(.semibold))
                Spacer()
                Button("完成") { dismiss() }
                    .keyboardShortcut(.escape, modifiers: [])
            }

            HStack(spacing: 10) {
                Circle()
                    .fill(store.isConnected ? MacTheme.success : MacTheme.attention)
                    .frame(width: 9, height: 9)
                Text(store.isConnected ? "Hub 运行中 (http://127.0.0.1:8787)" : "Hub 未连接")
                    .font(.subheadline.weight(.medium))
                Spacer()
                if store.hubManager.isManagedRunning {
                    Button("停止") { store.hubManager.stopServer() }
                        .controlSize(.small)
                } else {
                    Button("启动") {
                        Task { await store.bootstrap() }
                    }
                    .controlSize(.small)
                }
                Button("重连") {
                    Task { await store.reconnect() }
                }
                .controlSize(.small)
            }
            .padding(12)
            .background(Color.primary.opacity(0.05), in: RoundedRectangle(cornerRadius: 10))

            VStack(alignment: .leading, spacing: 6) {
                Text("Server 目录")
                    .font(.caption.weight(.medium))
                    .foregroundStyle(.secondary)
                TextField("/path/to/Agentote/server", text: Bindable(store.hubManager).serverDirectory)
                    .textFieldStyle(.roundedBorder)
                    .font(.caption.monospaced())
            }

            if let adapters = store.health?.adapters {
                VStack(alignment: .leading, spacing: 6) {
                    Text("已探测到的本地 Agent")
                        .font(.caption.weight(.medium))
                        .foregroundStyle(.secondary)
                    ForEach(adapters) { a in
                        HStack {
                            MacAgentBadge(agent: a.kind)
                            Text(a.mode)
                                .font(.caption)
                                .foregroundStyle(.secondary)
                            Spacer()
                            Text(a.version ?? (a.available ? "可用" : "未就绪"))
                                .font(.caption2.monospaced())
                                .foregroundStyle(a.available ? MacTheme.success : .secondary)
                        }
                    }
                }
                .padding(12)
                .background(Color.primary.opacity(0.04), in: RoundedRectangle(cornerRadius: 10))
            }

            VStack(alignment: .leading, spacing: 6) {
                Text("运行日志")
                    .font(.caption.weight(.medium))
                    .foregroundStyle(.secondary)
                ScrollView {
                    Text(store.hubManager.logs.isEmpty ? "（如果 Hub 由外部终端启动，日志将显示在该终端中）" : store.hubManager.logs)
                        .font(.caption2.monospaced())
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(8)
                        .textSelection(.enabled)
                }
                .frame(height: 150)
                .background(Color.black.opacity(0.25), in: RoundedRectangle(cornerRadius: 8))
            }
        }
        .padding(22)
        .frame(width: 540)
    }
}
