import { useMemo, useState } from "react";
import {
  Clock,
  Folder,
  FolderOpen,
  PanelLeftClose,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Smartphone,
  SquarePen,
  X,
} from "lucide-react";
import type { ConnectedMobileClient, HostProfile, SessionSummary, WorkspaceOption } from "../types";
import { tr, type ResolvedLocale } from "../i18n";
import { AgentIcon } from "./AgentIcon";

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

interface ProjectGroup {
  cwd: string;
  name: string;
  sessions: SessionSummary[];
}

interface SidebarProps {
  locale: ResolvedLocale;
  width: number;
  deviceName: string;
  isConnected: boolean;
  hosts: HostProfile[];
  activeHostId: string;
  mobileClients: ConnectedMobileClient[];
  username: string;
  sessions: SessionSummary[];
  workspaces: WorkspaceOption[];
  selectedSessionId: string | null;
  showHarnessIcons?: boolean;
  onSelectSession: (sessionId: string) => void;
  onSelectHost: (hostId: string) => void;
  onNewSession: (cwd?: string) => void;
  onOpenPairPhone: () => void;
  onOpenAddHost: () => void;
  onOpenSettings: () => void;
  onRefresh: () => void;
  onCollapse?: () => void;
}

export function Sidebar({
  locale,
  width,
  deviceName,
  isConnected,
  hosts,
  activeHostId,
  mobileClients,
  username,
  sessions,
  workspaces,
  selectedSessionId,
  showHarnessIcons = true,
  onSelectSession,
  onSelectHost,
  onNewSession,
  onOpenPairPhone,
  onOpenAddHost,
  onOpenSettings,
  onRefresh,
  onCollapse,
}: SidebarProps) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [showAll, setShowAll] = useState<Record<string, boolean>>({});
  const [searchQuery, setSearchQuery] = useState("");
  const [viewMode, setViewMode] = useState<"grouped" | "recent">(() => {
    const saved = localStorage.getItem("agentote.sidebarViewMode");
    return saved === "recent" ? "recent" : "grouped";
  });

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const recentSessions = useMemo(() => {
    const sorted = [...sessions].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    if (!normalizedQuery) return sorted;
    return sorted.filter((s) => {
      const proj = s.cwd.split(/[/\\]/).filter(Boolean).pop() || "";
      return (
        s.title.toLowerCase().includes(normalizedQuery) ||
        proj.toLowerCase().includes(normalizedQuery) ||
        s.agent.toLowerCase().includes(normalizedQuery)
      );
    });
  }, [sessions, normalizedQuery]);

  const groups = useMemo<ProjectGroup[]>(() => {
    const map = new Map<string, SessionSummary[]>();
    for (const s of sessions) {
      const list = map.get(s.cwd) || [];
      list.push(s);
      map.set(s.cwd, list);
    }
    for (const ws of workspaces) {
      if (!map.has(ws.path)) map.set(ws.path, []);
    }
    return Array.from(map.entries())
      .map(([cwd, list]) => {
        const sorted = [...list].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        const parts = cwd.split(/[/\\]/).filter(Boolean);
        const name = parts[parts.length - 1] || cwd;
        return { cwd, name, sessions: sorted };
      })
      .sort((a, b) => {
        const aHas = a.sessions.length > 0 ? 1 : 0;
        const bHas = b.sessions.length > 0 ? 1 : 0;
        if (aHas !== bHas) return bHas - aHas;
        const aTime = a.sessions[0]?.updatedAt || "";
        const bTime = b.sessions[0]?.updatedAt || "";
        if (aTime !== bTime) return bTime.localeCompare(aTime);
        return a.name.localeCompare(b.name);
      });
  }, [sessions, workspaces]);

  const toggleProject = (cwd: string) => {
    setExpanded((prev) => ({ ...prev, [cwd]: !prev[cwd] }));
  };

  return (
    <aside className="sidebar" style={{ width }}>
      <div className="drag-region" data-tauri-drag-region />
      <div className="brand-title">
        <div className="brand-title-left">
          <span className="brand-dot" />
          <span>Agentote</span>
        </div>
        {onCollapse && (
          <button className="icon-btn" onClick={onCollapse} title="折叠侧边栏">
            <PanelLeftClose size={16} />
          </button>
        )}
      </div>

      <div className="sidebar-actions">
        <button className="pill-btn" onClick={() => onNewSession()}>
          <Plus size={16} />
          <span>新会话</span>
        </button>
        <button className="ghost-nav-btn" onClick={onOpenPairPhone}>
          <Smartphone size={15} color={mobileClients.length > 0 ? "var(--success)" : "var(--text-secondary)"} />
          <span>{mobileClients.length > 0 ? `手机已连接 (${mobileClients.length})` : "手机连接"}</span>
          {mobileClients.length > 0 && (
            <span
              className="status-dot"
              style={{ background: "var(--success)", marginLeft: "auto" }}
            />
          )}
        </button>
      </div>

      <div className="sidebar-scroll">
        <div className="section-header">
          <span>设备</span>
          <div style={{ display: "flex", gap: 2 }}>
            <button className="icon-btn" onClick={onRefresh} title="刷新/重连">
              <RefreshCw size={12} />
            </button>
            <button className="icon-btn" onClick={onOpenAddHost} title="添加远程主机">
              <Plus size={14} color="var(--accent)" />
            </button>
          </div>
        </div>

        {hosts.map((host) => {
          const isActive = host.id === activeHostId;
          const dotColor = isActive
            ? isConnected
              ? "var(--success)"
              : "var(--warning)"
            : "var(--text-muted)";
          return (
            <button
              key={host.id}
              className={`device-row ${isActive ? "active" : ""}`}
              onClick={() => onSelectHost(host.id)}
              title={host.baseUrl}
            >
              <span className="status-dot" style={{ background: dotColor }} />
              <span className="truncate">
                {host.isLocal ? `${deviceName} (${tr(locale, "本机", "Local")})` : host.name}
              </span>
            </button>
          );
        })}

        {mobileClients.map((client, idx) => (
          <button className="device-row" key={`${client.name}-${idx}`} onClick={onOpenPairPhone}>
            <span className="status-dot" style={{ background: "var(--success)" }} />
            <span className="truncate">{client.name} ({tr(locale, "已连接", "Connected")})</span>
          </button>
        ))}

        <div className="sidebar-divider" />

        <div className="section-header">
          <span>{tr(locale, "项目与会话", "Projects & Sessions")}</span>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <button
              className="icon-btn"
              title={
                viewMode === "grouped"
                  ? tr(locale, "切换为按最近活跃排序", "Switch to recent sort")
                  : tr(locale, "切换为按项目分组", "Switch to project groups")
              }
              onClick={() => {
                const next = viewMode === "grouped" ? "recent" : "grouped";
                setViewMode(next);
                localStorage.setItem("agentote.sidebarViewMode", next);
              }}
              style={{ color: viewMode === "recent" ? "var(--accent)" : undefined }}
            >
              {viewMode === "grouped" ? <Folder size={13} /> : <Clock size={13} />}
            </button>
            <span style={{ fontSize: 12, fontWeight: 600, color: "var(--accent)", fontVariantNumeric: "tabular-nums" }}>
              {sessions.length}
            </span>
          </div>
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            padding: "5px 10px",
            margin: "2px 4px 8px",
            borderRadius: 10,
            background: "var(--bg-card)",
            border: "1px solid var(--border-subtle)",
          }}
        >
          <Search size={13} color="var(--text-muted)" style={{ flexShrink: 0 }} />
          <input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="搜索会话或项目…"
            style={{
              flex: 1,
              minWidth: 0,
              border: "none",
              outline: "none",
              background: "transparent",
              color: "var(--text-primary)",
              fontSize: 12,
            }}
          />
          {searchQuery && (
            <button className="icon-btn" onClick={() => setSearchQuery("")} title="清空">
              <X size={12} />
            </button>
          )}
        </div>

        {viewMode === "recent" ? (
          recentSessions.length === 0 ? (
            <div style={{ padding: "6px 10px", fontSize: 12, color: "var(--text-muted)" }}>
              {normalizedQuery ? "无匹配会话" : "暂无会话"}
            </div>
          ) : (
            recentSessions.map((s) => {
              const projName = s.cwd.split(/[/\\]/).filter(Boolean).pop() || "";
              return (
                <button
                  key={s.id}
                  className={`session-item ${s.id === selectedSessionId ? "active" : ""}`}
                  onClick={() => onSelectSession(s.id)}
                  title={`${projName} · ${s.title}`}
                >
                  {showHarnessIcons ? (
                    <AgentIcon agent={s.agent} size={14} />
                  ) : (
                    <span className="status-dot" style={{ background: "var(--text-muted)" }} />
                  )}
                  <div style={{ flex: 1, minWidth: 0, textAlign: "left" }}>
                    <div className="truncate">{s.title}</div>
                    {projName && (
                      <div className="truncate" style={{ fontSize: 10.5, color: "var(--text-muted)" }}>
                        {projName}
                      </div>
                    )}
                  </div>
                  {(s.status === "waiting_approval" || s.pendingApprovalCount > 0) && (
                    <span className="status-dot" style={{ background: "var(--warning)" }} />
                  )}
                  {s.status === "running" && (
                    <span className="status-dot" style={{ background: "var(--agy)" }} />
                  )}
                  <span
                    style={{
                      fontSize: 11,
                      color: "var(--text-muted)",
                      fontVariantNumeric: "tabular-nums",
                      flexShrink: 0,
                    }}
                  >
                    {formatRelativeTime(s.updatedAt)}
                  </span>
                </button>
              );
            })
          )
        ) : groups.length === 0 ? (
          <div style={{ padding: "6px 10px", fontSize: 12, color: "var(--text-muted)" }}>
            暂无项目，点击上方启动 Hub 或新建会话
          </div>
        ) : (
          groups
            .map((group) => {
              if (!normalizedQuery) return group;
              const matchProj = group.name.toLowerCase().includes(normalizedQuery);
              const filtered = matchProj
                ? group.sessions
                : group.sessions.filter((s) => s.title.toLowerCase().includes(normalizedQuery));
              if (!matchProj && filtered.length === 0) return null;
              return { ...group, sessions: filtered };
            })
            .filter((g): g is ProjectGroup => g !== null)
            .map((group) => {
            const isOpen =
              normalizedQuery.length > 0 ||
              (expanded[group.cwd] ??
                (group.sessions.length > 0 &&
                  groups.findIndex((g) => g.sessions.length > 0) ===
                    groups.indexOf(group)));
            const limit = showAll[group.cwd] ? group.sessions.length : 8;
            const visible = group.sessions.slice(0, limit);
            const remaining = group.sessions.length - visible.length;

            return (
              <div key={group.cwd}>
                <div className="project-row" onClick={() => toggleProject(group.cwd)}>
                  <div className="project-row-left">
                    {isOpen ? (
                      <FolderOpen size={15} color="var(--text-secondary)" />
                    ) : (
                      <Folder size={15} color="var(--text-secondary)" />
                    )}
                    <span className="truncate">{group.name}</span>
                  </div>
                  <button
                    className="icon-btn compose-btn"
                    title="在此项目新建会话"
                    onClick={(e) => {
                      e.stopPropagation();
                      onNewSession(group.cwd);
                    }}
                  >
                    <SquarePen size={13} />
                  </button>
                </div>

                {isOpen && (
                  <div>
                    {visible.length === 0 ? (
                      <div
                        style={{
                          padding: "4px 0 4px 32px",
                          fontSize: 11.5,
                          color: "var(--text-muted)",
                        }}
                      >
                        暂无会话
                      </div>
                    ) : (
                      visible.map((s) => (
                        <button
                          key={s.id}
                          className={`session-item ${s.id === selectedSessionId ? "active" : ""}`}
                          onClick={() => onSelectSession(s.id)}
                        >
                          {showHarnessIcons ? (
                            <AgentIcon agent={s.agent} size={14} />
                          ) : (
                            <span className="status-dot" style={{ background: "var(--text-muted)" }} />
                          )}
                          <span className="truncate" style={{ flex: 1 }}>
                            {s.title}
                          </span>
                          {(s.status === "waiting_approval" || s.pendingApprovalCount > 0) && (
                            <span
                              className="status-dot"
                              style={{ background: "var(--warning)" }}
                            />
                          )}
                          {s.status === "running" && (
                            <span
                              className="status-dot"
                              style={{ background: "var(--agy)" }}
                            />
                          )}
                          <span
                            style={{
                              fontSize: 11,
                              color: "var(--text-muted)",
                              fontVariantNumeric: "tabular-nums",
                              flexShrink: 0,
                            }}
                          >
                            {formatRelativeTime(s.updatedAt)}
                          </span>
                        </button>
                      ))
                    )}
                    {remaining > 0 && (
                      <button
                        className="session-item"
                        style={{ color: "var(--text-secondary)", fontSize: 11.5 }}
                        onClick={() =>
                          setShowAll((prev) => ({ ...prev, [group.cwd]: true }))
                        }
                      >
                        {tr(locale, `展开其余 ${remaining} 个`, `Show ${remaining} more`)}
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      <div className="sidebar-footer">
        <div className="avatar-circle">{username.slice(0, 2).toUpperCase()}</div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="truncate" style={{ fontSize: 12.5, fontWeight: 600 }}>
            {username}
          </div>
          <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>
            {isConnected ? tr(locale, "Hub 运行中 · :8787", "Hub Running · :8787") : tr(locale, "Hub 未连接", "Hub Disconnected")}
          </div>
        </div>
        <button className="icon-btn" onClick={onOpenSettings} title={tr(locale, "Hub 状态与设置", "Hub Status & Settings")}>
          <Settings size={15} />
        </button>
      </div>
    </aside>
  );
}
