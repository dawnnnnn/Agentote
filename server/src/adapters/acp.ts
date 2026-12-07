import type { Subprocess } from "bun";
import type { ApprovalDecision, HubEventType } from "../protocol/types";

export interface ParsedAcpUpdate {
  events: Array<{ type: HubEventType; payload: Record<string, unknown> }>;
  title?: string;
}

/**
 * Pure parser for ACP `session/update` notification `params.update` objects.
 */
export function parseAcpUpdate(update: Record<string, unknown>): ParsedAcpUpdate {
  const kind = String(update.sessionUpdate || "");
  const events: Array<{ type: HubEventType; payload: Record<string, unknown> }> = [];
  let title: string | undefined;

  if (kind === "agent_message_chunk") {
    const content = update.content as Record<string, unknown> | undefined;
    const text = typeof content?.text === "string" ? content.text : "";
    if (text) {
      events.push({ type: "message.delta", payload: { text } });
    }
  } else if (kind === "agent_thought_chunk") {
    const content = update.content as Record<string, unknown> | undefined;
    const text = typeof content?.text === "string" ? content.text : "";
    if (text) {
      events.push({ type: "thinking.delta", payload: { text } });
    }
  } else if (kind === "tool_call" || kind === "tool_call_update") {
    const toolUseId = String(update.toolCallId || update.id || `acp_tool_${Date.now()}`);
    const name = String(update.title || update.name || update.kind || "Tool");
    const rawStatus = String(update.status || "").toLowerCase();
    const status =
      rawStatus === "completed" || rawStatus === "done"
        ? "done"
        : rawStatus === "failed" || rawStatus === "error"
          ? "error"
          : "running";
    events.push({
      type: "tool.call",
      payload: {
        toolUseId,
        name,
        input: (update.rawInput as Record<string, unknown>) ?? {},
        status,
        ...(typeof update.rawOutput === "string"
          ? { output: update.rawOutput }
          : update.rawOutput
            ? { output: JSON.stringify(update.rawOutput, null, 2) }
            : {}),
      },
    });
  } else if (kind === "session_info_update" && typeof update.title === "string") {
    title = update.title;
  }

  return { events, title };
}

export interface AcpPermissionRequest {
  rpcId: number | string;
  sessionId: string;
  title: string;
  summary: string;
  input: Record<string, unknown>;
  options: Array<{ optionId: string; name?: string; kind?: string }>;
}

export interface AcpClientCallbacks {
  onUpdate: (acpSessionId: string, parsed: ParsedAcpUpdate) => void;
  onPermissionRequest: (req: AcpPermissionRequest) => void;
}

/**
 * Persistent JSON-RPC 2.0 over stdio client for ACP-compatible agents (e.g. `agy acp`).
 */
export class AcpClient {
  private proc: Subprocess<"pipe", "pipe", "pipe"> | null = null;
  private nextId = 1;
  private initialized = false;
  private agentInfo: { name?: string; version?: string } = {};
  private pendingRpc = new Map<
    number,
    { resolve: (res: unknown) => void; reject: (err: Error) => void }
  >();
  private pendingPermissions = new Map<
    number | string,
    Array<{ optionId: string; name?: string; kind?: string }>
  >();

  constructor(
    private readonly command: string[],
    private readonly callbacks: AcpClientCallbacks
  ) {}

  get version(): string | undefined {
    return this.agentInfo.version;
  }

  get isRunning(): boolean {
    return this.proc !== null && this.proc.exitCode === null && this.initialized;
  }

  async ensureStarted(): Promise<void> {
    if (this.proc && this.proc.exitCode === null && this.initialized) {
      return;
    }

    this.stop();
    const [bin, ...args] = this.command;
    const proc = Bun.spawn([bin, ...args], {
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    });
    this.proc = proc;
    this.initialized = false;

    void this.pumpStdout(proc);
    void this.pumpStderr(proc);

    const initRes = (await this.rpc("initialize", {
      protocolVersion: 1,
      clientCapabilities: {},
      clientInfo: { name: "agentote", version: "0.3.0" },
    })) as { agentInfo?: { name?: string; version?: string } };

    this.agentInfo = initRes?.agentInfo || {};
    this.initialized = true;
  }

  async newSession(cwd: string, model?: string): Promise<string> {
    await this.ensureStarted();
    const res = (await this.rpc("session/new", {
      cwd,
      mcpServers: [],
      ...(model ? { modelId: model } : {}),
    })) as { sessionId?: string };
    if (!res?.sessionId) {
      throw new Error("ACP session/new did not return sessionId");
    }
    return res.sessionId;
  }

  async resumeSession(acpSessionId: string, cwd: string): Promise<void> {
    await this.ensureStarted();
    await this.rpc("session/resume", {
      sessionId: acpSessionId,
      cwd,
      mcpServers: [],
    });
  }

  async prompt(acpSessionId: string, text: string): Promise<{ stopReason?: string }> {
    await this.ensureStarted();
    const res = (await this.rpc("session/prompt", {
      sessionId: acpSessionId,
      prompt: [{ type: "text", text }],
    })) as { stopReason?: string };
    return res || {};
  }

  async cancel(acpSessionId: string): Promise<void> {
    if (!this.proc || this.proc.exitCode !== null) return;
    this.notify("session/cancel", { sessionId: acpSessionId });
  }

  async respondPermission(rpcId: number | string, decision: ApprovalDecision): Promise<void> {
    if (!this.proc || this.proc.exitCode !== null) return;
    const options = this.pendingPermissions.get(rpcId) || [];
    this.pendingPermissions.delete(rpcId);

    const picked =
      decision === "always"
        ? options.find((o) => /always/i.test(o.optionId) || /allow/i.test(o.kind || "")) ||
          options[0]
        : decision === "allow"
          ? options.find((o) => /allow|once|accept/i.test(o.optionId) || /allow/i.test(o.kind || "")) ||
            options[0]
          : options.find((o) => /reject|deny|cancel/i.test(o.optionId) || /reject/i.test(o.kind || "")) ||
            options[options.length - 1];

    const frame = JSON.stringify({
      jsonrpc: "2.0",
      id: rpcId,
      result: {
        outcome:
          decision === "deny"
            ? { outcome: "cancelled" }
            : { outcome: "selected", optionId: picked?.optionId || "allow_once" },
      },
    });
    this.proc.stdin.write(`${frame}\n`);
    await this.proc.stdin.flush();
  }

  stop(): void {
    this.initialized = false;
    for (const [, p] of this.pendingRpc) {
      p.reject(new Error("ACP server stopped"));
    }
    this.pendingRpc.clear();
    this.pendingPermissions.clear();
    if (this.proc) {
      try {
        this.proc.kill("SIGTERM");
      } catch {
        // ignore
      }
      this.proc = null;
    }
  }

  private notify(method: string, params: Record<string, unknown>): void {
    if (!this.proc || this.proc.exitCode !== null) return;
    const frame = JSON.stringify({ jsonrpc: "2.0", method, params });
    this.proc.stdin.write(`${frame}\n`);
  }

  private rpc(method: string, params: Record<string, unknown>): Promise<unknown> {
    if (!this.proc || this.proc.exitCode !== null) {
      return Promise.reject(new Error("ACP process is not running"));
    }
    const id = this.nextId++;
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
        let idx: number;
        while ((idx = buffer.indexOf("\n")) !== -1) {
          const line = buffer.slice(0, idx).trim();
          buffer = buffer.slice(idx + 1);
          if (!line) continue;
          this.handleLine(line);
        }
      }
    } catch {
      // ignore stream close
    } finally {
      if (this.proc === proc) {
        this.initialized = false;
        this.proc = null;
        for (const [, p] of this.pendingRpc) {
          p.reject(new Error("ACP server exited"));
        }
        this.pendingRpc.clear();
      }
    }
  }

  private async pumpStderr(proc: Subprocess<"pipe", "pipe", "pipe">): Promise<void> {
    const reader = proc.stderr.getReader();
    const decoder = new TextDecoder();
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        const msg = decoder.decode(value, { stream: true }).trim();
        if (msg) {
          console.warn(`[ACP stderr] ${msg}`);
        }
      }
    } catch {
      // ignore
    }
  }

  private handleLine(line: string): void {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(line) as Record<string, unknown>;
    } catch {
      return;
    }

    // Response to our RPC request
    if (typeof msg.id === "number" && !msg.method) {
      const pending = this.pendingRpc.get(msg.id);
      if (!pending) return;
      this.pendingRpc.delete(msg.id);
      if (msg.error && typeof msg.error === "object") {
        const errObj = msg.error as Record<string, unknown>;
        pending.reject(new Error(String(errObj.message || "ACP RPC error")));
      } else {
        pending.resolve(msg.result);
      }
      return;
    }

    // Server-initiated permission request
    if (msg.id !== undefined && msg.method === "session/request_permission") {
      const params = (msg.params as Record<string, unknown>) || {};
      const sessionId = String(params.sessionId || "");
      const toolCall = (params.toolCall as Record<string, unknown>) || {};
      const options = Array.isArray(params.options)
        ? (params.options as Array<{ optionId: string; name?: string; kind?: string }>)
        : [];
      const rpcId = msg.id as number | string;
      this.pendingPermissions.set(rpcId, options);
      this.callbacks.onPermissionRequest({
        rpcId,
        sessionId,
        title: String(toolCall.title || "Tool Permission"),
        summary: String(toolCall.rawInput ? JSON.stringify(toolCall.rawInput) : toolCall.title || "Permission requested"),
        input: (toolCall.rawInput as Record<string, unknown>) || {},
        options,
      });
      return;
    }

    // Streaming session/update notification
    if (msg.method === "session/update" && msg.params && typeof msg.params === "object") {
      const params = msg.params as Record<string, unknown>;
      const acpSessionId = String(params.sessionId || "");
      const update = (params.update as Record<string, unknown>) || {};
      if (acpSessionId) {
        const parsed = parseAcpUpdate(update);
        if (parsed.events.length > 0 || parsed.title) {
          this.callbacks.onUpdate(acpSessionId, parsed);
        }
      }
    }
  }
}
