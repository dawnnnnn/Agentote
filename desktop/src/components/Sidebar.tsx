import { useMemo, useState } from "react";
import {
  Folder,
  FolderOpen,
  Plus,
  RefreshCw,
  Settings,
  Smartphone,
  SquarePen,
} from "lucide-react";
import type { ConnectedMobileClient, SessionSummary, WorkspaceOption } from "../types";
import { AgentIcon } from "./AgentIcon";

interface ProjectGroup {
  cwd: string;
  name: string;
  sessions: SessionSummary[];
}

interface SidebarProps {
  width: number;
  deviceName: string;
  isConnected: boolean;
  mobileClients: ConnectedMobileClient[];
  username: string;
  sessions: SessionSummary[];
  workspaces: WorkspaceOption[];
  selectedSessionId: string | null;
  onSelectSession: (sessionId: string) => void;
  onNewSession: (cwd?: string) => void;
  onOpenPairPhone: () => void;
  onOpenSettings: () => void;
  onRefresh: () => void;
}

export function Sidebar({
  width,
  deviceName,
  isConnected,
  mobileClients,
  username,
  sessions,
  workspaces,
  selectedSessionId,
  onSelectSession,
  onNewSession,
  onOpenPairPhone,
  onOpenSettings,
  onRefresh,
}: SidebarProps) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [showAll, setShowAll] = useState<Record<string, boolean>>({});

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
      <div className="brand-title">Agentote</div>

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
          <button className="icon-btn" onClick={onRefresh} title="刷新/重连">
            <RefreshCw size={12} />
          </button>
        </div>

        <div className="device-row">
          <span
            className="status-dot"
            style={{ background: isConnected ? "var(--success)" : "var(--warning)" }}
          />
          <span className="truncate">{deviceName} (本机)</span>
        </div>

        {mobileClients.map((client, idx) => (
          <div className="device-row" key={`${client.name}-${idx}`}>
            <span className="status-dot" style={{ background: "var(--success)" }} />
            <span className="truncate">{client.name} (已连接)</span>
          </div>
        ))}

        <div className="section-header" style={{ marginTop: 14 }}>
          <span>项目</span>
          <button className="icon-btn" onClick={() => onNewSession()} title="新建会话">
            <Plus size={14} />
          </button>
        </div>

        {groups.length === 0 ? (
          <div style={{ padding: "6px 10px", fontSize: 12, color: "var(--text-muted)" }}>
            暂无项目，点击上方启动 Hub 或新建会话
          </div>
        ) : (
          groups.map((group) => {
            const isOpen =
              expanded[group.cwd] ??
              (group.sessions.length > 0 &&
                groups.findIndex((g) => g.sessions.length > 0) ===
                  groups.indexOf(group));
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
                          <AgentIcon agent={s.agent} size={13} />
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
                        展开其余 {remaining} 个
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
            {isConnected ? "Hub 运行中 · :8787" : "Hub 未连接"}
          </div>
        </div>
        <button className="icon-btn" onClick={onOpenSettings} title="Hub 状态与设置">
          <Settings size={15} />
        </button>
      </div>
    </aside>
  );
}
