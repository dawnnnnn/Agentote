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
        HStack(spacing: 4) {
            Image(systemName: agent.symbolName)
                .font(.caption2.weight(.semibold))
            Text(agent.shortName)
                .font(.caption2.weight(.semibold))
        }
        .foregroundStyle(DeckTheme.color(for: agent))
        .padding(.horizontal, 7)
        .padding(.vertical, 3)
        .background(DeckTheme.color(for: agent).opacity(0.12), in: Capsule())
    }
}
