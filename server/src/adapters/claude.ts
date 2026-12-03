import { randomUUID } from "node:crypto";
import type { Subprocess } from "bun";
import type { HubConfig } from "../config";
import type {
  AdapterHealth,
  ApprovalDecision,
  ApprovalRequest,
  CreateSessionInput,
  SessionSummary,
} from "../protocol/types";
import { getGitBranch, getWorkspaceDiff } from "../services/git";
import type { AdapterCallbacks, AgentAdapter } from "./base";

interface ClaudeProcessState {
  proc: Subprocess<"pipe", "pipe", "pipe">;
  externalSessionId: string;
  cwd: string;
  pendingControlRequests: Map<string, { requestId: string; toolName: string; input: Record<string, unknown> }>;
}

export interface ParsedClaudeEvent {
  type:
    | "init"
    | "message.delta"
    | "thinking.delta"
    | "message.done"
    | "tool.call"
    | "tool.result"
    | "approval.request"
    | "prompt.suggestions"
    | "result"
    | "ignore";
  data: Record<string, unknown>;
}

/**
 * Pure parser for Claude Code 2.1.x `--output-format stream-json` NDJSON lines.
 */
export function parseClaudeStreamLine(line: string): ParsedClaudeEvent[] {
  const trimmed = line.trim();
  if (!trimmed) return [];

  let msg: Record<string, unknown>;
  try {
    msg = JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    return [];
  }

  const out: ParsedClaudeEvent[] = [];
  const msgType = String(msg.type || "");

  if (msgType === "system" && msg.subtype === "init") {
    out.push({
      type: "init",
      data: {
        sessionId: msg.session_id,
        model: msg.model,
        cwd: msg.cwd,
      },
    });
    return out;
  }

  if (msgType === "stream_event") {
    const ev = (msg.event ?? {}) as Record<string, unknown>;
    if (ev.type === "content_block_delta") {
      const delta = (ev.delta ?? {}) as Record<string, unknown>;
      if (delta.type === "text_delta" && typeof delta.text === "string") {
        out.push({
          type: "message.delta",
          data: {
            text: delta.text,
            parentToolUseId: msg.parent_tool_use_id ?? null,
          },
        });
      } else if (delta.type === "thinking_delta" && typeof delta.thinking === "string") {
        out.push({
          type: "thinking.delta",
          data: {
            text: delta.thinking,
            parentToolUseId: msg.parent_tool_use_id ?? null,
          },
        });
      }
    }
    return out;
  }

  if (msgType === "assistant") {
    const message = (msg.message ?? {}) as Record<string, unknown>;
    const content = Array.isArray(message.content) ? message.content : [];
    let fullText = "";

    for (const block of content) {
      if (!block || typeof block !== "object") continue;
      const b = block as Record<string, unknown>;
      if (b.type === "text" && typeof b.text === "string") {
        fullText += b.text;
      } else if (b.type === "thinking" && typeof b.thinking === "string") {
        out.push({
          type: "thinking.delta",
          data: {
            text: b.thinking,
            complete: true,
            parentToolUseId: msg.parent_tool_use_id ?? null,
          },
        });
      } else if (b.type === "tool_use") {
        out.push({
          type: "tool.call",
          data: {
            toolUseId: String(b.id || randomUUID()),
            name: String(b.name || "tool"),
            input: (b.input as Record<string, unknown>) ?? {},
            status: "running",
            parentToolUseId: msg.parent_tool_use_id ?? null,
          },
        });
      }
    }

    if (fullText) {
      out.push({
        type: "message.done",
        data: {
          text: fullText,
          model: message.model ?? undefined,
          parentToolUseId: msg.parent_tool_use_id ?? null,
        },
      });
    }
    return out;
  }

  if (msgType === "user") {
    const message = (msg.message ?? {}) as Record<string, unknown>;
    const content = Array.isArray(message.content) ? message.content : [];
    for (const block of content) {
      if (!block || typeof block !== "object") continue;
      const b = block as Record<string, unknown>;
      if (b.type === "tool_result") {
        const rawContent = b.content;
        const output =
          typeof rawContent === "string"
            ? rawContent
            : Array.isArray(rawContent)
              ? rawContent
                  .map((item) =>
                    typeof item === "object" && item && "text" in item
                      ? String((item as Record<string, unknown>).text)
                      : JSON.stringify(item)
                  )
                  .join("\n")
              : JSON.stringify(rawContent ?? "");

        out.push({
          type: "tool.result",
          data: {
            toolUseId: String(b.tool_use_id || ""),
            output: output.slice(0, 4000),
            isError: Boolean(b.is_error),
          },
        });
      }
    }
    return out;
  }

  if (msgType === "control_request") {
    const req = (msg.request ?? {}) as Record<string, unknown>;
    if (req.subtype === "can_use_tool") {
      out.push({
        type: "approval.request",
        data: {
          requestId: String(msg.request_id || randomUUID()),
          toolName: String(req.tool_name || "Tool"),
          input: (req.input as Record<string, unknown>) ?? {},
        },
      });
    }
    return out;
  }

  if (msgType === "prompt_suggestion") {
    const suggestion = msg.suggestion ?? msg.prompts ?? msg.text;
    const suggestions = Array.isArray(suggestion)
      ? suggestion.map(String)
      : typeof suggestion === "string" && suggestion.trim()
        ? [suggestion.trim()]
        : [];
    if (suggestions.length > 0) {
      out.push({
        type: "prompt.suggestions",
        data: { suggestions },
      });
    }
    return out;
  }

  if (msgType === "result") {
    out.push({
      type: "result",
      data: {
        isError: Boolean(msg.is_error),
        result: typeof msg.result === "string" ? msg.result : "",
        durationMs: msg.duration_ms,
        costUsd: msg.total_cost_usd,
      },
    });
    return out;
  }

  return out;
}

function summarizeToolApproval(toolName: string, input: Record<string, unknown>): {
  title: string;
  summary: string;
} {
  if (toolName === "Bash" && typeof input.command === "string") {
    return {
      title: "Run shell command",
      summary: input.command,
    };
  }
  if ((toolName === "Edit" || toolName === "Write") && typeof input.file_path === "string") {
    return {
      title: `${toolName} file`,
      summary: input.file_path,
    };
  }
  return {
    title: `Use ${toolName}`,
    summary: JSON.stringify(input).slice(0, 240),
  };
}

export class ClaudeCodeAdapter implements AgentAdapter {
  readonly kind = "claude" as const;
  private readonly active = new Map<string, ClaudeProcessState>();

  constructor(
    private readonly config: HubConfig,
    private readonly callbacks: AdapterCallbacks
  ) {}

  async health(): Promise<AdapterHealth> {
    try {
      const proc = Bun.spawn([this.config.claudeBin, "--version"], {
        stdout: "pipe",
        stderr: "pipe",
      });
      const stdout = (await new Response(proc.stdout).text()).trim();
      const code = await proc.exited;
      if (code === 0) {
        return {
          kind: "claude",
          available: true,
          mode: "stream-json + host-approvals",
          version: stdout,
        };
      }
      return {
        kind: "claude",
        available: false,
        mode: "stream-json",
        detail: `exit code ${code}`,
      };
    } catch (err) {
      return {
        kind: "claude",
        available: false,
        mode: "stream-json",
        detail: String(err),
      };
    }
  }

  async createSession(input: CreateSessionInput): Promise<SessionSummary> {
    const now = new Date().toISOString();
    const id = `claude_${randomUUID()}`;
    const externalId = randomUUID();
    const branch = await getGitBranch(input.cwd);
    const title =
      input.title?.trim() ||
      (input.prompt ? input.prompt.slice(0, 48) : "Claude Code Session");

    const session = this.callbacks.upsertSession({
      id,
      externalId,
      agent: "claude",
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

    this.ensureProcess(session, {
      resume: false,
      worktree: input.worktree,
      permissionMode: input.permissionMode,
    });

    if (input.prompt?.trim()) {
      await this.sendMessage(session, input.prompt.trim());
    }

    return session;
  }

  async sendMessage(session: SessionSummary, text: string): Promise<void> {
    const state = this.ensureProcess(session, { resume: true });

    this.callbacks.emitEvent(session.id, "message.user", { text });
    this.callbacks.updateSession(session.id, {
      status: "running",
      lastMessagePreview: text.slice(0, 120),
    });
    this.callbacks.emitEvent(session.id, "session.status", { status: "running" });

    const frame = JSON.stringify({
      type: "user",
      message: {
        role: "user",
        content: [{ type: "text", text }],
      },
    });

    state.proc.stdin.write(`${frame}\n`);
    await state.proc.stdin.flush();
  }

  async respondApproval(
    session: SessionSummary,
    approval: ApprovalRequest,
    decision: ApprovalDecision,
    reason?: string
  ): Promise<void> {
    const state = this.active.get(session.id);
    const reqInfo = state?.pendingControlRequests.get(approval.id);

    const allowed = decision === "allow" || decision === "always";
    this.callbacks.resolveApproval(approval.id, allowed ? "allowed" : "denied");
    this.callbacks.emitEvent(session.id, "approval.resolved", {
      approvalId: approval.id,
      decision,
    });

    if (state && reqInfo) {
      state.pendingControlRequests.delete(approval.id);
      const responseBody = allowed
        ? {
            behavior: "allow",
            updatedInput: reqInfo.input,
          }
        : {
            behavior: "deny",
            message: reason || "Denied from AgentDeck mobile app",
          };

      const frame = JSON.stringify({
        type: "control_response",
        response: {
          subtype: "success",
          request_id: reqInfo.requestId,
          response: responseBody,
        },
      });
      state.proc.stdin.write(`${frame}\n`);
      await state.proc.stdin.flush();
    }

    this.callbacks.updateSession(session.id, { status: "running" });
    this.callbacks.emitEvent(session.id, "session.status", { status: "running" });
  }

  async cancel(session: SessionSummary): Promise<void> {
    const state = this.active.get(session.id);
    if (!state) return;

    try {
      const interruptFrame = JSON.stringify({
        type: "control_request",
        request_id: randomUUID(),
        request: { subtype: "interrupt" },
      });
      state.proc.stdin.write(`${interruptFrame}\n`);
      await state.proc.stdin.flush();
    } catch {
      state.proc.kill("SIGINT");
    }

    this.callbacks.updateSession(session.id, { status: "idle" });
    this.callbacks.emitEvent(session.id, "session.status", { status: "idle" });
  }

  async stop(): Promise<void> {
    for (const [, state] of this.active) {
      try {
        state.proc.kill("SIGTERM");
      } catch {
        // ignore
      }
    }
    this.active.clear();
  }

  private ensureProcess(
    session: SessionSummary,
    opts: {
      resume: boolean;
      worktree?: boolean;
      permissionMode?: CreateSessionInput["permissionMode"];
    }
  ): ClaudeProcessState {
    const existing = this.active.get(session.id);
    if (existing && existing.proc.exitCode === null) {
      return existing;
    }

    const args = [
      this.config.claudeBin,
      "-p",
      "--input-format",
      "stream-json",
      "--output-format",
      "stream-json",
      "--verbose",
      "--include-partial-messages",
      "--include-hook-events",
      "--forward-subagent-text",
      "--permission-prompts",
      "host",
      "--prompt-suggestions",
      "true",
    ];

    if (opts.resume) {
      args.push("--resume", session.externalId);
    } else {
      args.push("--session-id", session.externalId);
    }

    if (session.model) {
      args.push("--model", session.model);
    }

    if (opts.worktree) {
      args.push("--worktree");
    }

    if (opts.permissionMode && opts.permissionMode !== "default") {
      args.push("--permission-mode", opts.permissionMode);
    }

    const proc = Bun.spawn(args, {
      cwd: session.cwd,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
      env: {
        ...process.env,
        FORCE_COLOR: "0",
      },
    });

    const state: ClaudeProcessState = {
      proc,
      externalSessionId: session.externalId,
      cwd: session.cwd,
      pendingControlRequests: new Map(),
    };

    this.active.set(session.id, state);
    void this.pumpStdout(session.id, state);
    void this.pumpStderr(session.id, state);

    proc.exited.then((code) => {
      if (this.active.get(session.id) === state) {
        this.active.delete(session.id);
      }
      if (code !== 0 && code !== null) {
        this.callbacks.updateSession(session.id, { status: "error" });
        this.callbacks.emitEvent(session.id, "error", {
          message: `Claude Code exited with code ${code}`,
        });
      }
    });

    return state;
  }

  private async pumpStdout(sessionId: string, state: ClaudeProcessState): Promise<void> {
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
          const line = buffer.slice(0, nlIdx);
          buffer = buffer.slice(nlIdx + 1);
          this.handleStdoutLine(sessionId, state, line);
          nlIdx = buffer.indexOf("\n");
        }
      }
      if (buffer.trim()) {
        this.handleStdoutLine(sessionId, state, buffer);
      }
    } catch (err) {
      this.callbacks.emitEvent(sessionId, "error", {
        message: `Stream read error: ${String(err)}`,
      });
    }
  }

  private async pumpStderr(sessionId: string, state: ClaudeProcessState): Promise<void> {
    const reader = state.proc.stderr.getReader();
    const decoder = new TextDecoder();
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        const text = decoder.decode(value, { stream: true }).trim();
        if (text) {
          console.warn(`[Claude:${sessionId}] ${text}`);
        }
      }
    } catch {
      // ignore stderr close
    }
  }

  private handleStdoutLine(
    sessionId: string,
    state: ClaudeProcessState,
    line: string
  ): void {
    const events = parseClaudeStreamLine(line);
    for (const ev of events) {
      switch (ev.type) {
        case "init": {
          const extId = typeof ev.data.sessionId === "string" ? ev.data.sessionId : undefined;
          const model = typeof ev.data.model === "string" ? ev.data.model : undefined;
          if (extId) state.externalSessionId = extId;
          this.callbacks.updateSession(sessionId, {
            externalId: extId,
            model,
          });
          break;
        }
        case "message.delta":
          this.callbacks.emitEvent(sessionId, "message.delta", ev.data);
          break;
        case "thinking.delta":
          this.callbacks.emitEvent(sessionId, "thinking.delta", ev.data);
          break;
        case "message.done": {
          const text = String(ev.data.text || "");
          this.callbacks.updateSession(sessionId, {
            lastMessagePreview: text.slice(0, 140),
          });
          this.callbacks.emitEvent(sessionId, "message.done", ev.data);
          break;
        }
        case "tool.call":
          this.callbacks.emitEvent(sessionId, "tool.call", ev.data);
          break;
        case "tool.result":
          this.callbacks.emitEvent(sessionId, "tool.call", {
            ...ev.data,
            status: ev.data.isError ? "error" : "done",
          });
          break;
        case "approval.request": {
          const requestId = String(ev.data.requestId);
          const toolName = String(ev.data.toolName);
          const input = (ev.data.input as Record<string, unknown>) ?? {};
          const { title, summary } = summarizeToolApproval(toolName, input);

          state.pendingControlRequests.set(requestId, {
            requestId,
            toolName,
            input,
          });

          const approval: ApprovalRequest = {
            id: requestId,
            sessionId,
            toolName,
            title,
            summary,
            input,
            status: "pending",
            createdAt: new Date().toISOString(),
          };
          this.callbacks.registerApproval(approval);
          this.callbacks.updateSession(sessionId, { status: "waiting_approval" });
          this.callbacks.emitEvent(sessionId, "session.status", {
            status: "waiting_approval",
          });
          this.callbacks.emitEvent(sessionId, "approval.request", {
            approval,
          });
          break;
        }
        case "prompt.suggestions":
          this.callbacks.emitEvent(sessionId, "prompt.suggestions", ev.data);
          break;
        case "result": {
          const isError = Boolean(ev.data.isError);
          const nextStatus = isError ? "error" : "completed";
          this.callbacks.updateSession(sessionId, { status: nextStatus });
          this.callbacks.emitEvent(sessionId, "session.status", {
            status: nextStatus,
            costUsd: ev.data.costUsd,
            durationMs: ev.data.durationMs,
          });
          void getWorkspaceDiff(state.cwd).then((diff) => {
            this.callbacks.updateSession(sessionId, {
              changedFilesCount: diff.files.length,
            });
          });
          break;
        }
      }
    }
  }
}
