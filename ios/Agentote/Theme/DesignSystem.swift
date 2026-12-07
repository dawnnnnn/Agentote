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
    static let surfaceContainer = adaptive(
        light: UIColor(red: 0xF5 / 255.0, green: 0xF2 / 255.0, blue: 0xF8 / 255.0, alpha: 1),
        dark: UIColor(red: 0x21 / 255.0, green: 0x1F / 255.0, blue: 0x23 / 255.0, alpha: 1)
    )
    static let outlineVariant = adaptive(
        light: UIColor(red: 0xCB / 255.0, green: 0xC4 / 255.0, blue: 0xD0 / 255.0, alpha: 1),
        dark: UIColor(red: 0x49 / 255.0, green: 0x45 / 255.0, blue: 0x4F / 255.0, alpha: 1)
    )

    static let claudeColor = Color(red: 0xD9 / 255.0, green: 0x77 / 255.0, blue: 0x57 / 255.0)
    static let antigravityColor = Color(red: 0x7B / 255.0, green: 0x68 / 255.0, blue: 0xA6 / 255.0)
    static let codexColor = Color(red: 0x10 / 255.0, green: 0xA3 / 255.0, blue: 0x7F / 255.0)

    static let attention = Color(red: 0xD9 / 255.0, green: 0x77 / 255.0, blue: 0x06 / 255.0)
    static let running = Color(red: 0x7B / 255.0, green: 0x68 / 255.0, blue: 0xA6 / 255.0)
    static let success = Color(red: 0x16 / 255.0, green: 0xA3 / 255.0, blue: 0x4A / 255.0)
    static let danger = Color(red: 0xEB / 255.0, green: 0x4D / 255.0, blue: 0x52 / 255.0)

    static func color(for agent: AgentKind) -> Color {
        switch agent {
        case .claude: return claudeColor
        case .antigravity: return antigravityColor
        case .codex: return codexColor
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
