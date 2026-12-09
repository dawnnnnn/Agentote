import SwiftUI

private enum ApprovalRiskLevel {
    case low
    case medium
    case high

    static func classify(toolName: String, summary: String) -> ApprovalRiskLevel {
        let lowerTool = toolName.lowercased()
        let lowerSum = summary.lowercased()
        let highPatterns = [
            "rm ", "rm -", "git push", "git reset --hard", "sudo ",
            "chmod ", "chown ", "mkfs", "dd if=", "drop table",
            "delete from", "> /etc/", "/system/"
        ]
        if highPatterns.contains(where: { lowerSum.contains($0) }) {
            return .high
        }
        let lowTools = ["read", "glob", "grep", "ls", "websearch", "webfetch", "list"]
        if lowTools.contains(where: { lowerTool.contains($0) }) {
            return .low
        }
        return .medium
    }

    var color: Color {
        switch self {
        case .low: return DeckTheme.success
        case .medium: return DeckTheme.attention
        case .high: return DeckTheme.danger
        }
    }

    var badgeText: String {
        switch self {
        case .low: return "LOW RISK"
        case .medium: return "REVIEW"
        case .high: return "HIGH RISK"
        }
    }

    var iconName: String {
        switch self {
        case .low: return "checkmark.shield.fill"
        case .medium: return "hand.raised.fill"
        case .high: return "exclamationmark.shield.fill"
        }
    }
}

struct ApprovalBarView: View {
    let approval: ApprovalRequest
    let onDecision: (ApprovalDecision) -> Void

    private var risk: ApprovalRiskLevel {
        ApprovalRiskLevel.classify(toolName: approval.toolName, summary: approval.summary)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Image(systemName: risk.iconName)
                    .foregroundStyle(risk.color)
                Text(approval.title)
                    .font(.subheadline.weight(.semibold))
                    .lineLimit(1)
                Spacer()
                Text(risk.badgeText)
                    .font(.caption2.weight(.bold))
                    .foregroundStyle(risk.color)
                    .padding(.horizontal, 6)
                    .padding(.vertical, 2)
                    .background(risk.color.opacity(0.16), in: Capsule())
                Text(approval.toolName)
                    .font(.caption2.monospaced().weight(.semibold))
                    .padding(.horizontal, 7)
                    .padding(.vertical, 3)
                    .background(risk.color.opacity(0.12), in: Capsule())
            }

            Text(approval.summary)
                .font(.caption.monospaced())
                .foregroundStyle(risk == .high ? risk.color : .primary)
                .lineLimit(risk == .high ? nil : 4)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(10)
                .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 10))

            HStack(spacing: 10) {
                Button(role: .destructive) {
                    onDecision(.deny)
                } label: {
                    Label("Deny", systemImage: "xmark")
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(.bordered)

                Button {
                    onDecision(.always)
                } label: {
                    Text("Always")
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(.bordered)

                Button {
                    onDecision(.allow)
                } label: {
                    Label("Allow", systemImage: "checkmark")
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(.borderedProminent)
                .tint(risk == .high ? DeckTheme.danger : DeckTheme.success)
            }
            .controlSize(.regular)
        }
        .padding(14)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 18, style: .continuous)
                .stroke(risk.color.opacity(risk == .high ? 0.75 : 0.45), lineWidth: risk == .high ? 1.5 : 1)
        )
        .shadow(color: .black.opacity(0.12), radius: 12, y: 4)
        .padding(.horizontal, 12)
    }
}
