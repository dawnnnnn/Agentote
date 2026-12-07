import { fromBase64, toBase64, type RelayFrame } from "./protocol";

export interface Env {
  HUB_RELAY: DurableObjectNamespace;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/health") {
      return Response.json({ ok: true, mode: "cloudflare-workers" });
    }

    let hubId: string | null = null;
    if (url.pathname === "/relay/hub") {
      hubId = url.searchParams.get("hubId")?.trim() || null;
    } else {
      const m = url.pathname.match(/^\/h\/([^/]+)(\/.*)?$/);
      if (m) hubId = decodeURIComponent(m[1]);
    }

    if (!hubId) {
      return Response.json({ error: "Route not found" }, { status: 404 });
    }

    const id = env.HUB_RELAY.idFromName(hubId);
    const stub = env.HUB_RELAY.get(id);
    return stub.fetch(request);
  },
};

export class HubRelayDO {
  private hubSocket: WebSocket | null = null;
  private hubSecret: string | null = null;
  private pendingHttp = new Map<
    string,
    { resolve: (res: Response) => void; timer: ReturnType<typeof setTimeout> }
  >();
  private clientSockets = new Map<string, WebSocket>();

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/relay/hub") {
      const secret = url.searchParams.get("secret")?.trim();
      if (!secret) {
        return Response.json({ error: "secret is required" }, { status: 400 });
      }
      if (this.hubSecret && this.hubSecret !== secret) {
        return Response.json({ error: "Forbidden: invalid hub secret" }, { status: 403 });
      }
      this.hubSecret = secret;

      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      server.accept();

      if (this.hubSocket) {
        try {
          this.hubSocket.close(1000, "Replaced");
        } catch {
          // ignore
        }
      }
      this.hubSocket = server;

      server.addEventListener("message", (evt) => {
        let frame: RelayFrame;
        try {
          frame = JSON.parse(String(evt.data)) as RelayFrame;
        } catch {
          return;
        }
        if (frame.type === "relay.ping") {
          server.send(JSON.stringify({ type: "relay.pong", ts: frame.ts } satisfies RelayFrame));
          return;
        }
        if (frame.type === "relay.http.res") {
          const pending = this.pendingHttp.get(frame.reqId);
          if (!pending) return;
          clearTimeout(pending.timer);
          this.pendingHttp.delete(frame.reqId);
          const body = frame.bodyBase64 ? fromBase64(frame.bodyBase64) : undefined;
          pending.resolve(
            new Response(body ?? null, {
              status: frame.status,
              headers: frame.headers,
            })
          );
          return;
        }
        if (frame.type === "relay.ws.msg") {
          const cs = this.clientSockets.get(frame.streamId);
          if (!cs) return;
          cs.send(frame.isBinary ? fromBase64(frame.data) : frame.data);
          return;
        }
        if (frame.type === "relay.ws.close") {
          const cs = this.clientSockets.get(frame.streamId);
          if (cs) {
            this.clientSockets.delete(frame.streamId);
            try {
              cs.close(frame.code || 1000, frame.reason || "");
            } catch {
              // ignore
            }
          }
        }
      });

      server.addEventListener("close", () => {
        if (this.hubSocket === server) {
          this.hubSocket = null;
          for (const pending of this.pendingHttp.values()) {
            clearTimeout(pending.timer);
            pending.resolve(Response.json({ error: "Hub disconnected" }, { status: 503 }));
          }
          this.pendingHttp.clear();
          for (const cs of this.clientSockets.values()) {
            try {
              cs.close(1013, "Hub disconnected");
            } catch {
              // ignore
            }
          }
          this.clientSockets.clear();
        }
      });

      return new Response(null, { status: 101, webSocket: client });
    }

    if (!this.hubSocket) {
      return Response.json({ error: "Hub is offline" }, { status: 503 });
    }

    const match = url.pathname.match(/^\/h\/[^/]+(\/.*)?$/);
    const subPath = match?.[1] || "/";
    const targetPath = subPath + url.search;

    if (subPath.startsWith("/ws") && request.headers.get("upgrade")?.toLowerCase() === "websocket") {
      const streamId = crypto.randomUUID();
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      server.accept();
      this.clientSockets.set(streamId, server);

      this.hubSocket.send(
        JSON.stringify({
          type: "relay.ws.open",
          streamId,
          path: targetPath,
        } satisfies RelayFrame)
      );

      server.addEventListener("message", (evt) => {
        if (!this.hubSocket) return;
        const isBinary = typeof evt.data !== "string";
        const data = isBinary
          ? toBase64(new Uint8Array(evt.data as ArrayBuffer))
          : (evt.data as string);
        this.hubSocket.send(
          JSON.stringify({
            type: "relay.ws.msg",
            streamId,
            data,
            isBinary,
          } satisfies RelayFrame)
        );
      });

      server.addEventListener("close", (evt) => {
        this.clientSockets.delete(streamId);
        this.hubSocket?.send(
          JSON.stringify({
            type: "relay.ws.close",
            streamId,
            code: evt.code,
            reason: evt.reason,
          } satisfies RelayFrame)
        );
      });

      return new Response(null, { status: 101, webSocket: client });
    }

    const reqId = crypto.randomUUID();
    const headers: Record<string, string> = {};
    request.headers.forEach((v, k) => {
      if (!["host", "connection", "content-length"].includes(k.toLowerCase())) {
        headers[k] = v;
      }
    });
    const bodyBytes =
      request.method === "GET" || request.method === "HEAD"
        ? undefined
        : new Uint8Array(await request.arrayBuffer());

    return new Promise<Response>((resolve) => {
      const timer = setTimeout(() => {
        this.pendingHttp.delete(reqId);
        resolve(Response.json({ error: "Relay timeout waiting for Hub" }, { status: 504 }));
      }, 25000);

      this.pendingHttp.set(reqId, { resolve, timer });
      this.hubSocket!.send(
        JSON.stringify({
          type: "relay.http.req",
          reqId,
          method: request.method,
          path: targetPath,
          headers,
          bodyBase64: bodyBytes && bodyBytes.length > 0 ? toBase64(bodyBytes) : undefined,
        } satisfies RelayFrame)
      );
    });
  }
}
