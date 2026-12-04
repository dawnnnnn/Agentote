import Foundation
import Observation

@Observable
@MainActor
final class MacStore {
    var hubURL: String = "http://127.0.0.1:8787"
    var token: String = ""

    var isConnected = false
    var connectionError: String?
    var health: HealthResponse?
    var pairInfo: PairInfoResponse?
    var sessions: [SessionSummary] = []
    var workspaces: [WorkspaceOption] = []
    var pendingApprovalsBySession: [String: [ApprovalRequest]] = [:]
    var timelineBySession: [String: [TimelineEntry]] = [:]
    var suggestionsBySession: [String: [String]] = [:]
    var lastSeqBySession: [String: Int] = [:]

    var selectedSessionId: String?
    var selectedWorkspaceCwd: String?

    let hubManager = HubProcessManager()
    private var client: HubClient
    private var reconnectTask: Task<Void, Never>?

    init() {
        let localToken = hubManager.readLocalToken() ?? ""
        self.token = localToken
        self.client = HubClient(baseURLString: "http://127.0.0.1:8787", token: localToken)
    }

    var selectedSession: SessionSummary? {
        sessions.first { $0.id == selectedSessionId }
    }

    var deviceDisplayName: String {
        if let name = health?.deviceName, !name.isEmpty {
            return "\(name) (本机)"
        }
        return Host.current().localizedName ?? "Mac (本机)"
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

    func bootstrap() async {
        _ = await hubManager.startIfNeeded(port: 8787)
        // Give Bun a moment to write ~/.agentote/config.json if first launch
        for _ in 0..<8 {
            if let t = hubManager.readLocalToken() {
                token = t
                break
            }
            try? await Task.sleep(for: .milliseconds(250))
        }
        await reconnect()
    }

    func reconnect() async {
        reconnectTask?.cancel()
        if token.isEmpty, let t = hubManager.readLocalToken() {
            token = t
        }
        client = HubClient(baseURLString: hubURL, token: token)
        connectionError = nil

        do {
            let h = try await client.fetchHealth()
            health = h
            pairInfo = try? await client.fetchPairInfo()
            let sRes = try await client.fetchSessions()
            sessions = sRes.sessions
            pendingApprovalsBySession = Dictionary(grouping: sRes.pendingApprovals, by: \.sessionId)
            workspaces = (try? await client.fetchWorkspaces()) ?? []
            if selectedWorkspaceCwd == nil {
                selectedWorkspaceCwd = workspaces.first?.path ?? FileManager.default.homeDirectoryForCurrentUser.path
            }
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
            pairInfo = try? await client.fetchPairInfo()
            isConnected = true
            connectionError = nil
        } catch {
            connectionError = error.localizedDescription
        }
    }

    func openSession(_ sessionId: String) async {
        selectedSessionId = sessionId
        let afterSeq = lastSeqBySession[sessionId] ?? 0
        do {
            let events = try await client.fetchEvents(sessionId: sessionId, afterSeq: afterSeq)
            for ev in events {
                apply(event: ev)
            }
            client.subscribe(sessionId: sessionId, afterSeq: lastSeqBySession[sessionId] ?? 0)
        } catch {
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

    private func startWebSocket() {
        client.connectWebSocket(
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
                    self.reconnectTask?.cancel()
                    self.reconnectTask = Task { [weak self] in
                        try? await Task.sleep(for: .seconds(3))
                        guard !Task.isCancelled else { return }
                        await self?.reconnect()
                    }
                }
            }
        )
    }

    private func upsertSessionLocal(_ updated: SessionSummary) {
        if let idx = sessions.firstIndex(where: { $0.id == updated.id }) {
            sessions[idx] = updated
        } else {
            sessions.insert(updated, at: 0)
        }
        sessions.sort { $0.updatedAt > $1.updatedAt }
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
