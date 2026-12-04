import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import type { Subprocess } from "bun";
import type { HubConfig } from "../config";
import type {
  AdapterHealth,
  ApprovalDecision,
  ApprovalRequest,
  ArtifactItem,
  CreateSessionInput,
  HubEventType,
  SessionSummary,
} from "../protocol/types";
import { getGitBranch, getWorkspaceDiff } from "../services/git";
import type { AdapterCallbacks, AgentAdapter } from "./base";

export interface ParsedAntigravityEvent {
  type: HubEventType;
  timestamp: string;
  payload: Record<string, unknown>;
  model?: string;
  preview?: string;
  titleCandidate?: string;
}

function extractUserRequest(content: string): string {
  const match = content.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/);
  return (match ? match[1] : content).trim();
}

/**
 * Pure parser for Antigravity `~/.gemini/antigravity/brain/<id>/.system_generated/logs/transcript.jsonl`
 */
export function parseAntigravityTranscriptLine(line: string): ParsedAntigravityEvent[] {
  const trimmed = line.trim();
  if (!trimmed) return [];

  let entry: Record<string, unknown>;
  try {
    entry = JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    return [];
  }

  const timestamp =
    typeof entry.created_at === "string"
      ? entry.created_at
      : new Date().toISOString();
  const type = String(entry.type || "");
  const source = String(entry.source || "");
  const out: ParsedAntigravityEvent[] = [];

  if (type === "USER_INPUT" && source === "USER_EXPLICIT") {
    const raw = typeof entry.content === "string" ? entry.content : "";
    const text = extractUserRequest(raw);
    if (text) {
      out.push({
        type: "message.user",
        timestamp,
        payload: { text, stepIndex: entry.step_index },
        preview: text.slice(0, 120),
        titleCandidate: text.split("\n")[0].slice(0, 56),
      });
    }
    return out;
  }

  if (type === "PLANNER_RESPONSE" && source === "MODEL") {
    const model = typeof entry.model === "string" ? entry.model : undefined;
    if (typeof entry.thinking === "string" && entry.thinking.trim()) {
      out.push({
        type: "thinking.delta",
        timestamp,
        model,
        payload: {
          text: entry.thinking.trim(),
          complete: true,
          stepIndex: entry.step_index,
        },
      });
    }

    if (Array.isArray(entry.tool_calls)) {
      for (let i = 0; i < entry.tool_calls.length; i++) {
        const tc = entry.tool_calls[i] as Record<string, unknown>;
        out.push({
          type: "tool.call",
          timestamp,
          model,
          payload: {
            toolUseId: `agy_${entry.step_index}_${i}`,
            name: String(tc.name || "tool"),
            input: (tc.args as Record<string, unknown>) ?? {},
            status: "done",
          },
        });
      }
    }

    if (typeof entry.content === "string" && entry.content.trim()) {
      const text = entry.content.trim();
      out.push({
        type: "message.done",
        timestamp,
        model,
        preview: text.slice(0, 140),
        payload: {
          text,
          model,
          inputTokens: entry.input_tokens,
          outputTokens: entry.output_tokens,
          stepIndex: entry.step_index,
        },
      });
    }
    return out;
  }

  return out;
}

interface SyncCursor {
  lineCount: number;
  mtimeMs: number;
}

interface SdkWorkerState {
  proc: Subprocess<"pipe", "pipe", "pipe">;
  cwd: string;
}

export class AntigravityAdapter implements AgentAdapter {
  readonly kind = "antigravity" as const;
  private readonly cursors = new Map<string, SyncCursor>();
  private readonly sdkWorkers = new Map<string, SdkWorkerState>();
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private sdkAvailable = false;

  constructor(
    private readonly config: HubConfig,
    private readonly callbacks: AdapterCallbacks
  ) {}

  private workerScriptPath(): string {
    return resolve(dirname(import.meta.path), "../../scripts/agy_sdk_worker.py");
  }

  private get canResumeNatively(): boolean {
    return this.sdkAvailable && Boolean(this.config.geminiApiKey);
  }

  private async isSdkInstalled(): Promise<{ ok: boolean; version?: string }> {
    try {
      const proc = Bun.spawn(
        [
          this.config.agyPythonBin,
          "-c",
          "import importlib.metadata; print(importlib.metadata.version('google-antigravity'))",
        ],
        { stdout: "pipe", stderr: "pipe" }
      );
      const out = (await new Response(proc.stdout).text()).trim();
      const code = await proc.exited;
      return { ok: code === 0, version: out || undefined };
    } catch {
      return { ok: false };
    }
  }

  async start(): Promise<void> {
    const sdk = await this.isSdkInstalled();
    this.sdkAvailable = sdk.ok;
    await this.syncBrainDirectory();
    this.pollTimer = setInterval(() => {
      void this.syncBrainDirectory();
    }, 2000);
  }

  async stop(): Promise<void> {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    for (const [, state] of this.sdkWorkers) {
      try {
        state.proc.kill("SIGTERM");
      } catch {
        // ignore
      }
    }
    this.sdkWorkers.clear();
  }

  async health(): Promise<AdapterHealth> {
    const hasBrainDir = existsSync(this.config.antigravityBrainDir);
    const sdk = await this.isSdkInstalled();
    const hasLs = Boolean(
      this.config.antigravityLsAddress && this.config.antigravityCsrfToken
    );

    const modes: string[] = [];
    if (sdk.ok) modes.push("python-sdk (interactive)");
    if (hasBrainDir) modes.push("desktop-transcript-sync");
    if (hasLs) modes.push("conversation-service");

    return {
      kind: "antigravity",
      available: sdk.ok || hasBrainDir || hasLs,
      mode: modes.join(" + ") || "unavailable",
      version: sdk.version ? `sdk ${sdk.version}` : undefined,
      detail: sdk.ok
        ? `Python SDK ready (${this.config.agyPythonBin})`
        : hasBrainDir
          ? `Watching ${this.config.antigravityBrainDir}`
          : "Antigravity not configured",
    };
  }

  async createSession(input: CreateSessionInput): Promise<SessionSummary> {
    const sdk = await this.isSdkInstalled();
    if (sdk.ok) {
      const now = new Date().toISOString();
      const externalId = randomUUID();
      const id = `agy_sdk_${externalId}`;
      const branch = await getGitBranch(input.cwd);
      const title =
        input.title?.trim() ||
        (input.prompt ? input.prompt.slice(0, 48) : "Antigravity SDK Session");

      const session = this.callbacks.upsertSession({
        id,
        externalId,
        agent: "antigravity",
        title,
        cwd: input.cwd,
        branch,
        model: input.model,
        status: input.prompt ? "running" : "idle",
        readOnly: false,
        lastMessagePreview: input.prompt?.slice(0, 120),
        changedFilesCount: 0,
        createdAt: now,
        updatedAt: now,
      });

      this.ensureSdkWorker(session);
      if (input.prompt?.trim()) {
        await this.sendMessage(session, input.prompt.trim());
      }
      return session;
    }

    if (!this.config.antigravityLsAddress || !this.config.antigravityCsrfToken) {
      throw new Error(
        "Creating new interactive Antigravity sessions requires `google-antigravity` Python SDK (or ANTIGRAVITY_LS_ADDRESS + ANTIGRAVITY_CSRF_TOKEN)."
      );
    }

    const res = await fetch(
      `http://${this.config.antigravityLsAddress}/product.v1.ConversationService/CreateConversation`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Connect-Protocol-Version": "1",
          "x-antigravity-csrf-token": this.config.antigravityCsrfToken,
        },
        body: JSON.stringify({
          title: input.title,
          model: input.model || "flash",
          tags: ["agentote"],
          prompt: input.prompt ? [{ text: input.prompt }] : undefined,
        }),
      }
    );

    if (!res.ok) {
      throw new Error(`ConversationService.CreateConversation failed: HTTP ${res.status}`);
    }

    const data = (await res.json()) as {
      conversation?: { id: string; annotations?: { title?: string } };
    };
    const convId = data.conversation?.id;
    if (!convId) {
      throw new Error("ConversationService did not return a conversation ID");
    }

    const now = new Date().toISOString();
    return this.callbacks.upsertSession({
      id: `agy_${convId}`,
      externalId: convId,
      agent: "antigravity",
      title: input.title || data.conversation?.annotations?.title || "Antigravity Session",
      cwd: input.cwd,
      model: input.model || "flash",
      status: input.prompt ? "running" : "idle",
      readOnly: true,
      lastMessagePreview: input.prompt?.slice(0, 120),
      changedFilesCount: 0,
      createdAt: now,
      updatedAt: now,
    });
  }

  async sendMessage(session: SessionSummary, text: string): Promise<void> {
    if (session.readOnly) {
      throw new Error(
        "Desktop Antigravity mirror sessions are read-only. Use Take Over or start a new Antigravity SDK session."
      );
    }

    const worker = this.ensureSdkWorker(session);
    this.callbacks.emitEvent(session.id, "message.user", { text });
    this.callbacks.updateSession(session.id, {
      status: "running",
      lastMessagePreview: text.slice(0, 120),
    });
    this.callbacks.emitEvent(session.id, "session.status", { status: "running" });

    worker.proc.stdin.write(`${JSON.stringify({ type: "chat", text })}\n`);
    await worker.proc.stdin.flush();
  }

  async respondApproval(
    _session: SessionSummary,
    _approval: ApprovalRequest,
    _decision: ApprovalDecision
  ): Promise<void> {
    throw new Error("Antigravity SDK sessions run autonomously without host approval prompts.");
  }

  async cancel(session: SessionSummary): Promise<void> {
    const worker = this.sdkWorkers.get(session.id);
    if (!worker) return;
    worker.proc.stdin.write(`${JSON.stringify({ type: "cancel" })}\n`);
    await worker.proc.stdin.flush();
    this.callbacks.updateSession(session.id, { status: "idle" });
    this.callbacks.emitEvent(session.id, "session.status", { status: "idle" });
  }

  private ensureSdkWorker(session: SessionSummary): SdkWorkerState {
    const existing = this.sdkWorkers.get(session.id);
    if (existing && existing.proc.exitCode === null) {
      return existing;
    }

    const proc = Bun.spawn([this.config.agyPythonBin, this.workerScriptPath()], {
      cwd: session.cwd,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
      env: {
        ...process.env,
        ...(this.config.geminiApiKey ? { GEMINI_API_KEY: this.config.geminiApiKey } : {}),
      },
    });

    const state: SdkWorkerState = { proc, cwd: session.cwd };
    this.sdkWorkers.set(session.id, state);

    const initFrame = JSON.stringify({
      type: "init",
      cwd: session.cwd,
      model: session.model,
      conversationId: session.externalId,
      appDataDir: dirname(this.config.antigravityBrainDir),
    });
    proc.stdin.write(`${initFrame}\n`);
    void proc.stdin.flush();

    void this.pumpWorkerStdout(session.id, state);
    void this.pumpWorkerStderr(session.id, state);

    proc.exited.then((code) => {
      if (this.sdkWorkers.get(session.id) === state) {
        this.sdkWorkers.delete(session.id);
      }
      if (code !== 0 && code !== null) {
        this.callbacks.updateSession(session.id, { status: "error" });
        this.callbacks.emitEvent(session.id, "error", {
          message: `Antigravity SDK worker exited with code ${code}`,
        });
      }
    });

    return state;
  }

  private async pumpWorkerStdout(sessionId: string, state: SdkWorkerState): Promise<void> {
    const reader = state.proc.stdout.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let nlIdx = buffer.indexOf("\n");
        while (nlIdx !== -1) {
          const line = buffer.slice(0, nlIdx).trim();
          buffer = buffer.slice(nlIdx + 1);
          if (line) this.handleWorkerLine(sessionId, state, line);
          nlIdx = buffer.indexOf("\n");
        }
      }
    } catch {
      // ignore close
    }
  }

  private async pumpWorkerStderr(sessionId: string, state: SdkWorkerState): Promise<void> {
    const reader = state.proc.stderr.getReader();
    const decoder = new TextDecoder();
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        const text = decoder.decode(value, { stream: true }).trim();
        if (text) {
          console.warn(`[AgySDK:${sessionId}] ${text}`);
        }
      }
    } catch {
      // ignore
    }
  }

  private handleWorkerLine(sessionId: string, state: SdkWorkerState, line: string): void {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(line) as Record<string, unknown>;
    } catch {
      return;
    }

    const evType = String(msg.type || "");
    if (evType === "ready") return;

    if (evType === "message.delta") {
      this.callbacks.emitEvent(sessionId, "message.delta", { text: msg.text });
    } else if (evType === "thinking.delta") {
      this.callbacks.emitEvent(sessionId, "thinking.delta", { text: msg.text });
    } else if (evType === "tool.call") {
      this.callbacks.emitEvent(sessionId, "tool.call", {
        toolUseId: msg.toolUseId,
        name: msg.name,
        input: msg.input ?? {},
        status: msg.status ?? "done",
      });
    } else if (evType === "message.done") {
      const text = String(msg.text || "");
      this.callbacks.updateSession(sessionId, {
        lastMessagePreview: text.slice(0, 140),
      });
      this.callbacks.emitEvent(sessionId, "message.done", { text });
    } else if (evType === "error") {
      this.callbacks.emitEvent(sessionId, "error", { message: String(msg.message || "SDK error") });
    } else if (evType === "result") {
      const isError = Boolean(msg.isError);
      const status = isError ? "error" : "completed";
      this.callbacks.updateSession(sessionId, { status });
      this.callbacks.emitEvent(sessionId, "session.status", { status });
      void getWorkspaceDiff(state.cwd).then((diff) => {
        this.callbacks.updateSession(sessionId, { changedFilesCount: diff.files.length });
      });
    }
  }

  async getArtifacts(session: SessionSummary): Promise<ArtifactItem[]> {
    const dir = join(this.config.antigravityBrainDir, session.externalId);
    if (!existsSync(dir)) return [];

    const entries = readdirSync(dir, { withFileTypes: true });
    const items: ArtifactItem[] = [];

    for (const entry of entries) {
      if (!entry.isFile()) continue;
      if (entry.name.startsWith(".")) continue;
      if (!entry.name.endsWith(".md") && !entry.name.endsWith(".txt")) continue;

      const fullPath = join(dir, entry.name);
      const st = statSync(fullPath);
      items.push({
        name: entry.name,
        path: fullPath,
        updatedAt: st.mtime.toISOString(),
        sizeBytes: st.size,
        content: st.size < 100_000 ? readFileSync(fullPath, "utf8") : undefined,
      });
    }

    return items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async syncBrainDirectory(): Promise<void> {
    if (!existsSync(this.config.antigravityBrainDir)) return;

    let dirs: string[];
    try {
      dirs = readdirSync(this.config.antigravityBrainDir, { withFileTypes: true })
        .filter((d) => d.isDirectory() && !d.name.startsWith("."))
        .map((d) => d.name);
    } catch {
      return;
    }

    // Sort by transcript mtime descending and sync most recent 25 conversations
    const candidates: Array<{ convId: string; transcriptPath: string; mtimeMs: number }> = [];
    for (const convId of dirs) {
      const transcriptPath = join(
        this.config.antigravityBrainDir,
        convId,
        ".system_generated",
        "logs",
        "transcript.jsonl"
      );
      if (!existsSync(transcriptPath)) continue;
      try {
        const st = statSync(transcriptPath);
        candidates.push({ convId, transcriptPath, mtimeMs: st.mtimeMs });
      } catch {
        // ignore unreadable
      }
    }

    candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);

    for (const item of candidates.slice(0, 25)) {
      this.syncSingleTranscript(item.convId, item.transcriptPath, item.mtimeMs);
    }
  }

  private syncSingleTranscript(
    convId: string,
    transcriptPath: string,
    mtimeMs: number
  ): void {
    const cursor = this.cursors.get(convId);
    if (cursor && cursor.mtimeMs === mtimeMs) return;

    let raw: string;
    try {
      raw = readFileSync(transcriptPath, "utf8");
    } catch {
      return;
    }

    const lines = raw.split("\n").filter((l) => l.trim().length > 0);
    const startIdx = cursor ? cursor.lineCount : 0;
    if (lines.length <= startIdx) {
      this.cursors.set(convId, { lineCount: lines.length, mtimeMs });
      return;
    }

    const sessionId = `agy_${convId}`;
    const isFreshSync = startIdx === 0;

    let title = `Antigravity ${convId.slice(0, 8)}`;
    let model: string | undefined;
    let preview: string | undefined;
    let firstTs = new Date(mtimeMs).toISOString();
    let lastTs = firstTs;

    const newEvents: ParsedAntigravityEvent[] = [];
    for (let i = startIdx; i < lines.length; i++) {
      const parsed = parseAntigravityTranscriptLine(lines[i]);
      for (const ev of parsed) {
        if (isFreshSync && newEvents.length === 0) {
          firstTs = ev.timestamp;
        }
        lastTs = ev.timestamp;
        if (ev.titleCandidate && title.startsWith("Antigravity ")) {
          title = ev.titleCandidate;
        }
        if (ev.model) model = ev.model;
        if (ev.preview) preview = ev.preview;
        newEvents.push(ev);
      }
    }

    const isRecentlyActive = Date.now() - mtimeMs < 15_000;
    const status = isRecentlyActive ? "running" : "idle";

    if (isFreshSync) {
      this.callbacks.upsertSession({
        id: sessionId,
        externalId: convId,
        agent: "antigravity",
        title,
        cwd: this.config.workspaceRoots[0] || process.cwd(),
        model,
        status,
        readOnly: !this.canResumeNatively,
        lastMessagePreview: preview,
        changedFilesCount: 0,
        createdAt: firstTs,
        updatedAt: lastTs,
      });
    } else {
      this.callbacks.updateSession(sessionId, {
        model,
        status,
        lastMessagePreview: preview,
      });
    }

    for (const ev of newEvents) {
      this.callbacks.emitEvent(sessionId, ev.type, ev.payload, ev.timestamp);
    }

    this.cursors.set(convId, { lineCount: lines.length, mtimeMs });
  }
}
