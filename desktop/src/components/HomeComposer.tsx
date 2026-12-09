import { useState } from "react";
import { ArrowUp, Folder, Monitor } from "lucide-react";
import type { AgentKind, WorkspaceOption } from "../types";
import { pickWorkspaceDirectory } from "../api";
import { agentLabel } from "./AgentIcon";
import { FlatSelect } from "./FlatSelect";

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

            <FlatSelect
              variant="inline"
              ariaLabel="选择 Agent"
              value={agent}
              onChange={(v) => setAgent(v as AgentKind)}
              options={[
                { value: "claude", label: agentLabel("claude") },
                { value: "codex", label: agentLabel("codex") },
                { value: "antigravity", label: agentLabel("antigravity") },
              ]}
            />

            {agent === "claude" && (
              <>
                <FlatSelect
                  variant="inline"
                  ariaLabel="权限模式"
                  value={permissionMode}
                  onChange={setPermissionMode}
                  options={[
                    { value: "default", label: "询问权限" },
                    { value: "acceptEdits", label: "自动接受编辑" },
                    { value: "plan", label: "仅规划 (Plan)" },
                  ]}
                />

                <FlatSelect
                  variant="inline"
                  ariaLabel="选择模型"
                  value={model}
                  onChange={setModel}
                  options={[
                    { value: "", label: "Default (recommended)" },
                    { value: "sonnet", label: "Sonnet" },
                    { value: "opus", label: "Opus" },
                    { value: "haiku", label: "Haiku" },
                  ]}
                />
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
          <FlatSelect
            variant="inline"
            ariaLabel="项目目录"
            style={{ background: "transparent", padding: "2px 6px", color: "var(--text-secondary)", maxWidth: 340 }}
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
