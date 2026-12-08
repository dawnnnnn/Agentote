import { useEffect, useMemo, useRef, useState } from "react";
import { marked } from "marked";
import {
  ArrowDown,
  ArrowUp,
  ChevronRight,
  Columns2,
  Copy,
  Eye,
  GitBranch,
  Hand,
  PanelLeftOpen,
  PanelRight,
  Sparkles,
  Square,
  Wrench,
} from "lucide-react";
import type { HubApi } from "../api";
import type {
  AgentKind,
  ApprovalDecision,
  ApprovalRequest,
  FileEntry,
  SessionSummary,
  TimelineEntry,
} from "../types";
import { AgentIcon, agentColor, agentLabel } from "./AgentIcon";
import { InspectorPane, type InspectorTab } from "./InspectorPane";
import { SplitResizer } from "./SplitResizer";

marked.setOptions({ breaks: true, gfm: true });

interface SessionViewProps {
  api: HubApi;
  deviceName: string;
  session: SessionSummary;
  entries: TimelineEntry[];
  approvals: ApprovalRequest[];
  suggestions: string[];
  draft: string;
  onChangeDraft: (next: string) => void;
  onSendMessage: (text: string) => Promise<void>;
  onRespondApproval: (approvalId: string, decision: ApprovalDecision) => Promise<void>;
  onCancel: () => Promise<void>;
  onTakeOver: (targetAgent: AgentKind, contextPrompt: string) => Promise<void>;
  sidebarCollapsed?: boolean;
  onExpandSidebar?: () => void;
}

type RenderBlock =
  | { kind: "entry"; entry: TimelineEntry }
  | { kind: "tool_group"; id: string; tools: Extract<TimelineEntry, { kind: "tool" }>[] };

export function SessionView({
  api,
  deviceName,
  session,
  entries,
  approvals,
  suggestions,
  draft,
  onChangeDraft,
  onSendMessage,
  onRespondApproval,
  onCancel,
  onTakeOver,
  sidebarCollapsed,
  onExpandSidebar,
}: SessionViewProps) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [showInspector, setShowInspector] = useState(true);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("diff");
  const [takeOverAgent, setTakeOverAgent] = useState<AgentKind>("claude");
  const [takingOver, setTakingOver] = useState(false);
  const [workspaceFiles, setWorkspaceFiles] = useState<FileEntry[]>([]);
  const [menuIndex, setMenuIndex] = useState(0);
  const [menuDismissed, setMenuDismissed] = useState(false);
  const [caretPos, setCaretPos] = useState(0);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const [inspectorWidth, setInspectorWidth] = useState<number>(() => {
    const saved = Number(localStorage.getItem("agentote.inspectorWidth"));
    const maxW = Math.max(1000, Math.floor(window.innerWidth * 0.72));
    return Number.isFinite(saved) && saved >= 300 && saved <= maxW ? saved : 460;
  });
  const bottomRef = useRef<HTMLDivElement>(null);

  const resizeInspector = (dx: number) => {
    setInspectorWidth((w) => {
      const maxW = Math.max(1000, Math.floor(window.innerWidth * 0.72));
      const next = Math.max(300, Math.min(maxW, w - dx));
      localStorage.setItem("agentote.inspectorWidth", String(next));
      return next;
    });
  };

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [entries.length]);

  useEffect(() => {
    setWorkspaceFiles([]);
    if (session.readOnly) return;
    let cancelled = false;
    void api
      .files(session.id, "")
      .then((res) => {
        if (!cancelled) setWorkspaceFiles(res.entries || []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [api, session.id, session.readOnly]);

  const SLASH_COMMANDS = useMemo(
    () => [
      { cmd: "/diff", desc: "打开代码变更 (Diff) 面板", kind: "ui" as const },
      { cmd: "/files", desc: "打开工作区文件浏览器", kind: "ui" as const },
      { cmd: "/terminal", desc: "打开终端面板", kind: "ui" as const },
      { cmd: "/clear", desc: "清空当前输入框", kind: "ui" as const },
      { cmd: "/status", desc: "询问当前任务状态", kind: "prompt" as const },
      { cmd: "/compact", desc: "压缩当前会话上下文", kind: "prompt" as const },
    ],
    [],
  );

  const composerMenu = useMemo(() => {
    if (menuDismissed || session.readOnly) return null;
    const beforeCaret = draft.slice(0, caretPos || draft.length);
    const slashMatch = beforeCaret.match(/^\/([^\s]*)$/);
    if (slashMatch) {
      const q = slashMatch[1].toLowerCase();
      const items = SLASH_COMMANDS.filter((c) => c.cmd.slice(1).includes(q));
      if (items.length === 0) return null;
      return { type: "slash" as const, start: 0, end: beforeCaret.length, items };
    }
    const atMatch = beforeCaret.match(/(?:^|\s)@([^\s]*)$/);
    if (atMatch) {
      const q = atMatch[1].toLowerCase();
      const tokenLen = atMatch[1].length + 1;
      const start = beforeCaret.length - tokenLen;
      const items = workspaceFiles
        .filter((f) => f.name.toLowerCase().includes(q))
        .slice(0, 8);
      if (items.length === 0) return null;
      return { type: "file" as const, start, end: beforeCaret.length, items };
    }
    return null;
  }, [SLASH_COMMANDS, caretPos, draft, menuDismissed, session.readOnly, workspaceFiles]);

  const applySlashCommand = (item: (typeof SLASH_COMMANDS)[number]) => {
    if (item.cmd === "/clear") {
      onChangeDraft("");
    } else if (item.cmd === "/diff") {
      setShowInspector(true);
      setInspectorTab("diff");
      onChangeDraft("");
    } else if (item.cmd === "/files") {
      setShowInspector(true);
      setInspectorTab("files");
      onChangeDraft("");
    } else if (item.cmd === "/terminal") {
      setShowInspector(true);
      setInspectorTab("terminal");
      onChangeDraft("");
    } else {
      onChangeDraft(`${item.cmd} `);
    }
    setMenuIndex(0);
    setMenuDismissed(true);
    composerRef.current?.focus();
  };

  const applyFileMention = (file: FileEntry, start: number, end: number) => {
    const insert = `@${file.name}${file.isDirectory ? "/" : ""} `;
    const next = draft.slice(0, start) + insert + draft.slice(end);
    onChangeDraft(next);
    setCaretPos(start + insert.length);
    setMenuIndex(0);
    setMenuDismissed(true);
    requestAnimationFrame(() => {
      composerRef.current?.focus();
      composerRef.current?.setSelectionRange(start + insert.length, start + insert.length);
    });
  };

  // Group consecutive tool calls into compact summary blocks (matching reference screenshot)
  const blocks = useMemo<RenderBlock[]>(() => {
    const out: RenderBlock[] = [];
    let toolBuf: Extract<TimelineEntry, { kind: "tool" }>[] = [];

    const flushTools = () => {
      if (toolBuf.length > 0) {
        out.push({ kind: "tool_group", id: `tg_${toolBuf[0].id}`, tools: toolBuf });
        toolBuf = [];
      }
    };

    for (const entry of entries) {
      if (entry.kind === "tool") {
        toolBuf.push(entry);
      } else {
        flushTools();
        out.push({ kind: "entry", entry });
      }
    }
    flushTools();
    return out;
  }, [entries]);

  const send = async () => {
    const text = draft.trim();
    if (!text) return;
    onChangeDraft("");
    await onSendMessage(text);
  };

  const handleTakeOver = async () => {
    if (takingOver) return;
    setTakingOver(true);
    try {
      const recentTurns = entries
        .filter((e): e is Extract<TimelineEntry, { kind: "user" | "assistant" }> =>
          e.kind === "user" || e.kind === "assistant"
        )
        .slice(-6)
        .map((e) => `${e.kind === "user" ? "User" : "Assistant"}: ${e.text.slice(0, 700)}`)
        .join("\n\n");

      const prompt = [
        `你正在接管来自 ${agentLabel(session.agent)} 的会话「${session.title}」。`,
        `工作区目录：${session.cwd}`,
        recentTurns ? `\n以下是最近对话上下文：\n${recentTurns}` : "",
        `\n请先用一两句话确认已理解当前进度，并等待我的下一步指令。`,
      ]
        .filter(Boolean)
        .join("\n");

      await onTakeOver(takeOverAgent, prompt);
    } finally {
      setTakingOver(false);
    }
  };

  const firstApproval = approvals[0];

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      <div className="workbench-body">
        {/* Center Conversation Column */}
        <div className="chat-column">
          <div className="session-header-bar" data-tauri-drag-region>
            {sidebarCollapsed && onExpandSidebar && (
              <button className="icon-btn" onClick={onExpandSidebar} title="展开侧边栏">
                <PanelLeftOpen size={16} />
              </button>
            )}
            <span style={{ fontWeight: 600, fontSize: 15 }} className="truncate">
              {session.title}
            </span>
            <span className="device-agent-pill">
              <span
                className="status-dot"
                style={{
                  background:
                    session.status === "error"
                      ? "var(--danger)"
                      : session.status === "waiting_approval"
                        ? "var(--warning)"
                        : "var(--success)",
                }}
              />
              <AgentIcon agent={session.agent} size={13} />
              <span>
                {deviceName} / {agentLabel(session.agent)}
              </span>
            </span>
            {session.branch && (
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 4,
                  fontSize: 11.5,
                  color: "var(--text-secondary)",
                }}
              >
                <GitBranch size={11} />
                {session.branch}
              </span>
            )}
            <div style={{ flex: 1 }} />
            <button
              className="reader-toggle-btn"
              onClick={() => setShowInspector((v) => !v)}
              title={showInspector ? "隐藏右侧阅读面板" : "显示右侧阅读面板"}
            >
              <Columns2 size={17} />
            </button>
          </div>

          <div style={{ flex: 1, overflowY: "auto", padding: "24px 28px" }}>
            <div
              style={{
                maxWidth: 720,
                width: "100%",
                margin: "0 auto",
                display: "flex",
                flexDirection: "column",
                gap: 20,
              }}
            >
              {blocks.map((block) => {
                if (block.kind === "tool_group") {
                  const open = Boolean(expanded[block.id]);
                  const hasRunning = block.tools.some((t) => t.status === "running");
                  const hasError = block.tools.some((t) => t.status === "error");
                  const summaryText =
                    block.tools.length === 1
                      ? `${block.tools[0].name}: ${block.tools[0].inputSummary.replace(/\n/g, " ").slice(0, 64)}`
                      : `执行了 ${block.tools.length} 次工具调用`;

                  return (
                    <div key={block.id} style={{ padding: "2px 0" }}>
                      <button
                        onClick={() => setExpanded((p) => ({ ...p, [block.id]: !p[block.id] }))}
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 6,
                          maxWidth: "100%",
                          background: "none",
                          border: "none",
                          color: hasError
                            ? "var(--danger)"
                            : hasRunning
                              ? "var(--accent)"
                              : "var(--text-muted)",
                          cursor: "pointer",
                          padding: 0,
                          fontSize: 12,
                          fontWeight: 500,
                          lineHeight: "16px",
                          letterSpacing: "0.2px",
                        }}
                      >
                        <Wrench size={13} style={{ flexShrink: 0 }} />
                        <span className="truncate" style={{ textAlign: "left" }}>
                          {summaryText}
                        </span>
                        <ChevronRight
                          size={12}
                          style={{
                            flexShrink: 0,
                            transform: open ? "rotate(90deg)" : "none",
                            transition: "0.15s",
                          }}
                        />
                      </button>

                      {open && (
                        <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 8 }}>
                          {block.tools.map((t) => (
                            <div
                              key={t.id}
                              style={{
                                background: "var(--bg-code)",
                                border: "1px solid var(--border-subtle)",
                                borderRadius: 10,
                                padding: "8px 10px",
                                fontFamily: "var(--font-mono)",
                                fontSize: 11.5,
                              }}
                            >
                              <div style={{ fontWeight: 600, color: "var(--text-primary)" }}>
                                {t.name} ({t.status})
                              </div>
                              {t.inputSummary && (
                                <pre style={{ margin: "4px 0 0", whiteSpace: "pre-wrap", color: "var(--text-secondary)" }}>
                                  {t.inputSummary}
                                </pre>
                              )}
                              {t.output && (
                                <pre style={{ margin: "6px 0 0", whiteSpace: "pre-wrap", color: "var(--text-primary)" }}>
                                  {t.output}
                                </pre>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                }

                const entry = block.entry;
                if (entry.kind === "user") {
                  return (
                    <div key={entry.id} style={{ display: "flex", justifyContent: "flex-end", minWidth: 0 }}>
                      <div
                        style={{
                          background: "var(--primary-container)",
                          border: "1px solid color-mix(in srgb, var(--accent) 22%, transparent)",
                          color: "var(--on-primary-container)",
                          padding: "11px 16px",
                          borderRadius: "18px 18px 6px 18px",
                          maxWidth: "78%",
                          minWidth: 0,
                          fontSize: "var(--font-size-base)",
                          lineHeight: 1.55,
                          whiteSpace: "pre-wrap",
                          overflowWrap: "anywhere",
                          wordBreak: "break-word",
                          boxShadow: "0 2px 10px rgba(0, 0, 0, 0.08)",
                        }}
                      >
                        {entry.text}
                      </div>
                    </div>
                  );
                }

                if (entry.kind === "assistant") {
                  const html = marked.parse(entry.text) as string;
                  return (
                    <div key={entry.id} style={{ padding: "2px 0" }}>
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 6,
                          marginBottom: 8,
                          fontSize: 12,
                          fontWeight: 500,
                          color: "var(--text-secondary)",
                        }}
                      >
                        <Sparkles size={14} color="var(--accent)" />
                        <span>{agentLabel(session.agent)}</span>
                      </div>
                      <div
                        className="markdown-prose"
                        dangerouslySetInnerHTML={{ __html: html }}
                      />
                      <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 8 }}>
                        {entry.isStreaming && (
                          <span style={{ fontSize: 11.5, color: "var(--agy)" }}>生成中…</span>
                        )}
                        <button
                          className="icon-btn"
                          title="复制回复"
                          onClick={() => void navigator.clipboard.writeText(entry.text)}
                        >
                          <Copy size={13} />
                        </button>
                      </div>
                    </div>
                  );
                }

                if (entry.kind === "thinking") {
                  const open = Boolean(expanded[entry.id]);
                  return (
                    <div key={entry.id} style={{ padding: "2px 0" }}>
                      <button
                        onClick={() => setExpanded((p) => ({ ...p, [entry.id]: !p[entry.id] }))}
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 6,
                          background: "none",
                          border: "none",
                          color: "var(--text-muted)",
                          cursor: "pointer",
                          padding: 0,
                          fontSize: 12,
                          fontWeight: 500,
                          lineHeight: "16px",
                          letterSpacing: "0.2px",
                        }}
                      >
                        <Sparkles size={13} style={{ flexShrink: 0 }} />
                        <span>思考过程</span>
                        <ChevronRight
                          size={12}
                          style={{
                            flexShrink: 0,
                            transform: open ? "rotate(90deg)" : "none",
                            transition: "0.15s",
                          }}
                        />
                      </button>
                      {open && (
                        <div
                          style={{
                            marginTop: 6,
                            paddingLeft: 19,
                            whiteSpace: "pre-wrap",
                            fontSize: 12,
                            lineHeight: 1.55,
                            color: "var(--text-muted)",
                          }}
                        >
                          {entry.text}
                        </div>
                      )}
                    </div>
                  );
                }

                if (entry.kind === "notice") {
                  return (
                    <div
                      key={entry.id}
                      style={{
                        padding: "8px 12px",
                        borderRadius: 10,
                        fontSize: 12,
                        background: entry.isError ? "rgba(235,77,82,0.12)" : "rgba(255,255,255,0.05)",
                        color: entry.isError ? "var(--danger)" : "var(--text-secondary)",
                      }}
                    >
                      {entry.text}
                    </div>
                  );
                }
                return null;
              })}
              <div ref={bottomRef} />
            </div>
          </div>

          {firstApproval && (
            <div style={{ maxWidth: 740, width: "100%", margin: "0 auto 10px", padding: "0 24px" }}>
              <div
                style={{
                  background: "var(--bg-sidebar)",
                  border: "1px solid rgba(245,158,35,0.5)",
                  borderRadius: 14,
                  padding: 14,
                  display: "flex",
                  flexDirection: "column",
                  gap: 10,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 600, fontSize: 13 }}>
                  <Hand size={15} color="var(--warning)" />
                  <span>{firstApproval.title}</span>
                  <span style={{ marginLeft: "auto", fontSize: 11, fontFamily: "monospace", color: "var(--warning)" }}>
                    {firstApproval.toolName}
                  </span>
                </div>
                <pre
                  style={{
                    margin: 0,
                    padding: 10,
                    borderRadius: 8,
                    background: "rgba(0,0,0,0.3)",
                    fontSize: 12,
                    whiteSpace: "pre-wrap",
                  }}
                >
                  {firstApproval.summary}
                </pre>
                <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                  <button
                    className="btn btn-danger"
                    onClick={() => void onRespondApproval(firstApproval.id, "deny")}
                  >
                    拒绝
                  </button>
                  <button
                    className="btn"
                    onClick={() => void onRespondApproval(firstApproval.id, "always")}
                  >
                    本会话始终允许
                  </button>
                  <button
                    className="btn btn-success"
                    onClick={() => void onRespondApproval(firstApproval.id, "allow")}
                  >
                    允许
                  </button>
                </div>
              </div>
            </div>
          )}

          {suggestions.length > 0 && !session.readOnly && (
            <div
              style={{
                maxWidth: 740,
                width: "100%",
                margin: "0 auto",
                padding: "4px 24px 8px",
                display: "flex",
                gap: 8,
                flexWrap: "wrap",
              }}
            >
              {suggestions.map((s) => (
                <button key={s} className="btn" onClick={() => void onSendMessage(s)}>
                  {s}
                </button>
              ))}
            </div>
          )}

          {/* Floating Bottom Composer */}
          <div style={{ padding: "8px 24px 16px" }}>
            <div style={{ maxWidth: 740, margin: "0 auto", position: "relative" }}>
              <button
                className="btn"
                style={{
                  position: "absolute",
                  right: 12,
                  top: -36,
                  borderRadius: 999,
                  padding: "4px 10px",
                  fontSize: 11.5,
                }}
                onClick={() => bottomRef.current?.scrollIntoView({ behavior: "smooth" })}
              >
                <ArrowDown size={11} /> 到底部
              </button>

              {session.readOnly ? (
                <div className="composer-box" style={{ maxWidth: 720, margin: "0 auto", padding: "12px 16px" }}>
                  <textarea
                    className="composer-textarea"
                    disabled
                    style={{ minHeight: 42, maxHeight: 130, cursor: "not-allowed", opacity: 0.72 }}
                    placeholder="当前为桌面端只读镜像，禁止直接输入，请点击下方「接管」继续对话…"
                    value=""
                  />
                  <div className="composer-toolbar" style={{ marginTop: 6 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 12, color: "var(--text-secondary)", flexShrink: 0 }}>
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                        <span className="status-dot" style={{ background: "var(--warning)" }} />
                        <span>只读镜像</span>
                      </span>
                      <span style={{ color: "var(--text-muted)" }}>{session.model || "Default"}</span>
                    </div>
                    <div
                      style={{
                        marginLeft: "auto",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "flex-end",
                        flexWrap: "wrap",
                        gap: 8,
                      }}
                    >
                      <button
                        className="stitch-pill-btn"
                        onClick={() => {
                          setShowInspector(true);
                          setInspectorTab("artifacts");
                        }}
                      >
                        <Eye size={13} color="var(--accent)" />
                        <span>查看产物</span>
                      </button>
                      <select
                        className="inline-select"
                        value={takeOverAgent}
                        onChange={(e) => setTakeOverAgent(e.target.value as AgentKind)}
                        title="选择接管 Agent"
                      >
                        <option value="claude">Claude</option>
                        <option value="codex">Codex</option>
                        <option value="antigravity">Antigravity</option>
                      </select>
                      <button
                        className="stitch-pill-btn"
                        disabled={takingOver}
                        onClick={() => void handleTakeOver()}
                      >
                        <span className="status-dot" style={{ background: "var(--accent)" }} />
                        <span>{takingOver ? "接管中…" : "接管"}</span>
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="composer-box" style={{ maxWidth: 720, margin: "0 auto", padding: "12px 16px", position: "relative" }}>
                  {composerMenu && (
                    <div
                      style={{
                        position: "absolute",
                        left: 0,
                        right: 0,
                        bottom: "calc(100% + 8px)",
                        background: "var(--bg-elevated, var(--bg-card))",
                        border: "1px solid var(--border-subtle)",
                        borderRadius: 12,
                        boxShadow: "0 10px 28px rgba(0,0,0,0.22)",
                        padding: 6,
                        zIndex: 30,
                        maxHeight: 240,
                        overflowY: "auto",
                      }}
                    >
                      {composerMenu.type === "slash"
                        ? composerMenu.items.map((item, idx) => (
                            <button
                              key={item.cmd}
                              type="button"
                              onMouseDown={(e) => {
                                e.preventDefault();
                                applySlashCommand(item);
                              }}
                              style={{
                                width: "100%",
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "space-between",
                                padding: "7px 10px",
                                borderRadius: 8,
                                border: "none",
                                background: idx === menuIndex ? "var(--bg-hover)" : "transparent",
                                color: "var(--text-primary)",
                                cursor: "pointer",
                                fontSize: 12.5,
                                textAlign: "left",
                              }}
                            >
                              <span style={{ fontFamily: "monospace", fontWeight: 600, color: "var(--accent)" }}>
                                {item.cmd}
                              </span>
                              <span style={{ color: "var(--text-secondary)", fontSize: 12 }}>{item.desc}</span>
                            </button>
                          ))
                        : composerMenu.items.map((file, idx) => (
                            <button
                              key={file.path}
                              type="button"
                              onMouseDown={(e) => {
                                e.preventDefault();
                                applyFileMention(file, composerMenu.start, composerMenu.end);
                              }}
                              style={{
                                width: "100%",
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "space-between",
                                padding: "7px 10px",
                                borderRadius: 8,
                                border: "none",
                                background: idx === menuIndex ? "var(--bg-hover)" : "transparent",
                                color: "var(--text-primary)",
                                cursor: "pointer",
                                fontSize: 12.5,
                                textAlign: "left",
                              }}
                            >
                              <span style={{ fontFamily: "monospace" }}>
                                {file.isDirectory ? "📁 " : "📄 "}
                                {file.name}
                              </span>
                              <span style={{ color: "var(--text-muted)", fontSize: 11 }}>
                                {file.isDirectory ? "DIR" : `${file.sizeBytes} B`}
                              </span>
                            </button>
                          ))}
                    </div>
                  )}
                  <textarea
                    ref={composerRef}
                    className="composer-textarea"
                    style={{ minHeight: 42, maxHeight: 130 }}
                    placeholder="输入指令、@引用文件或 / 快捷命令…"
                    value={draft}
                    onChange={(e) => {
                      setCaretPos(e.target.selectionStart ?? e.target.value.length);
                      setMenuDismissed(false);
                      setMenuIndex(0);
                      onChangeDraft(e.target.value);
                    }}
                    onClick={(e) => setCaretPos((e.target as HTMLTextAreaElement).selectionStart ?? draft.length)}
                    onKeyUp={(e) => setCaretPos((e.target as HTMLTextAreaElement).selectionStart ?? draft.length)}
                    onKeyDown={(e) => {
                      if (composerMenu && composerMenu.items.length > 0) {
                        if (e.key === "ArrowDown") {
                          e.preventDefault();
                          setMenuIndex((i) => (i + 1) % composerMenu.items.length);
                          return;
                        }
                        if (e.key === "ArrowUp") {
                          e.preventDefault();
                          setMenuIndex((i) => (i - 1 + composerMenu.items.length) % composerMenu.items.length);
                          return;
                        }
                        if (e.key === "Escape") {
                          e.preventDefault();
                          setMenuDismissed(true);
                          return;
                        }
                        if ((e.key === "Enter" && !e.shiftKey) || e.key === "Tab") {
                          e.preventDefault();
                          const chosen = composerMenu.items[menuIndex] || composerMenu.items[0];
                          if (composerMenu.type === "slash") {
                            applySlashCommand(chosen as (typeof SLASH_COMMANDS)[number]);
                          } else {
                            applyFileMention(chosen as FileEntry, composerMenu.start, composerMenu.end);
                          }
                          return;
                        }
                      }
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        void send();
                      }
                    }}
                  />
                  <div className="composer-toolbar" style={{ marginTop: 6 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 12, fontSize: 12, color: "var(--text-secondary)" }}>
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                        <span className="status-dot" style={{ background: "var(--success)" }} />
                        <span>权限已同步</span>
                      </span>
                      <span style={{ color: "var(--text-muted)" }}>{session.model || "Default"}</span>
                    </div>
                    {session.status === "running" ? (
                      <button className="btn btn-danger" onClick={() => void onCancel()}>
                        <Square size={12} /> 中断
                      </button>
                    ) : (
                      <button
                        className="submit-circle"
                        disabled={!draft.trim()}
                        onClick={() => void send()}
                        title="发送消息"
                      >
                        <ArrowUp size={16} />
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Right Docked Inspector Panel */}
        {showInspector && (
          <>
            <SplitResizer onDragDelta={resizeInspector} />
            <InspectorPane
              width={inspectorWidth}
              api={api}
              session={session}
              activeTab={inspectorTab}
              onChangeTab={setInspectorTab}
              onClose={() => setShowInspector(false)}
            />
          </>
        )}
      </div>
    </div>
  );
}
