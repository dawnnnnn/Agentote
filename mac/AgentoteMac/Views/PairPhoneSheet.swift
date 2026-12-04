import AppKit
import CoreImage.CIFilterBuiltins
import SwiftUI

struct PairPhoneSheet: View {
    @Environment(MacStore.self) private var store
    @Environment(\.dismiss) private var dismiss

    @State private var copied = false

    private var pairingUri: String {
        if let uri = store.pairInfo?.pairingUri {
            return uri
        }
        let url = store.hubURL.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? store.hubURL
        let tok = store.token.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? store.token
        return "agentote://pair?url=\(url)&token=\(tok)"
    }

    var body: some View {
        VStack(spacing: 18) {
            HStack {
                Text("手机连接")
                    .font(.title3.weight(.semibold))
                Spacer()
                Button("完成") { dismiss() }
                    .keyboardShortcut(.escape, modifiers: [])
            }

            if !store.isConnected {
                HStack(spacing: 8) {
                    Image(systemName: "exclamationmark.triangle.fill")
                        .foregroundStyle(MacTheme.attention)
                    Text("本地 Hub 服务尚未连接，请先点击下方启动服务。")
                        .font(.caption)
                    Spacer()
                    Button("启动 Hub") {
                        Task { await store.bootstrap() }
                    }
                    .controlSize(.small)
                }
                .padding(10)
                .background(MacTheme.attention.opacity(0.12), in: RoundedRectangle(cornerRadius: 10))
            }

            if let qrImage = generateQRCode(from: pairingUri) {
                Image(nsImage: qrImage)
                    .interpolation(.none)
                    .resizable()
                    .scaledToFit()
                    .frame(width: 220, height: 220)
                    .padding(14)
                    .background(Color.white, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                    .shadow(color: .black.opacity(0.18), radius: 10)
            }

            VStack(spacing: 6) {
                Text("使用 iPhone / iPad 上的 Agentote 扫码连接")
                    .font(.subheadline.weight(.medium))
                Text("请确保手机与本机在同一 Wi-Fi，或已同时开启 Tailscale。")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }

            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Text("Hub 地址")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    Spacer()
                    Text(store.pairInfo?.hubUrl ?? store.hubURL)
                        .font(.caption.monospaced())
                        .textSelection(.enabled)
                }
                HStack {
                    Text("Pairing Token")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    Spacer()
                    Text(store.token.isEmpty ? "未生成" : String(store.token.prefix(12)) + "…")
                        .font(.caption.monospaced())
                    Button(copied ? "已复制" : "复制") {
                        NSPasteboard.general.clearContents()
                        NSPasteboard.general.setString(store.token, forType: .string)
                        copied = true
                    }
                    .controlSize(.mini)
                    .disabled(store.token.isEmpty)
                }
            }
            .padding(12)
            .background(Color.primary.opacity(0.05), in: RoundedRectangle(cornerRadius: 10))
        }
        .padding(24)
        .frame(width: 400)
        .task {
            await store.refreshSessions()
        }
    }

    private func generateQRCode(from string: String) -> NSImage? {
        let context = CIContext()
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(string.utf8)
        filter.correctionLevel = "M"

        guard let output = filter.outputImage else { return nil }
        let transformed = output.transformed(by: CGAffineTransform(scaleX: 10, y: 10))
        guard let cgImage = context.createCGImage(transformed, from: transformed.extent) else { return nil }
        return NSImage(cgImage: cgImage, size: NSSize(width: transformed.extent.width, height: transformed.extent.height))
    }
}
