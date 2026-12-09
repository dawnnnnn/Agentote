import SwiftUI
import UIKit

enum DeckTheme {
    private static func adaptive(light: UIColor, dark: UIColor) -> Color {
        Color(UIColor { traits in
            traits.userInterfaceStyle == .dark ? dark : light
        })
    }

    static let accent = adaptive(
        light: UIColor(red: 0x62 / 255.0, green: 0x50 / 255.0, blue: 0x8C / 255.0, alpha: 1),
        dark: UIColor(red: 0xD1 / 255.0, green: 0xBC / 255.0, blue: 0xFF / 255.0, alpha: 1)
    )
    static let onAccent = adaptive(
        light: .white,
        dark: UIColor(red: 0x37 / 255.0, green: 0x25 / 255.0, blue: 0x5F / 255.0, alpha: 1)
    )
    static let primaryContainer = adaptive(
        light: UIColor(red: 0xEA / 255.0, green: 0xDD / 255.0, blue: 0xFF / 255.0, alpha: 1),
        dark: UIColor(red: 0x4E / 255.0, green: 0x3C / 255.0, blue: 0x77 / 255.0, alpha: 1)
    )
    static let onPrimaryContainer = adaptive(
        light: UIColor(red: 0x22 / 255.0, green: 0x0E / 255.0, blue: 0x49 / 255.0, alpha: 1),
        dark: UIColor(red: 0xEA / 255.0, green: 0xDD / 255.0, blue: 0xFF / 255.0, alpha: 1)
    )
    static let surface = adaptive(
        light: .white,
        dark: UIColor(red: 0x14 / 255.0, green: 0x13 / 255.0, blue: 0x17 / 255.0, alpha: 1)
    )
    static let surfaceContainerLowest = adaptive(
        light: .white,
        dark: UIColor(red: 0x0F / 255.0, green: 0x0D / 255.0, blue: 0x11 / 255.0, alpha: 1)
    )
    static let surfaceContainerLow = adaptive(
        light: UIColor(red: 0xFA / 255.0, green: 0xF8 / 255.0, blue: 0xFC / 255.0, alpha: 1),
        dark: UIColor(red: 0x1D / 255.0, green: 0x1B / 255.0, blue: 0x1F / 255.0, alpha: 1)
    )
    static let surfaceContainer = adaptive(
        light: UIColor(red: 0xF5 / 255.0, green: 0xF2 / 255.0, blue: 0xF8 / 255.0, alpha: 1),
        dark: UIColor(red: 0x21 / 255.0, green: 0x1F / 255.0, blue: 0x23 / 255.0, alpha: 1)
    )
    static let surfaceContainerHigh = adaptive(
        light: UIColor(red: 0xEF / 255.0, green: 0xEB / 255.0, blue: 0xF4 / 255.0, alpha: 1),
        dark: UIColor(red: 0x2B / 255.0, green: 0x29 / 255.0, blue: 0x2E / 255.0, alpha: 1)
    )
    static let surfaceContainerHighest = adaptive(
        light: UIColor(red: 0xE8 / 255.0, green: 0xE3 / 255.0, blue: 0xEF / 255.0, alpha: 1),
        dark: UIColor(red: 0x36 / 255.0, green: 0x34 / 255.0, blue: 0x38 / 255.0, alpha: 1)
    )
    static let tertiaryContainer = adaptive(
        light: UIColor(red: 0xEF / 255.0, green: 0xE5 / 255.0, blue: 0x88 / 255.0, alpha: 1),
        dark: UIColor(red: 0x4D / 255.0, green: 0x48 / 255.0, blue: 0x00 / 255.0, alpha: 1)
    )
    static let onTertiaryContainer = adaptive(
        light: UIColor(red: 0x1F / 255.0, green: 0x1C / 255.0, blue: 0x00 / 255.0, alpha: 1),
        dark: UIColor(red: 0xEF / 255.0, green: 0xE5 / 255.0, blue: 0x88 / 255.0, alpha: 1)
    )
    static let errorContainer = adaptive(
        light: UIColor(red: 0xFF / 255.0, green: 0xDA / 255.0, blue: 0xD6 / 255.0, alpha: 1),
        dark: UIColor(red: 0x93 / 255.0, green: 0x00 / 255.0, blue: 0x0A / 255.0, alpha: 1)
    )
    static let onErrorContainer = adaptive(
        light: UIColor(red: 0x41 / 255.0, green: 0x00 / 255.0, blue: 0x02 / 255.0, alpha: 1),
        dark: UIColor(red: 0xFF / 255.0, green: 0xDA / 255.0, blue: 0xD6 / 255.0, alpha: 1)
    )
    static let outlineVariant = adaptive(
        light: UIColor(red: 0xCB / 255.0, green: 0xC4 / 255.0, blue: 0xD0 / 255.0, alpha: 1),
        dark: UIColor(red: 0x49 / 255.0, green: 0x45 / 255.0, blue: 0x4F / 255.0, alpha: 1)
    )

    static let claudeColor = Color(red: 0xD9 / 255.0, green: 0x77 / 255.0, blue: 0x57 / 255.0)
    static let antigravityColor = Color(red: 0x7B / 255.0, green: 0x68 / 255.0, blue: 0xA6 / 255.0)
    static let codexColor = Color(red: 0x10 / 255.0, green: 0xA3 / 255.0, blue: 0x7F / 255.0)
    static let deepseekColor = Color(red: 0x4D / 255.0, green: 0x6B / 255.0, blue: 0xFE / 255.0)

    static let attention = Color(red: 0xD9 / 255.0, green: 0x77 / 255.0, blue: 0x06 / 255.0)
    static let running = Color(red: 0x7B / 255.0, green: 0x68 / 255.0, blue: 0xA6 / 255.0)
    static let success = Color(red: 0x16 / 255.0, green: 0xA3 / 255.0, blue: 0x4A / 255.0)
    static let danger = Color(red: 0xEB / 255.0, green: 0x4D / 255.0, blue: 0x52 / 255.0)

    static func color(for agent: AgentKind) -> Color {
        switch agent {
        case .claude: return claudeColor
        case .antigravity: return antigravityColor
        case .codex: return codexColor
        case .deepseek: return deepseekColor
        }
    }

    static func color(for status: SessionStatus) -> Color {
        switch status {
        case .waitingApproval: return attention
        case .running: return running
        case .completed: return success
        case .error: return danger
        case .idle: return .secondary
        }
    }
}

enum DeckTypography {
    static let headlineLg = Font.system(size: 26, weight: .semibold, design: .rounded)
    static let headlineMd = Font.system(size: 22, weight: .semibold, design: .rounded)
    static let titleLg = Font.system(size: 18, weight: .semibold, design: .rounded)
    static let titleMd = Font.system(size: 16, weight: .semibold)
    static let bodyMd = Font.system(size: 15, weight: .regular)
    static let bodySm = Font.system(size: 14, weight: .regular)
    static let labelMd = Font.system(size: 13, weight: .medium)
    static let monoMd = Font.system(size: 14, weight: .medium, design: .monospaced)
    static let monoSm = Font.system(size: 13, weight: .regular, design: .monospaced)
}

struct StatusPill: View {
    let status: SessionStatus

    var body: some View {
        HStack(spacing: 5) {
            Circle()
                .fill(DeckTheme.color(for: status))
                .frame(width: 7, height: 7)
            Text(status.label)
                .font(.caption2.weight(.semibold))
                .foregroundStyle(DeckTheme.color(for: status))
        }
        .padding(.horizontal, 8)
        .padding(.vertical, 4)
        .background(DeckTheme.color(for: status).opacity(0.13), in: Capsule())
    }
}

struct AgentBadge: View {
    let agent: AgentKind

    var body: some View {
        HStack(spacing: 5) {
            AgentIconView(agent: agent, size: 12)
            Text(agent.shortName)
                .font(.caption2.weight(.semibold))
        }
        .foregroundStyle(DeckTheme.color(for: agent))
        .padding(.horizontal, 7)
        .padding(.vertical, 3)
        .background(DeckTheme.color(for: agent).opacity(0.12), in: Capsule())
    }
}

struct AgentIconView: View {
    let agent: AgentKind
    var size: CGFloat = 15

    var body: some View {
        let color = DeckTheme.color(for: agent)
        Canvas { ctx, canvasSize in
            let w = canvasSize.width
            let h = canvasSize.height
            let cx = w / 2
            let cy = h / 2

            switch agent {
            case .claude:
                // Anthropic starburst
                let r = min(w, h) * 0.44
                for i in 0..<6 {
                    let angle = Double(i) * (.pi / 6.0)
                    let dx = cos(angle) * r
                    let dy = sin(angle) * r
                    var p = Path()
                    p.move(to: CGPoint(x: cx - dx, y: cy - dy))
                    p.addLine(to: CGPoint(x: cx + dx, y: cy + dy))
                    ctx.stroke(p, with: .color(color), style: StrokeStyle(lineWidth: max(1.4, size * 0.12), lineCap: .round))
                }

            case .codex:
                // OpenAI / Codex 6-loop interlocking rosette
                let loopRadius = min(w, h) * 0.24
                let offset = min(w, h) * 0.21
                for i in 0..<6 {
                    let angle = Double(i) * (.pi / 3.0)
                    let lx = cx + cos(angle) * offset
                    let ly = cy + sin(angle) * offset
                    let rect = CGRect(
                        x: lx - loopRadius,
                        y: ly - loopRadius,
                        width: loopRadius * 2,
                        height: loopRadius * 2
                    )
                    ctx.stroke(
                        Path(roundedRect: rect, cornerRadius: loopRadius),
                        with: .color(color),
                        style: StrokeStyle(lineWidth: max(1.2, size * 0.10))
                    )
                }

            case .deepseek:
                // DeepSeek whale/wave mark
                var wave = Path()
                wave.move(to: CGPoint(x: w * 0.14, y: h * 0.56))
                wave.addCurve(
                    to: CGPoint(x: w * 0.62, y: h * 0.34),
                    control1: CGPoint(x: w * 0.25, y: h * 0.32),
                    control2: CGPoint(x: w * 0.44, y: h * 0.25)
                )
                wave.addCurve(
                    to: CGPoint(x: w * 0.88, y: h * 0.26),
                    control1: CGPoint(x: w * 0.72, y: h * 0.39),
                    control2: CGPoint(x: w * 0.80, y: h * 0.34)
                )
                wave.addCurve(
                    to: CGPoint(x: w * 0.52, y: h * 0.72),
                    control1: CGPoint(x: w * 0.84, y: h * 0.50),
                    control2: CGPoint(x: w * 0.72, y: h * 0.68)
                )
                wave.addCurve(
                    to: CGPoint(x: w * 0.14, y: h * 0.56),
                    control1: CGPoint(x: w * 0.35, y: h * 0.75),
                    control2: CGPoint(x: w * 0.22, y: h * 0.68)
                )
                ctx.stroke(wave, with: .color(color), style: StrokeStyle(lineWidth: max(1.3, size * 0.11), lineCap: .round, lineJoin: .round))
                let eye = CGRect(x: w * 0.56, y: h * 0.44, width: size * 0.13, height: size * 0.13)
                ctx.fill(Path(ellipseIn: eye), with: .color(color))

            case .antigravity:
                // Antigravity smooth curved A-arch
                var arch = Path()
                arch.move(to: CGPoint(x: cx, y: h * 0.12))
                arch.addCurve(
                    to: CGPoint(x: w * 0.16, y: h * 0.86),
                    control1: CGPoint(x: w * 0.36, y: h * 0.14),
                    control2: CGPoint(x: w * 0.28, y: h * 0.62)
                )
                arch.addQuadCurve(
                    to: CGPoint(x: w * 0.84, y: h * 0.86),
                    control: CGPoint(x: cx, y: h * 0.56)
                )
                arch.addCurve(
                    to: CGPoint(x: cx, y: h * 0.12),
                    control1: CGPoint(x: w * 0.72, y: h * 0.62),
                    control2: CGPoint(x: w * 0.64, y: h * 0.14)
                )
                arch.closeSubpath()
                ctx.fill(arch, with: .color(color))
            }
        }
        .frame(width: size, height: size)
    }
}

extension View {
    func dismissKeyboard() {
        UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
    }
}
