export type AgentKind = "claude" | "antigravity" | "codex";

export type SessionStatus =
  | "idle"
  | "running"
  | "waiting_approval"
  | "completed"
  | "error";

export type ApprovalDecision = "allow" | "always" | "deny";

export interface SessionSummary {
  id: string;
  externalId: string;
  agent: AgentKind;
  title: string;
  cwd: string;
  branch?: string;
  model?: string;
  status: SessionStatus;
  readOnly: boolean;
  lastMessagePreview?: string;
  pendingApprovalCount: number;
  changedFilesCount: number;
  repoRoot?: string;
  worktreePath?: string;
  worktreeBranch?: string;
  lastEventSeq?: number;
  lastReadSeq?: number;
  createdAt: string;
  updatedAt: string;
}

export interface ApprovalRequest {
  id: string;
  sessionId: string;
  toolName: string;
  title: string;
  summary: string;
  input: Record<string, unknown>;
  status: "pending" | "allowed" | "denied";
  createdAt: string;
}

export interface CreateSessionInput {
  agent: AgentKind;
  cwd: string;
  title?: string;
  model?: string;
  prompt?: string;
  worktree?: boolean;
  baseBranch?: string;
  permissionMode?: "default" | "acceptEdits" | "plan" | "auto";
}

export type HubEventType =
  | "session.status"
  | "message.user"
  | "message.delta"
  | "message.done"
  | "thinking.delta"
  | "tool.call"
  | "approval.request"
  | "approval.resolved"
  | "prompt.suggestions"
  | "error";

export interface HubEvent {
  seq: number;
  sessionId: string;
  type: HubEventType;
  timestamp: string;
  payload: Record<string, unknown>;
}

export interface GitFileDiff {
  path: string;
  status: "modified" | "added" | "deleted" | "renamed" | "untracked";
  additions: number;
  deletions: number;
  patch: string;
}

export interface WorkspaceDiff {
  cwd: string;
  branch: string;
  files: GitFileDiff[];
}

export interface ArtifactItem {
  name: string;
  path: string;
  updatedAt: string;
  sizeBytes: number;
  content?: string;
}

export interface AdapterHealth {
  kind: AgentKind;
  available: boolean;
  mode: string;
  version?: string;
  detail?: string;
}
