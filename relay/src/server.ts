import type { ServerWebSocket } from "bun";
import { fromBase64, toBase64, type RelayFrame } from "./protocol";

interface HubChannel {
  hubId: string;
  secret: string;
  hubSocket: ServerWebSocket<SocketData>;
  pendingHttp: Map<
    string,
    {
      resolve: (res: Response) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >;
  clientSockets: Map<string, ServerWebSocket<SocketData>>;
}

type SocketData =
  | { role: "hub"; hubId: string; secret: string }
  | { role: "client"; hubId: string; streamId: string; targetPath: string };

export function createRelayServer(port = Number(process.env.RELAY_PORT || 8790)) {
  const hubs = new Map<string, HubChannel>();

  const server = Bun.serve<SocketData>({
    hostname: process.env.RELAY_HOST || "0.0.0.0",
    port,
    async fetch(req, srv) {
      const url = new URL(req.url);

      if (url.pathname === "/health") {
        return Response.json({
          ok: true,
          connectedHubs: hubs.size,
        });
      }

      // Hub outbound registration WebSocket: /relay/hub?hubId=...&secret=...
      if (url.pathname === "/relay/hub") {
        const hubId = url.searchParams.get("hubId")?.trim();
        const secret = url.searchParams.get("secret")?.trim();
        if (!hubId || !secret) {
          return Response.json({ error: "hubId and secret are required" }, { status: 400 });
        }
        const existing = hubs.get(hubId);
        if (existing && existing.secret !== secret) {
          return Response.json({ error: "Forbidden: invalid hub secret" }, { status: 403 });
        }
        const upgraded = srv.upgrade(req, {
          data: { role: "hub", hubId, secret },
        });
        if (upgraded) return undefined;
        return Response.json({ error: "WebSocket upgrade failed" }, { status: 400 });
      }

      // Client traffic: /h/:hubId/...
      const match = url.pathname.match(/^\/h\/([^/]+)(\/.*)?$/);
      if (!match) {
        return Response.json({ error: "Route not found" }, { status: 404 });
      }
      const hubId = decodeURIComponent(match[1]);
      const targetPath = (match[2] || "/") + url.search;
      const channel = hubs.get(hubId);
      if (!channel) {
        return Response.json(
          { error: `Hub "${hubId}" is offline` },
          { status: 503 }
        );
      }

      // WebSocket passthrough: /h/:hubId/ws or /h/:hubId/ws/pty
      if ((match[2] || "").startsWith("/ws")) {
        const streamId = crypto.randomUUID();
        const upgraded = srv.upgrade(req, {
          data: { role: "client", hubId, streamId, targetPath },
        });
        if (upgraded) return undefined;
        return Response.json({ error: "WebSocket upgrade failed" }, { status: 400 });
      }

      // HTTP tunneling over Hub WebSocket
      const reqId = crypto.randomUUID();
      const headers: Record<string, string> = {};
      req.headers.forEach((v, k) => {
        if (!["host", "connection", "content-length"].includes(k.toLowerCase())) {
          headers[k] = v;
        }
      });

      const bodyBytes =
        req.method === "GET" || req.method === "HEAD"
          ? undefined
          : new Uint8Array(await req.arrayBuffer());

      const frame: RelayFrame = {
        type: "relay.http.req",
        reqId,
        method: req.method,
        path: targetPath,
        headers,
        bodyBase64: bodyBytes && bodyBytes.length > 0 ? toBase64(bodyBytes) : undefined,
      };

      return new Promise<Response>((resolve) => {
        const timer = setTimeout(() => {
          channel.pendingHttp.delete(reqId);
          resolve(Response.json({ error: "Relay timeout waiting for Hub" }, { status: 504 }));
        }, 25000);

        channel.pendingHttp.set(reqId, { resolve, timer });
        channel.hubSocket.send(JSON.stringify(frame));
      });
    },
    websocket: {
      open(ws) {
        if (ws.data.role === "hub") {
          const { hubId, secret } = ws.data;
          const prev = hubs.get(hubId);
          if (prev) {
            try {
              prev.hubSocket.close(1000, "Replaced by new hub connection");
            } catch {
              // ignore
            }
            for (const pending of prev.pendingHttp.values()) {
              clearTimeout(pending.timer);
              pending.resolve(Response.json({ error: "Hub reconnecting" }, { status: 503 }));
            }
          }
          hubs.set(hubId, {
            hubId,
            secret,
            hubSocket: ws,
            pendingHttp: new Map(),
            clientSockets: new Map(),
          });
          return;
        }

        const { hubId, streamId, targetPath } = ws.data;
        const channel = hubs.get(hubId);
        if (!channel) {
          ws.close(1013, "Hub offline");
          return;
        }
        channel.clientSockets.set(streamId, ws);
        const openFrame: RelayFrame = {
          type: "relay.ws.open",
          streamId,
          path: targetPath,
        };
        channel.hubSocket.send(JSON.stringify(openFrame));
      },
      message(ws, raw) {
        if (ws.data.role === "hub") {
          let frame: RelayFrame;
          try {
            frame = JSON.parse(String(raw)) as RelayFrame;
          } catch {
            return;
          }
          const channel = hubs.get(ws.data.hubId);
          if (!channel) return;

          if (frame.type === "relay.ping") {
            ws.send(JSON.stringify({ type: "relay.pong", ts: frame.ts } satisfies RelayFrame));
            return;
          }
          if (frame.type === "relay.http.res") {
            const pending = channel.pendingHttp.get(frame.reqId);
            if (!pending) return;
            clearTimeout(pending.timer);
            channel.pendingHttp.delete(frame.reqId);
            const body = frame.bodyBase64 ? fromBase64(frame.bodyBase64) : undefined;
            pending.resolve(
              new Response(body ? Buffer.from(body) : null, {
                status: frame.status,
                headers: frame.headers,
              })
            );
            return;
          }
          if (frame.type === "relay.ws.msg") {
            const clientWs = channel.clientSockets.get(frame.streamId);
            if (!clientWs) return;
            if (frame.isBinary) {
              clientWs.send(fromBase64(frame.data));
            } else {
              clientWs.send(frame.data);
            }
            return;
          }
          if (frame.type === "relay.ws.close") {
            const clientWs = channel.clientSockets.get(frame.streamId);
            if (clientWs) {
              channel.clientSockets.delete(frame.streamId);
              try {
                clientWs.close(frame.code || 1000, frame.reason || "");
              } catch {
                // ignore
              }
            }
          }
          return;
        }

        // Client -> Hub WS message
        const channel = hubs.get(ws.data.hubId);
        if (!channel) {
          ws.close(1013, "Hub offline");
          return;
        }
        const isBinary = typeof raw !== "string";
        const frame: RelayFrame = {
          type: "relay.ws.msg",
          streamId: ws.data.streamId,
          data: isBinary ? toBase64(new Uint8Array(raw)) : raw,
          isBinary,
        };
        channel.hubSocket.send(JSON.stringify(frame));
      },
      close(ws, code, reason) {
        if (ws.data.role === "hub") {
          const channel = hubs.get(ws.data.hubId);
          if (channel && channel.hubSocket === ws) {
            for (const pending of channel.pendingHttp.values()) {
              clearTimeout(pending.timer);
              pending.resolve(Response.json({ error: "Hub disconnected" }, { status: 503 }));
            }
            for (const clientWs of channel.clientSockets.values()) {
              try {
                clientWs.close(1013, "Hub disconnected");
              } catch {
                // ignore
              }
            }
            hubs.delete(ws.data.hubId);
          }
          return;
        }

        const channel = hubs.get(ws.data.hubId);
        if (channel) {
          channel.clientSockets.delete(ws.data.streamId);
          const frame: RelayFrame = {
            type: "relay.ws.close",
            streamId: ws.data.streamId,
            code,
            reason,
          };
          channel.hubSocket.send(JSON.stringify(frame));
        }
      },
    },
  });

  return server;
}

if (import.meta.main) {
  const srv = createRelayServer();
  console.log(`🌐 Agentote Relay listening on http://${srv.hostname}:${srv.port}`);
}
