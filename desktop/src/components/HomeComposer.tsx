import { useState } from "react";
import { ArrowUp, ChevronDown, Folder, Monitor } from "lucide-react";
import type { AgentKind, WorkspaceOption } from "../types";
import { pickWorkspaceDirectory } from "../api";
import { agentLabel } from "./AgentIcon";

interface HomeComposerProps {
  deviceName: string;
  cwd: string;
  workspaces: WorkspaceOption[];
  onChangeCwd: (cwd: string) => void;
  onCreateSession: (opts: {
    agent: AgentKind;
    cwd: string;
    prompt: string;
    model?: string;
    permissionMode?: string;
  }) => Promise<void>;
}

export function HomeComposer({
  deviceName,
  cwd,
  workspaces,
  onChangeCwd,
  onCreateSession,
}: HomeComposerProps) {
  const [prompt, setPrompt] = useState("");
  const [agent, setAgent] = useState<AgentKind>("claude");
  const [permissionMode, setPermissionMode] = useState("default");
  const [model, setModel] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canSubmit = prompt.trim().length > 0 && cwd.trim().length > 0 && !submitting;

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

  return (
    <div className="home-center" style={{ position: "relative" }}>
      <div
        className="drag-region"
        data-tauri-drag-region
        style={{ position: "absolute", top: 0, left: 0, right: 0 }}
      />
      <h1 className="home-title">Agent 应该从哪里开始？</h1>

      <div className="composer-box">
        <textarea
          className="composer-textarea"
          placeholder="描述任务..."
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
              e.preventDefault();
              void submit();
            }
          }}
        />

        <div className="composer-toolbar">
          <div className="composer-controls">
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                fontSize: 12.5,
                color: "var(--text-secondary)",
              }}
            >
              <Monitor size={13} />
              <span>{deviceName}</span>
              <span>·</span>
            </span>

            <select
              className="inline-select"
              value={agent}
              onChange={(e) => setAgent(e.target.value as AgentKind)}
            >
              <option value="claude">{agentLabel("claude")}</option>
              <option value="codex">{agentLabel("codex")}</option>
              <option value="antigravity">{agentLabel("antigravity")}</option>
            </select>

            {agent === "claude" && (
              <>
                <select
                  className="inline-select"
                  value={permissionMode}
                  onChange={(e) => setPermissionMode(e.target.value)}
                >
                  <option value="default">询问权限</option>
                  <option value="acceptEdits">自动接受编辑</option>
                  <option value="plan">仅规划 (Plan)</option>
                </select>

                <select
                  className="inline-select"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                >
                  <option value="">Default (recommended)</option>
                  <option value="sonnet">Sonnet</option>
                  <option value="opus">Opus</option>
                  <option value="haiku">Haiku</option>
                </select>
              </>
            )}
          </div>

          <button
            className="submit-circle"
            disabled={!canSubmit}
            onClick={() => void submit()}
            title="发送 (⌘/Ctrl + Enter)"
          >
            <ArrowUp size={15} strokeWidth={2.5} />
          </button>
        </div>
      </div>

      <div style={{ width: "100%", maxWidth: 660, display: "flex", alignItems: "center", gap: 10 }}>
        <div className="dir-pill">
          <Folder size={14} color="var(--text-secondary)" />
          <span style={{ fontWeight: 500 }}>项目目录</span>
          <select
            className="inline-select"
            style={{ padding: "0 4px", color: "var(--text-secondary)", maxWidth: 340 }}
            value={workspaces.some((w) => w.path === cwd) ? cwd : "__custom__"}
            onChange={(e) => {
              if (e.target.value === "__browse__") {
                void handleBrowse();
              } else if (e.target.value !== "__custom__") {
                onChangeCwd(e.target.value);
              }
            }}
          >
            {workspaces.map((ws) => (
              <option key={ws.path} value={ws.path}>
                {ws.path}
              </option>
            ))}
            {!workspaces.some((w) => w.path === cwd) && (
              <option value="__custom__">{cwd}</option>
            )}
            <option value="__browse__">选择其他文件夹…</option>
          </select>
          <ChevronDown size={13} color="var(--text-secondary)" onClick={() => void handleBrowse()} />
        </div>

        <button className="btn" style={{ marginTop: 12 }} onClick={() => void handleBrowse()}>
          浏览…
        </button>
      </div>

      {error && (
        <div style={{ marginTop: 12, fontSize: 12.5, color: "var(--danger)" }}>{error}</div>
      )}
    </div>
  );
}
