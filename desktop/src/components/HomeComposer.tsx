import { useEffect, useRef, useState } from "react";
import { ArrowUp, Folder, GitBranch, MoreHorizontal, Plus, Sparkles } from "lucide-react";
import type { AgentKind, SessionSummary, WorkspaceOption } from "../types";
import { pickWorkspaceDirectory } from "../api";
import { agentLabel } from "./AgentIcon";
import { FlatSelect } from "./FlatSelect";

interface HomeComposerProps {
  deviceName: string;
  cwd: string;
  workspaces: WorkspaceOption[];
  activeSessions?: SessionSummary[];
  loadBranches?: (cwd: string) => Promise<string[]>;
  onChangeCwd: (cwd: string) => void;
  onCreateSession: (opts: {
    agent: AgentKind;
    cwd: string;
    prompt: string;
    model?: string;
    worktree?: boolean;
    baseBranch?: string;
    permissionMode?: string;
  }) => Promise<void>;
}

export function HomeComposer({
  deviceName,
  cwd,
  workspaces,
  activeSessions = [],
  loadBranches,
  onChangeCwd,
  onCreateSession,
}: HomeComposerProps) {
  const [prompt, setPrompt] = useState("");
  const [agent, setAgent] = useState<AgentKind>("claude");
  const [permissionMode, setPermissionMode] = useState("default");
  const [worktree, setWorktree] = useState(false);
  const [baseBranch, setBaseBranch] = useState("");
  const [branches, setBranches] = useState<string[]>([]);
  const [model, setModel] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const moreMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!showMoreMenu) return;
    const onDown = (e: MouseEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target as Node)) {
        setShowMoreMenu(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    const sameDirRunning = activeSessions.some(
    (s) =>
      s.status === "running" &&
      !s.worktreePath &&
      (s.cwd === cwd.trim() || s.repoRoot === cwd.trim())
  );

  return () => document.removeEventListener("mousedown", onDown);
  }, [showMoreMenu]);

  useEffect(() => {
    if (!worktree || !cwd.trim() || !loadBranches) {
      setBranches([]);
      return;
    }
    let cancelled = false;
    void loadBranches(cwd.trim())
      .then((list) => {
        if (!cancelled) setBranches(list);
      })
      .catch(() => {
        if (!cancelled) setBranches([]);
      });
    return () => {
      cancelled = true;
    };
  }, [worktree, cwd, loadBranches]);

  const canSubmit = prompt.trim().length > 0 && cwd.trim().length > 0 && !submitting;

  const modelOptions =
    agent === "claude"
      ? [
          { value: "", label: "Default (recommended)" },
          { value: "opus", label: "Claude Opus 4" },
          { value: "sonnet", label: "Claude Sonnet 4" },
          { value: "haiku", label: "Claude Haiku" },
        ]
      : agent === "codex"
      ? [
          { value: "", label: "Codex Default" },
          { value: "o3", label: "o3" },
          { value: "gpt-5", label: "GPT-5" },
        ]
      : agent === "antigravity"
      ? [
          { value: "", label: "Antigravity Default" },
          { value: "gemini-2.5-pro", label: "Gemini 2.5 Pro" },
        ]
      : [
          { value: "", label: "DeepSeek Default" },
          { value: "deepseek-reasoner", label: "DeepSeek Reasoner" },
          { value: "deepseek-chat", label: "DeepSeek Chat" },
        ];

  const submit = async () => {
    const text = prompt.trim();
    if (!text || !cwd.trim()) return;
    setSubmitting(true);
    setError(null);
    try {
      await onCreateSession({
        agent,
        cwd: cwd.trim(),
        prompt: text,
        model: model || undefined,
        worktree,
        baseBranch: worktree && baseBranch ? baseBranch : undefined,
        permissionMode,
      });
      setPrompt("");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSubmitting(false);
    }
  };

  const handleBrowse = async () => {
    const picked = await pickWorkspaceDirectory(cwd);
    if (picked) onChangeCwd(picked);
  };

  const sameDirRunning = activeSessions.some(
    (s) =>
      s.status === "running" &&
      !s.worktreePath &&
      (s.cwd === cwd.trim() || s.repoRoot === cwd.trim())
  );

  return (
    <div
      style={{
        flex: 1,
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        background: "var(--bg-main)",
        minWidth: 0,
        position: "relative",
        overflowY: "auto",
      }}
    >
      {/* Top Bar matching Stitch node_3348974924572832383 */}
      <header
        data-tauri-drag-region
        style={{
          position: "sticky",
          top: 0,
          zIndex: 10,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "12px 24px",
          background: "color-mix(in srgb, var(--bg-main) 75%, transparent)",
          backdropFilter: "blur(20px)",
        }}
      >
        <div
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            padding: "5px 12px",
            borderRadius: 999,
            background: "color-mix(in srgb, var(--bg-card) 85%, transparent)",
            color: "var(--text-secondary)",
            fontSize: 12.5,
            fontWeight: 500,
          }}
        >
          <span
            style={{
              width: 8,
              height: 8,
              borderRadius: "50%",
              background: "var(--success)",
              flexShrink: 0,
            }}
          />
          <span>{deviceName} · 在线</span>
        </div>

        <div ref={moreMenuRef} style={{ position: "relative" }}>
          <div
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              padding: 4,
              borderRadius: 999,
              background: "color-mix(in srgb, var(--bg-card) 85%, transparent)",
              backdropFilter: "blur(12px)",
              boxShadow: "0 1px 4px rgba(0, 0, 0, 0.08)",
            }}
          >
            <button
              type="button"
              className="icon-btn"
              title="选择工作目录"
              aria-label="选择工作目录"
              onClick={() => void handleBrowse()}
              style={{ width: 32, height: 32, borderRadius: "50%" }}
            >
              <Folder size={17} />
            </button>
            <button
              type="button"
              className="icon-btn"
              title="更多会话选项"
              aria-label="更多会话选项"
              onClick={() => setShowMoreMenu((v) => !v)}
              style={{ width: 32, height: 32, borderRadius: "50%" }}
            >
              <MoreHorizontal size={17} />
            </button>
          </div>

          {showMoreMenu && (
            <div
              className="flat-dropdown-menu align-right is-down"
              style={{ minWidth: 196 }}
            >
              <div className="flat-dropdown-group">权限模式</div>
              {(
                [
                  ["default", "询问权限"],
                  ["acceptEdits", "自动接受编辑"],
                  ["plan", "仅规划 (Plan)"],
                ] as const
              ).map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  className={`flat-dropdown-option ${permissionMode === val ? "is-selected" : ""}`}
                  onClick={() => {
                    setPermissionMode(val);
                    setShowMoreMenu(false);
                  }}
                >
                  <span className="flat-dropdown-option-label">{label}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </header>

      {/* Centered New Session Canvas */}
      <div
        style={{
          flex: 1,
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          width: "100%",
          maxWidth: 688,
          margin: "0 auto",
          padding: "0 24px 32px",
          gap: 32,
        }}
      >
        {/* Hero Device Identity */}
        <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 8 }}>
          <div
            style={{
              width: 44,
              height: 44,
              borderRadius: 18,
              background: "color-mix(in srgb, var(--primary-container) 75%, transparent)",
              color: "var(--accent)",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Sparkles size={22} />
          </div>
          <h1
            style={{
              margin: 0,
              fontFamily: "var(--font-headline)",
              fontSize: 30,
              lineHeight: 1.25,
              fontWeight: 600,
              color: "var(--text-primary)",
              borderBottom: "2px solid color-mix(in srgb, var(--accent) 40%, transparent)",
              paddingBottom: 6,
            }}
          >
            {deviceName}
          </h1>
          <p
            style={{
              margin: "4px 0 0",
              fontSize: 15,
              lineHeight: 1.5,
              color: "var(--text-secondary)",
            }}
          >
            选择工作目录、Agent Harness 与模型，立即发起新会话。
          </p>
        </div>

        {/* Workspace Controls + Liquid Glass Composer */}
        <section
          aria-label="新建会话配置与输入"
          style={{ display: "flex", flexDirection: "column", gap: 12 }}
        >
          {/* Controls Row: Directory + Harness + Model */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
              flexWrap: "wrap",
            }}
          >
            <div style={{ display: "inline-flex", alignItems: "center", gap: 6, minWidth: 0 }}>
              <Folder size={16} color="var(--text-secondary)" />
              <span style={{ fontSize: 13, fontWeight: 500, color: "var(--text-primary)", flexShrink: 0 }}>
                工作目录
              </span>
              <FlatSelect
                variant="inline"
                ariaLabel="工作目录"
                style={{
                  background: "transparent",
                  padding: "3px 8px",
                  color: "var(--text-secondary)",
                  fontFamily: "var(--font-mono)",
                  fontSize: 12.5,
                  maxWidth: 260,
                }}
                menuStyle={{ minWidth: 280 }}
                value={workspaces.some((w) => w.path === cwd) ? cwd : "__custom__"}
                onChange={(v) => {
                  if (v === "__browse__") {
                    void handleBrowse();
                  } else if (v !== "__custom__") {
                    onChangeCwd(v);
                  }
                }}
                options={[
                  ...workspaces.map((ws) => ({ value: ws.path, label: ws.path })),
                  ...(!workspaces.some((w) => w.path === cwd)
                    ? [{ value: "__custom__", label: cwd }]
                    : []),
                  { value: "__browse__", label: "选择其他文件夹…" },
                ]}
              />
            </div>

            <div style={{ display: "inline-flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <FlatSelect
                variant="inline"
                align="right"
                ariaLabel="选择 Agent Harness"
                style={{ borderRadius: 999, padding: "5px 12px" }}
                value={agent}
                onChange={(v) => {
                  setAgent(v as AgentKind);
                  setModel("");
                }}
                options={[
                  { value: "claude", label: agentLabel("claude") },
                  { value: "codex", label: agentLabel("codex") },
                  { value: "antigravity", label: agentLabel("antigravity") },
                  { value: "deepseek", label: agentLabel("deepseek") },
                ]}
              />

              <FlatSelect
                variant="inline"
                align="right"
                ariaLabel="选择模型"
                style={{
                  borderRadius: 999,
                  padding: "5px 12px",
                  background: "color-mix(in srgb, var(--primary-container) 75%, transparent)",
                  color: "var(--on-primary-container)",
                }}
                value={model}
                onChange={setModel}
                options={modelOptions}
              />
            </div>
          </div>

          {/* Liquid Glass Task Composer Card */}
          <div
            className="composer-box"
            style={{
              borderRadius: 28,
              padding: 16,
              gap: 12,
              background: "color-mix(in srgb, var(--bg-surface-container-low) 92%, transparent)",
              backdropFilter: "blur(20px)",
              boxShadow: "0 10px 30px rgba(0, 0, 0, 0.10)",
              border: "none",
            }}
          >
            <textarea
              className="composer-textarea"
              rows={3}
              placeholder="描述你的任务..."
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                  e.preventDefault();
                  void submit();
                }
              }}
              style={{ minHeight: 72, padding: 0 }}
            />

            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                paddingTop: 4,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <button
                  type="button"
                  className="icon-btn"
                  title="选择工作目录或附加"
                  aria-label="选择工作目录"
                  onClick={() => void handleBrowse()}
                  style={{ width: 36, height: 36, borderRadius: "50%" }}
                >
                  <Plus size={18} />
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => setWorktree((v) => !v)}
                  title="在独立的 Git Worktree 分支中运行，避免多会话冲突"
                  style={{
                    borderRadius: 999,
                    padding: "4px 10px",
                    fontSize: 12,
                    background: worktree
                      ? "color-mix(in srgb, var(--accent) 18%, transparent)"
                      : "transparent",
                    color: worktree ? "var(--accent)" : "var(--text-secondary)",
                    borderColor: worktree ? "var(--accent)" : "var(--border)",
                  }}
                >
                  <GitBranch size={12} />
                  {worktree ? "Worktree 已开启" : "Worktree 隔离"}
                </button>
                {worktree && branches.length > 0 && (
                  <FlatSelect
                    className="composer-pill-select"
                    style={{ borderRadius: 999, padding: "4px 10px", fontSize: 12 }}
                    value={baseBranch}
                    onChange={setBaseBranch}
                    options={[
                      { value: "", label: "基于当前 HEAD" },
                      ...branches.map((b) => ({ value: b, label: `基于 ${b}` })),
                    ]}
                  />
                )}
                <span style={{ fontSize: 12, color: "var(--text-muted)" }}>
                  支持 ⌘/Ctrl + Enter 发送{permissionMode !== "default" ? ` · 权限: ${permissionMode}` : ""}
                </span>
              </div>

              <button
                type="button"
                className="submit-circle"
                disabled={!canSubmit}
                onClick={() => void submit()}
                title="创建并发送会话 (⌘/Ctrl + Enter)"
                style={{
                  width: 36,
                  height: 36,
                  background: canSubmit ? "var(--accent)" : "var(--bg-surface-container-highest)",
                  color: canSubmit ? "var(--on-accent)" : "var(--text-muted)",
                }}
              >
                <ArrowUp size={16} strokeWidth={2.5} />
              </button>
            </div>
            {sameDirRunning && !worktree && (
              <div
                style={{
                  fontSize: 11.5,
                  color: "var(--warning)",
                  padding: "2px 6px 0",
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                }}
              >
                <span>当前目录已有运行中的会话，建议开启 Worktree 隔离避免文件冲突</span>
                <button
                  type="button"
                  className="btn"
                  style={{ padding: "2px 8px", fontSize: 11 }}
                  onClick={() => setWorktree(true)}
                >
                  一键开启
                </button>
              </div>
            )}
          </div>

          {error && (
            <div style={{ fontSize: 12.5, color: "var(--danger)", paddingLeft: 4 }}>{error}</div>
          )}
        </section>
      </div>

      {/* Subtle Bottom Spacer */}
      <div style={{ height: 24 }} />
    </div>
  );
}
