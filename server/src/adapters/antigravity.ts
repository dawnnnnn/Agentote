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
import { AcpClient } from "./acp";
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

export interface ParsedAgyCliEvent {
  conversationId?: string;
  events: Array<{ type: HubEventType; payload: Record<string, unknown> }>;
  done?: boolean;
  isError?: boolean;
  errorMessage?: string;
  responsePreview?: string;
}

/**
 * Pure parser for `agy --output-format stream-json` NDJSON output lines.
 */
export function parseAgyCliStreamLine(line: string): ParsedAgyCliEvent | null {
  const trimmed = line.trim();
  if (!trimmed || !trimmed.startsWith("{")) return null;

  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    return null;
  }

  const evType = String(obj.event || "");
  const conversationId =
    typeof obj.conversation_id === "string" && obj.conversation_id
      ? obj.conversation_id
      : undefined;
  const events: Array<{ type: HubEventType; payload: Record<string, unknown> }> = [];

  if (evType === "init") {
    return { conversationId, events };
  }

  if (evType === "step_update" && obj.step_update && typeof obj.step_update === "object") {
    const su = obj.step_update as Record<string, unknown>;
    const stepType = String(su.step_type || "");
    const convId =
      typeof su.conversation_id === "string" && su.conversation_id
        ? su.conversation_id
        : conversationId;

    if (stepType === "agent_response" && typeof su.text_delta === "string" && su.text_delta.length > 0) {
      events.push({ type: "message.delta", payload: { text: su.text_delta } });
    } else if (
      (stepType === "thinking" || stepType === "thought") &&
      typeof su.text_delta === "string" &&
      su.text_delta.length > 0
    ) {
      events.push({ type: "thinking.delta", payload: { text: su.text_delta } });
    } else if (stepType === "tool_call" || stepType === "tool_use") {
      const toolUseId = String(su.tool_call_id || su.id || `agy_cli_tool_${su.step_index ?? 0}`);
      const name = String(su.tool_name || su.name || "tool");
      const status = String(su.state || "").toUpperCase() === "DONE" ? "done" : "running";
      events.push({
        type: "tool.call",
        payload: {
          toolUseId,
          name,
          input: (su.args as Record<string, unknown>) ?? {},
          status,
          ...(typeof su.output === "string" ? { output: su.output } : {}),
        },
      });
    }
    return { conversationId: convId, events };
  }

  if (evType === "result" && obj.result && typeof obj.result === "object") {
    const res = obj.result as Record<string, unknown>;
    const convId =
      typeof res.conversation_id === "string" && res.conversation_id
        ? res.conversation_id
        : conversationId;
    const status = String(res.status || "").toUpperCase();
    const isError = status === "ERROR" || Boolean(res.error);
    const errorMessage = typeof res.error === "string" ? res.error : undefined;
    const response = typeof res.response === "string" ? res.response.trimEnd() : "";

    if (isError) {
      events.push({
        type: "error",
        payload: { message: errorMessage || "agy CLI turn failed" },
      });
    } else if (response) {
      events.push({
        type: "message.done",
        payload: { text: response },
      });
    }

    return {
      conversationId: convId,
      events,
      done: true,
      isError,
      errorMessage,
      responsePreview: response ? response.slice(0, 140) : undefined,
    };
  }

  return null;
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
  private readonly cliProcs = new Map<string, Subprocess<"ignore", "pipe", "pipe">>();
  private readonly cliConvIds = new Map<string, string>();
  private readonly cliManagedConvIds = new Set<string>();
  private readonly acpToHubSession = new Map<string, string>();
  private readonly loadedAcpSessions = new Set<string>();
  private readonly acpTextBuffers = new Map<string, string>();
  private readonly acpApprovals = new Map<string, number | string>();
  private acpClient: AcpClient | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private sdkAvailable = false;
  private cliAvailable = false;

  constructor(
    private readonly config: HubConfig,
    private readonly callbacks: AdapterCallbacks
  ) {}

  private workerScriptPath(): string {
    return resolve(dirname(import.meta.path), "../../scripts/agy_sdk_worker.py");
  }

  private get canResumeNatively(): boolean {
    return this.cliAvailable || (this.sdkAvailable && Boolean(this.config.geminiApiKey));
  }

  private ensureAcpClient(): AcpClient {
    if (!this.acpClient) {
      this.acpClient = new AcpClient([this.config.agyBin, "acp"], {
        onUpdate: (acpSessionId, parsed) => {
          const hubSessionId = this.acpToHubSession.get(acpSessionId);
          if (!hubSessionId) return;
          if (parsed.title) {
            this.callbacks.updateSession(hubSessionId, { title: parsed.title });
          }
          for (const ev of parsed.events) {
            if (ev.type === "message.delta" && typeof ev.payload.text === "string") {
              this.acpTextBuffers.set(
                hubSessionId,
                (this.acpTextBuffers.get(hubSessionId) || "") + ev.payload.text
              );
            }
            this.callbacks.emitEvent(hubSessionId, ev.type, ev.payload);
          }
        },
        onPermissionRequest: (req) => {
          const hubSessionId = this.acpToHubSession.get(req.sessionId);
          if (!hubSessionId) return;
          const approvalId = `acp_apr_${randomUUID().slice(0, 12)}`;
          this.acpApprovals.set(approvalId, req.rpcId);
          this.callbacks.emitApproval(hubSessionId, {
            id: approvalId,
            sessionId: hubSessionId,
            toolName: req.title,
            title: req.title,
            summary: req.summary,
            input: req.input,
            status: "pending",
            createdAt: new Date().toISOString(),
          });
        },
      });
    }
    return this.acpClient;
  }

  private async isCliInstalled(): Promise<{ ok: boolean; version?: string }> {
    try {
      const proc = Bun.spawn([this.config.agyBin, "--version"], {
        stdout: "pipe",
        stderr: "pipe",
      });
      const out = (await new Response(proc.stdout).text()).trim();
      const code = await proc.exited;
      return { ok: code === 0, version: out || undefined };
    } catch {
      return { ok: false };
    }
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
    const [cli, sdk] = await Promise.all([this.isCliInstalled(), this.isSdkInstalled()]);
    this.cliAvailable = cli.ok;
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
    for (const [, proc] of this.cliProcs) {
      try {
        proc.kill("SIGTERM");
      } catch {
        // ignore
      }
    }
    this.cliProcs.clear();
    this.acpClient?.stop();
    this.acpClient = null;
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
    const [cli, sdk] = await Promise.all([this.isCliInstalled(), this.isSdkInstalled()]);
    const hasLs = Boolean(
      this.config.antigravityLsAddress && this.config.antigravityCsrfToken
    );

    const modes: string[] = [];
    if (cli.ok) modes.push("agy-acp (persistent)");
    if (sdk.ok) modes.push("python-sdk (interactive)");
    if (hasBrainDir) modes.push("desktop-transcript-sync");
    if (hasLs) modes.push("conversation-service");

    return {
      kind: "antigravity",
      available: cli.ok || sdk.ok || hasBrainDir || hasLs,
      mode: modes.join(" + ") || "unavailable",
      version: this.acpClient?.version || cli.version || (sdk.version ? `sdk ${sdk.version}` : undefined),
      detail: cli.ok
        ? `agy ACP ready (${this.config.agyBin} acp)`
        : sdk.ok
          ? `Python SDK ready (${this.config.agyPythonBin})`
          : hasBrainDir
            ? `Watching ${this.config.antigravityBrainDir}`
            : "Antigravity not configured",
    };
  }

  async createSession(input: CreateSessionInput): Promise<SessionSummary> {
    const cli = await this.isCliInstalled();
    if (cli.ok) {
      this.cliAvailable = true;
      const now = new Date().toISOString();
      const branch = await getGitBranch(input.cwd);
      const title =
        input.title?.trim() ||
        (input.prompt ? input.prompt.slice(0, 48) : "Antigravity Session");

      try {
        const acp = this.ensureAcpClient();
        const acpSessionId = await acp.newSession(input.cwd, input.model);
        const id = `agy_acp_${acpSessionId}`;
        this.acpToHubSession.set(acpSessionId, id);
        this.loadedAcpSessions.add(acpSessionId);

        const session = this.callbacks.upsertSession({
          id,
          externalId: acpSessionId,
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

        if (input.prompt?.trim()) {
          await this.sendMessage(session, input.prompt.trim());
        }
        return session;
      } catch (err) {
        console.warn(`⚠️ agy acp unavailable, falling back to stream-json CLI: ${String(err)}`);
      }

      const id = `agy_cli_${randomUUID()}`;
      const session = this.callbacks.upsertSession({
        id,
        externalId: id,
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

      if (input.prompt?.trim()) {
        await this.sendMessage(session, input.prompt.trim());
      }
      return session;
    }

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
    if (session.id.startsWith("agy_acp_")) {
      await this.runAcpTurn(session, text);
      return;
    }
    if (session.id.startsWith("agy_cli_") || this.cliAvailable) {
      await this.runAgyCliTurn(session, text);
      return;
    }

    if (session.readOnly) {
      throw new Error(
        "Desktop Antigravity mirror sessions are read-only. Use Take Over or start a new Antigravity session."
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

  private async runAcpTurn(session: SessionSummary, text: string): Promise<void> {
    const acp = this.ensureAcpClient();
    const acpSessionId = session.externalId;
    this.acpToHubSession.set(acpSessionId, session.id);
    this.acpTextBuffers.set(session.id, "");

    this.callbacks.emitEvent(session.id, "message.user", { text });
    this.callbacks.updateSession(session.id, {
      status: "running",
      lastMessagePreview: text.slice(0, 120),
    });
    this.callbacks.emitEvent(session.id, "session.status", { status: "running" });

    void (async () => {
      try {
        if (!this.loadedAcpSessions.has(acpSessionId)) {
          await acp.resumeSession(acpSessionId, session.cwd);
          this.loadedAcpSessions.add(acpSessionId);
        }
        await acp.prompt(acpSessionId, text);
        const fullText = (this.acpTextBuffers.get(session.id) || "").trimEnd();
        this.acpTextBuffers.delete(session.id);
        if (fullText) {
          this.callbacks.emitEvent(session.id, "message.done", { text: fullText });
          this.callbacks.updateSession(session.id, {
            status: "idle",
            lastMessagePreview: fullText.slice(0, 140),
          });
        } else {
          this.callbacks.updateSession(session.id, { status: "idle" });
        }
        this.callbacks.emitEvent(session.id, "session.status", { status: "idle" });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.callbacks.emitEvent(session.id, "error", { message: msg });
        this.callbacks.updateSession(session.id, { status: "error" });
        this.callbacks.emitEvent(session.id, "session.status", { status: "error" });
      }
    })();
  }

  private async runAgyCliTurn(session: SessionSummary, text: string): Promise<void> {
    const existingProc = this.cliProcs.get(session.id);
    if (existingProc && existingProc.exitCode === null) {
      try {
        existingProc.kill("SIGTERM");
      } catch {
        // ignore
      }
    }

    this.callbacks.emitEvent(session.id, "message.user", { text });
    this.callbacks.updateSession(session.id, {
      status: "running",
      lastMessagePreview: text.slice(0, 120),
    });
    this.callbacks.emitEvent(session.id, "session.status", { status: "running" });

    const convId = this.cliConvIds.get(session.id) || session.externalId;
    if (convId && !convId.startsWith("agy_cli_")) {
      this.cliManagedConvIds.add(convId);
    }
    const args: string[] = ["--output-format", "stream-json", "--dangerously-skip-permissions"];
    if (convId && !convId.startsWith("agy_cli_")) {
      args.push("--resume", convId);
    }
    if (session.model) {
      args.push("--model", session.model);
    }
    args.push("-p", text);

    const proc = Bun.spawn([this.config.agyBin, ...args], {
      cwd: session.cwd,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
    this.cliProcs.set(session.id, proc);

    void this.pumpCliStdout(session.id, proc);
    void this.pumpCliStderr(session.id, proc);
  }

  private async pumpCliStdout(
    sessionId: string,
    proc: Subprocess<"ignore", "pipe", "pipe">
  ): Promise<void> {
    const reader = proc.stdout.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let sawResult = false;

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let idx: number;
        while ((idx = buffer.indexOf("\n")) !== -1) {
          const line = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 1);
          const parsed = parseAgyCliStreamLine(line);
          if (!parsed) continue;

          if (parsed.conversationId) {
            this.cliConvIds.set(sessionId, parsed.conversationId);
            this.callbacks.updateSession(sessionId, { externalId: parsed.conversationId });
          }

          for (const ev of parsed.events) {
            this.callbacks.emitEvent(sessionId, ev.type, ev.payload);
          }

          if (parsed.done) {
            sawResult = true;
            const nextStatus = parsed.isError ? "error" : "idle";
            this.callbacks.updateSession(sessionId, {
              status: nextStatus,
              ...(parsed.responsePreview ? { lastMessagePreview: parsed.responsePreview } : {}),
            });
            this.callbacks.emitEvent(sessionId, "session.status", { status: nextStatus });
          }
        }
      }
    } catch {
      // ignore stream close
    } finally {
      const code = await proc.exited;
      if (this.cliProcs.get(sessionId) === proc) {
        this.cliProcs.delete(sessionId);
      }
      if (!sawResult) {
        const nextStatus = code === 0 ? "idle" : "error";
        this.callbacks.updateSession(sessionId, { status: nextStatus });
        this.callbacks.emitEvent(sessionId, "session.status", { status: nextStatus });
      }
    }
  }

  private async pumpCliStderr(
    sessionId: string,
    proc: Subprocess<"ignore", "pipe", "pipe">
  ): Promise<void> {
    const reader = proc.stderr.getReader();
    const decoder = new TextDecoder();
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        const msg = decoder.decode(value, { stream: true }).trim();
        if (msg && /error:|failed/i.test(msg)) {
          this.callbacks.emitEvent(sessionId, "error", { message: msg });
        }
      }
    } catch {
      // ignore
    }
  }

  async respondApproval(
    _session: SessionSummary,
    approval: ApprovalRequest,
    decision: ApprovalDecision
  ): Promise<void> {
    const rpcId = this.acpApprovals.get(approval.id);
    if (rpcId !== undefined && this.acpClient) {
      this.acpApprovals.delete(approval.id);
      await this.acpClient.respondPermission(rpcId, decision);
      return;
    }
    throw new Error("No pending ACP approval for this session.");
  }

  async cancel(session: SessionSummary): Promise<void> {
    if (session.id.startsWith("agy_acp_") && this.acpClient) {
      await this.acpClient.cancel(session.externalId);
      this.callbacks.updateSession(session.id, { status: "idle" });
      this.callbacks.emitEvent(session.id, "session.status", { status: "idle" });
      return;
    }
    const cliProc = this.cliProcs.get(session.id);
    if (cliProc && cliProc.exitCode === null) {
      try {
        cliProc.kill("SIGTERM");
      } catch {
        // ignore
      }
      this.cliProcs.delete(session.id);
      this.callbacks.updateSession(session.id, { status: "idle" });
      this.callbacks.emitEvent(session.id, "session.status", { status: "idle" });
      return;
    }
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

    const limit = Math.max(
      25,
      Number(process.env.ANTIGRAVITY_SYNC_LIMIT || 300) || 300
    );
    for (const item of candidates.slice(0, limit)) {
      this.syncSingleTranscript(item.convId, item.transcriptPath, item.mtimeMs);
    }
  }

  private projectRootCache = new Map<string, string | null>();

  private findNearestProjectRoot(filePath: string): string | null {
    let dir = filePath;
    for (let depth = 0; depth < 8; depth++) {
      const parent = dirname(dir);
      if (parent === dir) break;
      dir = parent;
      if (dir === "/Users" || dir === "/home" || dir === "/") break;
      if (this.projectRootCache.has(dir)) {
        const cached = this.projectRootCache.get(dir);
        if (cached) return cached;
        continue;
      }
      const isRoot =
        existsSync(join(dir, ".git")) ||
        existsSync(join(dir, "package.json")) ||
        existsSync(join(dir, "Cargo.toml")) ||
        existsSync(join(dir, "pyproject.toml")) ||
        existsSync(join(dir, "go.mod"));
      this.projectRootCache.set(dir, isRoot ? dir : null);
      if (isRoot) return dir;
    }
    return null;
  }

  private inferConversationCwd(rawTranscript: string): string {
    const roots = [...this.config.workspaceRoots].sort((a, b) => b.length - a.length);
    for (const root of roots) {
      if (
        rawTranscript.includes(`${root}/`) ||
        rawTranscript.includes(`${root}"`) ||
        rawTranscript.includes(`${root}\\`)
      ) {
        return root;
      }
    }

    const pathRegex = /\/(?:Users|home)\/[^\s"'`\\<>|;,)]+/g;
    let match: RegExpExecArray | null;
    let checked = 0;
    while ((match = pathRegex.exec(rawTranscript)) !== null && checked < 30) {
      const candidate = match[0].replace(/[.,:]+$/, "");
      if (
        candidate.includes("/.gemini/") ||
        candidate.includes("/Library/") ||
        candidate.startsWith("/tmp/")
      ) {
        continue;
      }
      checked++;
      const found = this.findNearestProjectRoot(candidate);
      if (found) return found;
    }

    return this.config.workspaceRoots[0] || process.cwd();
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
    if (this.cliManagedConvIds.has(convId)) {
      this.cursors.set(convId, { lineCount: lines.length, mtimeMs });
      return;
    }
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
        cwd: this.inferConversationCwd(raw),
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
