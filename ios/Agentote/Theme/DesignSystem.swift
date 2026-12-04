import SwiftUI

enum DeckTheme {
    static let accent = Color(red: 0.36, green: 0.42, blue: 0.98)
    static let claudeColor = Color(red: 0.89, green: 0.47, blue: 0.25)
    static let antigravityColor = Color(red: 0.32, green: 0.56, blue: 0.99)
    static let codexColor = Color(red: 0.14, green: 0.72, blue: 0.52)

    static let attention = Color(red: 0.96, green: 0.62, blue: 0.14)
    static let running = Color(red: 0.32, green: 0.56, blue: 0.99)
    static let success = Color(red: 0.18, green: 0.75, blue: 0.48)
    static let danger = Color(red: 0.92, green: 0.30, blue: 0.32)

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
