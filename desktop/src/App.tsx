import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  getHubLocalInfo,
  HubApi,
  setNotchVisible,
  startLocalHub,
  stopLocalHub,
} from "./api";
import { decryptBox, encryptBox, importE2eKey } from "./crypto";
import { emit, listen } from "@tauri-apps/api/event";
import type { NotchActionPayload, NotchStatePayload } from "./components/NotchIsland";
import { HomeComposer } from "./components/HomeComposer";
import { AddHostModal, PairPhoneModal } from "./components/Modals";
import { SessionView } from "./components/SessionView";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { DEFAULT_MONO, DEFAULT_SANS, ZOOM_STEP, clampZoom } from "./fonts";
import { resolveLocale } from "./i18n";
import { SettingsModal } from "./components/SettingsModal";
import { SearchSessionsModal } from "./components/SearchSessionsModal";
import { Sidebar } from "./components/Sidebar";
import { SplitResizer } from "./components/SplitResizer";
import type {
  AppearanceSettings,
  ApprovalDecision,
  ApprovalRequest,
  ConnectedMobileClient,
  HealthResponse,
  HostProfile,
  HubEvent,
  HubLocalInfo,
  PairInfoResponse,
  SessionSummary,
  TimelineEntry,
  WorkspaceOption,
} from "./types";

export function App() {
  const [localInfo, setLocalInfo] = useState<HubLocalInfo | null>(null);
  const [isConnected, setIsConnected] = useState(false);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [pairInfo, setPairInfo] = useState<PairInfoResponse | null>(null);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [workspaces, setWorkspaces] = useState<WorkspaceOption[]>([]);
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  const selectedSessionIdRef = useRef<string | null>(null);
  selectedSessionIdRef.current = selectedSessionId;
  const reconnectTimerRef = useRef<number | null>(null);
  const reconnectAttemptRef = useRef(0);
  const [cwd, setCwd] = useState("");
  const [timelines, setTimelines] = useState<Record<string, TimelineEntry[]>>({});
  const [approvals, setApprovals] = useState<Record<string, ApprovalRequest[]>>({});
  const [suggestions, setSuggestions] = useState<Record<string, string[]>>({});
  const [draftsBySession, setDraftsBySession] = useState<Record<string, string>>(() => {
    try {
      const raw = localStorage.getItem("agentote.drafts");
      return raw ? (JSON.parse(raw) as Record<string, string>) : {};
    } catch {
      return {};
    }
  });
  const lastSeqRef = useRef<Record<string, number>>({});
  const wsRef = useRef<WebSocket | null>(null);
  const e2eCryptoKeyRef = useRef<CryptoKey | null>(null);
  const sendWsPayload = useCallback((ws: WebSocket | null, payload: Record<string, unknown>) => {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    const key = e2eCryptoKeyRef.current;
    if (key && payload.type !== "ping" && payload.type !== "pong") {
      void encryptBox(key, JSON.stringify(payload)).then((box) => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: "e2e", v: 1, box }));
        }
      });
      return;
    }
    ws.send(JSON.stringify(payload));
  }, []);

  const [modal, setModal] = useState<null | "pair" | "settings" | "add-host" | "search">(null);
  const [mobileClients, setMobileClients] = useState<ConnectedMobileClient[]>([]);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [remoteHosts, setRemoteHosts] = useState<HostProfile[]>(() => {
    try {
      const raw = localStorage.getItem("agentote.remoteHosts");
      return raw ? (JSON.parse(raw) as HostProfile[]) : [];
    } catch {
      return [];
    }
  });
  const [activeHostId, setActiveHostId] = useState<string>("local");
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    const saved = Number(localStorage.getItem("agentote.sidebarWidth"));
    return Number.isFinite(saved) && saved >= 200 && saved <= 420 ? saved : 268;
  });
  const [appearance, setAppearance] = useState<AppearanceSettings>(() => {
    try {
      const raw = localStorage.getItem("agentote.appearance");
      if (raw) return JSON.parse(raw) as AppearanceSettings;
    } catch {
      // ignore
    }
    return {
      colorMode: "system",
      editorTheme: "midnight",
      fontStyle: "system",
      fontSize: 15,
    };
  });

  useEffect(() => {
    localStorage.setItem("agentote.appearance", JSON.stringify(appearance));
    const root = document.documentElement;
    const applyTheme = (isDark: boolean) => {
      root.dataset.theme = isDark ? "dark" : "light";
    };

    if (appearance.colorMode === "system") {
      const mq = window.matchMedia("(prefers-color-scheme: dark)");
      applyTheme(mq.matches);
      const handler = (e: MediaQueryListEvent) => applyTheme(e.matches);
      mq.addEventListener("change", handler);
      return () => mq.removeEventListener("change", handler);
    } else {
      applyTheme(appearance.colorMode === "dark");
    }
  }, [appearance]);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.editor = appearance.editorTheme;
    const fontMap = {
      system: DEFAULT_SANS,
      serif: 'Georgia, "Times New Roman", "Songti SC", serif',
      mono: DEFAULT_MONO,
    };
    const sans = appearance.fontFamily
      ? `${appearance.fontFamily}, ${fontMap.system}`
      : fontMap[appearance.fontStyle];
    root.style.setProperty("--font-sans", sans);
    const replySans = appearance.replyFontFamily
      ? `${appearance.replyFontFamily}, ${fontMap.system}`
      : fontMap[appearance.replyFontStyle || "system"];
    root.style.setProperty("--font-reply", replySans);
    root.style.setProperty(
      "--font-mono",
      appearance.monoFamily ? `${appearance.monoFamily}, ${DEFAULT_MONO}` : DEFAULT_MONO,
    );
    root.style.setProperty("--font-size-base", `${appearance.fontSize}px`);
    root.style.setProperty("--font-size-code", `${appearance.codeFontSize ?? 13}px`);
  }, [
    appearance.editorTheme,
    appearance.fontStyle,
    appearance.fontSize,
    appearance.fontFamily,
    appearance.replyFontStyle,
    appearance.replyFontFamily,
    appearance.codeFontSize,
    appearance.monoFamily,
  ]);

  // 界面缩放：应用到 webview，并支持 Cmd/Ctrl + / - / 0
  const zoom = appearance.zoom ?? 1;
  useEffect(() => {
    void getCurrentWebview()
      .setZoom(zoom)
      .catch(() => {
        (document.body.style as CSSStyleDeclaration & { zoom: string }).zoom = String(zoom);
      });
  }, [zoom]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      if (e.key.toLowerCase() === "k") {
        e.preventDefault();
        setModal((m) => (m === "search" ? null : "search"));
        return;
      }
      let delta: number | null = null;
      if (e.key === "=" || e.key === "+") delta = ZOOM_STEP;
      else if (e.key === "-" || e.key === "_") delta = -ZOOM_STEP;
      else if (e.key === "0") delta = 0;
      if (delta === null) return;
      e.preventDefault();
      setAppearance((a) => ({
        ...a,
        zoom: delta === 0 ? 1 : clampZoom((a.zoom ?? 1) + (delta as number)),
      }));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const resizeSidebar = (dx: number) => {
    setSidebarWidth((w) => {
      const next = Math.max(200, Math.min(420, w + dx));
      localStorage.setItem("agentote.sidebarWidth", String(next));
      return next;
    });
  };

  const localToken = localInfo?.token || pairInfo?.token || "";
  const hosts = useMemo<HostProfile[]>(() => {
    const localHost: HostProfile = {
      id: "local",
      name: health?.deviceName || "本机",
      baseUrl: "http://127.0.0.1:8787",
      token: localToken,
      e2eKey: pairInfo?.e2eKey,
      isLocal: true,
    };
    return [localHost, ...remoteHosts];
  }, [health?.deviceName, localToken, pairInfo?.e2eKey, remoteHosts]);

  const activeHost = hosts.find((h) => h.id === activeHostId) || hosts[0];
  const activeHostRef = useRef(activeHost);
  activeHostRef.current = activeHost;
  const api = useMemo(
    () => new HubApi(activeHost.baseUrl, activeHost.token, activeHost.e2eKey),
    [activeHost.baseUrl, activeHost.token, activeHost.e2eKey]
  );

  const applyEvent = useCallback((ev: HubEvent) => {
    const sid = ev.sessionId;
    if (ev.seq <= (lastSeqRef.current[sid] || 0)) return;
    lastSeqRef.current[sid] = ev.seq;

    if (ev.type === "prompt.suggestions") {
      const list = Array.isArray(ev.payload.suggestions)
        ? ev.payload.suggestions.map(String)
        : [];
      setSuggestions((p) => ({ ...p, [sid]: list }));
      return;
    }

    if (ev.type === "approval.request" && ev.payload.approval) {
      const apr = ev.payload.approval as ApprovalRequest;
      setApprovals((p) => {
        const cur = p[sid] || [];
        if (cur.some((a) => a.id === apr.id)) return p;
        return { ...p, [sid]: [...cur, apr] };
      });
      return;
    }

    if (ev.type === "approval.resolved" && typeof ev.payload.approvalId === "string") {
      const aid = ev.payload.approvalId;
      setApprovals((p) => ({
        ...p,
        [sid]: (p[sid] || []).filter((a) => a.id !== aid),
      }));
      return;
    }

    setTimelines((prev) => {
      const items = [...(prev[sid] || [])];

      if (ev.type === "message.user" && typeof ev.payload.text === "string") {
        const optIdx = items.findIndex(
          (i) => i.id.startsWith("opt_") && i.kind === "user" && i.text === ev.payload.text
        );
        const realItem = { id: `ev_${ev.seq}`, kind: "user" as const, text: ev.payload.text };
        if (optIdx >= 0) {
          items[optIdx] = realItem;
        } else {
          items.push(realItem);
        }
      } else if (ev.type === "message.delta" && typeof ev.payload.text === "string") {
        const last = items[items.length - 1];
        if (last && last.kind === "assistant" && last.isStreaming) {
          items[items.length - 1] = {
            ...last,
            text: last.text + ev.payload.text,
          };
        } else {
          items.push({
            id: `ev_${ev.seq}`,
            kind: "assistant",
            text: ev.payload.text,
            isStreaming: true,
          });
        }
      } else if (ev.type === "message.done" && typeof ev.payload.text === "string") {
        const last = items[items.length - 1];
        if (last && last.kind === "assistant" && last.isStreaming) {
          items[items.length - 1] = {
            ...last,
            text: ev.payload.text,
            isStreaming: false,
          };
        } else {
          items.push({
            id: `ev_${ev.seq}`,
            kind: "assistant",
            text: ev.payload.text,
            isStreaming: false,
          });
        }
      } else if (ev.type === "thinking.delta" && typeof ev.payload.text === "string") {
        const complete = Boolean(ev.payload.complete);
        const last = items[items.length - 1];
        if (!complete && last && last.kind === "thinking") {
          items[items.length - 1] = { ...last, text: last.text + ev.payload.text };
        } else {
          items.push({ id: `ev_${ev.seq}`, kind: "thinking", text: ev.payload.text });
        }
      } else if (ev.type === "tool.call") {
        const toolUseId = String(ev.payload.toolUseId || `tool_${ev.seq}`);
        const name = String(ev.payload.name || "Tool");
        const status = String(ev.payload.status || "running");
        const output = typeof ev.payload.output === "string" ? ev.payload.output : undefined;
        const inputObj = ev.payload.input;
        const inputSummary =
          typeof inputObj === "string"
            ? inputObj
            : inputObj
              ? JSON.stringify(inputObj, null, 2)
              : "";

        const idx = items.findIndex((i) => i.kind === "tool" && i.toolUseId === toolUseId);
        if (idx >= 0 && items[idx].kind === "tool") {
          const existing = items[idx];
          items[idx] = {
            ...existing,
            name: name === "Tool" ? existing.name : name,
            inputSummary: inputSummary || existing.inputSummary,
            output: output ?? existing.output,
            status,
          };
        } else {
          items.push({
            id: `tool_${toolUseId}`,
            kind: "tool",
            toolUseId,
            name,
            inputSummary,
            output,
            status,
          });
        }
      } else if (ev.type === "error" && typeof ev.payload.message === "string") {
        items.push({
          id: `ev_${ev.seq}`,
          kind: "notice",
          text: ev.payload.message,
          isError: true,
        });
      }

      return { ...prev, [sid]: items };
    });
  }, []);

  const connectHub = useCallback(async (overrideToken?: string, overrideHost?: HostProfile) => {
    const info = await getHubLocalInfo();
    setLocalInfo(info);
    const target = overrideHost ?? activeHostRef.current;
    const tok = overrideToken || (target.isLocal ? info.token || "" : target.token);
    if (!tok) {
      setIsConnected(false);
      return;
    }

    const effectiveE2eKey = target.e2eKey;
    const client = new HubApi(target.baseUrl, tok, effectiveE2eKey);
    try {
      const [h, p] = await Promise.all([
        client.health(),
        client.pairInfo().catch(() => null),
      ]);
      const resolvedE2e = effectiveE2eKey || p?.e2eKey;
      if (resolvedE2e && !client.e2eKey) {
        client.e2eKey = resolvedE2e;
      }
      e2eCryptoKeyRef.current = resolvedE2e ? await importE2eKey(resolvedE2e).catch(() => null) : null;
      const [sRes, wRes] = await Promise.all([
        client.sessions(),
        client.workspaces().catch(() => ({ workspaces: [] })),
      ]);
      setHealth(h);
      if (p) setPairInfo(p);
      setSessions(sRes.sessions);
      const groupedApr: Record<string, ApprovalRequest[]> = {};
      for (const a of sRes.pendingApprovals) {
        groupedApr[a.sessionId] = [...(groupedApr[a.sessionId] || []), a];
      }
      setApprovals(groupedApr);
      setWorkspaces(wRes.workspaces);
      setCwd(wRes.workspaces[0]?.path || info.homeDir);
      setIsConnected(true);

      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      wsRef.current?.close();
      const wsBase = target.baseUrl
        .replace(/^https:\/\//i, "wss://")
        .replace(/^http:\/\//i, "ws://");
      const ws = new WebSocket(
        `${wsBase}/ws?token=${encodeURIComponent(tok)}&client=desktop${e2eCryptoKeyRef.current ? "&e2e=1" : ""}`
      );
      wsRef.current = ws;
      ws.onopen = () => {
        reconnectAttemptRef.current = 0;
        const activeSid = selectedSessionIdRef.current;
        if (activeSid) {
          sendWsPayload(ws, {
            type: "subscribe",
            sessionId: activeSid,
            afterSeq: lastSeqRef.current[activeSid] || 0,
          });
        }
      };
      ws.onmessage = async (msg) => {
        try {
          let frame = JSON.parse(String(msg.data)) as {
            type: string;
            box?: string;
            session?: SessionSummary;
            event?: HubEvent;
            mobileClients?: ConnectedMobileClient[];
            ok?: boolean;
            error?: string;
            sessionId?: string;
          };
          if (frame.type === "e2e" && frame.box && e2eCryptoKeyRef.current) {
            const plain = await decryptBox(e2eCryptoKeyRef.current, frame.box);
            frame = JSON.parse(plain);
          }
          if (frame.type === "ping") {
            ws.send(JSON.stringify({ type: "pong" }));
            return;
          }
          if (frame.type === "ack") {
            if (frame.ok === false && frame.error && frame.sessionId) {
              const sid = frame.sessionId;
              setTimelines((prev) => ({
                ...prev,
                [sid]: [
                  ...(prev[sid] || []),
                  {
                    id: `err_${Date.now()}`,
                    kind: "notice",
                    text: frame.error || "Request failed",
                    isError: true,
                  },
                ],
              }));
            }
            return;
          }
          if (
            (frame.type === "hello" || frame.type === "clients.updated") &&
            Array.isArray(frame.mobileClients)
          ) {
            setMobileClients(frame.mobileClients);
          } else if (frame.type === "session.updated" && frame.session) {
            const updated = frame.session;
            setSessions((prev) => {
              const next = prev.filter((s) => s.id !== updated.id);
              next.unshift(updated);
              return next.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
            });
          } else if (frame.type === "event" && frame.event) {
            applyEvent(frame.event);
            if (
              frame.event.sessionId === selectedSessionIdRef.current &&
              document.visibilityState === "visible"
            ) {
              sendWsPayload(ws, {
                type: "session.read",
                sessionId: frame.event.sessionId,
                seq: frame.event.seq,
              });
            }
          }
        } catch {
          // ignore
        }
      };
      ws.onclose = () => {
        if (wsRef.current !== ws) return;
        setIsConnected(false);
        setMobileClients([]);
        const delay = Math.min(15000, 1500 * Math.pow(2, reconnectAttemptRef.current));
        reconnectAttemptRef.current += 1;
        reconnectTimerRef.current = window.setTimeout(() => {
          reconnectTimerRef.current = null;
          void connectHub();
        }, delay);
      };
    } catch {
      setIsConnected(false);
    }
  }, [applyEvent]);

  const bootstrap = useCallback(async (customDir?: string) => {
    const info = await startLocalHub(customDir);
    setLocalInfo(info);
    for (let i = 0; i < 60; i++) {
      const latest = await getHubLocalInfo();
      setLocalInfo(latest);
      if (latest.hubReachable && latest.token) {
        await connectHub(latest.token);
        return;
      }
      if (i >= 20 && !latest.managedRunning && !latest.hubReachable) {
        return;
      }
      await new Promise((r) => setTimeout(r, 250));
    }
  }, [connectHub]);

  const didBootstrapRef = useRef(false);
  useEffect(() => {
    if (!didBootstrapRef.current) {
      didBootstrapRef.current = true;
      void bootstrap();
    }
    const onOnlineOrFocus = () => {
      const ws = wsRef.current;
      if (!ws || ws.readyState === WebSocket.CLOSED) {
        reconnectAttemptRef.current = 0;
        void connectHub();
      }
    };
    window.addEventListener("online", onOnlineOrFocus);
    window.addEventListener("focus", onOnlineOrFocus);
    return () => {
      window.removeEventListener("online", onOnlineOrFocus);
      window.removeEventListener("focus", onOnlineOrFocus);
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      wsRef.current?.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openSession = async (sessionId: string) => {
    setSelectedSessionId(sessionId);
    const afterSeq = lastSeqRef.current[sessionId] || 0;
    const { events } = await api.events(sessionId, afterSeq);
    for (const ev of events) applyEvent(ev);
    const maxSeq = lastSeqRef.current[sessionId] || 0;
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      sendWsPayload(wsRef.current, {
        type: "subscribe",
        sessionId,
        afterSeq: maxSeq,
      });
      sendWsPayload(wsRef.current, {
        type: "session.read",
        sessionId,
        seq: maxSeq || undefined,
      });
    } else {
      void api.markRead(sessionId, maxSeq || undefined).catch(() => {});
    }
  };

  const selectedSession = sessions.find((s) => s.id === selectedSessionId) || null;
  const deviceName = health?.deviceName || "Mac";

  const notchEnabled = appearance.notchEnabled ?? true;

  const notchStateRef = useRef<NotchStatePayload>({
    isConnected: false,
    sessions: [],
    approvals: {},
    locale: resolveLocale(appearance.locale),
  });
  notchStateRef.current = {
    isConnected,
    sessions,
    approvals,
    locale: resolveLocale(appearance.locale),
  };

  const apiRef = useRef(api);
  apiRef.current = api;
  const openSessionRef = useRef(openSession);
  openSessionRef.current = openSession;

  useEffect(() => {
    void setNotchVisible(notchEnabled).catch(() => {});
  }, [notchEnabled]);

  useEffect(() => {
    if (!notchEnabled) return;
    void emit("notch:state", notchStateRef.current).catch(() => {});
  }, [appearance.locale, approvals, isConnected, notchEnabled, sessions]);

  useEffect(() => {
    const unlistenReady = listen("notch:ready", () => {
      void emit("notch:state", notchStateRef.current).catch(() => {});
    });
    const unlistenAction = listen<NotchActionPayload>("notch:action", (event) => {
      const act = event.payload;
      if (act.type === "approval") {
        void apiRef.current.respondApproval(act.sessionId, act.approvalId, act.decision);
      } else if (act.type === "openSession") {
        void openSessionRef.current(act.sessionId);
      }
    });
    return () => {
      void unlistenReady.then((u) => u());
      void unlistenAction.then((u) => u());
    };
  }, []);

  return (
    <div className="app-shell">
      {!sidebarCollapsed && (
        <>
          <Sidebar
            locale={resolveLocale(appearance.locale)}
            width={sidebarWidth}
            deviceName={deviceName}
            isConnected={isConnected}
            isE2ee={Boolean(activeHost.e2eKey || pairInfo?.e2eKey)}
            hosts={hosts}
            activeHostId={activeHost.id}
            mobileClients={mobileClients}
            username={localInfo?.username || "user"}
            sessions={sessions}
            workspaces={workspaces}
            selectedSessionId={selectedSessionId}
            showHarnessIcons={appearance.showHarnessIcons ?? true}
            onSelectSession={(sid) => void openSession(sid)}
            onSelectHost={(hostId) => {
              const target = hosts.find((h) => h.id === hostId);
              if (!target) return;
              setActiveHostId(hostId);
              setSelectedSessionId(null);
              setTimelines({});
              lastSeqRef.current = {};
              void connectHub(undefined, target);
            }}
            onNewSession={(projectCwd) => {
              if (projectCwd) setCwd(projectCwd);
              setSelectedSessionId(null);
            }}
            onOpenPairPhone={() => setModal("pair")}
            onOpenAddHost={() => setModal("add-host")}
            onOpenSearch={() => setModal("search")}
            onOpenSettings={() => {
              void getHubLocalInfo().then(setLocalInfo);
              setModal("settings");
            }}
            onRefresh={() => void connectHub()}
            onCollapse={() => setSidebarCollapsed(true)}
          />
          <SplitResizer onDragDelta={resizeSidebar} />
        </>
      )}

      <main className="main-canvas">
        {selectedSession ? (
          <SessionView
            api={api}
            deviceName={deviceName}
            session={selectedSession}
            entries={timelines[selectedSession.id] || []}
            approvals={approvals[selectedSession.id] || []}
            suggestions={suggestions[selectedSession.id] || []}
            draft={draftsBySession[selectedSession.id] || ""}
            onChangeDraft={(next) => {
              setDraftsBySession((prev) => {
                const updated = { ...prev };
                if (next) updated[selectedSession.id] = next;
                else delete updated[selectedSession.id];
                localStorage.setItem("agentote.drafts", JSON.stringify(updated));
                return updated;
              });
            }}
            onSendMessage={async (text) => {
              const sid = selectedSession.id;
              const trimmed = text.trim();
              if (!trimmed) return;
              setSuggestions((p) => ({ ...p, [sid]: [] }));
              const clientMsgId = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
              setTimelines((prev) => ({
                ...prev,
                [sid]: [
                  ...(prev[sid] || []),
                  { id: `opt_${clientMsgId}`, kind: "user", text: trimmed },
                ],
              }));
              const ws = wsRef.current;
              if (ws && ws.readyState === WebSocket.OPEN) {
                sendWsPayload(ws, {
                  type: "session.send",
                  sessionId: sid,
                  text: trimmed,
                  clientMsgId,
                });
                return;
              }
              return api.sendMessage(sid, trimmed);
            }}
            onRespondApproval={async (aid, decision: ApprovalDecision) => {
              const sid = selectedSession.id;
              setApprovals((p) => ({
                ...p,
                [sid]: (p[sid] || []).filter((a) => a.id !== aid),
              }));
              const ws = wsRef.current;
              if (ws && ws.readyState === WebSocket.OPEN) {
                sendWsPayload(ws, {
                  type: "approval.respond",
                  sessionId: sid,
                  approvalId: aid,
                  decision,
                });
                return;
              }
              return api.respondApproval(sid, aid, decision);
            }}
            onCancel={() => api.cancelSession(selectedSession.id)}
            sidebarCollapsed={sidebarCollapsed}
            onExpandSidebar={() => setSidebarCollapsed(false)}
            chatWidth={appearance.chatWidth || "medium"}
            onTakeOver={async (targetAgent, contextPrompt) => {
              const { session: created } = await api.createSession({
                agent: targetAgent,
                cwd: selectedSession.cwd,
                prompt: contextPrompt,
              });
              setSessions((prev) => [created, ...prev.filter((s) => s.id !== created.id)]);
              await openSession(created.id);
            }}
          />
        ) : (
          <HomeComposer
            deviceName={deviceName}
            cwd={cwd}
            workspaces={workspaces}
            activeSessions={sessions}
            loadBranches={(targetCwd) => api.branches(targetCwd).then((r) => r.branches)}
            onChangeCwd={setCwd}
            onCreateSession={async (opts) => {
              const { session } = await api.createSession(opts);
              setSessions((prev) => [session, ...prev.filter((s) => s.id !== session.id)]);
              await openSession(session.id);
            }}
          />
        )}
      </main>

      {modal === "pair" && (
        <PairPhoneModal
          api={api}
          pairInfo={pairInfo}
          localInfo={localInfo}
          isConnected={isConnected}
          mobileClients={mobileClients}
          onPairInfoChange={setPairInfo}
          onBootstrap={() => bootstrap()}
          onClose={() => setModal(null)}
        />
      )}

      {modal === "add-host" && (
        <AddHostModal
          remoteHosts={remoteHosts}
          onAdd={async (host) => {
            const next = [...remoteHosts.filter((h) => h.baseUrl !== host.baseUrl), host];
            setRemoteHosts(next);
            localStorage.setItem("agentote.remoteHosts", JSON.stringify(next));
            setActiveHostId(host.id);
            setSelectedSessionId(null);
            setTimelines({});
            lastSeqRef.current = {};
            await connectHub(undefined, host);
          }}
          onRemove={(id) => {
            const next = remoteHosts.filter((h) => h.id !== id);
            setRemoteHosts(next);
            localStorage.setItem("agentote.remoteHosts", JSON.stringify(next));
            if (activeHostId === id) {
              setActiveHostId("local");
              void connectHub(undefined, hosts[0]);
            }
          }}
          onClose={() => setModal(null)}
        />
      )}

      {modal === "search" && (
        <SearchSessionsModal
          sessions={sessions}
          hosts={hosts}
          activeHostId={activeHost.id}
          deviceName={deviceName}
          timelines={timelines}
          onSelectSession={(sid) => void openSession(sid)}
          onClose={() => setModal(null)}
        />
      )}

      {modal === "settings" && (
        <SettingsModal
          api={api}
          health={health}
          pairInfo={pairInfo}
          localInfo={localInfo}
          isConnected={isConnected}
          mobileClients={mobileClients}
          appearance={appearance}
          onChangeAppearance={setAppearance}
          onPairInfoChange={setPairInfo}
          onStartHub={(dir) => bootstrap(dir)}
          onStopHub={async () => {
            wsRef.current?.close();
            const info = await stopLocalHub();
            setLocalInfo(info);
            setIsConnected(false);
            setHealth(null);
            setMobileClients([]);
          }}
          onRestartHub={async (dir) => {
            wsRef.current?.close();
            await stopLocalHub();
            setIsConnected(false);
            setHealth(null);
            setMobileClients([]);
            await new Promise((r) => setTimeout(r, 250));
            await bootstrap(dir);
          }}
          onReconnect={() => connectHub()}
          onClose={() => setModal(null)}
        />
      )}
    </div>
  );
}
