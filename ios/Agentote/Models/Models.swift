import Foundation

enum AgentKind: String, Codable, CaseIterable, Identifiable {
    case claude
    case antigravity
    case codex
    case deepseek

    var id: String { rawValue }

    var displayName: String {
        switch self {
        case .claude: return "Claude Code"
        case .antigravity: return "Antigravity"
        case .codex: return "Codex"
        case .deepseek: return "DeepSeek Harness"
        }
    }

    var shortName: String {
        switch self {
        case .claude: return "Claude"
        case .antigravity: return "AGY"
        case .codex: return "Codex"
        case .deepseek: return "DeepSeek"
        }
    }

    var symbolName: String {
        switch self {
        case .claude: return "sparkles"
        case .antigravity: return "atom"
        case .codex: return "terminal.fill"
        case .deepseek: return "waveform.path"
        }
    }
}

enum SessionStatus: String, Codable {
    case idle
    case running
    case waitingApproval = "waiting_approval"
    case completed
    case error

    var label: String {
        switch self {
        case .idle: return "Idle"
        case .running: return "Running"
        case .waitingApproval: return "Needs Approval"
        case .completed: return "Done"
        case .error: return "Error"
        }
    }

    var needsAttention: Bool {
        self == .waitingApproval || self == .error
    }
}

enum ApprovalDecision: String, Codable {
    case allow
    case always
    case deny
}

struct SessionSummary: Codable, Identifiable, Hashable {
    let id: String
    let externalId: String
    let agent: AgentKind
    let title: String
    let cwd: String
    let branch: String?
    let model: String?
    let status: SessionStatus
    let readOnly: Bool
    let lastMessagePreview: String?
    let pendingApprovalCount: Int
    let changedFilesCount: Int
    let repoRoot: String?
    let worktreePath: String?
    let worktreeBranch: String?
    let lastEventSeq: Int?
    let lastReadSeq: Int?
    let createdAt: String
    let updatedAt: String

    var hasUnread: Bool {
        (lastEventSeq ?? 0) > (lastReadSeq ?? 0)
    }

    var workspaceName: String {
        URL(fileURLWithPath: cwd).lastPathComponent
    }
}

struct ApprovalRequest: Codable, Identifiable, Hashable {
    let id: String
    let sessionId: String
    let toolName: String
    let title: String
    let summary: String
    let status: String
    let createdAt: String
}

struct AdapterHealth: Codable, Identifiable {
    var id: String { kind.rawValue }
    let kind: AgentKind
    let available: Bool
    let mode: String
    let version: String?
    let detail: String?
}

struct HealthResponse: Codable {
    let ok: Bool
    let serverVersion: String
    let deviceName: String?
    let adapters: [AdapterHealth]
}

struct ProjectGroup: Identifiable, Hashable {
    var id: String { cwd }
    let name: String
    let cwd: String
    let sessions: [SessionSummary]
}

struct WorkspaceOption: Codable, Identifiable, Hashable {
    var id: String { path }
    let name: String
    let path: String
}

struct GitFileDiff: Codable, Identifiable {
    var id: String { path }
    let path: String
    let status: String
    let additions: Int
    let deletions: Int
    let patch: String
}

struct WorkspaceDiff: Codable {
    let cwd: String
    let branch: String
    let files: [GitFileDiff]
}

struct ArtifactItem: Codable, Identifiable {
    var id: String { path }
    let name: String
    let path: String
    let updatedAt: String
    let sizeBytes: Int
    let content: String?
}

struct FileEntry: Codable, Identifiable {
    var id: String { path }
    let name: String
    let path: String
    let isDirectory: Bool
    let sizeBytes: Int
}

struct FileBrowserResult: Codable {
    let cwd: String
    let currentPath: String
    let entries: [FileEntry]?
    let fileContent: String?
    let truncated: Bool?
    let isBinary: Bool?
}

struct QuickExecResult: Codable {
    let command: String
    let exitCode: Int
    let stdout: String
    let stderr: String
    let durationMs: Int
}

// MARK: - Dynamic JSON helper for HubEvent payload

enum JSONValue: Codable, Hashable {
    case string(String)
    case number(Double)
    case bool(Bool)
    case object([String: JSONValue])
    case array([JSONValue])
    case null

    init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if container.decodeNil() {
            self = .null
        } else if let b = try? container.decode(Bool.self) {
            self = .bool(b)
        } else if let n = try? container.decode(Double.self) {
            self = .number(n)
        } else if let s = try? container.decode(String.self) {
            self = .string(s)
        } else if let a = try? container.decode([JSONValue].self) {
            self = .array(a)
        } else if let o = try? container.decode([String: JSONValue].self) {
            self = .object(o)
        } else {
            self = .null
        }
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .string(let s): try container.encode(s)
        case .number(let n): try container.encode(n)
        case .bool(let b): try container.encode(b)
        case .array(let a): try container.encode(a)
        case .object(let o): try container.encode(o)
        case .null: try container.encodeNil()
        }
    }

    var stringValue: String? {
        if case .string(let s) = self { return s }
        return nil
    }

    var boolValue: Bool? {
        if case .bool(let b) = self { return b }
        return nil
    }

    var arrayValue: [JSONValue]? {
        if case .array(let a) = self { return a }
        return nil
    }

    var objectValue: [String: JSONValue]? {
        if case .object(let o) = self { return o }
        return nil
    }

    var prettyString: String {
        switch self {
        case .string(let s): return s
        case .number(let n): return n.truncatingRemainder(dividingBy: 1) == 0 ? "\(Int(n))" : "\(n)"
        case .bool(let b): return b ? "true" : "false"
        case .null: return "null"
        case .array(let arr):
            return "[" + arr.map(\.prettyString).joined(separator: ", ") + "]"
        case .object(let obj):
            return obj.map { "\($0.key): \($0.value.prettyString)" }.sorted().joined(separator: "\n")
        }
    }
}

struct HostProfile: Codable, Identifiable, Equatable {
    let id: String
    var name: String
    var hubURL: String
    var lanURL: String
    var token: String
    var e2eKey: String?
}

struct HubEvent: Codable, Identifiable {
    var id: Int { seq }
    let seq: Int
    let sessionId: String
    let type: String
    let timestamp: String
    let payload: [String: JSONValue]
}

// MARK: - Timeline View Models

struct TimelineEntry: Identifiable, Hashable {
    enum Kind: Hashable {
        case userMessage(text: String)
        case assistantMessage(text: String, isStreaming: Bool)
        case thinking(text: String)
        case toolCall(toolUseId: String, name: String, inputSummary: String, output: String?, status: String)
        case systemNotice(text: String, isError: Bool)
    }

    let id: String
    let timestamp: String
    var kind: Kind
}
