import { useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  ChevronRight,
  Eye,
  FileCode2,
  FolderOpen,
  GitBranch,
  Hand,
  Square,
  Terminal,
} from "lucide-react";
import type { ApprovalDecision, ApprovalRequest, SessionSummary, TimelineEntry } from "../types";
import { AgentIcon, agentColor, agentLabel } from "./AgentIcon";

interface SessionViewProps {
  session: SessionSummary;
  entries: TimelineEntry[];
  approvals: ApprovalRequest[];
  suggestions: string[];
  onSendMessage: (text: string) => Promise<void>;
  onRespondApproval: (approvalId: string, decision: ApprovalDecision) => Promise<void>;
  onCancel: () => Promise<void>;
  onOpenDiff: () => void;
  onOpenFiles: () => void;
  onOpenTerminal: () => void;
  onOpenArtifacts: () => void;
}

export function SessionView({
  session,
  entries,
  approvals,
  suggestions,
  onSendMessage,
  onRespondApproval,
  onCancel,
  onOpenDiff,
  onOpenFiles,
  onOpenTerminal,
  onOpenArtifacts,
}: SessionViewProps) {
  const [draft, setDraft] = useState("");
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [entries.length]);

  const send = async () => {
    const text = draft.trim();
    if (!text) return;
    setDraft("");
    await onSendMessage(text);
  };

  const firstApproval = approvals[0];

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      <div className="drag-region" />
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 10,
          padding: "8px 20px 12px",
          borderBottom: "1px solid var(--border-subtle)",
        }}
      >
        <AgentIcon agent={session.agent} size={15} />
        <span style={{ fontWeight: 600, fontSize: 14 }}>{session.title}</span>
        <span
          style={{
            fontSize: 11.5,
            padding: "2px 8px",
            borderRadius: 999,
            background: "rgba(255,255,255,0.08)",
            color: agentColor(session.agent),
          }}
        >
          {agentLabel(session.agent)}
        </span>
        {session.branch && (
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              fontSize: 12,
              color: "var(--text-secondary)",
            }}
          >
            <GitBranch size={12} />
            {session.branch}
          </span>
        )}
        <span
          className="truncate"
          style={{ fontSize: 11.5, color: "var(--text-muted)", fontFamily: "monospace", flex: 1 }}
        >
          {session.cwd}
        </span>

        <button className="btn" onClick={onOpenFiles}>
          <FolderOpen size={13} /> 文件
        </button>
        <button className="btn" onClick={onOpenTerminal}>
          <Terminal size={13} /> 终端
        </button>
        {session.agent === "antigravity" && (
          <button className="btn" onClick={onOpenArtifacts}>
            产物
          </button>
        )}
        <button className="btn" onClick={onOpenDiff}>
          <FileCode2 size={13} /> Diff
        </button>
      </div>

      <div style={{ flex: 1, overflowY: "auto", padding: "20px 24px" }}>
        <div
          style={{
            maxWidth: 820,
            margin: "0 auto",
            display: "flex",
            flexDirection: "column",
            gap: 12,
          }}
        >
          {entries.map((entry) => {
            if (entry.kind === "user") {
              return (
                <div key={entry.id} style={{ display: "flex", justifyContent: "flex-end" }}>
                  <div
                    style={{
                      background: "var(--accent)",
                      color: "#fff",
                      padding: "10px 14px",
                      borderRadius: 14,
                      maxWidth: "75%",
                      fontSize: 13.5,
                      whiteSpace: "pre-wrap",
                    }}
                  >
                    {entry.text}
                  </div>
                </div>
              );
            }

            if (entry.kind === "assistant") {
              return (
                <div
                  key={entry.id}
                  style={{
                    background: "var(--bg-card)",
                    border: "1px solid var(--border-subtle)",
                    padding: "12px 16px",
                    borderRadius: 14,
                    fontSize: 13.5,
                    lineHeight: 1.6,
                    whiteSpace: "pre-wrap",
                  }}
                >
                  {entry.text}
                  {entry.isStreaming && (
                    <span style={{ color: "var(--text-secondary)", marginLeft: 6 }}>▍</span>
                  )}
                </div>
              );
            }

            if (entry.kind === "thinking") {
              const open = Boolean(expanded[entry.id]);
              return (
                <div
                  key={entry.id}
                  style={{
                    background: "rgba(255,255,255,0.03)",
                    borderRadius: 10,
                    padding: "8px 12px",
                    fontSize: 12,
                    color: "var(--text-secondary)",
                  }}
                >
                  <button
                    onClick={() => setExpanded((p) => ({ ...p, [entry.id]: !p[entry.id] }))}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                      background: "none",
                      border: "none",
                      color: "inherit",
                      cursor: "pointer",
                      padding: 0,
                      fontSize: 12,
                    }}
                  >
                    <ChevronRight
                      size={13}
                      style={{ transform: open ? "rotate(90deg)" : "none", transition: "0.15s" }}
                    />
                    Thinking
                  </button>
                  {open && (
                    <div style={{ marginTop: 8, whiteSpace: "pre-wrap" }}>{entry.text}</div>
                  )}
                </div>
              );
            }

            if (entry.kind === "tool") {
              const open = Boolean(expanded[entry.id]);
              const color =
                entry.status === "error"
                  ? "var(--danger)"
                  : entry.status === "running"
                    ? "var(--agy)"
                    : "var(--success)";
              return (
                <div
                  key={entry.id}
                  style={{
                    background: "rgba(255,255,255,0.04)",
                    border: "1px solid var(--border-subtle)",
                    borderRadius: 10,
                    padding: "8px 12px",
                    fontSize: 12,
                  }}
                >
                  <button
                    onClick={() => setExpanded((p) => ({ ...p, [entry.id]: !p[entry.id] }))}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                      width: "100%",
                      background: "none",
                      border: "none",
                      color: "var(--text-primary)",
                      cursor: "pointer",
                      padding: 0,
                      fontSize: 12,
                    }}
                  >
                    <span className="status-dot" style={{ background: color }} />
                    <span style={{ fontFamily: "monospace", fontWeight: 600 }}>{entry.name}</span>
                    <span className="truncate" style={{ color: "var(--text-secondary)", flex: 1, textAlign: "left" }}>
                      {entry.inputSummary.replace(/\n/g, " ")}
                    </span>
                  </button>
                  {open && (
                    <div
                      style={{
                        marginTop: 8,
                        paddingTop: 8,
                        borderTop: "1px solid var(--border-subtle)",
                        fontFamily: "monospace",
                        fontSize: 11.5,
                        whiteSpace: "pre-wrap",
                        color: "var(--text-secondary)",
                      }}
                    >
                      {entry.inputSummary}
                      {entry.output ? `\n\n${entry.output}` : ""}
                    </div>
                  )}
                </div>
              );
            }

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
          })}
          <div ref={bottomRef} />
        </div>
      </div>

      {firstApproval && (
        <div style={{ maxWidth: 820, width: "100%", margin: "0 auto 12px", padding: "0 24px" }}>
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
            maxWidth: 820,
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

      <div
        style={{
          borderTop: "1px solid var(--border-subtle)",
          padding: "12px 24px",
          background: "var(--bg-main)",
        }}
      >
        <div style={{ maxWidth: 820, margin: "0 auto" }}>
          {session.readOnly ? (
            <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5, color: "var(--text-secondary)" }}>
              <Eye size={14} color="var(--agy)" />
              <span>Antigravity 桌面端实时镜像 · 自动同步本地对话与产物</span>
              <button className="btn" style={{ marginLeft: "auto" }} onClick={onOpenArtifacts}>
                查看 Artifacts
              </button>
            </div>
          ) : (
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <input
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void send();
                  }
                }}
                placeholder={`给 ${agentLabel(session.agent)} 发送指令…`}
                style={{
                  flex: 1,
                  padding: "10px 14px",
                  borderRadius: 12,
                  border: "1px solid var(--border-strong)",
                  background: "var(--bg-card)",
                  color: "var(--text-primary)",
                  fontSize: 13.5,
                  outline: "none",
                }}
              />
              {session.status === "running" ? (
                <button className="btn btn-danger" onClick={() => void onCancel()}>
                  <Square size={13} /> 中断
                </button>
              ) : (
                <button
                  className="submit-circle"
                  disabled={!draft.trim()}
                  onClick={() => void send()}
                >
                  <ArrowUp size={15} />
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
