import { useEffect, useMemo, useState } from "react";
import { emit, listen } from "@tauri-apps/api/event";
import { ExternalLink, ShieldAlert } from "lucide-react";
import { focusMainWindow, resizeNotchWindow } from "../api";
import { tr, type ResolvedLocale } from "../i18n";
import type { ApprovalDecision, ApprovalRequest, SessionSummary } from "../types";
import { AgentIcon } from "./AgentIcon";

export interface NotchStatePayload {
  isConnected: boolean;
  sessions: SessionSummary[];
  approvals: Record<string, ApprovalRequest[]>;
  locale: ResolvedLocale;
}

export type NotchActionPayload =
  | {
      type: "approval";
      sessionId: string;
      approvalId: string;
      decision: ApprovalDecision;
    }
  | {
      type: "openSession";
      sessionId: string;
    };

export function NotchIsland() {
  const [state, setState] = useState<NotchStatePayload>({
    isConnected: false,
    sessions: [],
    approvals: {},
    locale: "zh-CN",
  });
  const [hovered, setHovered] = useState(false);
  const [busyApprovalId, setBusyApprovalId] = useState<string | null>(null);

  useEffect(() => {
    document.documentElement.dataset.notch = "true";
    const unlistenPromise = listen<NotchStatePayload>("notch:state", (event) => {
      setState(event.payload);
    });
    void emit("notch:ready");
    return () => {
      void unlistenPromise.then((unlisten) => unlisten());
    };
  }, []);

  const allApprovals = useMemo(() => {
    const list: ApprovalRequest[] = [];
    for (const arr of Object.values(state.approvals)) {
      list.push(...arr);
    }
    return list;
  }, [state.approvals]);

  const runningSessions = useMemo(
    () => state.sessions.filter((s) => s.status === "running"),
    [state.sessions]
  );

  const firstApproval = allApprovals[0];
  const expanded = hovered || Boolean(firstApproval);

  useEffect(() => {
    if (expanded) {
      void resizeNotchWindow(400, firstApproval ? 198 : 176);
    } else {
      void resizeNotchWindow(280, 38);
    }
  }, [expanded, firstApproval]);

  const locale = state.locale;
  const primarySession =
    (firstApproval
      ? state.sessions.find((s) => s.id === firstApproval.sessionId)
      : undefined) ||
    runningSessions[0] ||
    state.sessions[0];

  const dotColor = firstApproval
    ? "#f59e0b"
    : runningSessions.length > 0
      ? "#d1bcff"
      : state.isConnected
        ? "#22c55e"
        : "#6b7280";

  const statusText = firstApproval
    ? tr(locale, `${allApprovals.length} 待审批`, `${allApprovals.length} Approval`)
    : runningSessions.length > 0
      ? tr(locale, `${runningSessions.length} 运行中`, `${runningSessions.length} Running`)
      : state.isConnected
        ? tr(locale, "就绪", "Ready")
        : tr(locale, "未连接", "Offline");

  const sendApproval = async (decision: ApprovalDecision) => {
    if (!firstApproval || busyApprovalId) return;
    setBusyApprovalId(firstApproval.id);
    try {
      await emit("notch:action", {
        type: "approval",
        sessionId: firstApproval.sessionId,
        approvalId: firstApproval.id,
        decision,
      } satisfies NotchActionPayload);
    } finally {
      setBusyApprovalId(null);
    }
  };

  const openSession = async (sessionId: string) => {
    await emit("notch:action", {
      type: "openSession",
      sessionId,
    } satisfies NotchActionPayload);
    await focusMainWindow();
  };

  return (
    <div
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        width: "100vw",
        height: "100vh",
        display: "flex",
        justifyContent: "center",
        alignItems: "flex-start",
        padding: 0,
        userSelect: "none",
      }}
    >
      <div
        style={{
          width: "100%",
          height: "100%",
          background: "rgba(14, 13, 18, 0.94)",
          backdropFilter: "blur(20px)",
          WebkitBackdropFilter: "blur(20px)",
          border: "1px solid rgba(255, 255, 255, 0.14)",
          borderRadius: expanded ? 20 : 999,
          color: "#f4f1f8",
          padding: expanded ? "10px 14px 12px" : "0 14px",
          display: "flex",
          flexDirection: "column",
          justifyContent: expanded ? "space-between" : "center",
          boxSizing: "border-box",
          transition: "border-radius 180ms ease",
        }}
      >
        {/* Top / Collapsed Pill Row */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            height: expanded ? 24 : "100%",
            gap: 8,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
            <span
              style={{
                width: 8,
                height: 8,
                borderRadius: 999,
                background: dotColor,
                boxShadow: `0 0 8px ${dotColor}`,
                flexShrink: 0,
              }}
            />
            {primarySession && <AgentIcon agent={primarySession.agent} size={13} />}
            <span
              style={{
                fontSize: 12,
                fontWeight: 600,
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {expanded && primarySession ? primarySession.title : "Agentote"}
            </span>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
            <span
              style={{
                fontSize: 11,
                fontWeight: 600,
                color: firstApproval ? "#fbbf24" : "#d1bcff",
                padding: "2px 8px",
                borderRadius: 999,
                background: firstApproval
                  ? "rgba(245, 158, 11, 0.16)"
                  : "rgba(209, 188, 255, 0.12)",
              }}
            >
              {statusText}
            </span>
            {expanded && (
              <button
                type="button"
                onClick={() => void focusMainWindow()}
                title={tr(locale, "打开主窗口", "Open Main Window")}
                style={{
                  background: "rgba(255,255,255,0.08)",
                  border: "none",
                  borderRadius: 6,
                  color: "#e6e1e7",
                  padding: "3px 6px",
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                }}
              >
                <ExternalLink size={12} />
              </button>
            )}
          </div>
        </div>

        {/* Expanded Body */}
        {expanded && firstApproval && (
          <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 6 }}>
            <div
              style={{
                padding: "8px 10px",
                borderRadius: 10,
                background: "rgba(245, 158, 11, 0.1)",
                border: "1px solid rgba(245, 158, 11, 0.28)",
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  fontSize: 11.5,
                  fontWeight: 600,
                  color: "#fbbf24",
                }}
              >
                <ShieldAlert size={13} />
                <span>{firstApproval.toolName}</span>
              </div>
              <div
                style={{
                  fontSize: 11,
                  color: "#d7d0dc",
                  fontFamily: "monospace",
                  marginTop: 4,
                  maxHeight: 44,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                }}
              >
                {firstApproval.summary || firstApproval.title}
              </div>
            </div>

            <div style={{ display: "flex", gap: 6 }}>
              <button
                type="button"
                disabled={busyApprovalId !== null}
                onClick={() => void sendApproval("allow")}
                style={{
                  flex: 1,
                  padding: "6px 8px",
                  borderRadius: 8,
                  border: "none",
                  background: "#d1bcff",
                  color: "#220e49",
                  fontSize: 11.5,
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                {tr(locale, "允许一次", "Allow Once")}
              </button>
              <button
                type="button"
                disabled={busyApprovalId !== null}
                onClick={() => void sendApproval("always")}
                style={{
                  flex: 1,
                  padding: "6px 8px",
                  borderRadius: 8,
                  border: "1px solid rgba(255,255,255,0.16)",
                  background: "rgba(255,255,255,0.08)",
                  color: "#f4f1f8",
                  fontSize: 11.5,
                  fontWeight: 500,
                  cursor: "pointer",
                }}
              >
                {tr(locale, "本次会话允许", "Allow Session")}
              </button>
              <button
                type="button"
                disabled={busyApprovalId !== null}
                onClick={() => void sendApproval("deny")}
                style={{
                  padding: "6px 10px",
                  borderRadius: 8,
                  border: "1px solid rgba(235, 77, 82, 0.45)",
                  background: "rgba(235, 77, 82, 0.14)",
                  color: "#ffb4ab",
                  fontSize: 11.5,
                  fontWeight: 500,
                  cursor: "pointer",
                }}
              >
                {tr(locale, "拒绝", "Deny")}
              </button>
            </div>
          </div>
        )}

        {expanded && !firstApproval && (
          <div style={{ display: "flex", flexDirection: "column", gap: 4, marginTop: 6 }}>
            {(runningSessions.length > 0 ? runningSessions : state.sessions).slice(0, 3).map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => void openSession(s.id)}
                style={{
                  width: "100%",
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  padding: "5px 8px",
                  borderRadius: 8,
                  border: "none",
                  background: "rgba(255,255,255,0.06)",
                  color: "#e6e1e7",
                  cursor: "pointer",
                  textAlign: "left",
                  fontSize: 11.5,
                }}
              >
                <AgentIcon agent={s.agent} size={12} />
                <span
                  style={{
                    flex: 1,
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                  }}
                >
                  {s.title}
                </span>
                <span style={{ fontSize: 10.5, color: s.status === "running" ? "#d1bcff" : "#948e9a" }}>
                  {s.status === "running" ? tr(locale, "运行中", "Running") : s.status}
                </span>
              </button>
            ))}
            {state.sessions.length === 0 && (
              <div style={{ fontSize: 11.5, color: "#948e9a", textAlign: "center", padding: "18px 0" }}>
                {state.isConnected
                  ? tr(locale, "暂无活跃会话，点击右上角打开主窗口", "No active sessions")
                  : tr(locale, "正在等待本机 Hub 连接…", "Waiting for Hub connection…")}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
