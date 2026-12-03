import ActivityKit
import Foundation

struct AgentActivityAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        var status: String          // running | waiting_approval | completed | error | idle
        var currentStep: String     // e.g. "Bash · bun test" or "Needs approval: rm -rf"
        var pendingApprovals: Int
        var updatedAt: Date
    }

    var sessionId: String
    var agentKind: String           // claude | codex | antigravity
    var agentName: String
    var title: String
    var workspaceName: String
}
