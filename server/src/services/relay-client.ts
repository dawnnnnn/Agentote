import type { HubConfig } from "../config";

type RelayFrame =
  | { type: "relay.ping"; ts: number }
  | { type: "relay.pong"; ts: number }
  | {
      type: "relay.http.req";
      reqId: string;
      method: string;
      path: string;
      headers: Record<string, string>;
      bodyBase64?: string;
    }
  | {
      type: "relay.http.res";
      reqId: string;
      status: number;
      headers: Record<string, string>;
      bodyBase64?: string;
    }
  | { type: "relay.ws.open"; streamId: string; path: string }
  | { type: "relay.ws.msg"; streamId: string; data: string; isBinary?: boolean }
  | { type: "relay.ws.close"; streamId: string; code?: number; reason?: string };

function toBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64");
}

function fromBase64(b64: string): Uint8Array {
  return new Uint8Array(Buffer.from(b64, "base64"));
}

export interface RelayStatus {
  enabled: boolean;
  connected: boolean;
  relayUrl: string | null;
  publicUrl: string | null;
  hubId: string;
  error: string | null;
}

export interface RelayController {
  getPublicUrl: () => string | null;
  getStatus: () => RelayStatus;
  start: (relayUrl: string) => Promise<RelayStatus>;
  stop: () => void;
}

export function createRelayController(
  config: HubConfig,
  getPort: () => number
): RelayController {
  let activeRelayUrl: string | null = null;
  let ws: WebSocket | null = null;
  let connected = false;
  let stopped = true;
  let lastError: string | null = null;
  let pingTimer: ReturnType<typeof setInterval> | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let backoffMs = 1000;
  const localSockets = new Map<string, WebSocket>();

  const clearTimers = () => {
    if (pingTimer) {
      clearInterval(pingTimer);
      pingTimer = null;
    }
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  };

  const closeLocalStreams = () => {
    for (const [, ls] of localSockets) {
      try {
        ls.close();
      } catch {
        // ignore
      }
    }
    localSockets.clear();
  };

  const getPublicUrl = (): string | null => {
    if (!activeRelayUrl || !connected) return null;
    return `${activeRelayUrl.replace(/\/$/, "")}/h/${encodeURIComponent(config.hubId)}`;
  };

  const handleHttpRequest = async (
    relayWs: WebSocket,
    frame: Extract<RelayFrame, { type: "relay.http.req" }>
  ) => {
    const port = getPort();
    const targetUrl = `http://127.0.0.1:${port}${frame.path}`;
    try {
      const body = frame.bodyBase64 ? fromBase64(frame.bodyBase64) : undefined;
      const res = await fetch(targetUrl, {
        method: frame.method,
        headers: frame.headers,
        body: body ? Buffer.from(body) : undefined,
      });
      const resHeaders: Record<string, string> = {};
      res.headers.forEach((v, k) => {
        if (
          !["transfer-encoding", "connection", "content-encoding", "content-length"].includes(
            k.toLowerCase()
          )
        ) {
          resHeaders[k] = v;
        }
      });
      const buf = new Uint8Array(await res.arrayBuffer());
      relayWs.send(
        JSON.stringify({
          type: "relay.http.res",
          reqId: frame.reqId,
          status: res.status,
          headers: resHeaders,
          bodyBase64: buf.length > 0 ? toBase64(buf) : undefined,
        } satisfies RelayFrame)
      );
    } catch (err) {
      relayWs.send(
        JSON.stringify({
          type: "relay.http.res",
          reqId: frame.reqId,
          status: 502,
          headers: { "content-type": "application/json" },
          bodyBase64: toBase64(
            new TextEncoder().encode(JSON.stringify({ error: String(err) }))
          ),
        } satisfies RelayFrame)
      );
    }
  };

  const handleWsOpen = (
    relayWs: WebSocket,
    frame: Extract<RelayFrame, { type: "relay.ws.open" }>
  ) => {
    const port = getPort();
    const localUrl = `ws://127.0.0.1:${port}${frame.path}`;
    const localWs = new WebSocket(localUrl);
    localSockets.set(frame.streamId, localWs);

    localWs.onmessage = (evt) => {
      if (relayWs.readyState !== WebSocket.OPEN) return;
      const isBinary = typeof evt.data !== "string";
      const data = isBinary
        ? toBase64(new Uint8Array(evt.data as ArrayBuffer))
        : (evt.data as string);
      relayWs.send(
        JSON.stringify({
          type: "relay.ws.msg",
          streamId: frame.streamId,
          data,
          isBinary,
        } satisfies RelayFrame)
      );
    };

    localWs.onclose = (evt) => {
      localSockets.delete(frame.streamId);
      if (relayWs.readyState === WebSocket.OPEN) {
        relayWs.send(
          JSON.stringify({
            type: "relay.ws.close",
            streamId: frame.streamId,
            code: evt.code,
            reason: evt.reason,
          } satisfies RelayFrame)
        );
      }
    };

    localWs.onerror = () => {
      localSockets.delete(frame.streamId);
    };
  };

  const connectOnce = (relayBaseUrl: string): Promise<boolean> => {
    return new Promise((resolve) => {
      const normalized = relayBaseUrl.trim().replace(/\/$/, "");
      const wsBase = normalized
        .replace(/^https:\/\//i, "wss://")
        .replace(/^http:\/\//i, "ws://");
      const endpoint = `${wsBase}/relay/hub?hubId=${encodeURIComponent(
        config.hubId
      )}&secret=${encodeURIComponent(config.hubSecret)}`;

      let settled = false;
      const finish = (ok: boolean) => {
        if (!settled) {
          settled = true;
          resolve(ok);
        }
      };

      try {
        const socket = new WebSocket(endpoint);
        ws = socket;

        socket.onopen = () => {
          if (stopped || ws !== socket) {
            socket.close();
            finish(false);
            return;
          }
          connected = true;
          lastError = null;
          backoffMs = 1000;
          clearTimers();
          pingTimer = setInterval(() => {
            if (socket.readyState === WebSocket.OPEN) {
              socket.send(
                JSON.stringify({ type: "relay.ping", ts: Date.now() } satisfies RelayFrame)
              );
            }
          }, 25000);
          finish(true);
        };

        socket.onmessage = (evt) => {
          let frame: RelayFrame;
          try {
            frame = JSON.parse(String(evt.data)) as RelayFrame;
          } catch {
            return;
          }
          if (frame.type === "relay.http.req") {
            void handleHttpRequest(socket, frame);
          } else if (frame.type === "relay.ws.open") {
            handleWsOpen(socket, frame);
          } else if (frame.type === "relay.ws.msg") {
            const localWs = localSockets.get(frame.streamId);
            if (localWs && localWs.readyState === WebSocket.OPEN) {
              localWs.send(frame.isBinary ? fromBase64(frame.data) : frame.data);
            }
          } else if (frame.type === "relay.ws.close") {
            const localWs = localSockets.get(frame.streamId);
            if (localWs) {
              localSockets.delete(frame.streamId);
              try {
                localWs.close(frame.code || 1000, frame.reason || "");
              } catch {
                // ignore
              }
            }
          }
        };

        socket.onerror = () => {
          lastError = `无法连接到 Relay (${normalized})`;
        };

        socket.onclose = () => {
          if (ws === socket) {
            ws = null;
          }
          connected = false;
          closeLocalStreams();
          if (pingTimer) {
            clearInterval(pingTimer);
            pingTimer = null;
          }
          finish(false);
          if (!stopped && activeRelayUrl) {
            const wait = backoffMs;
            backoffMs = Math.min(30000, backoffMs * 2);
            reconnectTimer = setTimeout(() => {
              if (!stopped && activeRelayUrl) {
                void connectOnce(activeRelayUrl);
              }
            }, wait);
          }
        };

        setTimeout(() => {
          if (!settled) {
            lastError = `连接 Relay 超时 (${normalized})`;
            finish(false);
          }
        }, 8000);
      } catch (err) {
        lastError = String(err);
        finish(false);
      }
    });
  };

  const stop = () => {
    stopped = true;
    activeRelayUrl = null;
    connected = false;
    clearTimers();
    closeLocalStreams();
    if (ws) {
      try {
        ws.close();
      } catch {
        // ignore
      }
      ws = null;
    }
  };

  const getStatus = (): RelayStatus => ({
    enabled: !stopped && Boolean(activeRelayUrl),
    connected,
    relayUrl: activeRelayUrl,
    publicUrl: getPublicUrl(),
    hubId: config.hubId,
    error: lastError,
  });

  return {
    getPublicUrl,
    getStatus,
    start: async (relayUrl: string) => {
      stop();
      const trimmed = relayUrl.trim().replace(/\/$/, "");
      if (!trimmed) {
        return getStatus();
      }
      stopped = false;
      activeRelayUrl = trimmed;
      lastError = null;
      await connectOnce(trimmed);
      return getStatus();
    },
    stop,
  };
}
