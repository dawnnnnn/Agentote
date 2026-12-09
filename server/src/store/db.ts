import { Database } from "bun:sqlite";
import type {
  AgentKind,
  ApprovalRequest,
  HubEvent,
  HubEventType,
  SessionStatus,
  SessionSummary,
} from "../protocol/types";

interface SessionRow {
  id: string;
  external_id: string;
  agent: AgentKind;
  title: string;
  cwd: string;
  branch: string | null;
  model: string | null;
  status: SessionStatus;
  read_only: number;
  last_message_preview: string | null;
  changed_files_count: number;
  repo_root: string | null;
  worktree_path: string | null;
  worktree_branch: string | null;
  last_event_seq: number;
  last_read_seq: number;
  created_at: string;
  updated_at: string;
}

interface EventRow {
  seq: number;
  session_id: string;
  type: HubEventType;
  timestamp: string;
  payload_json: string;
}

interface ApprovalRow {
  id: string;
  session_id: string;
  tool_name: string;
  title: string;
  summary: string;
  input_json: string;
  status: "pending" | "allowed" | "denied";
  created_at: string;
}

export class HubStore {
  private readonly db: Database;

  constructor(dbPath: string) {
    this.db = new Database(dbPath, { create: true });
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec("PRAGMA foreign_keys = ON;");
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        external_id TEXT NOT NULL,
        agent TEXT NOT NULL,
        title TEXT NOT NULL,
        cwd TEXT NOT NULL,
        branch TEXT,
        model TEXT,
        status TEXT NOT NULL DEFAULT 'idle',
        read_only INTEGER NOT NULL DEFAULT 0,
        last_message_preview TEXT,
        changed_files_count INTEGER NOT NULL DEFAULT 0,
        repo_root TEXT,
        worktree_path TEXT,
        worktree_branch TEXT,
        last_event_seq INTEGER NOT NULL DEFAULT 0,
        last_read_seq INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_sessions_updated ON sessions(updated_at DESC);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_sessions_agent_ext ON sessions(agent, external_id);

      CREATE TABLE IF NOT EXISTS events (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL,
        type TEXT NOT NULL,
        timestamp TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_events_session_seq ON events(session_id, seq);

      CREATE TABLE IF NOT EXISTS approvals (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        tool_name TEXT NOT NULL,
        title TEXT NOT NULL,
        summary TEXT NOT NULL,
        input_json TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        created_at TEXT NOT NULL,
        FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_approvals_session_status ON approvals(session_id, status);
    `);

    const cols = this.db
      .query<{ name: string }, []>("PRAGMA table_info(sessions)")
      .all()
      .map((c) => c.name);
    if (!cols.includes("last_event_seq")) {
      this.db.exec("ALTER TABLE sessions ADD COLUMN last_event_seq INTEGER NOT NULL DEFAULT 0;");
      this.db.exec(`
        UPDATE sessions
        SET last_event_seq = COALESCE(
          (SELECT MAX(seq) FROM events WHERE events.session_id = sessions.id),
          0
        )
      `);
    }
    if (!cols.includes("last_read_seq")) {
      this.db.exec("ALTER TABLE sessions ADD COLUMN last_read_seq INTEGER NOT NULL DEFAULT 0;");
    }
    if (!cols.includes("repo_root")) {
      this.db.exec("ALTER TABLE sessions ADD COLUMN repo_root TEXT;");
    }
    if (!cols.includes("worktree_path")) {
      this.db.exec("ALTER TABLE sessions ADD COLUMN worktree_path TEXT;");
    }
    if (!cols.includes("worktree_branch")) {
      this.db.exec("ALTER TABLE sessions ADD COLUMN worktree_branch TEXT;");
    }
  }

  upsertSession(
    session: Omit<SessionSummary, "pendingApprovalCount" | "lastEventSeq" | "lastReadSeq">
  ): SessionSummary {
    const existingByExt = session.externalId
      ? this.db
          .query<{ id: string }, [string, string]>(
            "SELECT id FROM sessions WHERE agent = ? AND external_id = ? LIMIT 1"
          )
          .get(session.agent, session.externalId)
      : null;
    const targetId = existingByExt ? existingByExt.id : session.id;

    const stmt = this.db.prepare(`
      INSERT INTO sessions (
        id, external_id, agent, title, cwd, branch, model, status,
        read_only, last_message_preview, changed_files_count,
        repo_root, worktree_path, worktree_branch, created_at, updated_at
      ) VALUES (
        $id, $externalId, $agent, $title, $cwd, $branch, $model, $status,
        $readOnly, $lastMessagePreview, $changedFilesCount,
        $repoRoot, $worktreePath, $worktreeBranch, $createdAt, $updatedAt
      )
      ON CONFLICT(id) DO UPDATE SET
        external_id = excluded.external_id,
        title = excluded.title,
        cwd = excluded.cwd,
        branch = COALESCE(excluded.branch, sessions.branch),
        model = COALESCE(excluded.model, sessions.model),
        status = excluded.status,
        read_only = excluded.read_only,
        last_message_preview = COALESCE(excluded.last_message_preview, sessions.last_message_preview),
        changed_files_count = excluded.changed_files_count,
        repo_root = COALESCE(excluded.repo_root, sessions.repo_root),
        worktree_path = COALESCE(excluded.worktree_path, sessions.worktree_path),
        worktree_branch = COALESCE(excluded.worktree_branch, sessions.worktree_branch),
        updated_at = excluded.updated_at
    `);

    stmt.run({
      $id: targetId,
      $externalId: session.externalId,
      $agent: session.agent,
      $title: session.title,
      $cwd: session.cwd,
      $branch: session.branch ?? null,
      $model: session.model ?? null,
      $status: session.status,
      $readOnly: session.readOnly ? 1 : 0,
      $lastMessagePreview: session.lastMessagePreview ?? null,
      $changedFilesCount: session.changedFilesCount,
      $repoRoot: session.repoRoot ?? null,
      $worktreePath: session.worktreePath ?? null,
      $worktreeBranch: session.worktreeBranch ?? null,
      $createdAt: session.createdAt,
      $updatedAt: session.updatedAt,
    });

    return this.getSession(targetId)!;
  }

  clearSessionWorktree(id: string, clearBranch = false): SessionSummary | null {
    this.db
      .prepare(
        clearBranch
          ? "UPDATE sessions SET worktree_path = NULL, worktree_branch = NULL WHERE id = ?"
          : "UPDATE sessions SET worktree_path = NULL WHERE id = ?"
      )
      .run(id);
    return this.getSession(id);
  }

  updateSessionFields(
    id: string,
    patch: Partial<{
      externalId: string;
      title: string;
      branch: string;
      model: string;
      status: SessionStatus;
      lastMessagePreview: string;
      changedFilesCount: number;
      repoRoot: string;
      worktreePath: string;
      worktreeBranch: string;
    }>
  ): SessionSummary | null {
    const existing = this.getSession(id);
    if (!existing) return null;

    return this.upsertSession({
      ...existing,
      externalId: patch.externalId ?? existing.externalId,
      title: patch.title ?? existing.title,
      branch: patch.branch ?? existing.branch,
      model: patch.model ?? existing.model,
      status: patch.status ?? existing.status,
      lastMessagePreview: patch.lastMessagePreview ?? existing.lastMessagePreview,
      changedFilesCount: patch.changedFilesCount ?? existing.changedFilesCount,
      repoRoot: patch.repoRoot ?? existing.repoRoot,
      worktreePath: patch.worktreePath ?? existing.worktreePath,
      worktreeBranch: patch.worktreeBranch ?? existing.worktreeBranch,
      updatedAt: new Date().toISOString(),
    });
  }

  getSession(id: string): SessionSummary | null {
    const row = this.db
      .query<SessionRow, [string]>("SELECT * FROM sessions WHERE id = ?")
      .get(id);
    if (!row) return null;
    return this.mapSession(row);
  }

  findSessionByExternalId(agent: AgentKind, externalId: string): SessionSummary | null {
    const row = this.db
      .query<SessionRow, [string, string]>(
        "SELECT * FROM sessions WHERE agent = ? AND external_id = ?"
      )
      .get(agent, externalId);
    if (!row) return null;
    return this.mapSession(row);
  }

  listSessions(): SessionSummary[] {
    const rows = this.db
      .query<SessionRow, []>("SELECT * FROM sessions ORDER BY updated_at DESC")
      .all();
    return rows.map((row) => this.mapSession(row));
  }

  appendEvent(
    sessionId: string,
    type: HubEventType,
    payload: Record<string, unknown>,
    timestamp = new Date().toISOString()
  ): HubEvent {
    const stmt = this.db.prepare(`
      INSERT INTO events (session_id, type, timestamp, payload_json)
      VALUES (?, ?, ?, ?)
    `);
    const result = stmt.run(sessionId, type, timestamp, JSON.stringify(payload));
    const seq = Number(result.lastInsertRowid);

    this.db
      .prepare("UPDATE sessions SET updated_at = ?, last_event_seq = ? WHERE id = ?")
      .run(timestamp, seq, sessionId);

    return { seq, sessionId, type, timestamp, payload };
  }

  markSessionRead(sessionId: string, seq?: number): SessionSummary | null {
    const existing = this.getSession(sessionId);
    if (!existing) return null;
    const targetSeq = Math.max(
      existing.lastReadSeq ?? 0,
      seq ?? existing.lastEventSeq ?? 0
    );
    this.db
      .prepare("UPDATE sessions SET last_read_seq = MAX(last_read_seq, ?) WHERE id = ?")
      .run(targetSeq, sessionId);
    return this.getSession(sessionId);
  }

  getEvents(sessionId: string, afterSeq = 0, limit = 500): HubEvent[] {
    const rows = this.db
      .query<EventRow, [string, number, number]>(
        `SELECT seq, session_id, type, timestamp, payload_json
         FROM events
         WHERE session_id = ? AND seq > ?
         ORDER BY seq ASC
         LIMIT ?`
      )
      .all(sessionId, afterSeq, limit);

    return rows.map((row) => ({
      seq: row.seq,
      sessionId: row.session_id,
      type: row.type,
      timestamp: row.timestamp,
      payload: JSON.parse(row.payload_json) as Record<string, unknown>,
    }));
  }

  clearEvents(sessionId: string): void {
    this.db.prepare("DELETE FROM events WHERE session_id = ?").run(sessionId);
  }

  createApproval(approval: ApprovalRequest): ApprovalRequest {
    this.db
      .prepare(`
        INSERT OR REPLACE INTO approvals (
          id, session_id, tool_name, title, summary, input_json, status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        approval.id,
        approval.sessionId,
        approval.toolName,
        approval.title,
        approval.summary,
        JSON.stringify(approval.input),
        approval.status,
        approval.createdAt
      );
    return approval;
  }

  resolveApproval(
    approvalId: string,
    status: "allowed" | "denied"
  ): ApprovalRequest | null {
    this.db
      .prepare("UPDATE approvals SET status = ? WHERE id = ?")
      .run(status, approvalId);
    return this.getApproval(approvalId);
  }

  getApproval(approvalId: string): ApprovalRequest | null {
    const row = this.db
      .query<ApprovalRow, [string]>("SELECT * FROM approvals WHERE id = ?")
      .get(approvalId);
    if (!row) return null;
    return this.mapApproval(row);
  }

  listPendingApprovals(sessionId?: string): ApprovalRequest[] {
    const rows = sessionId
      ? this.db
          .query<ApprovalRow, [string]>(
            "SELECT * FROM approvals WHERE session_id = ? AND status = 'pending' ORDER BY created_at ASC"
          )
          .all(sessionId)
      : this.db
          .query<ApprovalRow, []>(
            "SELECT * FROM approvals WHERE status = 'pending' ORDER BY created_at ASC"
          )
          .all();
    return rows.map((row) => this.mapApproval(row));
  }

  close(): void {
    this.db.close();
  }

  private mapSession(row: SessionRow): SessionSummary {
    const pendingCountRow = this.db
      .query<{ count: number }, [string]>(
        "SELECT COUNT(*) as count FROM approvals WHERE session_id = ? AND status = 'pending'"
      )
      .get(row.id);

    return {
      id: row.id,
      externalId: row.external_id,
      agent: row.agent,
      title: row.title,
      cwd: row.cwd,
      branch: row.branch ?? undefined,
      model: row.model ?? undefined,
      status: row.status,
      readOnly: row.read_only === 1,
      lastMessagePreview: row.last_message_preview ?? undefined,
      pendingApprovalCount: pendingCountRow?.count ?? 0,
      changedFilesCount: row.changed_files_count,
      repoRoot: row.repo_root ?? undefined,
      worktreePath: row.worktree_path ?? undefined,
      worktreeBranch: row.worktree_branch ?? undefined,
      lastEventSeq: row.last_event_seq ?? 0,
      lastReadSeq: row.last_read_seq ?? 0,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  private mapApproval(row: ApprovalRow): ApprovalRequest {
    return {
      id: row.id,
      sessionId: row.session_id,
      toolName: row.tool_name,
      title: row.title,
      summary: row.summary,
      input: JSON.parse(row.input_json) as Record<string, unknown>,
      status: row.status,
      createdAt: row.created_at,
    };
  }
}
