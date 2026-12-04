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
                // OpenAI / Codex hexagonal knot
                let rOuter = min(w, h) * 0.40
                let rInner = min(w, h) * 0.18
                var hex = Path()
                for i in 0..<6 {
                    let a = Double(i) * (.pi / 3.0) - .pi / 6.0
                    let pt = CGPoint(x: cx + cos(a) * rInner, y: cy + sin(a) * rInner)
                    if i == 0 { hex.move(to: pt) } else { hex.addLine(to: pt) }
                }
                hex.closeSubpath()
                ctx.stroke(hex, with: .color(color), style: StrokeStyle(lineWidth: max(1.3, size * 0.11), lineJoin: .round))

                for i in 0..<6 {
                    let a = Double(i) * (.pi / 3.0) - .pi / 6.0
                    let p1 = CGPoint(x: cx + cos(a) * rInner, y: cy + sin(a) * rInner)
                    let a2 = a + .pi / 4.2
                    let p2 = CGPoint(x: cx + cos(a2) * rOuter, y: cy + sin(a2) * rOuter)
                    var petal = Path()
                    petal.move(to: p1)
                    petal.addLine(to: p2)
                    ctx.stroke(petal, with: .color(color), style: StrokeStyle(lineWidth: max(1.3, size * 0.11), lineCap: .round))
                }

            case .antigravity:
                // Antigravity delta arch
                var delta = Path()
                delta.move(to: CGPoint(x: cx, y: h * 0.1))
                delta.addLine(to: CGPoint(x: w * 0.16, y: h * 0.88))
                delta.addQuadCurve(
                    to: CGPoint(x: w * 0.84, y: h * 0.88),
                    control: CGPoint(x: cx, y: h * 0.62)
                )
                delta.closeSubpath()
                ctx.stroke(delta, with: .color(color), style: StrokeStyle(lineWidth: max(1.4, size * 0.12), lineCap: .round, lineJoin: .round))
            }
        }
        .frame(width: size, height: size)
    }
}
