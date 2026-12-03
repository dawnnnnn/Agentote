import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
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

export class AntigravityAdapter implements AgentAdapter {
  readonly kind = "antigravity" as const;
  private readonly cursors = new Map<string, SyncCursor>();
  private pollTimer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly config: HubConfig,
    private readonly callbacks: AdapterCallbacks
  ) {}

  async start(): Promise<void> {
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
  }

  async health(): Promise<AdapterHealth> {
    const hasBrainDir = existsSync(this.config.antigravityBrainDir);
    const hasLs = Boolean(
      this.config.antigravityLsAddress && this.config.antigravityCsrfToken
    );

    const modes: string[] = [];
    if (hasBrainDir) modes.push("desktop-transcript-sync");
    if (hasLs) modes.push("conversation-service");

    return {
      kind: "antigravity",
      available: hasBrainDir || hasLs,
      mode: modes.join(" + ") || "unavailable",
      detail: hasLs
        ? `LS at ${this.config.antigravityLsAddress}`
        : hasBrainDir
          ? `Watching ${this.config.antigravityBrainDir}`
          : "Antigravity brain dir not found",
    };
  }

  async createSession(input: CreateSessionInput): Promise<SessionSummary> {
    if (!this.config.antigravityLsAddress || !this.config.antigravityCsrfToken) {
      throw new Error(
        "Creating new Antigravity sessions remotely requires ANTIGRAVITY_LS_ADDRESS and ANTIGRAVITY_CSRF_TOKEN (or installing the agy CLI / google-antigravity SDK)."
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
          tags: ["agent-deck"],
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

  async sendMessage(_session: SessionSummary, _text: string): Promise<void> {
    throw new Error(
      "Existing desktop Antigravity sessions are currently read-only live mirrors. Start a new Antigravity task or install the google-antigravity Python SDK / agy CLI for multi-turn remote input."
    );
  }

  async respondApproval(
    _session: SessionSummary,
    _approval: ApprovalRequest,
    _decision: ApprovalDecision
  ): Promise<void> {
    throw new Error("Desktop Antigravity approvals must be confirmed on the Mac desktop.");
  }

  async cancel(_session: SessionSummary): Promise<void> {
    // No-op for read-only desktop mirror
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
        readOnly: true,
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
