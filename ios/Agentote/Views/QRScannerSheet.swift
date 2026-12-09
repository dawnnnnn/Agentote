import AVFoundation
import SwiftUI

struct PairingPayload {
    let url: String
    let token: String
    let lanUrl: String?
    let hubId: String?
    let e2eKey: String?

    static func parse(_ raw: String) -> PairingPayload? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if let components = URLComponents(string: trimmed),
           components.scheme == "agentote",
           components.host == "pair",
           let url = components.queryItems?.first(where: { $0.name == "url" })?.value,
           let token = components.queryItems?.first(where: { $0.name == "token" })?.value,
           !url.isEmpty, !token.isEmpty {
            let lanUrl = components.queryItems?.first(where: { $0.name == "lanUrl" })?.value
            let hubId = components.queryItems?.first(where: { $0.name == "hubId" })?.value
            let e2eKey = components.queryItems?.first(where: { $0.name == "ek" || $0.name == "e2eKey" })?.value
            return PairingPayload(url: url, token: token, lanUrl: lanUrl, hubId: hubId, e2eKey: e2eKey)
        }

        if let data = trimmed.data(using: .utf8),
           let json = try? JSONSerialization.jsonObject(with: data) as? [String: String],
           let url = json["url"], let token = json["token"],
           !url.isEmpty, !token.isEmpty {
            return PairingPayload(
                url: url,
                token: token,
                lanUrl: json["lanUrl"],
                hubId: json["hubId"],
                e2eKey: json["ek"] ?? json["e2eKey"]
            )
        }
        return nil
    }
}

struct QRScannerSheet: View {
    @Environment(\.dismiss) private var dismiss
    let onPaired: (PairingPayload) -> Void

    @State private var scanError: String?

    var body: some View {
        NavigationStack {
            ZStack {
                QRCameraPreview { code in
                    if let payload = PairingPayload.parse(code) {
                        onPaired(payload)
                        dismiss()
                    } else {
                        scanError = "Not an Agentote pairing QR code."
                    }
                } onError: { err in
                    scanError = err
                }
                .ignoresSafeArea()

                VStack {
                    Spacer()
                    RoundedRectangle(cornerRadius: 24, style: .continuous)
                        .strokeBorder(Color.white.opacity(0.9), lineWidth: 2.5)
                        .frame(width: 240, height: 240)
                        .background(Color.white.opacity(0.04), in: RoundedRectangle(cornerRadius: 24, style: .continuous))
                    Spacer()

                    VStack(spacing: 6) {
                        Text("Point at your Mac mini QR code")
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(.white)
                        Text("Run `bun run dev` or open `http://127.0.0.1:8787/pair` on Mac mini")
                            .font(.caption)
                            .foregroundStyle(.white.opacity(0.8))
                        if let scanError {
                            Text(scanError)
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(DeckTheme.attention)
                                .padding(.top, 4)
                        }
                    }
                    .padding(16)
                    .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 16))
                    .padding(.horizontal, 20)
                    .padding(.bottom, 28)
                }
            }
            .navigationTitle("Scan Pairing QR")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
            }
        }
    }
}

private struct QRCameraPreview: UIViewControllerRepresentable {
    let onCode: (String) -> Void
    let onError: (String) -> Void

    func makeUIViewController(context: Context) -> ScannerVC {
        let vc = ScannerVC()
        vc.onCode = onCode
        vc.onError = onError
        return vc
    }

    func updateUIViewController(_ uiViewController: ScannerVC, context: Context) {}

    final class ScannerVC: UIViewController, AVCaptureMetadataOutputObjectsDelegate {
        var onCode: ((String) -> Void)?
        var onError: ((String) -> Void)?

        private let session = AVCaptureSession()
        private var previewLayer: AVCaptureVideoPreviewLayer?
        private var didEmit = false

        override func viewDidLoad() {
            super.viewDidLoad()
            view.backgroundColor = .black

            switch AVCaptureDevice.authorizationStatus(for: .video) {
            case .authorized:
                configureSession()
            case .notDetermined:
                AVCaptureDevice.requestAccess(for: .video) { [weak self] granted in
                    DispatchQueue.main.async {
                        if granted {
                            self?.configureSession()
                        } else {
                            self?.onError?("Camera permission denied. Enable it in iOS Settings.")
                        }
                    }
                }
            default:
                onError?("Camera permission denied. Enable it in iOS Settings.")
            }
        }

        private func configureSession() {
            guard let device = AVCaptureDevice.default(for: .video),
                  let input = try? AVCaptureDeviceInput(device: device),
                  session.canAddInput(input) else {
                onError?("Camera unavailable (Simulator or hardware issue).")
                return
            }

            session.addInput(input)
            let output = AVCaptureMetadataOutput()
            guard session.canAddOutput(output) else {
                onError?("Unable to configure QR scanner.")
                return
            }
            session.addOutput(output)
            output.setMetadataObjectsDelegate(self, queue: .main)
            output.metadataObjectTypes = [.qr]

            let layer = AVCaptureVideoPreviewLayer(session: session)
            layer.videoGravity = .resizeAspectFill
            layer.frame = view.bounds
            view.layer.addSublayer(layer)
            previewLayer = layer

            DispatchQueue.global(qos: .userInitiated).async { [weak self] in
                self?.session.startRunning()
            }
        }

        override func viewDidLayoutSubviews() {
            super.viewDidLayoutSubviews()
            previewLayer?.frame = view.bounds
        }

        override func viewWillDisappear(_ animated: Bool) {
            super.viewWillDisappear(animated)
            if session.isRunning {
                session.stopRunning()
            }
        }

        func metadataOutput(
            _ output: AVCaptureMetadataOutput,
            didOutput metadataObjects: [AVMetadataObject],
            from connection: AVCaptureConnection
        ) {
            guard !didEmit,
                  let obj = metadataObjects.first as? AVMetadataMachineReadableCodeObject,
                  let value = obj.stringValue else { return }
            didEmit = true
            session.stopRunning()
            onCode?(value)
        }
    }
}
