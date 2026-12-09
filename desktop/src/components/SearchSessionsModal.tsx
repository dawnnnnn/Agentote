import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, FileText, Monitor, Search, X } from "lucide-react";
import type { AgentKind, HostProfile, SessionSummary, TimelineEntry } from "../types";
import { AgentIcon, agentLabel } from "./AgentIcon";

interface SearchSessionsModalProps {
  sessions: SessionSummary[];
  hosts: HostProfile[];
  activeHostId: string;
  deviceName: string;
  timelines: Record<string, TimelineEntry[]>;
  onSelectSession: (sessionId: string) => void;
  onClose: () => void;
}

function formatRelativeTime(iso?: string): string {
  if (!iso) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000));
  if (diffSec < 60) return `${diffSec}s`;
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `${min}m`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h`;
  const day = Math.floor(hr / 24);
  return `${day}d`;
}

export function SearchSessionsModal({
  sessions,
  hosts,
  activeHostId,
  deviceName,
  timelines,
  onSelectSession,
  onClose,
}: SearchSessionsModalProps) {
  const [query, setQuery] = useState("");
  const [agentFilter, setAgentFilter] = useState<"all" | AgentKind>("all");
  const [selectedId, setSelectedId] = useState<string>(sessions[0]?.id || "");
  const [copiedLink, setCopiedLink] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const activeHostName = useMemo(() => {
    const h = hosts.find((item) => item.id === activeHostId);
    return h?.isLocal ? deviceName : h?.name || deviceName;
  }, [activeHostId, deviceName, hosts]);

  const enriched = useMemo(() => {
    return sessions.map((s) => {
      const project = s.cwd.split(/[/\\]/).filter(Boolean).pop() || s.cwd;
      const entries = timelines[s.id] || [];
      const textBlob = entries
        .map((e) => {
          if (e.kind === "user" || e.kind === "assistant" || e.kind === "thinking") return e.text;
          if (e.kind === "tool") return `${e.name} ${e.inputSummary}`;
          return "";
        })
        .join(" ");

      const fileMatches = textBlob.match(/(?:@|file:\/\/)?[A-Za-z0-9_./-]+\.[A-Za-z0-9]{1,6}\b/g) || [];
      const files = Array.from(new Set(fileMatches.map((f) => f.replace(/^@/, "")))).slice(0, 4);

      const snippet = s.lastMessagePreview || entries.find((e) => e.kind === "assistant")?.text || s.cwd;
      const excerpt =
        entries
          .slice()
          .reverse()
          .find((e) => e.kind === "assistant" || e.kind === "user")?.text ||
        s.lastMessagePreview ||
        `工作区目录：${s.cwd}`;

      return {
        session: s,
        project,
        files,
        snippet: snippet.replace(/\s+/g, " ").trim(),
        excerpt: excerpt.slice(0, 260),
        searchable: `${s.title} ${project} ${s.cwd} ${s.lastMessagePreview || ""} ${textBlob}`.toLowerCase(),
      };
    });
  }, [sessions, timelines]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return enriched.filter((item) => {
      const matchAgent = agentFilter === "all" || item.session.agent === agentFilter;
      const matchQuery = !q || item.searchable.includes(q);
      return matchAgent && matchQuery;
    });
  }, [agentFilter, enriched, query]);

  useEffect(() => {
    if (!filtered.some((item) => item.session.id === selectedId)) {
      setSelectedId(filtered[0]?.session.id || "");
    }
  }, [filtered, selectedId]);

  const current = filtered.find((item) => item.session.id === selectedId) || filtered[0] || null;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }
      if (filtered.length === 0) return;
      const idx = filtered.findIndex((item) => item.session.id === selectedId);
      if (e.key === "ArrowDown") {
        e.preventDefault();
        const next = filtered[(idx + 1) % filtered.length];
        if (next) setSelectedId(next.session.id);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        const prev = filtered[(idx - 1 + filtered.length) % filtered.length];
        if (prev) setSelectedId(prev.session.id);
      } else if (e.key === "Enter" && current) {
        e.preventDefault();
        onSelectSession(current.session.id);
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [current, filtered, onClose, onSelectSession, selectedId]);

  const filterChips: Array<{ id: "all" | AgentKind; label: string }> = [
    { id: "all", label: "全部" },
    { id: "claude", label: "Claude Code" },
    { id: "codex", label: "Codex" },
    { id: "antigravity", label: "Antigravity" },
    { id: "deepseek", label: "DeepSeek" },
  ];

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="search-modal-title"
        className="modal-card wide settings-card"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header + Search Input + Filter Chips */}
        <header
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 12,
            padding: "16px 24px 12px",
            background: "color-mix(in srgb, var(--bg-card) 75%, transparent)",
            flexShrink: 0,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <h1 id="search-modal-title" style={{ margin: 0, fontFamily: "var(--font-headline)", fontSize: 17, fontWeight: 600 }}>
                搜索会话
              </h1>
              <span
                style={{
                  fontFamily: "var(--font-mono)",
                  fontSize: 11.5,
                  padding: "2px 6px",
                  borderRadius: 6,
                  background: "var(--bg-elevated)",
                  color: "var(--text-secondary)",
                }}
              >
                ⌘K
              </span>
            </div>
            <button
              type="button"
              aria-label="关闭搜索窗口"
              onClick={onClose}
              style={{
                width: 32,
                height: 32,
                borderRadius: "50%",
                border: "none",
                background: "var(--bg-elevated)",
                color: "var(--text-secondary)",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                cursor: "pointer",
              }}
            >
              <X size={16} />
            </button>
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 10,
              padding: "10px 14px",
              borderRadius: 22,
              background: "var(--bg-surface-container-low)",
            }}
          >
            <Search size={18} color="var(--accent)" style={{ flexShrink: 0 }} />
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索会话标题、消息内容、项目或文件路径..."
              style={{
                flex: 1,
                border: "none",
                outline: "none",
                background: "transparent",
                color: "var(--text-primary)",
                fontSize: 14,
              }}
            />
            {query && (
              <button
                type="button"
                aria-label="清空搜索"
                className="icon-btn"
                onClick={() => {
                  setQuery("");
                  inputRef.current?.focus();
                }}
              >
                <X size={15} />
              </button>
            )}
          </div>

          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              {filterChips.map((chip) => {
                const active = agentFilter === chip.id;
                return (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={() => setAgentFilter(chip.id)}
                    style={{
                      border: "none",
                      borderRadius: 999,
                      padding: "4px 12px",
                      fontSize: 12,
                      fontWeight: 500,
                      cursor: "pointer",
                      background: active ? "var(--primary-container)" : "var(--bg-elevated)",
                      color: active ? "var(--on-primary-container)" : "var(--text-secondary)",
                      transition: "background 0.12s ease-out",
                    }}
                  >
                    {chip.label}
                  </button>
                );
              })}
            </div>
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 5,
                padding: "4px 10px",
                borderRadius: 999,
                background: "var(--bg-elevated)",
                color: "var(--text-secondary)",
                fontSize: 11.5,
                flexShrink: 0,
              }}
            >
              <Monitor size={13} />
              <span>{activeHostName}</span>
            </span>
          </div>
        </header>

        {/* Body: Left Results List + Right Quick Preview */}
        <div style={{ flex: 1, minHeight: 0, display: "grid", gridTemplateColumns: "1fr 340px" }}>
          <div style={{ padding: 12, overflowY: "auto", background: "var(--bg-main)", display: "flex", flexDirection: "column", gap: 4 }}>
            {filtered.length === 0 ? (
              <div style={{ padding: 36, textAlign: "center", color: "var(--text-secondary)", fontSize: 13 }}>
                没有找到匹配的会话
              </div>
            ) : (
              filtered.map((item) => {
                const active = current?.session.id === item.session.id;
                return (
                  <button
                    key={item.session.id}
                    type="button"
                    onClick={() => setSelectedId(item.session.id)}
                    onDoubleClick={() => {
                      onSelectSession(item.session.id);
                      onClose();
                    }}
                    style={{
                      width: "100%",
                      textAlign: "left",
                      border: "none",
                      borderRadius: 20,
                      padding: "12px 14px",
                      display: "flex",
                      flexDirection: "column",
                      gap: 4,
                      cursor: "pointer",
                      background: active ? "var(--primary-container)" : "transparent",
                      color: active ? "var(--on-primary-container)" : "var(--text-primary)",
                      transition: "background 0.12s ease-out",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                        <AgentIcon agent={item.session.agent} size={15} />
                        <span className="truncate" style={{ fontSize: 14.5, fontWeight: 600 }}>
                          {item.session.title}
                        </span>
                      </div>
                      <span style={{ fontSize: 11.5, fontVariantNumeric: "tabular-nums", opacity: 0.78, flexShrink: 0 }}>
                        {formatRelativeTime(item.session.updatedAt)}
                      </span>
                    </div>
                    <div className="truncate" style={{ fontSize: 12.5, opacity: 0.85 }}>
                      {item.snippet}
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11.5, opacity: 0.72 }}>
                      <span>{item.project}</span>
                      <span>·</span>
                      <span className="truncate">{activeHostName}</span>
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {/* Right Preview Pane */}
          <aside
            style={{
              background: "var(--bg-surface-container-low)",
              padding: 18,
              overflowY: "auto",
              display: "flex",
              flexDirection: "column",
              justifyContent: "space-between",
              gap: 14,
            }}
          >
            {current ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, color: "var(--text-secondary)", fontSize: 12 }}>
                    <AgentIcon agent={current.session.agent} size={14} />
                    <span>{agentLabel(current.session.agent)}</span>
                    <span>·</span>
                    <span>{formatRelativeTime(current.session.updatedAt)}</span>
                  </div>
                  <h2 style={{ margin: 0, fontFamily: "var(--font-headline)", fontSize: 17, fontWeight: 600 }}>
                    {current.session.title}
                  </h2>
                  <span style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                    {current.project} / {activeHostName}
                  </span>
                </div>

                <div style={{ borderRadius: 20, background: "var(--bg-main)", padding: 14, display: "flex", flexDirection: "column", gap: 6 }}>
                  <span style={{ fontSize: 11.5, fontWeight: 600, color: "var(--accent)" }}>命中片段</span>
                  <p style={{ margin: 0, fontSize: 13, lineHeight: 1.55, color: "var(--text-primary)" }}>
                    {current.excerpt}
                  </p>
                </div>

                {current.files.length > 0 && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    <span style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>关联文件</span>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                      {current.files.map((f) => (
                        <span
                          key={f}
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 4,
                            padding: "4px 10px",
                            borderRadius: 999,
                            background: "var(--bg-card)",
                            fontFamily: "var(--font-mono)",
                            fontSize: 12,
                          }}
                        >
                          <FileText size={13} color="var(--accent)" />
                          <span>{f}</span>
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div style={{ color: "var(--text-secondary)", fontSize: 13 }}>选择左侧会话以预览内容</div>
            )}

            <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 8, paddingTop: 8 }}>
              <button
                type="button"
                className="stitch-pill-btn"
                disabled={!current}
                onClick={() => {
                  if (!current) return;
                  void navigator.clipboard.writeText(current.session.id);
                  setCopiedLink(true);
                  setTimeout(() => setCopiedLink(false), 1400);
                }}
              >
                {copiedLink ? "已复制" : "复制链接"}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                style={{ borderRadius: 999, padding: "7px 14px" }}
                disabled={!current}
                onClick={() => {
                  if (!current) return;
                  onSelectSession(current.session.id);
                  onClose();
                }}
              >
                <span>打开会话</span>
                <ArrowRight size={15} />
              </button>
            </div>
          </aside>
        </div>

        {/* Footer */}
        <footer
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "8px 24px",
            background: "color-mix(in srgb, var(--bg-surface-container-low) 70%, transparent)",
            color: "var(--text-secondary)",
            fontSize: 11.5,
            flexShrink: 0,
          }}
        >
          <span>↑↓ 切换会话 · ↵ 打开 · Esc 关闭</span>
          <span style={{ fontVariantNumeric: "tabular-nums" }}>共 {filtered.length} 条匹配会话</span>
        </footer>
      </section>
    </div>
  );
}
