import Foundation
import Observation
import UIKit

@Observable
@MainActor
final class AppStore {
    var hubURL: String {
        didSet { UserDefaults.standard.set(hubURL, forKey: "agentote.hubURL") }
    }
    var token: String {
        didSet { UserDefaults.standard.set(token, forKey: "agentote.token") }
    }
    var appLockEnabled: Bool {
        didSet { UserDefaults.standard.set(appLockEnabled, forKey: "agentote.appLock") }
    }

    var isConnected = false
    var isConnecting = false
    var loadingSessionIds: Set<String> = []
    var sessionLoadError: [String: String] = [:]
    var connectionError: String?
    var health: HealthResponse?
    var sessions: [SessionSummary] = []
    var workspaces: [WorkspaceOption] = []
    var pendingApprovalsBySession: [String: [ApprovalRequest]] = [:]
    var timelineBySession: [String: [TimelineEntry]] = [:]
    var suggestionsBySession: [String: [String]] = [:]
    var lastSeqBySession: [String: Int] = [:]

    var selectedSessionId: String?

    private var client: HubClient
    private var reconnectTask: Task<Void, Never>?
    private let liveActivityManager = LiveActivityManager()

    init() {
        let savedURL = UserDefaults.standard.string(forKey: "agentote.hubURL") ?? "http://127.0.0.1:8787"
        let savedToken = UserDefaults.standard.string(forKey: "agentote.token") ?? ""
        self.hubURL = savedURL
        self.token = savedToken
        self.appLockEnabled = UserDefaults.standard.bool(forKey: "agentote.appLock")
        self.client = HubClient(baseURLString: savedURL, token: savedToken)
    }

    var selectedSession: SessionSummary? {
        sessions.first { $0.id == selectedSessionId }
    }

    var attentionSessions: [SessionSummary] {
        sessions.filter { $0.status.needsAttention || $0.pendingApprovalCount > 0 }
    }

    var activeSessions: [SessionSummary] {
        sessions.filter { $0.status == .running && !$0.status.needsAttention && $0.pendingApprovalCount == 0 }
    }

    var recentSessions: [SessionSummary] {
        let topIds = Set(attentionSessions.map(\.id) + activeSessions.map(\.id))
        return sessions.filter { !topIds.contains($0.id) }
    }

    var deviceDisplayName: String {
        if let name = health?.deviceName, !name.isEmpty {
            return name
        }
        if let host = URL(string: hubURL)?.host, !host.isEmpty {
            return host
        }
        return "Mac mini"
    }

    var projectGroups: [ProjectGroup] {
        var byCwd: [String: [SessionSummary]] = [:]
        for s in sessions {
            byCwd[s.cwd, default: []].append(s)
        }
        for ws in workspaces where byCwd[ws.path] == nil {
            byCwd[ws.path] = []
        }

        return byCwd.map { cwd, list in
            let sorted = list.sorted { $0.updatedAt > $1.updatedAt }
            let name = URL(fileURLWithPath: cwd).lastPathComponent
            return ProjectGroup(name: name.isEmpty ? cwd : name, cwd: cwd, sessions: sorted)
        }
        .sorted { lhs, rhs in
            let lHas = !lhs.sessions.isEmpty
            let rHas = !rhs.sessions.isEmpty
            if lHas != rHas { return lHas }
            let lDate = lhs.sessions.first?.updatedAt ?? ""
            let rDate = rhs.sessions.first?.updatedAt ?? ""
            if lDate != rDate { return lDate > rDate }
            return lhs.name.localizedCaseInsensitiveCompare(rhs.name) == .orderedAscending
        }
    }

    func reconnect() async {
        reconnectTask?.cancel()
        client = HubClient(baseURLString: hubURL, token: token)
        isConnecting = true
        connectionError = nil
        defer { isConnecting = false }

        do {
            let h = try await client.fetchHealth()
            health = h
            let sRes = try await client.fetchSessions()
            sessions = sRes.sessions
            pendingApprovalsBySession = Dictionary(grouping: sRes.pendingApprovals, by: \.sessionId)
            workspaces = (try? await client.fetchWorkspaces()) ?? []
            isConnected = true
            startWebSocket()
        } catch {
            isConnected = false
            connectionError = error.localizedDescription
        }
    }

    func refreshSessions() async {
        do {
            let sRes = try await client.fetchSessions()
            sessions = sRes.sessions
            pendingApprovalsBySession = Dictionary(grouping: sRes.pendingApprovals, by: \.sessionId)
            isConnected = true
            connectionError = nil
        } catch {
            connectionError = error.localizedDescription
        }
    }

    func openSession(_ sessionId: String) async {
        selectedSessionId = sessionId
        loadingSessionIds.insert(sessionId)
        sessionLoadError[sessionId] = nil
        defer { loadingSessionIds.remove(sessionId) }

        let afterSeq = lastSeqBySession[sessionId] ?? 0
        do {
            let events = try await client.fetchEvents(sessionId: sessionId, afterSeq: afterSeq)
            for ev in events {
                apply(event: ev)
            }
            client.subscribe(sessionId: sessionId, afterSeq: lastSeqBySession[sessionId] ?? 0)
        } catch {
            sessionLoadError[sessionId] = error.localizedDescription
            connectionError = error.localizedDescription
        }
    }

    func createSession(
        agent: AgentKind,
        cwd: String,
        title: String?,
        model: String?,
        prompt: String?,
        worktree: Bool,
        permissionMode: String
    ) async throws -> SessionSummary {
        let session = try await client.createSession(
            CreateSessionBody(
                agent: agent,
                cwd: cwd,
                title: title?.isEmpty == true ? nil : title,
                model: model?.isEmpty == true ? nil : model,
                prompt: prompt?.isEmpty == true ? nil : prompt,
                worktree: worktree,
                permissionMode: permissionMode
            )
        )
        upsertSessionLocal(session)
        await openSession(session.id)
        return session
    }

    func sendMessage(sessionId: String, text: String) async {
        suggestionsBySession[sessionId] = []
        do {
            try await client.sendMessage(sessionId: sessionId, text: text)
        } catch {
            connectionError = error.localizedDescription
        }
    }

    func respondApproval(sessionId: String, approvalId: String, decision: ApprovalDecision) async {
        do {
            try await client.respondApproval(sessionId: sessionId, approvalId: approvalId, decision: decision)
            pendingApprovalsBySession[sessionId]?.removeAll { $0.id == approvalId }
        } catch {
            connectionError = error.localizedDescription
        }
    }

    func cancelSession(sessionId: String) async {
        try? await client.cancelSession(sessionId: sessionId)
    }

    func fetchDiff(sessionId: String) async throws -> WorkspaceDiff {
        try await client.fetchDiff(sessionId: sessionId)
    }

    func fetchArtifacts(sessionId: String) async throws -> [ArtifactItem] {
        try await client.fetchArtifacts(sessionId: sessionId)
    }

    func browseFiles(sessionId: String, path: String) async throws -> FileBrowserResult {
        try await client.browseFiles(sessionId: sessionId, path: path)
    }

    func execCommand(sessionId: String, command: String) async throws -> QuickExecResult {
        try await client.execCommand(sessionId: sessionId, command: command)
    }

    // MARK: - WebSocket & Event Aggregation

    private func startWebSocket() {
        client.connectWebSocket(
            clientName: UIDevice.current.name,
            onFrame: { [weak self] frame in
                Task { @MainActor [weak self] in
                    guard let self else { return }
                    if frame.type == "hello", let sid = self.selectedSessionId {
                        self.client.subscribe(sessionId: sid, afterSeq: self.lastSeqBySession[sid] ?? 0)
                    } else if frame.type == "session.updated", let s = frame.session {
                        self.upsertSessionLocal(s)
                    } else if frame.type == "event", let ev = frame.event {
                        self.apply(event: ev)
                    }
                }
            },
            onDisconnect: { [weak self] in
                Task { @MainActor [weak self] in
                    guard let self else { return }
                    self.isConnected = false
                    self.scheduleReconnect()
                }
            }
        )
    }

    private func scheduleReconnect() {
        reconnectTask?.cancel()
        reconnectTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(3))
            guard !Task.isCancelled else { return }
            await self?.reconnect()
        }
    }

    func applyPairing(_ payload: PairingPayload) async {
        hubURL = payload.url
        token = payload.token
        await reconnect()
    }

    func handleDeepLink(_ url: URL) async {
        if let payload = PairingPayload.parse(url.absoluteString) {
            await applyPairing(payload)
            return
        }
        if url.scheme == "agentote", url.host == "session" {
            let sid = url.pathComponents.dropFirst().joined(separator: "/")
            if !sid.isEmpty {
                await openSession(sid)
            }
        }
    }

    private func upsertSessionLocal(_ updated: SessionSummary) {
        if let idx = sessions.firstIndex(where: { $0.id == updated.id }) {
            sessions[idx] = updated
        } else {
            sessions.insert(updated, at: 0)
        }
        sessions.sort { $0.updatedAt > $1.updatedAt }
        liveActivityManager.sync(session: updated)
    }

    private func apply(event: HubEvent) {
        let sid = event.sessionId
        if event.seq <= (lastSeqBySession[sid] ?? 0) { return }
        lastSeqBySession[sid] = event.seq

        var items = timelineBySession[sid] ?? []

        switch event.type {
        case "message.user":
            if let text = event.payload["text"]?.stringValue {
                items.append(TimelineEntry(id: "ev_\(event.seq)", timestamp: event.timestamp, kind: .userMessage(text: text)))
            }

        case "message.delta":
            if let delta = event.payload["text"]?.stringValue {
                if let lastIdx = items.indices.last,
                   case .assistantMessage(let existing, true) = items[lastIdx].kind {
                    items[lastIdx].kind = .assistantMessage(text: existing + delta, isStreaming: true)
                } else {
                    items.append(TimelineEntry(id: "ev_\(event.seq)", timestamp: event.timestamp, kind: .assistantMessage(text: delta, isStreaming: true)))
                }
            }

        case "message.done":
            if let text = event.payload["text"]?.stringValue {
                if let lastIdx = items.indices.last,
                   case .assistantMessage(_, true) = items[lastIdx].kind {
                    items[lastIdx].kind = .assistantMessage(text: text, isStreaming: false)
                } else {
                    items.append(TimelineEntry(id: "ev_\(event.seq)", timestamp: event.timestamp, kind: .assistantMessage(text: text, isStreaming: false)))
                }
            }

        case "thinking.delta":
            if let delta = event.payload["text"]?.stringValue {
                let complete = event.payload["complete"]?.boolValue ?? false
                if !complete,
                   let lastIdx = items.indices.last,
                   case .thinking(let existing) = items[lastIdx].kind {
                    items[lastIdx].kind = .thinking(text: existing + delta)
                } else {
                    items.append(TimelineEntry(id: "ev_\(event.seq)", timestamp: event.timestamp, kind: .thinking(text: delta)))
                }
            }

        case "tool.call":
            let toolUseId = event.payload["toolUseId"]?.stringValue ?? "tool_\(event.seq)"
            let name = event.payload["name"]?.stringValue ?? "Tool"
            let status = event.payload["status"]?.stringValue ?? "running"
            let output = event.payload["output"]?.stringValue
            let inputSummary = event.payload["input"]?.prettyString ?? ""

            if let idx = items.firstIndex(where: {
                if case .toolCall(let id, _, _, _, _) = $0.kind { return id == toolUseId }
                return false
            }) {
                if case .toolCall(_, let existingName, let existingInput, _, _) = items[idx].kind {
                    items[idx].kind = .toolCall(
                        toolUseId: toolUseId,
                        name: name == "Tool" ? existingName : name,
                        inputSummary: inputSummary.isEmpty ? existingInput : inputSummary,
                        output: output,
                        status: status
                    )
                }
            } else {
                items.append(
                    TimelineEntry(
                        id: "tool_\(toolUseId)",
                        timestamp: event.timestamp,
                        kind: .toolCall(
                            toolUseId: toolUseId,
                            name: name,
                            inputSummary: inputSummary,
                            output: output,
                            status: status
                        )
                    )
                )
            }
            if let s = sessions.first(where: { $0.id == sid }) {
                let compact = inputSummary.replacingOccurrences(of: "\n", with: " ").prefix(48)
                liveActivityManager.sync(session: s, currentStep: "\(name) · \(compact)")
            }

        case "approval.request":
            if let obj = event.payload["approval"]?.objectValue,
               let id = obj["id"]?.stringValue,
               let toolName = obj["toolName"]?.stringValue,
               let title = obj["title"]?.stringValue,
               let summary = obj["summary"]?.stringValue {
                let req = ApprovalRequest(
                    id: id,
                    sessionId: sid,
                    toolName: toolName,
                    title: title,
                    summary: summary,
                    status: "pending",
                    createdAt: event.timestamp
                )
                var list = pendingApprovalsBySession[sid] ?? []
                if !list.contains(where: { $0.id == id }) {
                    list.append(req)
                    pendingApprovalsBySession[sid] = list
                }
                if let s = sessions.first(where: { $0.id == sid }) {
                    liveActivityManager.sync(session: s, currentStep: "\(toolName): \(summary)")
                }
            }

        case "approval.resolved":
            if let aid = event.payload["approvalId"]?.stringValue {
                pendingApprovalsBySession[sid]?.removeAll { $0.id == aid }
            }

        case "prompt.suggestions":
            if let arr = event.payload["suggestions"]?.arrayValue {
                suggestionsBySession[sid] = arr.compactMap(\.stringValue)
            }

        case "error":
            if let msg = event.payload["message"]?.stringValue {
                items.append(TimelineEntry(id: "ev_\(event.seq)", timestamp: event.timestamp, kind: .systemNotice(text: msg, isError: true)))
            }

        default:
            break
        }

        timelineBySession[sid] = items
    }
}
