import { useEffect, useMemo, useRef, useState } from "react";
import { marked } from "marked";
import {
  ArrowDown,
  ArrowUp,
  Bold,
  ChevronRight,
  Code,
  Columns2,
  Copy,
  Eye,
  FileText,
  GitBranch,
  Hand,
  Image as ImageIcon,
  Italic,
  List,
  PanelLeftOpen,
  Paperclip,
  Share,
  Sparkles,
  Square,
  ThumbsUp,
  Wrench,
  X,
} from "lucide-react";
import type { HubApi } from "../api";
import { FlatSelect } from "./FlatSelect";
import type {
  AgentKind,
  ApprovalDecision,
  ApprovalRequest,
  ChatWidthMode,
  FileEntry,
  SessionSummary,
  TimelineEntry,
} from "../types";
import { AgentIcon, agentColor, agentLabel } from "./AgentIcon";
import { InspectorPane, type InspectorTab } from "./InspectorPane";
import { SplitResizer } from "./SplitResizer";
import { renderMarkdownWithMermaid } from "../mermaid";

marked.setOptions({ breaks: true, gfm: true });

const FILE_EXT_RE =
  /\.(?:ts|tsx|js|jsx|mjs|cjs|mts|cts|json|md|markdown|css|scss|less|html|htm|vue|svelte|rs|toml|py|go|java|kt|swift|c|cpp|h|hpp|rb|php|sh|zsh|bash|yml|yaml|sql|xml|env|lock|txt|log)$/i;

function normalizeSessionFilePath(rawPath: string, sessionCwd: string): string | null {
  let p = rawPath.trim().replace(/^['"`]|['"`]$/g, "");
  if (!p) return null;
  if (/^(?:https?|mailto|tel|javascript):/i.test(p) || p.startsWith("#")) return null;

  if (p.startsWith("file://")) {
    p = decodeURIComponent(p.slice(7));
  }
  if (p.startsWith("@")) {
    p = p.slice(1);
  }
  p = p.replace(/#L\d+(?:-L?\d+)?$/i, "").replace(/:\d+(?::\d+)?$/, "");
  if (!p || p.includes(" ") || p.includes("\n")) return null;

  const cleanCwd = sessionCwd.replace(/\/+$/, "");
  if (cleanCwd && p.startsWith(cleanCwd + "/")) {
    p = p.slice(cleanCwd.length + 1);
  } else if (p.startsWith("/")) {
    // Absolute path outside sessionCwd cannot be opened inside relative workspace browser
    return null;
  }

  p = p.replace(/^\.\//, "").replace(/^\/+/, "");
  if (!p) return null;

  if (FILE_EXT_RE.test(p) || p.includes("/")) {
    return p;
  }
  return null;
}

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
  chatWidth?: ChatWidthMode;
}

type ToolEntry = Extract<TimelineEntry, { kind: "tool" }>;

type RenderBlock =
  | { kind: "entry"; entry: TimelineEntry }
  | { kind: "activity_group"; id: string; thinkings: string[]; tools: ToolEntry[] };

function formatToolSummaryLine(t: ToolEntry): string {
  const clean = t.inputSummary.replace(/\s+/g, " ").trim();
  if (!clean) return t.name;
  // Extract Path/file_path/command if JSON-like
  const pathMatch = clean.match(/"?(?:Path|TargetFile|file_path|path|CommandLine|command)"?\s*:\s*"([^"]+)"/i);
  if (pathMatch) {
    const val = pathMatch[1];
    const short = val.includes("/") ? val.split("/").pop() || val : val;
    return `${t.name} ${short}`;
  }
  return `${t.name} ${clean.slice(0, 56)}${clean.length > 56 ? "…" : ""}`;
}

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
  chatWidth = "medium",
}: SessionViewProps) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [expandedToolOutputs, setExpandedToolOutputs] = useState<Record<string, boolean>>({});
  const [likedIds, setLikedIds] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [lightboxImage, setLightboxImage] = useState<string | null>(null);
  const [pendingAttachments, setPendingAttachments] = useState<
    Array<{ id: string; kind: "image" | "file"; name: string; sizeText: string; dataUrl?: string }>
  >([]);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [showTakeOverPicker, setShowTakeOverPicker] = useState(false);
  const [showInspector, setShowInspector] = useState(true);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("diff");
  const [fileRequest, setFileRequest] = useState<{ path: string; seq: number } | null>(null);
  const [takeOverAgent, setTakeOverAgent] = useState<AgentKind>("claude");
  const [takingOver, setTakingOver] = useState(false);
  const [workspaceFiles, setWorkspaceFiles] = useState<FileEntry[]>([]);
  const [menuIndex, setMenuIndex] = useState(0);
  const [menuDismissed, setMenuDismissed] = useState(false);
  const [caretPos, setCaretPos] = useState(0);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const [inspectorWidth, setInspectorWidth] = useState<number>(() => {
    const saved = Number(localStorage.getItem("agentote.inspectorWidth"));
    return Number.isFinite(saved) && saved >= 300 ? saved : 410;
  });
  const inspectorPaneRef = useRef<HTMLElement>(null);
  const dragStartWidthRef = useRef<number>(410);
  const bottomRef = useRef<HTMLDivElement>(null);

  const chatMaxWidth = chatWidth === "compact" ? 580 : chatWidth === "wide" ? 840 : 680;

  const toggleWideInspector = () => {
    setInspectorWidth((w) => {
      const next = w >= 660 ? 410 : Math.min(760, Math.floor(window.innerWidth * 0.62));
      localStorage.setItem("agentote.inspectorWidth", String(next));
      return next;
    });
  };

  const openFileInInspector = (rawPath: string): boolean => {
    const rel = normalizeSessionFilePath(rawPath, session.cwd);
    if (!rel) return false;
    setShowInspector(true);
    setInspectorTab("files");
    setFileRequest((prev) => ({ path: rel, seq: (prev?.seq ?? 0) + 1 }));
    return true;
  };

  const handleMarkdownClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    if (!target) return;

    const copyBtn = target.closest(".md-code-copy") as HTMLButtonElement | null;
    if (copyBtn) {
      e.preventDefault();
      const code = copyBtn.getAttribute("data-copy-code") || "";
      void navigator.clipboard.writeText(code);
      const prev = copyBtn.textContent;
      copyBtn.textContent = "已复制";
      setTimeout(() => {
        copyBtn.textContent = prev || "复制";
      }, 1400);
      return;
    }

    const imgEl = target.closest("img") as HTMLImageElement | null;
    if (imgEl && imgEl.src) {
      e.preventDefault();
      setLightboxImage(imgEl.src);
      return;
    }

    const anchor = target.closest("a");
    if (anchor) {
      const href = anchor.getAttribute("href") || "";
      if (/^https?:\/\//i.test(href)) {
        e.preventDefault();
        window.open(href, "_blank", "noopener,noreferrer");
        return;
      }
      if (openFileInInspector(href) || openFileInInspector(anchor.textContent || "")) {
        e.preventDefault();
      }
      return;
    }

    const codeEl = target.closest("code");
    if (codeEl && !codeEl.closest("pre")) {
      if (openFileInInspector(codeEl.textContent || "")) {
        e.preventDefault();
      }
    }
  };

  const insertFormat = (kind: "bold" | "italic" | "code" | "list") => {
    const el = composerRef.current;
    const start = el?.selectionStart ?? draft.length;
    const end = el?.selectionEnd ?? draft.length;
    const selected = draft.slice(start, end);
    const snippets: Record<typeof kind, string> = {
      bold: selected ? `**${selected}**` : "**加粗内容**",
      italic: selected ? `*${selected}*` : "*斜体内容*",
      code: selected ? `\`${selected}\`` : "`code`",
      list: selected ? `\n- ${selected}` : "\n- 列表项",
    };
    const inserted = snippets[kind];
    const next = draft.slice(0, start) + inserted + draft.slice(end);
    onChangeDraft(next);
    requestAnimationFrame(() => {
      el?.focus();
      const pos = start + inserted.length;
      el?.setSelectionRange(pos, pos);
    });
  };

  const clampInspectorWidth = (w: number) => {
    const maxW = Math.max(600, window.innerWidth - 260);
    return Math.max(300, Math.min(maxW, w));
  };

  const handleInspectorDragStart = () => {
    dragStartWidthRef.current = inspectorWidth;
  };

  const handleInspectorDragMove = (totalDx: number) => {
    const next = clampInspectorWidth(dragStartWidthRef.current - totalDx);
    if (inspectorPaneRef.current) {
      inspectorPaneRef.current.style.width = `${next}px`;
    }
  };

  const handleInspectorDragEnd = (totalDx: number) => {
    const next = clampInspectorWidth(dragStartWidthRef.current - totalDx);
    setInspectorWidth(next);
    localStorage.setItem("agentote.inspectorWidth", String(next));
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

  // Group consecutive thinking & tool calls into nested 思考过程 -> 工具调用 -> 单条工具展开
  const blocks = useMemo<RenderBlock[]>(() => {
    const out: RenderBlock[] = [];
    let thinkBuf: string[] = [];
    let toolBuf: ToolEntry[] = [];
    let firstId = "";

    const flushActivity = () => {
      if (thinkBuf.length > 0 || toolBuf.length > 0) {
        out.push({
          kind: "activity_group",
          id: `act_${firstId}`,
          thinkings: thinkBuf,
          tools: toolBuf,
        });
        thinkBuf = [];
        toolBuf = [];
        firstId = "";
      }
    };

    for (const entry of entries) {
      if (entry.kind === "thinking") {
        if (!firstId) firstId = entry.id;
        thinkBuf.push(entry.text);
      } else if (entry.kind === "tool") {
        if (!firstId) firstId = entry.id;
        toolBuf.push(entry);
      } else {
        flushActivity();
        out.push({ kind: "entry", entry });
      }
    }
    flushActivity();
    return out;
  }, [entries]);

  const send = async () => {
    const attachmentTokens = pendingAttachments
      .map((a) => (a.kind === "image" && a.dataUrl ? `![${a.name}](${a.dataUrl})` : `@${a.name}`))
      .join("\n");
    const combined = [draft.trim(), attachmentTokens].filter(Boolean).join("\n");
    if (!combined) return;
    onChangeDraft("");
    setPendingAttachments([]);
    await onSendMessage(combined);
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
                maxWidth: chatMaxWidth,
                width: "100%",
                margin: "0 auto",
                display: "flex",
                flexDirection: "column",
                gap: 24,
              }}
            >
              {blocks.map((block) => {
                if (block.kind === "activity_group") {
                  const outerOpen = Boolean(expanded[block.id]);
                  const toolsGroupId = `${block.id}_tools`;
                  const toolsOpen = Boolean(expanded[toolsGroupId]);
                  const hasRunning = block.tools.some((t) => t.status === "running");
                  const hasError = block.tools.some((t) => t.status === "error");
                  const outerLabel = hasRunning
                    ? `思考中 · ${block.tools.length} 个工具`
                    : block.tools.length > 0
                      ? `思考过程 · ${block.tools.length} 个工具调用`
                      : "思考过程";

                  return (
                    <div key={block.id} style={{ padding: "2px 0" }}>
                      <button
                        type="button"
                        onClick={() => setExpanded((p) => ({ ...p, [block.id]: !p[block.id] }))}
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 6,
                          background: "none",
                          border: "none",
                          color: hasError
                            ? "var(--danger)"
                            : hasRunning
                              ? "var(--accent)"
                              : "var(--text-muted)",
                          cursor: "pointer",
                          padding: 0,
                          fontSize: 13,
                          fontWeight: 500,
                          lineHeight: "18px",
                        }}
                      >
                        <span>{outerLabel}</span>
                        <ChevronRight
                          size={13}
                          style={{
                            flexShrink: 0,
                            transform: outerOpen ? "rotate(90deg)" : "none",
                            transition: "transform 0.15s ease",
                          }}
                        />
                      </button>

                      {outerOpen && (
                        <div
                          style={{
                            marginTop: 8,
                            paddingLeft: 14,
                            display: "flex",
                            flexDirection: "column",
                            gap: 8,
                          }}
                        >
                          {block.thinkings.map((txt, idx) => (
                            <div
                              key={idx}
                              style={{
                                whiteSpace: "pre-wrap",
                                fontSize: 12.5,
                                lineHeight: 1.55,
                                color: "var(--text-secondary)",
                              }}
                            >
                              {txt}
                            </div>
                          ))}

                          {block.tools.length > 0 && (
                            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                              <button
                                type="button"
                                onClick={() => setExpanded((p) => ({ ...p, [toolsGroupId]: !p[toolsGroupId] }))}
                                style={{
                                  display: "inline-flex",
                                  alignItems: "center",
                                  gap: 6,
                                  background: "none",
                                  border: "none",
                                  color: "var(--text-secondary)",
                                  cursor: "pointer",
                                  padding: 0,
                                  fontSize: 12.5,
                                  fontWeight: 500,
                                  alignSelf: "flex-start",
                                }}
                              >
                                <span>调用了 {block.tools.length} 个工具</span>
                                <ChevronRight
                                  size={12}
                                  style={{
                                    flexShrink: 0,
                                    transform: toolsOpen ? "rotate(90deg)" : "none",
                                    transition: "transform 0.15s ease",
                                  }}
                                />
                              </button>

                              {toolsOpen && (
                                <div
                                  style={{
                                    paddingLeft: 14,
                                    display: "flex",
                                    flexDirection: "column",
                                    gap: 6,
                                  }}
                                >
                                  {block.tools.map((t) => {
                                    const toolOpen = Boolean(expanded[t.id]);
                                    return (
                                      <div key={t.id} style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                                        <button
                                          type="button"
                                          onClick={() => setExpanded((p) => ({ ...p, [t.id]: !p[t.id] }))}
                                          style={{
                                            display: "inline-flex",
                                            alignItems: "center",
                                            gap: 6,
                                            background: "none",
                                            border: "none",
                                            color:
                                              t.status === "error"
                                                ? "var(--danger)"
                                                : t.status === "running"
                                                  ? "var(--accent)"
                                                  : "var(--text-secondary)",
                                            cursor: "pointer",
                                            padding: "1px 0",
                                            fontSize: 12.5,
                                            textAlign: "left",
                                            maxWidth: "100%",
                                          }}
                                        >
                                          <Wrench size={12} style={{ flexShrink: 0, opacity: 0.7 }} />
                                          <span className="truncate">{formatToolSummaryLine(t)}</span>
                                          <ChevronRight
                                            size={11}
                                            style={{
                                              flexShrink: 0,
                                              opacity: 0.65,
                                              transform: toolOpen ? "rotate(90deg)" : "none",
                                              transition: "transform 0.15s ease",
                                            }}
                                          />
                                        </button>

                                        {toolOpen && (
                                          <div
                                            style={{
                                              marginLeft: 18,
                                              background: "var(--bg-code)",
                                              borderRadius: 12,
                                              padding: "8px 10px",
                                              fontFamily: "var(--font-mono)",
                                              fontSize: 11.5,
                                            }}
                                          >
                                            {t.inputSummary && (
                                              <pre style={{ margin: 0, whiteSpace: "pre-wrap", color: "var(--text-secondary)" }}>
                                                {t.inputSummary}
                                              </pre>
                                            )}
                                            {t.output && (() => {
                                              const outLines = t.output.split("\n");
                                              const isLong = outLines.length > 8 || t.output.length > 450;
                                              const showFull = Boolean(expandedToolOutputs[t.id]);
                                              const displayed =
                                                isLong && !showFull
                                                  ? `${outLines.slice(0, 6).join("\n")}\n… (${outLines.length} 行)`
                                                  : t.output;
                                              return (
                                                <div>
                                                  <pre style={{ margin: "6px 0 0", whiteSpace: "pre-wrap", color: "var(--text-primary)" }}>
                                                    {displayed}
                                                  </pre>
                                                  {isLong && (
                                                    <button
                                                      type="button"
                                                      className="btn"
                                                      style={{ marginTop: 6, padding: "2px 8px", fontSize: 11 }}
                                                      onClick={() =>
                                                        setExpandedToolOutputs((p) => ({
                                                          ...p,
                                                          [t.id]: !p[t.id],
                                                        }))
                                                      }
                                                    >
                                                      {showFull ? "收起输出" : `展开完整输出 (${outLines.length} 行)`}
                                                    </button>
                                                  )}
                                                </div>
                                              );
                                            })()}
                                          </div>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                }

                const entry = block.entry;
                if (entry.kind === "user") {
                  const images: Array<{ alt: string; src: string }> = [];
                  const files: Array<{ label: string; raw: string }> = [];
                  const seenFiles = new Set<string>();

                  // Extract markdown images ![alt](src)
                  const textWithoutImgs = entry.text.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_m, alt: string, src: string) => {
                    images.push({ alt: alt || "image", src: src.trim() });
                    return "";
                  }).trim();

                  // Extract @file or file:// or standalone file paths for pill chips
                  const fileMatches = textWithoutImgs.match(/(?:@|file:\/\/)?[^\s`'"]+\.[a-zA-Z0-9]{1,8}(?:#L\d+(?:-L?\d+)?)?/g) || [];
                  for (const tok of fileMatches) {
                    const rel = normalizeSessionFilePath(tok, session.cwd);
                    if (rel && !seenFiles.has(rel)) {
                      seenFiles.add(rel);
                      files.push({ label: rel.split("/").pop() || rel, raw: tok });
                    }
                  }

                  // Render inline bold/italic/code + clickable file tokens
                  const renderUserInline = (txt: string) => {
                    const tokens = txt.split(/(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|(?:@|file:\/\/)?[^\s`'"]+\.[a-zA-Z0-9]{1,8}(?:#L\d+(?:-L?\d+)?)?)/g);
                    return tokens.map((tok, idx) => {
                      if (!tok) return null;
                      if (tok.startsWith("**") && tok.endsWith("**") && tok.length > 4) {
                        return <strong key={idx} style={{ fontWeight: 600 }}>{tok.slice(2, -2)}</strong>;
                      }
                      if (tok.startsWith("*") && tok.endsWith("*") && tok.length > 2) {
                        return <em key={idx}>{tok.slice(1, -1)}</em>;
                      }
                      if (tok.startsWith("`") && tok.endsWith("`") && tok.length > 2) {
                        const inner = tok.slice(1, -1);
                        const rel = normalizeSessionFilePath(inner, session.cwd);
                        return (
                          <code
                            key={idx}
                            onClick={rel ? () => openFileInInspector(inner) : undefined}
                            style={{
                              fontFamily: "var(--font-mono)",
                              fontSize: "12px",
                              padding: "1px 6px",
                              borderRadius: 6,
                              background: "color-mix(in srgb, var(--bg-main) 55%, transparent)",
                              cursor: rel ? "pointer" : undefined,
                            }}
                          >
                            {inner}
                          </code>
                        );
                      }
                      const rel = normalizeSessionFilePath(tok, session.cwd);
                      if (rel) {
                        return (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => openFileInInspector(tok)}
                            title={`在右侧文件浏览器打开 ${rel}`}
                            style={{
                              display: "inline",
                              border: "none",
                              background: "color-mix(in srgb, var(--bg-main) 55%, transparent)",
                              color: "inherit",
                              fontFamily: "var(--font-mono)",
                              fontSize: "12px",
                              padding: "1px 6px",
                              borderRadius: 6,
                              cursor: "pointer",
                              textDecoration: "underline",
                              textUnderlineOffset: 3,
                            }}
                          >
                            {tok}
                          </button>
                        );
                      }
                      return <span key={idx}>{tok}</span>;
                    });
                  };

                  return (
                    <div key={entry.id} style={{ display: "flex", justifyContent: "flex-end", minWidth: 0 }}>
                      <div
                        style={{
                          background: "color-mix(in srgb, var(--primary-container) 85%, transparent)",
                          backdropFilter: "blur(12px)",
                          border: "none",
                          color: "var(--on-primary-container)",
                          padding: "12px 16px",
                          borderRadius: "28px 28px 8px 28px",
                          maxWidth: "80%",
                          minWidth: 0,
                          fontSize: "var(--font-size-base)",
                          lineHeight: "22px",
                          whiteSpace: "pre-wrap",
                          overflowWrap: "anywhere",
                          wordBreak: "break-word",
                          boxShadow: "0 2px 10px rgba(0, 0, 0, 0.08)",
                        }}
                      >
                        {textWithoutImgs && <div>{renderUserInline(textWithoutImgs)}</div>}
                        {images.map((img, i) => (
                          <img
                            key={i}
                            src={img.src}
                            alt={img.alt}
                            className="user-image-thumb"
                            onClick={() => setLightboxImage(img.src)}
                          />
                        ))}
                        {files.length > 0 && (
                          <div className="user-bubble-attachments">
                            {files.map((f, i) => (
                              <button
                                key={i}
                                type="button"
                                className="user-file-chip"
                                onClick={() => openFileInInspector(f.raw)}
                                title={`打开 ${f.raw}`}
                              >
                                <FileText size={13} />
                                <span>{f.label}</span>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                }

                if (entry.kind === "assistant") {
                  const html = renderMarkdownWithMermaid(entry.text);
                  const isLiked = Boolean(likedIds[entry.id]);
                  const isCopied = copiedId === entry.id;
                  return (
                    <div key={entry.id} style={{ padding: "2px 0" }}>
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 6,
                          marginBottom: 10,
                          fontSize: 12,
                          fontWeight: 500,
                          color: "var(--text-secondary)",
                        }}
                      >
                        <Sparkles size={15} color="var(--accent)" />
                        <span>{agentLabel(session.agent)}</span>
                      </div>
                      <div
                        className="markdown-prose"
                        onClick={handleMarkdownClick}
                        dangerouslySetInnerHTML={{ __html: html }}
                      />
                      <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 10, color: "var(--text-secondary)" }}>
                        {entry.isStreaming && (
                          <span style={{ fontSize: 11.5, color: "var(--agy)" }}>生成中…</span>
                        )}
                        <button
                          className="icon-btn"
                          title={isCopied ? "已复制" : "复制"}
                          onClick={() => {
                            void navigator.clipboard.writeText(entry.text);
                            setCopiedId(entry.id);
                            setTimeout(() => setCopiedId((cur) => (cur === entry.id ? null : cur)), 1500);
                          }}
                          style={{ color: isCopied ? "var(--accent)" : undefined }}
                        >
                          <Copy size={15} />
                        </button>
                        <button
                          className="icon-btn"
                          title="点赞"
                          onClick={() => setLikedIds((p) => ({ ...p, [entry.id]: !p[entry.id] }))}
                          style={{ color: isLiked ? "var(--accent)" : undefined }}
                        >
                          <ThumbsUp size={15} />
                        </button>
                        <button
                          className="icon-btn"
                          title="导出 Markdown"
                          onClick={() => {
                            const blob = new Blob([entry.text], { type: "text/markdown;charset=utf-8" });
                            const url = URL.createObjectURL(blob);
                            const a = document.createElement("a");
                            a.href = url;
                            a.download = `${session.title.replace(/[^\w\u4e00-\u9fa5-]+/g, "_") || "response"}.md`;
                            a.click();
                            URL.revokeObjectURL(url);
                          }}
                        >
                          <Share size={15} />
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

          {firstApproval && (() => {
            const lowerTool = firstApproval.toolName.toLowerCase();
            const lowerSum = firstApproval.summary.toLowerCase();
            const isHighRisk = [
              "rm ", "rm -", "git push", "git reset --hard", "sudo ",
              "chmod ", "chown ", "mkfs", "dd if=", "drop table", "delete from",
            ].some((p) => lowerSum.includes(p));
            const isLowRisk =
              !isHighRisk &&
              ["read", "glob", "grep", "ls", "websearch", "webfetch", "list"].some((t) =>
                lowerTool.includes(t)
              );
            const riskColor = isHighRisk
              ? "var(--danger)"
              : isLowRisk
                ? "var(--success)"
                : "var(--warning)";
            const riskLabel = isHighRisk ? "HIGH RISK" : isLowRisk ? "LOW RISK" : "REVIEW";
            return (
            <div style={{ maxWidth: 740, width: "100%", margin: "0 auto 10px", padding: "0 24px" }}>
              <div
                style={{
                  background: "var(--bg-sidebar)",
                  border: `1.5px solid ${riskColor}`,
                  borderRadius: 14,
                  padding: 14,
                  display: "flex",
                  flexDirection: "column",
                  gap: 10,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 600, fontSize: 13 }}>
                  <Hand size={15} color={riskColor} />
                  <span>{firstApproval.title}</span>
                  <span
                    style={{
                      marginLeft: "auto",
                      fontSize: 10,
                      fontWeight: 700,
                      padding: "2px 7px",
                      borderRadius: 999,
                      background: `color-mix(in srgb, ${riskColor} 16%, transparent)`,
                      color: riskColor,
                    }}
                  >
                    {riskLabel}
                  </span>
                  <span style={{ fontSize: 11, fontFamily: "monospace", color: riskColor }}>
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
                    color: isHighRisk ? "var(--danger)" : "inherit",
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
            );
          })()}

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
            <div style={{ maxWidth: chatMaxWidth, margin: "0 auto", position: "relative" }}>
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
                      <FlatSelect
                        variant="inline"
                        placement="up"
                        title="选择接管 Agent"
                        ariaLabel="选择接管 Agent"
                        value={takeOverAgent}
                        onChange={(v) => setTakeOverAgent(v as AgentKind)}
                        options={[
                          { value: "claude", label: "Claude" },
                          { value: "codex", label: "Codex" },
                          { value: "antigravity", label: "Antigravity" },
                        ]}
                      />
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
                  {pendingAttachments.length > 0 && (
                    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, marginBottom: 8 }}>
                      {pendingAttachments.map((att) => (
                        <div
                          key={att.id}
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 8,
                            padding: att.kind === "image" ? "4px 8px 4px 4px" : "6px 10px",
                            borderRadius: 14,
                            background: "var(--bg-card)",
                            color: "var(--text-primary)",
                          }}
                        >
                          {att.kind === "image" && att.dataUrl ? (
                            <img
                              src={att.dataUrl}
                              alt={att.name}
                              style={{ width: 30, height: 30, borderRadius: 8, objectFit: "cover", flexShrink: 0 }}
                            />
                          ) : (
                            <FileText size={15} color="var(--accent)" style={{ flexShrink: 0 }} />
                          )}
                          <div style={{ display: "flex", flexDirection: "column" }}>
                            <span style={{ fontSize: 12, fontWeight: 500 }}>{att.name}</span>
                            <span style={{ fontSize: 10.5, color: "var(--text-secondary)", fontVariantNumeric: "tabular-nums" }}>
                              {att.sizeText}
                            </span>
                          </div>
                          <button
                            type="button"
                            aria-label="移除附件"
                            className="icon-btn"
                            onClick={() =>
                              setPendingAttachments((prev) => prev.filter((item) => item.id !== att.id))
                            }
                          >
                            <X size={13} />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                  <textarea
                    ref={composerRef}
                    className="composer-textarea"
                    style={{ minHeight: 42, maxHeight: 130 }}
                    placeholder="输入指令、@引用文件、拖拽图片或 / 快捷命令..."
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
                    <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--text-secondary)" }}>
                      <button
                        type="button"
                        className="stitch-pill-btn"
                        style={{ padding: "4px 10px" }}
                        onClick={() => imageInputRef.current?.click()}
                        title="添加图片附件"
                      >
                        <ImageIcon size={14} />
                        <span>图片</span>
                      </button>
                      <button
                        type="button"
                        className="stitch-pill-btn"
                        style={{ padding: "4px 10px" }}
                        onClick={() => fileInputRef.current?.click()}
                        title="添加文件附件"
                      >
                        <Paperclip size={14} />
                        <span>文件</span>
                      </button>
                      <input
                        ref={imageInputRef}
                        type="file"
                        accept="image/*"
                        style={{ display: "none" }}
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (!f) return;
                          const reader = new FileReader();
                          reader.onload = () => {
                            if (typeof reader.result === "string") {
                              setPendingAttachments((prev) => [
                                ...prev,
                                {
                                  id: `${Date.now()}_${Math.random()}`,
                                  kind: "image",
                                  name: f.name,
                                  sizeText: `${Math.max(1, Math.round(f.size / 1024))} KB`,
                                  dataUrl: reader.result as string,
                                },
                              ]);
                            }
                          };
                          reader.readAsDataURL(f);
                          e.target.value = "";
                        }}
                      />
                      <input
                        ref={fileInputRef}
                        type="file"
                        style={{ display: "none" }}
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (!f) return;
                          setPendingAttachments((prev) => [
                            ...prev,
                            {
                              id: `${Date.now()}_${Math.random()}`,
                              kind: "file",
                              name: f.name,
                              sizeText: `${Math.max(1, Math.round(f.size / 1024))} KB`,
                            },
                          ]);
                          e.target.value = "";
                        }}
                      />
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 6, marginLeft: 4 }}>
                        <span className="status-dot" style={{ background: "var(--success)" }} />
                        <span>{session.model || "Default"}</span>
                      </span>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, position: "relative" }}>
                      {showTakeOverPicker && (
                        <div
                          style={{
                            position: "absolute",
                            right: 44,
                            bottom: "calc(100% + 8px)",
                            background: "var(--bg-elevated)",
                            borderRadius: 18,
                            padding: 8,
                            boxShadow: "0 12px 30px rgba(0,0,0,0.28)",
                            display: "flex",
                            alignItems: "center",
                            gap: 6,
                            zIndex: 25,
                          }}
                        >
                          <FlatSelect
                            variant="inline"
                            placement="up"
                            title="选择接管 Agent"
                            ariaLabel="选择接管 Agent"
                            value={takeOverAgent}
                            onChange={(v) => setTakeOverAgent(v as AgentKind)}
                            options={[
                              { value: "claude", label: "Claude Code" },
                              { value: "codex", label: "Codex" },
                              { value: "antigravity", label: "Antigravity" },
                              { value: "deepseek", label: "DeepSeek Harness" },
                            ]}
                          />
                          <button
                            className="stitch-pill-btn"
                            disabled={takingOver}
                            onClick={() => {
                              setShowTakeOverPicker(false);
                              void handleTakeOver();
                            }}
                          >
                            {takingOver ? "接管中…" : "确认接管"}
                          </button>
                        </div>
                      )}
                      <button
                        type="button"
                        className="stitch-pill-btn"
                        onClick={() => setShowTakeOverPicker((v) => !v)}
                        title="切换 Agent 接管当前会话"
                      >
                        <span className="status-dot" style={{ background: "var(--accent)" }} />
                        <span>接管</span>
                      </button>
                      {session.status === "running" ? (
                        <button className="btn btn-danger" onClick={() => void onCancel()}>
                          <Square size={12} /> 中断
                        </button>
                      ) : (
                        <button
                          className="submit-circle"
                          disabled={!draft.trim() && pendingAttachments.length === 0}
                          onClick={() => void send()}
                          title="发送消息"
                        >
                          <ArrowUp size={16} />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Right Docked Inspector Panel */}
        {showInspector && (
          <>
            <SplitResizer
              onDragStart={handleInspectorDragStart}
              onDragMove={handleInspectorDragMove}
              onDragEnd={handleInspectorDragEnd}
            />
            <InspectorPane
              paneRef={inspectorPaneRef}
              width={inspectorWidth}
              api={api}
              session={session}
              activeTab={inspectorTab}
              fileRequest={fileRequest}
              onChangeTab={setInspectorTab}
              onToggleWide={toggleWideInspector}
              onClose={() => setShowInspector(false)}
            />
          </>
        )}
      </div>

      {lightboxImage && (
        <div className="modal-backdrop" onClick={() => setLightboxImage(null)}>
          <img
            src={lightboxImage}
            alt="图片预览"
            style={{
              maxWidth: "88vw",
              maxHeight: "86vh",
              borderRadius: 22,
              boxShadow: "0 24px 60px rgba(0, 0, 0, 0.5)",
            }}
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </div>
  );
}
