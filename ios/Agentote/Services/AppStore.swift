import Foundation
import Network
import Observation
import UIKit
import UserNotifications

@Observable
@MainActor
final class AppStore {
    var hubURL: String {
        didSet { UserDefaults.standard.set(hubURL, forKey: "agentote.hubURL") }
    }
    var lanURL: String {
        didSet { UserDefaults.standard.set(lanURL, forKey: "agentote.lanURL") }
    }
    var token: String {
        didSet { UserDefaults.standard.set(token, forKey: "agentote.token") }
    }
    var e2eKey: String {
        didSet { UserDefaults.standard.set(e2eKey, forKey: "agentote.e2eKey") }
    }
    var appLockEnabled: Bool {
        didSet { UserDefaults.standard.set(appLockEnabled, forKey: "agentote.appLock") }
    }
    var appLocale: String {
        didSet { UserDefaults.standard.set(appLocale, forKey: "agentote.locale") }
    }
    var colorMode: String {
        didSet { UserDefaults.standard.set(colorMode, forKey: "agentote.colorMode") }
    }
    var showHarnessIcons: Bool {
        didSet { UserDefaults.standard.set(showHarnessIcons, forKey: "agentote.showHarnessIcons") }
    }
    var sessionMode: String {
        didSet { UserDefaults.standard.set(sessionMode, forKey: "agentote.sessionMode") }
    }
    var preferredFontName: String {
        didSet { UserDefaults.standard.set(preferredFontName, forKey: "agentote.preferredFontName") }
    }
    var notifyOnComplete: Bool {
        didSet { UserDefaults.standard.set(notifyOnComplete, forKey: "agentote.notifyOnComplete") }
    }
    var liveActivityEnabled: Bool {
        didSet {
            UserDefaults.standard.set(liveActivityEnabled, forKey: "agentote.liveActivityEnabled")
            if !liveActivityEnabled {
                liveActivityManager.endAll()
            }
        }
    }
    var backgroundMirrorEnabled: Bool {
        didSet { UserDefaults.standard.set(backgroundMirrorEnabled, forKey: "agentote.backgroundMirrorEnabled") }
    }
    var hosts: [HostProfile] {
        didSet {
            if let data = try? JSONEncoder().encode(hosts) {
                UserDefaults.standard.set(data, forKey: "agentote.hosts")
            }
        }
    }
    var activeHostId: String {
        didSet { UserDefaults.standard.set(activeHostId, forKey: "agentote.activeHostId") }
    }

    var isConnected = false
    var isConnecting = false
    var connectionRoute: String = ""
    var isE2eeActive: Bool { !e2eKey.isEmpty }
    var loadingSessionIds: Set<String> = []
    var sessionLoadError: [String: String] = [:]
    var connectionError: String?
    var health: HealthResponse?
    var sessions: [SessionSummary] = []
    var workspaces: [WorkspaceOption] = []
    var pendingApprovalsBySession: [String: [ApprovalRequest]] = [:]
    var timelineBySession: [String: [TimelineEntry]] = [:]
    var suggestionsBySession: [String: [String]] = [:]
    var draftBySession: [String: String] = UserDefaults.standard.dictionary(forKey: "agentote.drafts") as? [String: String] ?? [:] {
        didSet { UserDefaults.standard.set(draftBySession, forKey: "agentote.drafts") }
    }
    var lastSeqBySession: [String: Int] = [:] {
        didSet {
            UserDefaults.standard.set(lastSeqBySession, forKey: "agentote.lastSeq.\(activeHostId)")
        }
    }

    var selectedSessionId: String?

    private var client: HubClient
    private var reconnectTask: Task<Void, Never>?
    private let pathMonitor = NWPathMonitor()
    private var lastNetworkSignature: String?
    private let liveActivityManager = LiveActivityManager()
    private let notificationCoordinator = ApprovalNotificationCoordinator()

    init() {
        let savedURL = UserDefaults.standard.string(forKey: "agentote.hubURL") ?? "http://127.0.0.1:8787"
        let savedLanURL = UserDefaults.standard.string(forKey: "agentote.lanURL") ?? ""
        let savedToken = UserDefaults.standard.string(forKey: "agentote.token") ?? ""
        let savedE2eKey = UserDefaults.standard.string(forKey: "agentote.e2eKey") ?? ""
        self.hubURL = savedURL
        self.lanURL = savedLanURL
        self.token = savedToken
        self.e2eKey = savedE2eKey
        self.appLockEnabled = UserDefaults.standard.bool(forKey: "agentote.appLock")
        self.appLocale = UserDefaults.standard.string(forKey: "agentote.locale") ?? "system"
        self.colorMode = UserDefaults.standard.string(forKey: "agentote.colorMode") ?? "system"
        self.showHarnessIcons = UserDefaults.standard.object(forKey: "agentote.showHarnessIcons") as? Bool ?? true
        self.sessionMode = UserDefaults.standard.string(forKey: "agentote.sessionMode") ?? "project"
        self.preferredFontName = UserDefaults.standard.string(forKey: "agentote.preferredFontName") ?? "Commissioner"
        self.notifyOnComplete = UserDefaults.standard.object(forKey: "agentote.notifyOnComplete") as? Bool ?? true
        self.liveActivityEnabled = UserDefaults.standard.object(forKey: "agentote.liveActivityEnabled") as? Bool ?? true
        self.backgroundMirrorEnabled = UserDefaults.standard.object(forKey: "agentote.backgroundMirrorEnabled") as? Bool ?? true

        let initialHosts: [HostProfile]
        if let data = UserDefaults.standard.data(forKey: "agentote.hosts"),
           let decoded = try? JSONDecoder().decode([HostProfile].self, from: data),
           !decoded.isEmpty {
            initialHosts = decoded
        } else if !savedToken.isEmpty {
            initialHosts = [
                HostProfile(id: savedURL, name: "Mac mini", hubURL: savedURL, lanURL: savedLanURL, token: savedToken)
            ]
        } else {
            initialHosts = []
        }
        self.hosts = initialHosts
        let initialHostId = UserDefaults.standard.string(forKey: "agentote.activeHostId") ?? initialHosts.first?.id ?? ""
        self.activeHostId = initialHostId
        self.lastSeqBySession = UserDefaults.standard.dictionary(forKey: "agentote.lastSeq.\(initialHostId)") as? [String: Int] ?? [:]
        self.client = HubClient(baseURLString: savedURL, token: savedToken, e2eKey: savedE2eKey.isEmpty ? nil : savedE2eKey)
        self.notificationCoordinator.configure { [weak self] sid, aid, decision in
            Task { @MainActor [weak self] in
                await self?.respondApproval(sessionId: sid, approvalId: aid, decision: decision)
            }
        }
        startNetworkMonitor()
    }

    private func startNetworkMonitor() {
        pathMonitor.pathUpdateHandler = { [weak self] path in
            let interfaces = path.availableInterfaces.map(\.name).joined(separator: ",")
            let sig = "\(path.status == .satisfied):\(interfaces)"
            Task { @MainActor [weak self] in
                guard let self else { return }
                let changed = self.lastNetworkSignature != nil && self.lastNetworkSignature != sig
                self.lastNetworkSignature = sig
                if path.status == .satisfied && (changed || !self.isConnected) && !self.token.isEmpty {
                    await self.reconnect()
                }
            }
        }
        pathMonitor.start(queue: DispatchQueue(label: "agentote.network.monitor"))
    }

    func handleSceneActive() async {
        guard !token.isEmpty else { return }
        if !isConnected {
            await reconnect()
        } else {
            await refreshSessions()
        }
    }

    var selectedSession: SessionSummary? {
        sessions.first { $0.id == selectedSessionId }
    }

    var resolvedLocale: String {
        if appLocale == "zh-CN" || appLocale == "en" {
            return appLocale
        }
        let preferred = Locale.preferredLanguages.first?.lowercased() ?? "en"
        return preferred.hasPrefix("zh") ? "zh-CN" : "en"
    }

    func l(_ zh: String, _ en: String) -> String {
        resolvedLocale == "en" ? en : zh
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

    private func resolveBestBaseURL() async -> String {
        let trimmedLan = lanURL.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmedLan.isEmpty, trimmedLan != hubURL,
              let url = URL(string: trimmedLan.trimmingCharacters(in: CharacterSet(charactersIn: "/")) + "/health") else {
            connectionRoute = hubURL.contains("127.0.0.1") || hubURL.contains("localhost") ? "Local" : "Relay"
            return hubURL
        }
        var req = URLRequest(url: url)
        req.timeoutInterval = 0.8
        do {
            let (_, response) = try await URLSession.shared.data(for: req)
            if let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode) {
                connectionRoute = "LAN"
                return trimmedLan
            }
        } catch {
            // LAN unreachable; fall back to hubURL (Relay / public URL)
        }
        connectionRoute = "Relay"
        return hubURL
    }

    func reconnect() async {
        reconnectTask?.cancel()
        isConnecting = true
        connectionError = nil
        defer { isConnecting = false }

        let targetURL = await resolveBestBaseURL()
        client = HubClient(baseURLString: targetURL, token: token, e2eKey: e2eKey.isEmpty ? nil : e2eKey)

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
            let maxSeq = lastSeqBySession[sessionId] ?? 0
            client.subscribe(sessionId: sessionId, afterSeq: maxSeq)
            client.sendRead(sessionId: sessionId, seq: maxSeq > 0 ? maxSeq : nil)
        } catch {
            sessionLoadError[sessionId] = error.localizedDescription
            connectionError = error.localizedDescription
        }
    }

    func fetchBranches(cwd: String) async -> [String] {
        let trimmed = cwd.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return [] }
        return (try? await client.fetchBranches(cwd: trimmed)) ?? []
    }

    func createSession(
        agent: AgentKind,
        cwd: String,
        title: String?,
        model: String?,
        prompt: String?,
        worktree: Bool,
        baseBranch: String? = nil,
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
                baseBranch: worktree && baseBranch?.isEmpty == false ? baseBranch : nil,
                permissionMode: permissionMode
            )
        )
        upsertSessionLocal(session)
        await openSession(session.id)
        return session
    }

    func sendMessage(sessionId: String, text: String) async {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        suggestionsBySession[sessionId] = []
        let clientMsgId = UUID().uuidString
        var items = timelineBySession[sessionId] ?? []
        items.append(
            TimelineEntry(
                id: "opt_\(clientMsgId)",
                timestamp: ISO8601DateFormatter().string(from: Date()),
                kind: .userMessage(text: trimmed)
            )
        )
        timelineBySession[sessionId] = items

        if client.isWebSocketOpen {
            client.sendWSMessage(sessionId: sessionId, text: trimmed, clientMsgId: clientMsgId)
            return
        }
        do {
            try await client.sendMessage(sessionId: sessionId, text: trimmed)
        } catch {
            connectionError = error.localizedDescription
        }
    }

    func respondApproval(sessionId: String, approvalId: String, decision: ApprovalDecision) async {
        pendingApprovalsBySession[sessionId]?.removeAll { $0.id == approvalId }
        if client.isWebSocketOpen {
            client.sendWSApproval(sessionId: sessionId, approvalId: approvalId, decision: decision)
            return
        }
        do {
            try await client.respondApproval(sessionId: sessionId, approvalId: approvalId, decision: decision)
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

    func cleanupWorktree(sessionId: String, deleteBranch: Bool) async throws {
        let updated = try await client.cleanupWorktree(sessionId: sessionId, deleteBranch: deleteBranch)
        upsertSessionLocal(updated)
    }

    func hasActiveSessionConflict(cwd: String) -> Bool {
        let trimmed = cwd.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return false }
        return sessions.contains {
            $0.status == .running &&
            $0.worktreePath == nil &&
            ($0.cwd == trimmed || $0.repoRoot == trimmed)
        }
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

    func makePtyWebSocket(sessionId: String) -> URLSessionWebSocketTask? {
        client.makePtyWebSocketTask(sessionId: sessionId)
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
                    } else if frame.type == "ack", frame.ok == false, let err = frame.error {
                        self.connectionError = err
                    } else if frame.type == "event", let ev = frame.event {
                        self.apply(event: ev)
                        if ev.sessionId == self.selectedSessionId {
                            self.client.sendRead(sessionId: ev.sessionId, seq: ev.seq)
                        }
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
        lanURL = payload.lanUrl ?? ""
        token = payload.token
        e2eKey = payload.e2eKey ?? ""
        let hostId = payload.hubId ?? payload.url
        let displayName = URL(string: payload.url)?.host ?? "Mac Hub"
        let profile = HostProfile(
            id: hostId,
            name: displayName,
            hubURL: payload.url,
            lanURL: payload.lanUrl ?? "",
            token: payload.token,
            e2eKey: payload.e2eKey
        )
        if let idx = hosts.firstIndex(where: { $0.id == hostId || $0.hubURL == payload.url }) {
            hosts[idx] = profile
        } else {
            hosts.append(profile)
        }
        activeHostId = hostId
        await reconnect()
        if let name = health?.deviceName, !name.isEmpty,
           let idx = hosts.firstIndex(where: { $0.id == hostId }) {
            hosts[idx].name = name
        }
    }

    func switchHost(_ host: HostProfile) async {
        activeHostId = host.id
        hubURL = host.hubURL
        lanURL = host.lanURL
        token = host.token
        e2eKey = host.e2eKey ?? ""
        selectedSessionId = nil
        sessions = []
        workspaces = []
        timelineBySession = [:]
        pendingApprovalsBySession = [:]
        lastSeqBySession = [:]
        await reconnect()
    }

    func removeHost(_ hostId: String) async {
        hosts.removeAll { $0.id == hostId }
        if activeHostId == hostId {
            if let first = hosts.first {
                await switchHost(first)
            } else {
                activeHostId = ""
                hubURL = "http://127.0.0.1:8787"
                lanURL = ""
                token = ""
                isConnected = false
                sessions = []
                workspaces = []
            }
        }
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
        if liveActivityEnabled {
            liveActivityManager.sync(session: updated)
        }
    }

    private func apply(event: HubEvent) {
        let sid = event.sessionId
        if event.seq <= (lastSeqBySession[sid] ?? 0) { return }
        lastSeqBySession[sid] = event.seq

        var items = timelineBySession[sid] ?? []

        switch event.type {
        case "message.user":
            if let text = event.payload["text"]?.stringValue {
                let realEntry = TimelineEntry(id: "ev_\(event.seq)", timestamp: event.timestamp, kind: .userMessage(text: text))
                if let optIdx = items.firstIndex(where: {
                    $0.id.hasPrefix("opt_") && {
                        if case .userMessage(let t) = $0.kind { return t == text }
                        return false
                    }()
                }) {
                    items[optIdx] = realEntry
                } else {
                    items.append(realEntry)
                }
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
            if liveActivityEnabled, let s = sessions.first(where: { $0.id == sid }) {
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
                if liveActivityEnabled, let s = sessions.first(where: { $0.id == sid }) {
                    liveActivityManager.sync(session: s, currentStep: "\(toolName): \(summary)")
                }
                notificationCoordinator.scheduleApprovalNotification(
                    sessionId: sid,
                    approvalId: id,
                    title: "\(toolName) 需要审批",
                    body: summary
                )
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

private final class ApprovalNotificationCoordinator: NSObject, UNUserNotificationCenterDelegate, @unchecked Sendable {
    private let categoryId = "AGENTOTE_APPROVAL"
    private let allowActionId = "APPROVAL_ALLOW"
    private let denyActionId = "APPROVAL_DENY"
    private var handler: ((String, String, ApprovalDecision) -> Void)?

    func configure(onDecision: @escaping (String, String, ApprovalDecision) -> Void) {
        self.handler = onDecision
        let center = UNUserNotificationCenter.current()
        center.delegate = self

        let allow = UNNotificationAction(identifier: allowActionId, title: "Allow", options: [])
        let deny = UNNotificationAction(identifier: denyActionId, title: "Deny", options: [.destructive])
        let category = UNNotificationCategory(
            identifier: categoryId,
            actions: [allow, deny],
            intentIdentifiers: [],
            options: []
        )
        center.setNotificationCategories([category])
        center.requestAuthorization(options: [.alert, .sound, .badge]) { _, _ in }
    }

    func scheduleApprovalNotification(sessionId: String, approvalId: String, title: String, body: String) {
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        content.sound = .default
        content.categoryIdentifier = categoryId
        content.userInfo = ["sessionId": sessionId, "approvalId": approvalId]

        let req = UNNotificationRequest(
            identifier: "apr_\(approvalId)",
            content: content,
            trigger: nil
        )
        UNUserNotificationCenter.current().add(req)
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        let info = response.notification.request.content.userInfo
        if let sid = info["sessionId"] as? String,
           let aid = info["approvalId"] as? String {
            if response.actionIdentifier == allowActionId {
                handler?(sid, aid, .allow)
            } else if response.actionIdentifier == denyActionId {
                handler?(sid, aid, .deny)
            }
        }
        completionHandler()
    }
}
