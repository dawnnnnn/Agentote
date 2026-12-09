import { existsSync, readdirSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import type { HubConfig } from "./config";
import type {
  AdapterHealth,
  AgentKind,
  ApprovalDecision,
  ApprovalRequest,
  ArtifactItem,
  CreateSessionInput,
  HubEvent,
  HubEventType,
  SessionSummary,
  WorkspaceDiff,
} from "./protocol/types";
import { HubStore } from "./store/db";
import type { AdapterCallbacks, AgentAdapter } from "./adapters/base";
import { ClaudeCodeAdapter } from "./adapters/claude";
import { CodexAdapter } from "./adapters/codex";
import { AntigravityAdapter } from "./adapters/antigravity";
import {
  createWorktree,
  getGitRepoRoot,
  getWorkspaceDiff,
  listGitBranches,
  listWorktrees,
  removeWorktree,
  type WorktreeInfo,
} from "./services/git";
import { browseWorkspace, runQuickCommand, type FileBrowserResult, type QuickExecResult } from "./services/files";
import { Notifier } from "./services/notifier";

export type EventListener = (event: HubEvent) => void;
export type SessionListListener = (session: SessionSummary) => void;

export class AgentHub {
  readonly store: HubStore;
  private readonly adapters = new Map<AgentKind, AgentAdapter>();
  private readonly notifier: Notifier;
  private readonly eventListeners = new Set<EventListener>();
  private readonly sessionListeners = new Set<SessionListListener>();
  private readonly deltaBuffers = new Map<
    string,
    {
      type: "message.delta" | "thinking.delta";
      text: string;
      timestamp: string;
      timer: ReturnType<typeof setTimeout>;
    }
  >();

  constructor(private readonly config: HubConfig) {
    this.store = new HubStore(config.dbPath);
    this.notifier = new Notifier(config.barkUrl);

    const callbacks: AdapterCallbacks = {
      upsertSession: (session) => {
        const saved = this.store.upsertSession(session);
        this.broadcastSession(saved);
        return saved;
      },
      updateSession: (sessionId, patch) => {
        const updated = this.store.updateSessionFields(sessionId, patch);
        if (updated) {
          this.broadcastSession(updated);
          if (patch.status === "completed") {
            void this.notifier.notify({
              title: `${updated.title} · Done`,
              body: updated.lastMessagePreview || "Agent finished its turn.",
              level: "active",
            });
          } else if (patch.status === "error") {
            void this.notifier.notify({
              title: `${updated.title} · Error`,
              body: "Agent encountered an error and needs attention.",
              level: "timeSensitive",
            });
          }
        }
        return updated;
      },
      emitEvent: (sessionId, type, payload, timestamp) => {
        if (
          (type === "message.delta" || (type === "thinking.delta" && !payload.complete)) &&
          typeof payload.text === "string"
        ) {
          this.enqueueDelta(sessionId, type, payload.text, timestamp);
          return;
        }
        this.flushDelta(sessionId);
        this.recordAndBroadcastEvent(sessionId, type, payload, timestamp);
      },
      registerApproval: (approval) => {
        this.store.createApproval(approval);
        const session = this.store.getSession(approval.sessionId);
        if (session) this.broadcastSession(session);
        void this.notifier.notify({
          title: `Approval needed · ${approval.toolName}`,
          body: approval.summary,
          level: "timeSensitive",
        });
      },
      resolveApproval: (approvalId, status) => {
        const resolved = this.store.resolveApproval(approvalId, status);
        if (resolved) {
          const session = this.store.getSession(resolved.sessionId);
          if (session) this.broadcastSession(session);
        }
      },
      hasEvents: (sessionId) => this.store.getEvents(sessionId, 0, 1).length > 0,
    };

    this.registerAdapter(new ClaudeCodeAdapter(config, callbacks));
    this.registerAdapter(new CodexAdapter(config, callbacks));
    this.registerAdapter(new AntigravityAdapter(config, callbacks));
  }

  registerAdapter(adapter: AgentAdapter): void {
    this.adapters.set(adapter.kind, adapter);
  }

  async start(): Promise<void> {
    for (const adapter of this.adapters.values()) {
      if (adapter.start) {
        await adapter.start();
      }
    }
  }

  async stop(): Promise<void> {
    for (const sessionId of Array.from(this.deltaBuffers.keys())) {
      this.flushDelta(sessionId);
    }
    for (const adapter of this.adapters.values()) {
      if (adapter.stop) {
        await adapter.stop();
      }
    }
    this.store.close();
  }

  onEvent(listener: EventListener): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  onSessionUpdate(listener: SessionListListener): () => void {
    this.sessionListeners.add(listener);
    return () => this.sessionListeners.delete(listener);
  }

  async getHealth(): Promise<{
    ok: boolean;
    serverVersion: string;
    deviceName: string;
    adapters: AdapterHealth[];
  }> {
    const healths = await Promise.all(
      Array.from(this.adapters.values()).map((a) => a.health())
    );
    return {
      ok: true,
      serverVersion: "0.2.0",
      deviceName: hostname().replace(/\.local$/, ""),
      adapters: healths,
    };
  }

  listSessions(): SessionSummary[] {
    return this.store.listSessions();
  }

  getSessionDetail(sessionId: string): {
    session: SessionSummary;
    pendingApprovals: ApprovalRequest[];
  } | null {
    const session = this.store.getSession(sessionId);
    if (!session) return null;
    return {
      session,
      pendingApprovals: this.store.listPendingApprovals(sessionId),
    };
  }

  getEvents(sessionId: string, afterSeq = 0): HubEvent[] {
    return this.store.getEvents(sessionId, afterSeq);
  }

  markSessionRead(sessionId: string, seq?: number): SessionSummary | null {
    const updated = this.store.markSessionRead(sessionId, seq);
    if (updated) {
      this.broadcastSession(updated);
    }
    return updated;
  }

  async createSession(input: CreateSessionInput): Promise<SessionSummary> {
    const adapter = this.adapters.get(input.agent);
    if (!adapter) {
      throw new Error(`Unsupported agent kind: ${input.agent}`);
    }

    if (input.worktree) {
      const wt = await createWorktree(
        input.cwd,
        input.title || input.prompt,
        input.baseBranch
      );
      const session = await adapter.createSession({
        ...input,
        cwd: wt.worktreePath,
        worktree: false,
      });
      const updated = this.store.updateSessionFields(session.id, {
        repoRoot: wt.repoRoot,
        worktreePath: wt.worktreePath,
        worktreeBranch: wt.branch,
        branch: wt.branch,
      });
      if (updated) {
        this.broadcastSession(updated);
        return updated;
      }
      return session;
    }

    const repoRoot = await getGitRepoRoot(input.cwd);
    const session = await adapter.createSession(input);
    if (repoRoot && !session.repoRoot) {
      const updated = this.store.updateSessionFields(session.id, { repoRoot });
      if (updated) {
        this.broadcastSession(updated);
        return updated;
      }
    }
    return session;
  }

  async cleanupWorktree(sessionId: string, deleteBranch = false): Promise<SessionSummary> {
    const session = this.store.getSession(sessionId);
    if (!session) throw new Error(`Session not found: ${sessionId}`);
    if (!session.worktreePath) {
      throw new Error("Session does not have an active worktree");
    }
    const repoRoot = session.repoRoot || session.cwd;
    await removeWorktree(
      repoRoot,
      session.worktreePath,
      session.worktreeBranch,
      deleteBranch
    );
    const updated = this.store.clearSessionWorktree(sessionId, deleteBranch);
    if (updated) {
      this.broadcastSession(updated);
      return updated;
    }
    return session;
  }

  async getBranches(cwd: string): Promise<string[]> {
    return listGitBranches(cwd);
  }

  async getWorktrees(cwd: string): Promise<WorktreeInfo[]> {
    return listWorktrees(cwd);
  }

  async sendMessage(sessionId: string, text: string): Promise<void> {
    const session = this.store.getSession(sessionId);
    if (!session) throw new Error(`Session not found: ${sessionId}`);
    const adapter = this.adapters.get(session.agent);
    if (!adapter) throw new Error(`No adapter for agent: ${session.agent}`);
    await adapter.sendMessage(session, text);
  }

  async respondApproval(
    sessionId: string,
    approvalId: string,
    decision: ApprovalDecision,
    reason?: string
  ): Promise<void> {
    const session = this.store.getSession(sessionId);
    if (!session) throw new Error(`Session not found: ${sessionId}`);
    const approval = this.store.getApproval(approvalId);
    if (!approval) throw new Error(`Approval not found: ${approvalId}`);
    const adapter = this.adapters.get(session.agent);
    if (!adapter) throw new Error(`No adapter for agent: ${session.agent}`);
    await adapter.respondApproval(session, approval, decision, reason);
  }

  async cancelSession(sessionId: string): Promise<void> {
    const session = this.store.getSession(sessionId);
    if (!session) throw new Error(`Session not found: ${sessionId}`);
    const adapter = this.adapters.get(session.agent);
    if (!adapter) return;
    await adapter.cancel(session);
  }

  async getDiff(sessionId: string): Promise<WorkspaceDiff> {
    const session = this.store.getSession(sessionId);
    if (!session) throw new Error(`Session not found: ${sessionId}`);
    const diff = await getWorkspaceDiff(session.cwd);
    this.store.updateSessionFields(sessionId, {
      branch: diff.branch,
      changedFilesCount: diff.files.length,
    });
    return diff;
  }

  async getArtifacts(sessionId: string): Promise<ArtifactItem[]> {
    const session = this.store.getSession(sessionId);
    if (!session) throw new Error(`Session not found: ${sessionId}`);
    const adapter = this.adapters.get(session.agent);
    if (!adapter?.getArtifacts) return [];
    return adapter.getArtifacts(session);
  }

  browseFiles(sessionId: string, relPath = ""): FileBrowserResult {
    const session = this.store.getSession(sessionId);
    if (!session) throw new Error(`Session not found: ${sessionId}`);
    return browseWorkspace(session.cwd, relPath);
  }

  async execCommand(sessionId: string, command: string): Promise<QuickExecResult> {
    const session = this.store.getSession(sessionId);
    if (!session) throw new Error(`Session not found: ${sessionId}`);
    return runQuickCommand(session.cwd, command);
  }

  listWorkspaces(): Array<{ name: string; path: string }> {
    const seen = new Set<string>();
    const results: Array<{ name: string; path: string }> = [];
    const projectMarkers = [
      ".git",
      "package.json",
      "Cargo.toml",
      "pyproject.toml",
      "go.mod",
    ];

    const isProjectDir = (dir: string): boolean => {
      for (const marker of projectMarkers) {
        if (existsSync(join(dir, marker))) return true;
      }
      return false;
    };

    for (const root of this.config.workspaceRoots) {
      if (!existsSync(root)) continue;
      if (isProjectDir(root) && !seen.has(root)) {
        seen.add(root);
        results.push({ name: root.split("/").pop() || root, path: root });
      }
      try {
        const entries = readdirSync(root, { withFileTypes: true });
        for (const entry of entries) {
          if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
          const full = join(root, entry.name);
          if (seen.has(full) || !isProjectDir(full)) continue;
          seen.add(full);
          results.push({ name: entry.name, path: full });
        }
      } catch {
        // ignore unreadable dir
      }
    }

    return results.slice(0, 40);
  }

  private enqueueDelta(
    sessionId: string,
    type: "message.delta" | "thinking.delta",
    text: string,
    timestamp?: string
  ): void {
    const existing = this.deltaBuffers.get(sessionId);
    if (existing && existing.type === type) {
      existing.text += text;
      if (timestamp) existing.timestamp = timestamp;
      return;
    }
    if (existing) {
      this.flushDelta(sessionId);
    }
    const timer = setTimeout(() => {
      this.flushDelta(sessionId);
    }, 35);
    if (typeof timer.unref === "function") {
      timer.unref();
    }
    this.deltaBuffers.set(sessionId, {
      type,
      text,
      timestamp: timestamp || new Date().toISOString(),
      timer,
    });
  }

  private flushDelta(sessionId: string): void {
    const buf = this.deltaBuffers.get(sessionId);
    if (!buf) return;
    clearTimeout(buf.timer);
    this.deltaBuffers.delete(sessionId);
    this.recordAndBroadcastEvent(
      sessionId,
      buf.type,
      { text: buf.text },
      buf.timestamp
    );
  }

  private recordAndBroadcastEvent(
    sessionId: string,
    type: HubEventType,
    payload: Record<string, unknown>,
    timestamp?: string
  ): HubEvent {
    const ev = this.store.appendEvent(sessionId, type, payload, timestamp);
    for (const listener of this.eventListeners) {
      listener(ev);
    }
    return ev;
  }

  private broadcastSession(session: SessionSummary): void {
    for (const listener of this.sessionListeners) {
      listener(session);
    }
  }
}
