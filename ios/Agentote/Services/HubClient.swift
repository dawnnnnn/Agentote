import CryptoKit
import Foundation

enum HubError: LocalizedError {
    case invalidURL
    case unauthorized
    case serverError(String)

    var errorDescription: String? {
        switch self {
        case .invalidURL: return "Invalid Mac mini Hub URL"
        case .unauthorized: return "Invalid pairing token"
        case .serverError(let msg): return msg
        }
    }
}

struct SessionsResponse: Codable {
    let sessions: [SessionSummary]
    let pendingApprovals: [ApprovalRequest]
}

struct CreateSessionBody: Codable {
    let agent: AgentKind
    let cwd: String
    let title: String?
    let model: String?
    let prompt: String?
    let worktree: Bool?
    let baseBranch: String?
    let permissionMode: String?
}

struct BranchesResponse: Codable {
    let branches: [String]
}

struct CreateSessionResponse: Codable {
    let session: SessionSummary
}

struct EventsResponse: Codable {
    let events: [HubEvent]
}

struct DiffResponse: Codable {
    let diff: WorkspaceDiff
}

struct ArtifactsResponse: Codable {
    let artifacts: [ArtifactItem]
}

struct WorkspacesResponse: Codable {
    let workspaces: [WorkspaceOption]
}

struct WSServerFrame: Codable {
    let type: String
    let box: String?
    let event: HubEvent?
    let session: SessionSummary?
    let ok: Bool?
    let error: String?
    let sessionId: String?
}

private struct E2EEnvelope: Codable {
    let v: Int
    let box: String
}

private struct E2EResponseInner: Codable {
    let status: Int
    let body: String
}

final class HubClient {
    var baseURLString: String
    var token: String
    var e2eKey: String?

    private var symmetricKey: SymmetricKey? {
        guard let raw = e2eKey, !raw.isEmpty else { return nil }
        var normalized = raw.replacingOccurrences(of: "-", with: "+")
            .replacingOccurrences(of: "_", with: "/")
        let rem = normalized.count % 4
        if rem > 0 {
            normalized += String(repeating: "=", count: 4 - rem)
        }
        guard let data = Data(base64Encoded: normalized), data.count == 32 else { return nil }
        return SymmetricKey(data: data)
    }

    private func encryptBox(_ plaintext: String) -> String? {
        guard let key = symmetricKey,
              let data = plaintext.data(using: .utf8),
              let sealed = try? AES.GCM.seal(data, using: key),
              let combined = sealed.combined else { return nil }
        return combined.base64EncodedString()
    }

    private func decryptBox(_ boxBase64: String) -> String? {
        guard let key = symmetricKey,
              let combined = Data(base64Encoded: boxBase64),
              let sealed = try? AES.GCM.SealedBox(combined: combined),
              let plain = try? AES.GCM.open(sealed, using: key) else { return nil }
        return String(data: plain, encoding: .utf8)
    }

    private var webSocketTask: URLSessionWebSocketTask?
    private var pingTask: Task<Void, Never>?
    private let session: URLSession
    private let decoder = JSONDecoder()
    private let encoder = JSONEncoder()

    init(baseURLString: String, token: String, e2eKey: String? = nil) {
        self.baseURLString = baseURLString
        self.token = token
        self.e2eKey = e2eKey
        let cfg = URLSessionConfiguration.default
        cfg.timeoutIntervalForRequest = 15
        self.session = URLSession(configuration: cfg)
    }

    private func makeRequest(_ path: String, method: String = "GET", body: Data? = nil) throws -> URLRequest {
        let trimmed = baseURLString.trimmingCharacters(in: .whitespacesAndNewlines)
            .trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        guard let url = URL(string: trimmed + path) else {
            throw HubError.invalidURL
        }
        var req = URLRequest(url: url)
        req.httpMethod = method
        req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        if let body {
            req.httpBody = body
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        return req
    }

    private func perform<T: Decodable>(_ req: URLRequest) async throws -> T {
        if symmetricKey != nil, let url = req.url {
            let trimmed = baseURLString.trimmingCharacters(in: .whitespacesAndNewlines)
                .trimmingCharacters(in: CharacterSet(charactersIn: "/"))
            let basePrefix = URL(string: trimmed)?.path ?? ""
            var relPath = url.path
            if !basePrefix.isEmpty, basePrefix != "/", relPath.hasPrefix(basePrefix) {
                relPath = String(relPath.dropFirst(basePrefix.count))
            }
            if let q = url.query, !q.isEmpty {
                relPath += "?\(q)"
            }
            if relPath != "/health" && relPath != "/pair-info" {
                var innerPayload: [String: Any] = [
                    "method": req.httpMethod ?? "GET",
                    "path": relPath,
                ]
                if let bodyData = req.httpBody, let bodyStr = String(data: bodyData, encoding: .utf8) {
                    innerPayload["body"] = bodyStr
                }
                if let innerJSON = try? JSONSerialization.data(withJSONObject: innerPayload),
                   let innerStr = String(data: innerJSON, encoding: .utf8),
                   let box = encryptBox(innerStr) {
                    let e2eReq = try makeRequest(
                        "/api/e2e",
                        method: "POST",
                        body: try encoder.encode(E2EEnvelope(v: 1, box: box))
                    )
                    let env: E2EEnvelope = try await performPlain(e2eReq)
                    guard let plain = decryptBox(env.box),
                          let plainData = plain.data(using: .utf8) else {
                        throw HubError.serverError("Failed to decrypt E2EE response")
                    }
                    let innerRes = try decoder.decode(E2EResponseInner.self, from: plainData)
                    if innerRes.status == 401 {
                        throw HubError.unauthorized
                    }
                    guard (200...299).contains(innerRes.status) else {
                        throw HubError.serverError(innerRes.body)
                    }
                    guard let bodyData = innerRes.body.data(using: .utf8) else {
                        throw HubError.serverError("Invalid E2EE response body")
                    }
                    return try decoder.decode(T.self, from: bodyData)
                }
            }
        }
        return try await performPlain(req)
    }

    private func performPlain<T: Decodable>(_ req: URLRequest) async throws -> T {
        let (data, response) = try await session.data(for: req)
        guard let http = response as? HTTPURLResponse else {
            throw HubError.serverError("No HTTP response")
        }
        if http.statusCode == 401 {
            throw HubError.unauthorized
        }
        guard (200...299).contains(http.statusCode) else {
            let msg = String(data: data, encoding: .utf8) ?? "HTTP \(http.statusCode)"
            throw HubError.serverError(msg)
        }
        return try decoder.decode(T.self, from: data)
    }

    func fetchHealth() async throws -> HealthResponse {
        try await perform(try makeRequest("/health"))
    }

    func fetchSessions() async throws -> SessionsResponse {
        try await perform(try makeRequest("/api/sessions"))
    }

    func fetchWorkspaces() async throws -> [WorkspaceOption] {
        let res: WorkspacesResponse = try await perform(try makeRequest("/api/workspaces"))
        return res.workspaces
    }

    func fetchBranches(cwd: String) async throws -> [String] {
        let encoded = cwd.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? cwd
        let res: BranchesResponse = try await perform(try makeRequest("/api/git/branches?cwd=\(encoded)"))
        return res.branches
    }

    func fetchEvents(sessionId: String, afterSeq: Int) async throws -> [HubEvent] {
        let encodedId = sessionId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? sessionId
        let res: EventsResponse = try await perform(
            try makeRequest("/api/sessions/\(encodedId)/events?afterSeq=\(afterSeq)")
        )
        return res.events
    }

    func createSession(_ input: CreateSessionBody) async throws -> SessionSummary {
        let body = try encoder.encode(input)
        let res: CreateSessionResponse = try await perform(
            try makeRequest("/api/sessions", method: "POST", body: body)
        )
        return res.session
    }

    func sendMessage(sessionId: String, text: String) async throws {
        let encodedId = sessionId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? sessionId
        let body = try encoder.encode(["text": text])
        let _: [String: Bool] = try await perform(
            try makeRequest("/api/sessions/\(encodedId)/messages", method: "POST", body: body)
        )
    }

    func markSessionRead(sessionId: String, seq: Int?) async throws -> SessionSummary {
        let encodedId = sessionId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? sessionId
        let payload: [String: Int] = seq.map { ["seq": $0] } ?? [:]
        let body = try encoder.encode(payload)
        let res: CreateSessionResponse = try await perform(
            try makeRequest("/api/sessions/\(encodedId)/read", method: "POST", body: body)
        )
        return res.session
    }

    func respondApproval(sessionId: String, approvalId: String, decision: ApprovalDecision) async throws {
        let sId = sessionId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? sessionId
        let aId = approvalId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? approvalId
        let body = try encoder.encode(["decision": decision.rawValue])
        let _: [String: Bool] = try await perform(
            try makeRequest("/api/sessions/\(sId)/approvals/\(aId)", method: "POST", body: body)
        )
    }

    func cancelSession(sessionId: String) async throws {
        let sId = sessionId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? sessionId
        let _: [String: Bool] = try await perform(
            try makeRequest("/api/sessions/\(sId)/cancel", method: "POST")
        )
    }

    func fetchDiff(sessionId: String) async throws -> WorkspaceDiff {
        let sId = sessionId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? sessionId
        let res: DiffResponse = try await perform(try makeRequest("/api/sessions/\(sId)/diff"))
        return res.diff
    }

    func cleanupWorktree(sessionId: String, deleteBranch: Bool) async throws -> SessionSummary {
        let sId = sessionId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? sessionId
        let body = try encoder.encode(["deleteBranch": deleteBranch])
        let res: CreateSessionResponse = try await perform(
            try makeRequest("/api/sessions/\(sId)/worktree/cleanup", method: "POST", body: body)
        )
        return res.session
    }

    func fetchArtifacts(sessionId: String) async throws -> [ArtifactItem] {
        let sId = sessionId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? sessionId
        let res: ArtifactsResponse = try await perform(try makeRequest("/api/sessions/\(sId)/artifacts"))
        return res.artifacts
    }

    func browseFiles(sessionId: String, path: String) async throws -> FileBrowserResult {
        let sId = sessionId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? sessionId
        let encodedPath = path.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? ""
        return try await perform(try makeRequest("/api/sessions/\(sId)/files?path=\(encodedPath)"))
    }

    func execCommand(sessionId: String, command: String) async throws -> QuickExecResult {
        let sId = sessionId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? sessionId
        let body = try encoder.encode(["command": command])
        return try await perform(try makeRequest("/api/sessions/\(sId)/exec", method: "POST", body: body))
    }

    // MARK: - WebSocket

    func connectWebSocket(
        clientName: String = "iPhone / iPad",
        onFrame: @escaping @Sendable (WSServerFrame) -> Void,
        onDisconnect: @escaping @Sendable () -> Void
    ) {
        disconnectWebSocket()
        let trimmed = baseURLString.trimmingCharacters(in: .whitespacesAndNewlines)
            .trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        let wsBase = trimmed
            .replacingOccurrences(of: "https://", with: "wss://", options: .caseInsensitive)
            .replacingOccurrences(of: "http://", with: "ws://", options: .caseInsensitive)
        guard var comps = URLComponents(string: wsBase + "/ws") else { return }
        var queryItems = [
            URLQueryItem(name: "token", value: token),
            URLQueryItem(name: "client", value: "mobile"),
            URLQueryItem(name: "name", value: clientName),
        ]
        if symmetricKey != nil {
            queryItems.append(URLQueryItem(name: "e2e", value: "1"))
        }
        comps.queryItems = queryItems
        guard let url = comps.url else { return }

        let task = session.webSocketTask(with: url)
        self.webSocketTask = task
        task.resume()
        startPingLoop(for: task)
        receiveLoop(task: task, onFrame: onFrame, onDisconnect: onDisconnect)
    }

    func subscribe(sessionId: String, afterSeq: Int) {
        let payload: [String: Any] = [
            "type": "subscribe",
            "sessionId": sessionId,
            "afterSeq": afterSeq,
        ]
        sendJSON(payload)
    }

    var isWebSocketOpen: Bool {
        webSocketTask?.state == .running
    }

    func sendRead(sessionId: String, seq: Int?) {
        var payload: [String: Any] = [
            "type": "session.read",
            "sessionId": sessionId,
        ]
        if let seq, seq > 0 {
            payload["seq"] = seq
        }
        sendJSON(payload)
    }

    func sendPong() {
        sendJSON(["type": "pong"])
    }

    func sendWSMessage(sessionId: String, text: String, clientMsgId: String) {
        sendJSON([
            "type": "session.send",
            "sessionId": sessionId,
            "text": text,
            "clientMsgId": clientMsgId,
        ])
    }

    func sendWSApproval(sessionId: String, approvalId: String, decision: ApprovalDecision) {
        sendJSON([
            "type": "approval.respond",
            "sessionId": sessionId,
            "approvalId": approvalId,
            "decision": decision.rawValue,
        ])
    }

    private func sendJSON(_ payload: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: payload),
              let text = String(data: data, encoding: .utf8) else { return }
        let msgType = payload["type"] as? String
        if msgType != "ping", msgType != "pong", let box = encryptBox(text),
           let envData = try? JSONSerialization.data(withJSONObject: ["type": "e2e", "v": 1, "box": box]),
           let envText = String(data: envData, encoding: .utf8) {
            webSocketTask?.send(.string(envText)) { _ in }
            return
        }
        webSocketTask?.send(.string(text)) { _ in }
    }

    func makePtyWebSocketTask(sessionId: String) -> URLSessionWebSocketTask? {
        let trimmed = baseURLString.trimmingCharacters(in: .whitespacesAndNewlines)
            .trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        let wsBase = trimmed
            .replacingOccurrences(of: "https://", with: "wss://", options: .caseInsensitive)
            .replacingOccurrences(of: "http://", with: "ws://", options: .caseInsensitive)
        guard var comps = URLComponents(string: wsBase + "/ws/pty") else { return nil }
        comps.queryItems = [
            URLQueryItem(name: "sessionId", value: sessionId),
            URLQueryItem(name: "token", value: token),
            URLQueryItem(name: "cols", value: "80"),
            URLQueryItem(name: "rows", value: "24"),
        ]
        guard let url = comps.url else { return nil }
        return session.webSocketTask(with: url)
    }

    func disconnectWebSocket() {
        pingTask?.cancel()
        pingTask = nil
        webSocketTask?.cancel(with: .normalClosure, reason: nil)
        webSocketTask = nil
    }

    private func startPingLoop(for task: URLSessionWebSocketTask) {
        pingTask?.cancel()
        pingTask = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(15))
                guard !Task.isCancelled, self?.webSocketTask === task else { break }
                task.send(.string("{\"type\":\"ping\"}")) { _ in }
            }
        }
    }

    private func receiveLoop(
        task: URLSessionWebSocketTask,
        onFrame: @escaping @Sendable (WSServerFrame) -> Void,
        onDisconnect: @escaping @Sendable () -> Void
    ) {
        task.receive { [weak self] result in
            guard let self else { return }
            switch result {
            case .success(let message):
                if case .string(let text) = message,
                   let data = text.data(using: .utf8),
                   var frame = try? self.decoder.decode(WSServerFrame.self, from: data) {
                    if frame.type == "e2e", let box = frame.box,
                       let plain = self.decryptBox(box),
                       let plainData = plain.data(using: .utf8),
                       let inner = try? self.decoder.decode(WSServerFrame.self, from: plainData) {
                        frame = inner
                    }
                    if frame.type == "ping" {
                        self.sendPong()
                    } else {
                        onFrame(frame)
                    }
                }
                self.receiveLoop(task: task, onFrame: onFrame, onDisconnect: onDisconnect)
            case .failure:
                onDisconnect()
            }
        }
    }
}
