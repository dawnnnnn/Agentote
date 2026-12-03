import ActivityKit
import SwiftUI
import WidgetKit

@main
struct AgentDeckWidgetsBundle: WidgetBundle {
    var body: some Widget {
        AgentLiveActivityWidget()
    }
}

struct AgentLiveActivityWidget: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: AgentActivityAttributes.self) { context in
            // Lock Screen / Banner presentation
            LockScreenLiveActivityView(context: context)
                .widgetURL(URL(string: "agentdeck://session/\(context.attributes.sessionId)"))
                .activityBackgroundTint(Color.black.opacity(0.86))
                .activitySystemActionForegroundColor(.white)
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    HStack(spacing: 5) {
                        Image(systemName: symbol(for: context.attributes.agentKind))
                            .foregroundStyle(agentColor(for: context.attributes.agentKind))
                        Text(context.attributes.agentName)
                            .font(.caption2.weight(.semibold))
                            .foregroundStyle(.white)
                    }
                    .padding(.leading, 4)
                }

                DynamicIslandExpandedRegion(.trailing) {
                    Text(statusLabel(for: context.state.status))
                        .font(.caption2.weight(.bold))
                        .foregroundStyle(statusColor(for: context.state.status))
                        .padding(.horizontal, 7)
                        .padding(.vertical, 3)
                        .background(statusColor(for: context.state.status).opacity(0.2), in: Capsule())
                        .padding(.trailing, 4)
                }

                DynamicIslandExpandedRegion(.center) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(context.attributes.title)
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(.white)
                            .lineLimit(1)
                        Text(context.attributes.workspaceName)
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }

                DynamicIslandExpandedRegion(.bottom) {
                    HStack(spacing: 6) {
                        if context.state.status == "waiting_approval" {
                            Image(systemName: "hand.raised.fill")
                                .foregroundStyle(.orange)
                        } else if context.state.status == "running" {
                            Image(systemName: "bolt.fill")
                                .foregroundStyle(.blue)
                        }
                        Text(context.state.currentStep)
                            .font(.caption.monospaced())
                            .foregroundStyle(.white.opacity(0.9))
                            .lineLimit(1)
                        Spacer()
                    }
                    .padding(.horizontal, 6)
                    .padding(.top, 2)
                }
            } compactLeading: {
                Image(systemName: symbol(for: context.attributes.agentKind))
                    .foregroundStyle(agentColor(for: context.attributes.agentKind))
            } compactTrailing: {
                if context.state.status == "waiting_approval" {
                    Image(systemName: "exclamationmark.triangle.fill")
                        .foregroundStyle(.orange)
                } else if context.state.status == "completed" {
                    Image(systemName: "checkmark.circle.fill")
                        .foregroundStyle(.green)
                } else if context.state.status == "error" {
                    Image(systemName: "xmark.octagon.fill")
                        .foregroundStyle(.red)
                } else {
                    Image(systemName: "waveform")
                        .foregroundStyle(.blue)
                }
            } minimal: {
                Image(systemName: context.state.status == "waiting_approval" ? "hand.raised.fill" : symbol(for: context.attributes.agentKind))
                    .foregroundStyle(context.state.status == "waiting_approval" ? .orange : agentColor(for: context.attributes.agentKind))
            }
            .widgetURL(URL(string: "agentdeck://session/\(context.attributes.sessionId)"))
            .keylineTint(statusColor(for: context.state.status))
        }
    }
}

private struct LockScreenLiveActivityView: View {
    let context: ActivityViewContext<AgentActivityAttributes>

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Image(systemName: symbol(for: context.attributes.agentKind))
                    .foregroundStyle(agentColor(for: context.attributes.agentKind))
                Text(context.attributes.title)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(.white)
                    .lineLimit(1)
                Spacer()
                Text(statusLabel(for: context.state.status))
                    .font(.caption2.weight(.bold))
                    .foregroundStyle(statusColor(for: context.state.status))
                    .padding(.horizontal, 8)
                    .padding(.vertical, 3)
                    .background(statusColor(for: context.state.status).opacity(0.2), in: Capsule())
            }

            HStack(spacing: 6) {
                if context.state.status == "waiting_approval" {
                    Image(systemName: "hand.raised.fill")
                        .foregroundStyle(.orange)
                }
                Text(context.state.currentStep)
                    .font(.caption.monospaced())
                    .foregroundStyle(.white.opacity(0.85))
                    .lineLimit(2)
                Spacer()
            }
        }
        .padding(14)
    }
}

private func symbol(for kind: String) -> String {
    switch kind {
    case "claude": return "sparkles"
    case "antigravity": return "atom"
    case "codex": return "terminal.fill"
    default: return "cpu"
    }
}

private func agentColor(for kind: String) -> Color {
    switch kind {
    case "claude": return Color(red: 0.89, green: 0.47, blue: 0.25)
    case "antigravity": return Color(red: 0.32, green: 0.56, blue: 0.99)
    case "codex": return Color(red: 0.14, green: 0.72, blue: 0.52)
    default: return .indigo
    }
}

private func statusColor(for status: String) -> Color {
    switch status {
    case "waiting_approval": return .orange
    case "running": return .blue
    case "completed": return .green
    case "error": return .red
    default: return .gray
    }
}

private func statusLabel(for status: String) -> String {
    switch status {
    case "waiting_approval": return "Approve"
    case "running": return "Running"
    case "completed": return "Done"
    case "error": return "Error"
    default: return "Idle"
    }
}
