import { randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Subprocess } from "bun";
import type { HubConfig } from "../config";
import type {
  AdapterHealth,
  ApprovalDecision,
  ApprovalRequest,
  CreateSessionInput,
  HubEventType,
  SessionSummary,
} from "../protocol/types";
import { getGitBranch, getWorkspaceDiff } from "../services/git";
import type { AdapterCallbacks, AgentAdapter } from "./base";

export interface ParsedCodexMessage {
  kind: "notification" | "server_request" | "response" | "ignore";
  threadId?: string;
  eventType?: HubEventType;
  payload?: Record<string, unknown>;
  requestId?: string | number;
  method?: string;
  result?: unknown;
  error?: { message?: string };
}

function isInjectedCodexPrompt(text: string): boolean {
  return (
    text.startsWith("<environment_context>") ||
    text.startsWith("<permissions") ||
    text.startsWith("<INSTRUCTIONS") ||
    text.startsWith("<app-context>") ||
    text.startsWith("<collaboration_mode>") ||
    text.startsWith("<tools>") ||
    text.startsWith("<external_") ||
    text.startsWith("# AGENTS.md instructions")
  );
}

/**
 * Pure parser for `codex app-server` JSON-RPC 2.0 NDJSON frames.
 */
export function parseCodexFrame(line: string): ParsedCodexMessage {
  const trimmed = line.trim();
  if (!trimmed) return { kind: "ignore" };

  let msg: Record<string, unknown>;
  try {
    msg = JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    return { kind: "ignore" };
  }

  // JSON-RPC response to one of our ClientRequests
  if ("id" in msg && !("method" in msg)) {
    return {
      kind: "response",
      requestId: msg.id as string | number,
      result: msg.result,
      error: msg.error as { message?: string } | undefined,
    };
  }

  const method = String(msg.method || "");
  const params = (msg.params ?? {}) as Record<string, unknown>;
  const threadId =
    typeof params.threadId === "string"
      ? params.threadId
      : typeof (params.thread as Record<string, unknown> | undefined)?.id === "string"
        ? String((params.thread as Record<string, unknown>).id)
        : undefined;

  // Server-initiated request (needs JSON-RPC response from client)
  if ("id" in msg && "method" in msg) {
    if (
      method === "item/commandExecution/requestApproval" ||
      method === "item/fileChange/requestApproval"
    ) {
      const isCmd = method === "item/commandExecution/requestApproval";
      const command = typeof params.command === "string" ? params.command : undefined;
      const reason = typeof params.reason === "string" ? params.reason : undefined;
      const summary = command || reason || JSON.stringify(params).slice(0, 240);

      return {
        kind: "server_request",
        requestId: msg.id as string | number,
        method,
        threadId,
        eventType: "approval.request",
        payload: {
          toolName: isCmd ? "CodexCommand" : "CodexFileChange",
          title: isCmd ? "Run Codex command" : "Apply file changes",
          summary,
          input: params,
        },
      };
    }
    return {
      kind: "server_request",
      requestId: msg.id as string | number,
      method,
      threadId,
      payload: params,
    };
  }

  // Server notifications
  switch (method) {
    case "item/agentMessage/delta":
      return {
        kind: "notification",
        threadId,
        eventType: "message.delta",
        payload: { text: String(params.delta ?? "") },
      };

    case "item/reasoning/summaryTextDelta":
    case "item/reasoning/textDelta":
      return {
        kind: "notification",
        threadId,
        eventType: "thinking.delta",
        payload: { text: String(params.delta ?? "") },
      };

    case "item/started":
    case "item/completed": {
      const item = (params.item ?? {}) as Record<string, unknown>;
      const itemType = String(item.type || "");
      const done = method === "item/completed";

      if (itemType === "agentMessage" && done && typeof item.text === "string") {
        return {
          kind: "notification",
          threadId,
          eventType: "message.done",
          payload: { text: item.text },
        };
      }
      if (itemType === "commandExecution" || itemType === "fileChange" || itemType === "mcpToolCall") {
        return {
          kind: "notification",
          threadId,
          eventType: "tool.call",
          payload: {
            toolUseId: String(item.id || randomUUID()),
            name: itemType === "commandExecution" ? "Bash" : itemType,
            input: item,
            output: typeof item.aggregatedOutput === "string" ? item.aggregatedOutput.slice(0, 4000) : undefined,
            status: done ? (item.status === "failed" ? "error" : "done") : "running",
          },
        };
      }
      return { kind: "ignore" };
    }

    case "turn/started":
      return {
        kind: "notification",
        threadId,
        eventType: "session.status",
        payload: { status: "running", turnId: (params.turn as Record<string, unknown> | undefined)?.id },
      };

    case "turn/completed": {
      const turn = (params.turn ?? {}) as Record<string, unknown>;
      const isError = turn.status === "failed";
      return {
        kind: "notification",
        threadId,
        eventType: "session.status",
        payload: { status: isError ? "error" : "completed", turnId: turn.id },
      };
    }

    case "error":
      return {
        kind: "notification",
        threadId,
        eventType: "error",
        payload: { message: String(params.message ?? JSON.stringify(params)) },
      };

    default:
      return { kind: "ignore" };
  }
}

interface PendingRpc {
  resolve: (result: unknown) => void;
  reject: (err: Error) => void;
}

export class CodexAdapter implements AgentAdapter {
  readonly kind = "codex" as const;

  private proc: Subprocess<"pipe", "pipe", "pipe"> | null = null;
  private initialized = false;
  private nextRpcId = 1;
  private readonly pendingRpc = new Map<number | string, PendingRpc>();
  private readonly threadToSession = new Map<string, string>();
  private readonly loadedThreads = new Set<string>();
  private readonly activeTurnByThread = new Map<string, string>();
  private readonly pendingApprovals = new Map<string, { rpcId: string | number; threadId: string }>();
  private readonly syncedFiles = new Map<string, number>();
  private readonly syncedThreadUpdatedAt = new Map<string, number>();
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private appServerSyncInFlight = false;
  private startingServer: Promise<void> | null = null;
  private stopped = false;

  constructor(
    private readonly config: HubConfig,
    private readonly callbacks: AdapterCallbacks
  ) {}

  async start(): Promise<void> {
    this.stopped = false;
    this.syncLocalSessions();
    void this.syncAppServerThreads();
    this.pollTimer = setInterval(() => {
      this.syncLocalSessions();
      void this.syncAppServerThreads();
    }, 10000);
  }

  private async syncAppServerThreads(): Promise<void> {
    if (this.stopped || this.appServerSyncInFlight) return;
    this.appServerSyncInFlight = true;
    try {
      await this.ensureServer();
      let cursor: string | null = null;
      const seenCursors = new Set<string>();
      const threadsToHydrate: Array<{ id: string; updatedAtIso: string }> = [];

      for (let page = 0; page < 5; page += 1) {
        if (this.stopped) return;
        const res = (await this.rpc("thread/list", {
          limit: 100,
          sortKey: "recency_at",
          sortDirection: "desc",
          archived: false,
          modelProviders: [],
          ...(cursor ? { cursor } : {}),
        })) as {
          data?: Array<Record<string, unknown>>;
          nextCursor?: string | null;
        };

        const rows = Array.isArray(res?.data) ? res.data : [];
        for (const t of rows) {
          const threadId = typeof t.id === "string" ? t.id : "";
          const cwd = typeof t.cwd === "string" ? t.cwd : "";
          if (!threadId || !cwd || cwd.startsWith("/private/var/")) continue;
          if (t.ephemeral === true || t.parentThreadId) continue;

          const sessionId = `codex_${threadId}`;
          this.threadToSession.set(threadId, sessionId);
          if (this.activeTurnByThread.has(threadId)) continue;

          const createdSec = typeof t.createdAt === "number" ? t.createdAt : Math.floor(Date.now() / 1000);
          const updatedSec = typeof t.updatedAt === "number" ? t.updatedAt : createdSec;
          const createdAt = new Date(createdSec * 1000).toISOString();
          const updatedAt = new Date(updatedSec * 1000).toISOString();
          const preview = typeof t.preview === "string" ? t.preview.trim() : "";
          const name = typeof t.name === "string" ? t.name.trim() : "";
          const title = name || (preview ? preview.split("\n")[0].slice(0, 56) : `Codex ${threadId.slice(0, 8)}`);
          const gitInfo = (t.gitInfo && typeof t.gitInfo === "object" ? t.gitInfo : undefined) as
            | { branch?: string | null }
            | undefined;

          this.callbacks.upsertSession({
            id: sessionId,
            externalId: threadId,
            agent: "codex",
            title,
            cwd,
            branch: typeof gitInfo?.branch === "string" ? gitInfo.branch : undefined,
            model: typeof t.model === "string" ? t.model : undefined,
            status: "idle",
            readOnly: false,
            lastMessagePreview: preview ? preview.slice(0, 140) : undefined,
            changedFilesCount: 0,
            createdAt,
            updatedAt,
          });

          const prevUpdated = this.syncedThreadUpdatedAt.get(threadId);
          if (prevUpdated !== updatedSec && !this.callbacks.hasEvents?.(sessionId)) {
            this.syncedThreadUpdatedAt.set(threadId, updatedSec);
            threadsToHydrate.push({ id: threadId, updatedAtIso: updatedAt });
          }
        }

        const nextCursor = typeof res?.nextCursor === "string" && res.nextCursor ? res.nextCursor : null;
        if (!nextCursor || seenCursors.has(nextCursor)) break;
        seenCursors.add(nextCursor);
        cursor = nextCursor;
      }

      for (const item of threadsToHydrate) {
        if (this.stopped) return;
        await this.hydrateThreadTurns(item.id, item.updatedAtIso);
      }
    } catch {
      // app-server may be unavailable in test environments; JSONL fallback remains active
    } finally {
      this.appServerSyncInFlight = false;
    }
  }

  private async hydrateThreadTurns(threadId: string, fallbackIso: string): Promise<void> {
    const sessionId = `codex_${threadId}`;
    if (this.callbacks.hasEvents?.(sessionId)) return;

    try {
      const res = (await this.rpc("thread/read", {
        threadId,
        includeTurns: true,
      })) as { thread?: { turns?: Array<Record<string, unknown>> } };

      const turns = Array.isArray(res?.thread?.turns) ? res.thread.turns : [];
      for (const turn of turns) {
        const turnTs =
          typeof turn.startedAt === "number"
            ? new Date(turn.startedAt * 1000).toISOString()
            : fallbackIso;
        const items = Array.isArray(turn.items) ? turn.items : [];

        for (const item of items) {
          if (!item || typeof item !== "object") continue;
          const rec = item as Record<string, unknown>;
          const itemType = String(rec.type || "");

          if (itemType === "userMessage") {
            const content = Array.isArray(rec.content) ? rec.content : [];
            const text = content
              .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === "object"))
              .map((c) => (c.type === "text" && typeof c.text === "string" ? c.text : ""))
              .join("\n")
              .trim();
            if (text && !isInjectedCodexPrompt(text)) {
              this.callbacks.emitEvent(sessionId, "message.user", { text }, turnTs);
            }
          } else if (itemType === "agentMessage" || itemType === "plan") {
            const text = typeof rec.text === "string" ? rec.text.trim() : "";
            if (text) {
              this.callbacks.emitEvent(sessionId, "message.done", { text }, turnTs);
            }
          } else if (itemType === "reasoning") {
            const summary = Array.isArray(rec.summary)
              ? rec.summary.filter((s): s is string => typeof s === "string").join("\n")
              : "";
            const content = Array.isArray(rec.content)
              ? rec.content.filter((s): s is string => typeof s === "string").join("\n")
              : "";
            const text = (summary || content).trim();
            if (text) {
              this.callbacks.emitEvent(sessionId, "thinking.delta", { text }, turnTs);
            }
          } else if (itemType === "commandExecution") {
            this.callbacks.emitEvent(
              sessionId,
              "tool.call",
              {
                toolUseId: String(rec.id || randomUUID()),
                name: "Bash",
                input: { command: rec.command, cwd: rec.cwd },
                output: typeof rec.aggregatedOutput === "string" ? rec.aggregatedOutput.slice(0, 4000) : undefined,
                status: rec.status === "failed" ? "error" : "done",
              },
              turnTs
            );
          } else if (itemType === "fileChange") {
            this.callbacks.emitEvent(
              sessionId,
              "tool.call",
              {
                toolUseId: String(rec.id || randomUUID()),
                name: "fileChange",
                input: { changes: rec.changes },
                status: rec.status === "failed" ? "error" : "done",
              },
              turnTs
            );
          } else if (itemType === "mcpToolCall") {
            const server = typeof rec.server === "string" ? rec.server : "mcp";
            const tool = typeof rec.tool === "string" ? rec.tool : "tool";
            this.callbacks.emitEvent(
              sessionId,
              "tool.call",
              {
                toolUseId: String(rec.id || randomUUID()),
                name: `${server}/${tool}`,
                input: rec.arguments,
                output: rec.result ? JSON.stringify(rec.result).slice(0, 4000) : undefined,
                status: rec.status === "failed" ? "error" : "done",
              },
              turnTs
            );
          } else if (itemType === "dynamicToolCall") {
            this.callbacks.emitEvent(
              sessionId,
              "tool.call",
              {
                toolUseId: String(rec.id || randomUUID()),
                name: String(rec.tool || "tool"),
                input: rec.arguments,
                status: rec.status === "failed" ? "error" : "done",
              },
              turnTs
            );
          }
        }
      }
    } catch {
      // ignore read errors for individual threads
    }
  }

  private syncLocalSessions(): void {
    const root = this.config.codexSessionsDir;
    if (!existsSync(root)) return;

    const files: Array<{ path: string; mtimeMs: number }> = [];
    const walk = (dir: string, depth: number) => {
      if (depth > 4) return;
      try {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
          const full = join(dir, entry.name);
          if (entry.isDirectory()) {
            walk(full, depth + 1);
          } else if (entry.isFile() && entry.name.endsWith(".jsonl")) {
            try {
              const st = statSync(full);
              if (st.size > 0) files.push({ path: full, mtimeMs: st.mtimeMs });
            } catch {
              // ignore
            }
          }
        }
      } catch {
        // ignore
      }
    };
    walk(root, 0);
    files.sort((a, b) => b.mtimeMs - a.mtimeMs);

    for (const file of files.slice(0, 100)) {
      if (this.syncedFiles.get(file.path) === file.mtimeMs) continue;
      this.syncedFiles.set(file.path, file.mtimeMs);
      this.importCodexJsonl(file.path, file.mtimeMs);
    }
  }

  private importCodexJsonl(filePath: string, mtimeMs: number): void {
    let raw: string;
    try {
      raw = readFileSync(filePath, "utf8");
    } catch {
      return;
    }

    let threadId = "";
    let cwd = "";
    let title = "";
    let preview = "";
    let firstTs = new Date(mtimeMs).toISOString();
    let lastTs = firstTs;
    const importedEvents: Array<{ type: "message.user" | "message.done"; payload: Record<string, unknown>; ts: string }> = [];

    for (const line of raw.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      let obj: Record<string, unknown>;
      try {
        obj = JSON.parse(trimmed) as Record<string, unknown>;
      } catch {
        continue;
      }

      const ts = typeof obj.timestamp === "string" ? obj.timestamp : lastTs;
      lastTs = ts;
      const type = String(obj.type || "");
      const payload = (obj.payload ?? {}) as Record<string, unknown>;

      if (type === "session_meta") {
        if (typeof payload.id === "string") threadId = payload.id;
        if (typeof payload.cwd === "string") cwd = payload.cwd;
        if (typeof payload.timestamp === "string") firstTs = payload.timestamp;
      } else if (type === "response_item" && payload.type === "message") {
        const role = String(payload.role || "");
        const content = Array.isArray(payload.content) ? payload.content : [];
        const text = content
          .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === "object"))
          .map((c) => (typeof c.text === "string" ? c.text : ""))
          .join("\n")
          .trim();

        if (!text) continue;
        if (role === "user") {
          if (!isInjectedCodexPrompt(text)) {
            if (!title) title = text.split("\n")[0].slice(0, 56);
            preview = text.slice(0, 120);
            importedEvents.push({ type: "message.user", payload: { text }, ts });
          }
        } else if (role === "assistant") {
          preview = text.slice(0, 140);
          importedEvents.push({ type: "message.done", payload: { text }, ts });
        }
      } else if (type === "event_msg") {
        const evType = String(payload.type || "");
        const message = typeof payload.message === "string" ? payload.message.trim() : "";
        if (evType === "user_message" && message) {
          if (!title) title = message.split("\n")[0].slice(0, 56);
          preview = message.slice(0, 120);
          importedEvents.push({ type: "message.user", payload: { text: message }, ts });
        } else if (evType === "agent_message" && message) {
          preview = message.slice(0, 140);
          importedEvents.push({ type: "message.done", payload: { text: message }, ts });
        }
      }
    }

    if (!threadId || !cwd || cwd.startsWith("/private/var/") || importedEvents.length === 0) {
      return;
    }

    const sessionId = `codex_${threadId}`;
    this.threadToSession.set(threadId, sessionId);
    if (this.activeTurnByThread.has(threadId)) return;

    this.callbacks.upsertSession({
      id: sessionId,
      externalId: threadId,
      agent: "codex",
      title: title || `Codex ${threadId.slice(0, 8)}`,
      cwd,
      status: "idle",
      readOnly: false,
      lastMessagePreview: preview,
      changedFilesCount: 0,
      createdAt: firstTs,
      updatedAt: lastTs,
    });

    if (this.callbacks.hasEvents?.(sessionId)) return;
    for (const ev of importedEvents) {
      this.callbacks.emitEvent(sessionId, ev.type, ev.payload, ev.ts);
    }
  }

  async health(): Promise<AdapterHealth> {
    try {
      const proc = Bun.spawn([this.config.codexBin, "--version"], {
        stdout: "pipe",
        stderr: "pipe",
      });
      const stdout = (await new Response(proc.stdout).text()).trim();
      const code = await proc.exited;
      return {
        kind: "codex",
        available: code === 0,
        mode: "app-server JSON-RPC",
        version: stdout.split("\n").pop()?.trim(),
      };
    } catch (err) {
      return {
        kind: "codex",
        available: false,
        mode: "app-server JSON-RPC",
        detail: String(err),
      };
    }
  }

  async createSession(input: CreateSessionInput): Promise<SessionSummary> {
    await this.ensureServer();

    const startRes = (await this.rpc("thread/start", {
      cwd: input.cwd,
      model: input.model || undefined,
      approvalPolicy: input.permissionMode === "acceptEdits" ? "never" : "on-request",
    })) as { thread?: { id: string; model?: string } };

    const threadId = startRes?.thread?.id || randomUUID();
    const sessionId = `codex_${threadId}`;
    this.threadToSession.set(threadId, sessionId);
    this.loadedThreads.add(threadId);

    const now = new Date().toISOString();
    const branch = await getGitBranch(input.cwd);
    const title =
      input.title?.trim() ||
      (input.prompt ? input.prompt.slice(0, 48) : "Codex Session");

    const session = this.callbacks.upsertSession({
      id: sessionId,
      externalId: threadId,
      agent: "codex",
      title,
      cwd: input.cwd,
      branch,
      model: input.model || startRes?.thread?.model,
      status: input.prompt ? "running" : "idle",
      readOnly: false,
      lastMessagePreview: input.prompt?.slice(0, 120),
      changedFilesCount: 0,
      createdAt: now,
      updatedAt: now,
    });

    if (input.prompt?.trim()) {
      await this.sendMessage(session, input.prompt.trim());
    }

    return session;
  }

  async sendMessage(session: SessionSummary, text: string): Promise<void> {
    await this.ensureServer();
    this.threadToSession.set(session.externalId, session.id);

    if (!this.loadedThreads.has(session.externalId)) {
      await this.rpc("thread/resume", { threadId: session.externalId });
      this.loadedThreads.add(session.externalId);
    }

    this.callbacks.emitEvent(session.id, "message.user", { text });
    this.callbacks.updateSession(session.id, {
      status: "running",
      lastMessagePreview: text.slice(0, 120),
    });
    this.callbacks.emitEvent(session.id, "session.status", { status: "running" });

    await this.rpc("turn/start", {
      threadId: session.externalId,
      input: [{ type: "text", text }],
    });
  }

  async respondApproval(
    session: SessionSummary,
    approval: ApprovalRequest,
    decision: ApprovalDecision
  ): Promise<void> {
    const mapped =
      decision === "allow"
        ? "accept"
        : decision === "always"
          ? "acceptForSession"
          : "decline";

    const pending = this.pendingApprovals.get(approval.id);
    this.pendingApprovals.delete(approval.id);

    this.callbacks.resolveApproval(approval.id, decision === "deny" ? "denied" : "allowed");
    this.callbacks.emitEvent(session.id, "approval.resolved", {
      approvalId: approval.id,
      decision,
    });

    if (pending && this.proc) {
      const responseFrame = JSON.stringify({
        jsonrpc: "2.0",
        id: pending.rpcId,
        result: { decision: mapped },
      });
      this.proc.stdin.write(`${responseFrame}\n`);
      await this.proc.stdin.flush();
    }

    this.callbacks.updateSession(session.id, { status: "running" });
    this.callbacks.emitEvent(session.id, "session.status", { status: "running" });
  }

  async cancel(session: SessionSummary): Promise<void> {
    const turnId = this.activeTurnByThread.get(session.externalId);
    if (!turnId) return;
    try {
      await this.rpc("turn/interrupt", {
        threadId: session.externalId,
        turnId,
      });
    } catch {
      // ignore if turn already finished
    }
    this.callbacks.updateSession(session.id, { status: "idle" });
    this.callbacks.emitEvent(session.id, "session.status", { status: "idle" });
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    for (const [, pending] of this.pendingRpc) {
      pending.reject(new Error("Codex adapter stopped"));
    }
    this.pendingRpc.clear();
    if (this.proc) {
      try {
        this.proc.kill("SIGTERM");
      } catch {
        // ignore
      }
      this.proc = null;
      this.initialized = false;
    }
  }

  private async ensureServer(): Promise<void> {
    if (this.proc && this.proc.exitCode === null && this.initialized) return;
    if (this.startingServer) return this.startingServer;

    this.startingServer = (async () => {
      const proc = Bun.spawn([this.config.codexBin, "app-server", "--listen", "stdio://"], {
        stdin: "pipe",
        stdout: "pipe",
        stderr: "pipe",
      });
      this.proc = proc;
      void this.pumpStdout(proc);

      await this.rpc("initialize", {
        clientInfo: { name: "codex-backend", title: "Agentote Hub", version: "0.1.0" },
        capabilities: { experimentalApi: true },
      });
      this.proc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "initialized" })}\n`);
      void this.proc.stdin.flush();
      this.initialized = true;
    })();

    try {
      await this.startingServer;
    } finally {
      this.startingServer = null;
    }
  }

  private rpc(method: string, params: Record<string, unknown>): Promise<unknown> {
    if (!this.proc) {
      return Promise.reject(new Error("Codex app-server is not running"));
    }
    const id = this.nextRpcId++;
    const frame = JSON.stringify({ jsonrpc: "2.0", id, method, params });

    return new Promise((resolve, reject) => {
      this.pendingRpc.set(id, { resolve, reject });
      this.proc!.stdin.write(`${frame}\n`);
      void this.proc!.stdin.flush();
    });
  }

  private async pumpStdout(proc: Subprocess<"pipe", "pipe", "pipe">): Promise<void> {
    const reader = proc.stdout.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let nlIdx = buffer.indexOf("\n");
        while (nlIdx !== -1) {
          const line = buffer.slice(0, nlIdx);
          buffer = buffer.slice(nlIdx + 1);
          this.handleLine(line);
          nlIdx = buffer.indexOf("\n");
        }
      }
    } catch {
      // ignore stream close
    }
  }

  private handleLine(line: string): void {
    const parsed = parseCodexFrame(line);

    if (parsed.kind === "response" && parsed.requestId !== undefined) {
      const pending = this.pendingRpc.get(parsed.requestId);
      if (pending) {
        this.pendingRpc.delete(parsed.requestId);
        if (parsed.error) {
          pending.reject(new Error(parsed.error.message || "Codex RPC error"));
        } else {
          pending.resolve(parsed.result);
        }
      }
      return;
    }

    if (!parsed.threadId) return;
    const sessionId = this.threadToSession.get(parsed.threadId) ?? `codex_${parsed.threadId}`;

    if (parsed.kind === "server_request" && parsed.eventType === "approval.request" && parsed.requestId !== undefined) {
      const approvalId = `codex_apr_${parsed.requestId}`;
      this.pendingApprovals.set(approvalId, {
        rpcId: parsed.requestId,
        threadId: parsed.threadId,
      });

      const approval: ApprovalRequest = {
        id: approvalId,
        sessionId,
        toolName: String(parsed.payload?.toolName || "Codex"),
        title: String(parsed.payload?.title || "Approval required"),
        summary: String(parsed.payload?.summary || ""),
        input: (parsed.payload?.input as Record<string, unknown>) ?? {},
        status: "pending",
        createdAt: new Date().toISOString(),
      };
      this.callbacks.registerApproval(approval);
      this.callbacks.updateSession(sessionId, { status: "waiting_approval" });
      this.callbacks.emitEvent(sessionId, "session.status", { status: "waiting_approval" });
      this.callbacks.emitEvent(sessionId, "approval.request", { approval });
      return;
    }

    if (parsed.kind === "notification" && parsed.eventType && parsed.payload) {
      if (parsed.eventType === "session.status") {
        const status = parsed.payload.status as SessionSummary["status"];
        if (typeof parsed.payload.turnId === "string") {
          this.activeTurnByThread.set(parsed.threadId, parsed.payload.turnId);
        }
        const updated = this.callbacks.updateSession(sessionId, { status });
        if (status === "completed" && updated) {
          void getWorkspaceDiff(updated.cwd).then((diff) => {
            this.callbacks.updateSession(sessionId, { changedFilesCount: diff.files.length });
          });
        }
      } else if (parsed.eventType === "message.done" && typeof parsed.payload.text === "string") {
        this.callbacks.updateSession(sessionId, {
          lastMessagePreview: parsed.payload.text.slice(0, 140),
        });
      }
      this.callbacks.emitEvent(sessionId, parsed.eventType, parsed.payload);
    }
  }
}
