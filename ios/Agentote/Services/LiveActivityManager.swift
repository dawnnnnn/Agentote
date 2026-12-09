import ActivityKit
import Foundation

@MainActor
final class LiveActivityManager {
    private var activitiesBySession: [String: Activity<AgentActivityAttributes>] = [:]

    func sync(session: SessionSummary, currentStep: String? = nil) {
        guard ActivityAuthorizationInfo().areActivitiesEnabled else { return }

        let stepText: String
        if session.status == .waitingApproval || session.pendingApprovalCount > 0 {
            stepText = currentStep ?? "Waiting for your approval"
        } else if session.status == .completed {
            stepText = currentStep ?? "Completed"
        } else if session.status == .error {
            stepText = currentStep ?? "Needs attention"
        } else {
            stepText = currentStep ?? session.lastMessagePreview ?? "Working on Mac mini…"
        }

        let state = AgentActivityAttributes.ContentState(
            status: session.status.rawValue,
            currentStep: stepText,
            pendingApprovals: session.pendingApprovalCount,
            updatedAt: Date()
        )

        if let existing = activitiesBySession[session.id] ?? existingActivity(for: session.id) {
            activitiesBySession[session.id] = existing
            Task {
                if session.status == .completed || session.status == .idle {
                    await existing.end(
                        ActivityContent(state: state, staleDate: nil),
                        dismissalPolicy: .after(Date().addingTimeInterval(15))
                    )
                    activitiesBySession.removeValue(forKey: session.id)
                } else {
                    await existing.update(ActivityContent(state: state, staleDate: nil))
                }
            }
            return
        }

        // Only start a new Live Activity when a session is actively running or waiting for approval
        guard session.status == .running || session.status == .waitingApproval else { return }

        let attributes = AgentActivityAttributes(
            sessionId: session.id,
            agentKind: session.agent.rawValue,
            agentName: session.agent.displayName,
            title: session.title,
            workspaceName: session.workspaceName
        )

        do {
            let activity = try Activity<AgentActivityAttributes>.request(
                attributes: attributes,
                content: ActivityContent(state: state, staleDate: nil),
                pushType: nil
            )
            activitiesBySession[session.id] = activity
        } catch {
            // Silently ignore if Live Activities are restricted on simulator/device
        }
    }

    private func existingActivity(for sessionId: String) -> Activity<AgentActivityAttributes>? {
        Activity<AgentActivityAttributes>.activities.first { $0.attributes.sessionId == sessionId }
    }

    func endAll() {
        for activity in Activity<AgentActivityAttributes>.activities {
            Task {
                await activity.end(nil, dismissalPolicy: .immediate)
            }
        }
        activitiesBySession.removeAll()
    }
}
