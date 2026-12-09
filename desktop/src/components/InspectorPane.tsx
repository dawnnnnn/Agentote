import { useEffect, useMemo, useState } from "react";
import { detectLanguage, highlightLine } from "../highlight";
import { renderMarkdownWithMermaid } from "../mermaid";
import {
  FileCode2,
  Folder,
  GitBranch,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  RefreshCw,
  Sparkles,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import type { HubApi } from "../api";
import type {
  ArtifactItem,
  FileBrowserResult,
  QuickExecResult,
  SessionSummary,
  WorkspaceDiff,
} from "../types";

export type InspectorTab = "diff" | "files" | "terminal" | "artifacts";

interface InspectorPaneProps {
  width: number;
  paneRef?: React.RefObject<HTMLElement | null>;
  api: HubApi;
  session: SessionSummary;
  activeTab: InspectorTab;
  fileRequest?: { path: string; seq: number } | null;
  onChangeTab: (tab: InspectorTab) => void;
  onToggleWide?: () => void;
  onClose: () => void;
}

export function InspectorPane({
  width,
  paneRef,
  api,
  session,
  activeTab,
  fileRequest,
  onChangeTab,
  onToggleWide,
  onClose,
}: InspectorPaneProps) {
  const isWidened = width >= 660;
  const [refreshTick, setRefreshTick] = useState(0);

  return (
    <aside ref={paneRef} className="inspector-pane" style={{ width }}>
      <div className="inspector-tabs" data-tauri-drag-region>
        <button
          className={`inspector-tab ${activeTab === "diff" ? "active" : ""}`}
          onClick={() => onChangeTab("diff")}
        >
          <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
            <FileCode2 size={13} /> 变更
          </span>
        </button>
        <button
          className={`inspector-tab ${activeTab === "files" ? "active" : ""}`}
          onClick={() => onChangeTab("files")}
        >
          <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
            <Folder size={13} /> 文件
          </span>
        </button>
        <button
          className={`inspector-tab ${activeTab === "terminal" ? "active" : ""}`}
          onClick={() => onChangeTab("terminal")}
        >
          <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
            <Terminal size={13} /> 终端
          </span>
        </button>
        {session.agent === "antigravity" && (
          <button
            className={`inspector-tab ${activeTab === "artifacts" ? "active" : ""}`}
            onClick={() => onChangeTab("artifacts")}
          >
            产物
          </button>
        )}

        <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 4 }}>
          {isWidened && (
            <span
              style={{
                fontFamily: "var(--font-mono)",
                fontSize: 11.5,
                padding: "3px 10px",
                borderRadius: 999,
                background: "var(--bg-card)",
                color: "var(--accent)",
                fontVariantNumeric: "tabular-nums",
              }}
            >
              {width}px · 宽屏阅读
            </span>
          )}
          {onToggleWide && (
            <button
              className="icon-btn"
              onClick={onToggleWide}
              title={isWidened ? "恢复默认宽度" : "宽屏阅读 (760px)"}
            >
              {isWidened ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            </button>
          )}
          <button
            className="icon-btn"
            onClick={() => setRefreshTick((t) => t + 1)}
            title="刷新面板"
          >
            <RefreshCw size={14} />
          </button>
          <button
            className="icon-btn"
            onClick={() => onChangeTab(activeTab === "files" ? "diff" : "files")}
            title="更多操作"
          >
            <MoreHorizontal size={14} />
          </button>
          <button
            className="icon-btn"
            onClick={onClose}
            title="收起右侧面板"
          >
            <X size={14} />
          </button>
        </div>
      </div>

      <div key={refreshTick} style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
        {activeTab === "diff" && <DiffSubView api={api} session={session} />}
        {activeTab === "files" && (
          <FilesSubView
            api={api}
            sessionId={session.id}
            isWidened={isWidened}
            fileRequest={fileRequest}
          />
        )}
        {activeTab === "terminal" && <TerminalSubView api={api} sessionId={session.id} />}
        {activeTab === "artifacts" && <ArtifactsSubView api={api} sessionId={session.id} />}
      </div>
    </aside>
  );
}

function DiffSubView({ api, session }: { api: HubApi; session: SessionSummary }) {
  const [diff, setDiff] = useState<WorkspaceDiff | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [cleaning, setCleaning] = useState(false);

  const handleCleanupWorktree = async (deleteBranch: boolean) => {
    setCleaning(true);
    try {
      await api.cleanupWorktree(session.id, deleteBranch);
    } finally {
      setCleaning(false);
    }
  };

  const worktreeBanner = session.worktreePath ? (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 8,
        padding: "8px 12px",
        borderBottom: "1px solid var(--border)",
        background: "color-mix(in srgb, var(--accent) 8%, transparent)",
        fontSize: 12,
      }}
    >
      <GitBranch size={13} style={{ color: "var(--accent)", flexShrink: 0 }} />
      <span className="truncate" style={{ flex: 1, color: "var(--text-primary)" }}>
        {session.worktreeBranch || session.branch || "worktree"}
      </span>
      <button
        type="button"
        className="btn"
        disabled={cleaning}
        onClick={() => void handleCleanupWorktree(false)}
        title="移除 Worktree 目录，保留分支供后续提交 PR"
        style={{ padding: "3px 8px", fontSize: 11 }}
      >
        <Trash2 size={11} /> 清理目录
      </button>
      <button
        type="button"
        className="btn"
        disabled={cleaning}
        onClick={() => void handleCleanupWorktree(true)}
        title="移除 Worktree 目录并删除临时分支"
        style={{ padding: "3px 8px", fontSize: 11, color: "var(--danger)" }}
      >
        清理并删分支
      </button>
    </div>
  ) : null;

  const reload = async () => {
    setLoading(true);
    try {
      const r = await api.diff(session.id);
      setDiff(r.diff);
    } catch {
      setDiff({ cwd: session.cwd, branch: "", files: [] });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void reload();
  }, [session.id, session.changedFilesCount, session.status]);

  if (loading && !diff) {
    return <div style={{ padding: 18, fontSize: 12.5, color: "var(--text-secondary)" }}>加载变更中…</div>;
  }

  if (!diff || diff.files.length === 0) {
    return (
      <div style={{ display: "flex", flexDirection: "column", flex: 1 }}>
        {worktreeBanner}
        <div style={{ padding: 24, textAlign: "center", color: "var(--text-secondary)", fontSize: 13 }}>
          <div>当前工作区暂无未提交变更</div>
          <button className="btn" style={{ marginTop: 12 }} onClick={() => void reload()}>
            <RefreshCw size={12} /> 刷新
          </button>
        </div>
      </div>
    );
  }

  const visibleFiles = selectedFile
    ? diff.files.filter((f) => f.path === selectedFile)
    : diff.files;

  return (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
      {worktreeBanner}
      <div style={{ display: "flex", flex: 1, minHeight: 0 }}>
      {/* Left: Syntax-highlighted Diff Cards */}
      <div style={{ flex: 1, overflowY: "auto", padding: 12 }}>
        {visibleFiles.map((file) => (
          <div key={file.path} className="diff-file-card">
            <div className="diff-file-header">
              <span className="truncate" style={{ flex: 1, color: "var(--text-primary)" }}>
                {file.path}
              </span>
              <span style={{ color: "var(--success)" }}>+{file.additions}</span>
              <span style={{ color: "var(--danger)" }}>-{file.deletions}</span>
            </div>
            <div style={{ overflowX: "auto", padding: "6px 0" }}>
              {file.patch.split("\n").map((line, i) => {
                let cls = "diff-line";
                if (line.startsWith("+") && !line.startsWith("+++")) cls += " add";
                else if (line.startsWith("-") && !line.startsWith("---")) cls += " del";
                else if (line.startsWith("@@")) cls += " hunk";
                return (
                  <div key={i} className={cls}>
                    {line || " "}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {/* Right: Compact Changed Files Tree */}
      <div
        style={{
          width: 176,
          borderLeft: "1px solid var(--border-subtle)",
          overflowY: "auto",
          padding: 8,
          display: "flex",
          flexDirection: "column",
          gap: 2,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "4px 6px 8px",
            fontSize: 11.5,
            color: "var(--text-secondary)",
          }}
        >
          <span>变更文件 ({diff.files.length})</span>
          <button className="icon-btn" onClick={() => void reload()} title="刷新 Diff">
            <RefreshCw size={11} />
          </button>
        </div>

        <button
          className={`session-item ${selectedFile === null ? "active" : ""}`}
          style={{ paddingLeft: 8, fontSize: 12 }}
          onClick={() => setSelectedFile(null)}
        >
          全部文件
        </button>

        {diff.files.map((f) => {
          const name = f.path.split("/").pop() || f.path;
          return (
            <button
              key={f.path}
              className={`session-item ${selectedFile === f.path ? "active" : ""}`}
              style={{ paddingLeft: 8, fontSize: 12 }}
              onClick={() => setSelectedFile(f.path)}
              title={f.path}
            >
              <span className="truncate" style={{ flex: 1 }}>
                {name}
              </span>
              <span
                className="status-dot"
                style={{
                  background:
                    f.status === "deleted"
                      ? "var(--danger)"
                      : f.status === "added" || f.status === "untracked"
                        ? "var(--success)"
                        : "var(--warning)",
                }}
              />
            </button>
          );
        })}
      </div>
    </div>
    </div>
  );
}

function FilesSubView({
  api,
  sessionId,
  isWidened,
  fileRequest,
}: {
  api: HubApi;
  sessionId: string;
  isWidened?: boolean;
  fileRequest?: { path: string; seq: number } | null;
}) {
  const [res, setRes] = useState<FileBrowserResult | null>(null);
  const [rawMode, setRawMode] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = (p: string) => {
    setRawMode(false);
    setError(null);
    void api
      .files(sessionId, p)
      .then(setRes)
      .catch((err) => {
        setError(err instanceof Error ? err.message : String(err));
      });
  };
  useEffect(() => {
    if (fileRequest?.path) {
      load(fileRequest.path);
    } else {
      load("");
    }
  }, [sessionId]);

  useEffect(() => {
    if (fileRequest?.path) {
      load(fileRequest.path);
    }
  }, [fileRequest?.seq]);

  const goUp = () => {
    if (!res?.currentPath) return;
    const parts = res.currentPath.split("/");
    parts.pop();
    load(parts.join("/"));
  };

  const isMarkdown = Boolean(res?.currentPath && /\.md$/i.test(res.currentPath));
  const lang = useMemo(
    () => (res?.currentPath ? detectLanguage(res.currentPath) : "text"),
    [res?.currentPath]
  );
  const highlightedLines = useMemo(() => {
    if (!res?.fileContent || res.isBinary || (isMarkdown && !rawMode)) return null;
    const rawLines = res.fileContent.split("\n");
    const capped = rawLines.length > 4000 ? rawLines.slice(0, 4000) : rawLines;
    return {
      lines: capped.map((line) => highlightLine(line, lang)),
      truncatedLines: rawLines.length > 4000,
    };
  }, [isMarkdown, lang, rawMode, res?.fileContent, res?.isBinary]);

  return (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          padding: "8px 12px",
          borderBottom: "1px solid var(--border-subtle)",
          fontSize: 12,
        }}
      >
        {res?.currentPath && (
          <button className="btn" onClick={goUp}>
            上级
          </button>
        )}
        <span className="truncate" style={{ color: "var(--text-secondary)", fontFamily: "var(--font-mono)", flex: 1 }}>
          /{res?.currentPath || ""}
        </span>
        {!res?.entries && !res?.isBinary && res?.fileContent && lang !== "text" && (
          <span
            style={{
              fontFamily: "var(--font-mono)",
              fontSize: 11,
              padding: "2px 8px",
              borderRadius: 999,
              background: "var(--bg-card)",
              color: "var(--accent)",
            }}
          >
            {lang}
          </span>
        )}
        {isMarkdown && res?.fileContent && (
          <button className="btn" onClick={() => setRawMode((v) => !v)}>
            {rawMode ? "阅读视图" : "源码"}
          </button>
        )}
      </div>
      <div style={{ flex: 1, overflow: "auto", padding: 14 }}>
        {error ? (
          <div style={{ padding: 20, textAlign: "center", color: "var(--text-secondary)", fontSize: 13 }}>
            <div style={{ color: "var(--danger)", marginBottom: 10 }}>无法打开路径：{error}</div>
            <button className="btn" onClick={() => load("")}>
              返回工作区根目录
            </button>
          </div>
        ) : res?.entries ? (
          res.entries.map((entry) => (
            <button
              key={entry.path}
              className="session-item"
              style={{ paddingLeft: 10 }}
              onClick={() => load(entry.path)}
            >
              <span className="truncate" style={{ flex: 1 }}>
                {entry.isDirectory ? "📁 " : "📄 "}
                {entry.name}
              </span>
            </button>
          ))
        ) : isMarkdown && !rawMode && res?.fileContent ? (
          <div
            className="markdown-prose"
            style={isWidened ? { width: "100%", padding: "8px 12px" } : undefined}
            onClick={(e) => {
              const btn = (e.target as HTMLElement | null)?.closest(".md-code-copy") as HTMLButtonElement | null;
              if (btn) {
                e.preventDefault();
                void navigator.clipboard.writeText(btn.getAttribute("data-copy-code") || "");
                btn.textContent = "已复制";
                setTimeout(() => {
                  btn.textContent = "复制";
                }, 1400);
              }
            }}
            dangerouslySetInnerHTML={{ __html: renderMarkdownWithMermaid(res.fileContent) }}
          />
        ) : highlightedLines ? (
          <div className="code-viewer">
            {highlightedLines.lines.map((htmlLine, idx) => (
              <div key={idx} className="code-line">
                <span className="code-ln">{idx + 1}</span>
                <span
                  className="code-src"
                  dangerouslySetInnerHTML={{ __html: htmlLine || " " }}
                />
              </div>
            ))}
            {highlightedLines.truncatedLines && (
              <div style={{ padding: "8px 14px", color: "var(--text-muted)", fontSize: 12 }}>
                … 文件超过 4000 行，仅高亮前 4000 行
              </div>
            )}
          </div>
        ) : (
          <pre
            style={{
              margin: 0,
              fontSize: 12.5,
              lineHeight: 1.6,
              whiteSpace: "pre-wrap",
              overflowWrap: "anywhere",
              fontFamily: "var(--font-mono)",
            }}
          >
            {res?.isBinary ? "二进制文件" : res?.fileContent || "加载中…"}
          </pre>
        )}
      </div>
    </div>
  );
}

function stripAnsi(s: string): string {
  return s.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "");
}

function TerminalSubView({ api, sessionId }: { api: HubApi; sessionId: string }) {
  const [ptyMode, setPtyMode] = useState(true);
  const [ptyConnected, setPtyConnected] = useState(false);
  const [ptyOutput, setPtyOutput] = useState("");
  const [ptyInput, setPtyInput] = useState("");
  const [ptyWs, setPtyWs] = useState<WebSocket | null>(null);

  const [cmd, setCmd] = useState("");
  const [history, setHistory] = useState<QuickExecResult[]>([]);
  const [running, setRunning] = useState(false);

  const connectPty = () => {
    ptyWs?.close();
    const wsBase = api.baseUrl
      .replace(/^https:\/\//i, "wss://")
      .replace(/^http:\/\//i, "ws://");
    const ws = new WebSocket(
      `${wsBase}/ws/pty?sessionId=${encodeURIComponent(sessionId)}&token=${encodeURIComponent(api.token)}&cols=100&rows=28`
    );
    ws.onopen = () => setPtyConnected(true);
    ws.onmessage = (evt) => {
      try {
        const msg = JSON.parse(String(evt.data)) as { type?: string; data?: string; code?: number };
        if (msg.type === "output" && typeof msg.data === "string") {
          setPtyOutput((prev) => (prev + stripAnsi(msg.data!)).slice(-24_000));
        } else if (msg.type === "exit") {
          setPtyOutput((prev) => prev + `\n[Process exited (${msg.code ?? 0})]\n`);
          setPtyConnected(false);
        }
      } catch {
        // ignore
      }
    };
    ws.onclose = () => setPtyConnected(false);
    setPtyWs(ws);
  };

  useEffect(() => {
    if (!ptyMode) return;
    connectPty();
    return () => {
      ptyWs?.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api.baseUrl, api.token, sessionId, ptyMode]);

  const sendPtyLine = () => {
    if (!ptyWs || ptyWs.readyState !== WebSocket.OPEN) return;
    ptyWs.send(JSON.stringify({ type: "input", data: ptyInput + "\n" }));
    setPtyInput("");
  };

  const run = async (commandToRun?: string) => {
    const c = (commandToRun ?? cmd).trim();
    if (!c || running) return;
    if (!commandToRun) setCmd("");
    setRunning(true);
    try {
      const r = await api.exec(sessionId, c);
      setHistory((prev) => [r, ...prev]);
    } finally {
      setRunning(false);
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 6,
          padding: "8px 12px",
          borderBottom: "1px solid var(--border-subtle)",
          flexWrap: "wrap",
        }}
      >
        <button
          className={`btn ${ptyMode ? "btn-primary" : ""}`}
          onClick={() => setPtyMode(true)}
        >
          交互式 PTY
        </button>
        <button
          className={`btn ${!ptyMode ? "btn-primary" : ""}`}
          onClick={() => setPtyMode(false)}
        >
          快捷命令
        </button>

        {ptyMode ? (
          <>
            <span
              className="status-dot"
              style={{
                marginLeft: 6,
                background: ptyConnected ? "var(--success)" : "var(--warning)",
              }}
            />
            <button
              className="btn"
              style={{ marginLeft: "auto" }}
              onClick={() => ptyWs?.send(JSON.stringify({ type: "input", data: "\x03" }))}
            >
              Ctrl+C
            </button>
            <button className="btn" onClick={() => setPtyOutput("")}>
              清屏
            </button>
            <button className="btn" onClick={connectPty}>
              重连
            </button>
          </>
        ) : (
          ["git status -sb", "git log -5 --oneline", "ls -la"].map((preset) => (
            <button key={preset} className="btn" onClick={() => void run(preset)}>
              {preset}
            </button>
          ))
        )}
      </div>

      {ptyMode ? (
        <>
          <pre
            style={{
              flex: 1,
              margin: 0,
              padding: 12,
              overflow: "auto",
              background: "var(--bg-code)",
              color: "var(--text-primary)",
              fontFamily: "var(--font-mono)",
              fontSize: 12,
              lineHeight: 1.5,
              whiteSpace: "pre-wrap",
              overflowWrap: "anywhere",
            }}
          >
            {ptyOutput || (ptyConnected ? "PTY 已连接，输入命令回车执行…" : "正在连接 PTY…")}
          </pre>
          <div style={{ display: "flex", gap: 8, padding: 10, borderTop: "1px solid var(--border-subtle)" }}>
            <input
              value={ptyInput}
              onChange={(e) => setPtyInput(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && sendPtyLine()}
              placeholder="输入交互式终端命令（Enter 发送）…"
              style={{
                flex: 1,
                padding: "7px 10px",
                borderRadius: 8,
                border: "1px solid var(--border-strong)",
                background: "var(--bg-card)",
                color: "var(--text-primary)",
                fontFamily: "var(--font-mono)",
                fontSize: 12,
              }}
            />
            <button className="btn btn-primary" disabled={!ptyConnected} onClick={sendPtyLine}>
              发送
            </button>
          </div>
        </>
      ) : (
        <>
          <div style={{ flex: 1, overflow: "auto", padding: 12, display: "flex", flexDirection: "column", gap: 10 }}>
            {history.map((h, idx) => (
              <div key={idx} style={{ background: "var(--bg-card)", padding: 10, borderRadius: 8, fontSize: 12 }}>
                <div style={{ fontFamily: "var(--font-mono)", fontWeight: 600 }}>$ {h.command}</div>
                {h.stdout && (
                  <pre style={{ margin: "6px 0 0", whiteSpace: "pre-wrap", fontFamily: "var(--font-mono)" }}>
                    {h.stdout}
                  </pre>
                )}
                {h.stderr && (
                  <pre
                    style={{
                      margin: "6px 0 0",
                      whiteSpace: "pre-wrap",
                      color: "var(--danger)",
                      fontFamily: "var(--font-mono)",
                    }}
                  >
                    {h.stderr}
                  </pre>
                )}
              </div>
            ))}
          </div>
          <div style={{ display: "flex", gap: 8, padding: 10, borderTop: "1px solid var(--border-subtle)" }}>
            <input
              value={cmd}
              onChange={(e) => setCmd(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && void run()}
              placeholder="输入命令在工作区执行…"
              style={{
                flex: 1,
                padding: "7px 10px",
                borderRadius: 8,
                border: "1px solid var(--border-strong)",
                background: "var(--bg-card)",
                color: "var(--text-primary)",
                fontFamily: "var(--font-mono)",
                fontSize: 12,
              }}
            />
            <button className="btn btn-primary" disabled={running} onClick={() => void run()}>
              运行
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function ArtifactsSubView({ api, sessionId }: { api: HubApi; sessionId: string }) {
  const [items, setItems] = useState<ArtifactItem[]>([]);
  const [selected, setSelected] = useState<ArtifactItem | null>(null);
  const [rawMode, setRawMode] = useState(false);

  useEffect(() => {
    void api.artifacts(sessionId).then((r) => {
      setItems(r.artifacts);
      setSelected(r.artifacts[0] || null);
    });
  }, [api, sessionId]);

  if (items.length === 0) {
    return <div style={{ padding: 20, fontSize: 12.5, color: "var(--text-secondary)" }}>暂无 Antigravity 产物</div>;
  }

  return (
    <div style={{ display: "flex", flex: 1, minHeight: 0 }}>
      <div style={{ width: 165, overflowY: "auto", borderRight: "1px solid var(--border-subtle)", padding: 8 }}>
        {items.map((a) => (
          <button
            key={a.path}
            className={`session-item ${a.path === selected?.path ? "active" : ""}`}
            style={{ paddingLeft: 10 }}
            onClick={() => setSelected(a)}
          >
            <Sparkles size={12} color="var(--accent)" />
            <span className="truncate">{a.name}</span>
          </button>
        ))}
      </div>
      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}>
        {selected && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              padding: "8px 14px",
              borderBottom: "1px solid var(--border-subtle)",
              fontSize: 12,
            }}
          >
            <span className="truncate" style={{ fontFamily: "var(--font-mono)", color: "var(--text-secondary)" }}>
              {selected.name}
            </span>
            <button className="btn" onClick={() => setRawMode((v) => !v)}>
              {rawMode ? "阅读视图" : "源码"}
            </button>
          </div>
        )}
        <div style={{ flex: 1, overflow: "auto", padding: 18 }}>
          {rawMode ? (
            <pre style={{ margin: 0, fontSize: 12.5, lineHeight: 1.6, whiteSpace: "pre-wrap", fontFamily: "var(--font-mono)" }}>
              {selected?.content || ""}
            </pre>
          ) : (
            <div
              className="markdown-prose"
              dangerouslySetInnerHTML={{ __html: marked.parse(selected?.content || "") as string }}
            />
          )}
        </div>
      </div>
    </div>
  );
}
