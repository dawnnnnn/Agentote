import type { ServerWebSocket } from "bun";
import { loadConfig, savePersistedConfigPatch, type HubConfig } from "./config";
import { AgentHub } from "./hub";
import type { ApprovalDecision, CreateSessionInput } from "./protocol/types";
import {
  buildPairingUri,
  detectBestHubUrl,
  renderQrSvg,
  renderQrTerminal,
} from "./services/qr";
import { createTunnelController, type TunnelController } from "./services/tunnel";

interface WsClientData {
  subscribedSessions: Set<string>;
  clientType: "desktop" | "mobile";
  clientName: string;
  connectedAt: string;
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "Authorization, Content-Type",
      "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
    },
  });
}

function isAuthorized(req: Request, url: URL, token: string): boolean {
  const auth = req.headers.get("authorization");
  if (auth === `Bearer ${token}`) return true;
  if (url.searchParams.get("token") === token) return true;
  return false;
}

export function createServer(
  config: HubConfig,
  hub: AgentHub,
  getPublicUrl?: () => string | undefined,
  tunnelCtl?: TunnelController
) {
  const sockets = new Set<ServerWebSocket<WsClientData>>();

  const getConnectedClientsSummary = () => {
    const mobileClients: Array<{ name: string; connectedAt: string }> = [];
    let desktopCount = 0;
    for (const ws of sockets) {
      if (ws.data.clientType === "desktop") {
        desktopCount++;
      } else {
        mobileClients.push({
          name: ws.data.clientName || "iPhone / iPad",
          connectedAt: ws.data.connectedAt,
        });
      }
    }
    return { desktopCount, mobileCount: mobileClients.length, mobileClients };
  };

  const broadcastClients = () => {
    const frame = JSON.stringify({
      type: "clients.updated",
      ...getConnectedClientsSummary(),
    });
    for (const ws of sockets) {
      ws.send(frame);
    }
  };

  hub.onEvent((event) => {
    const frame = JSON.stringify({ type: "event", event });
    for (const ws of sockets) {
      if (
        ws.data.subscribedSessions.size === 0 ||
        ws.data.subscribedSessions.has(event.sessionId)
      ) {
        ws.send(frame);
      }
    }
  });

  hub.onSessionUpdate((session) => {
    const frame = JSON.stringify({ type: "session.updated", session });
    for (const ws of sockets) {
      ws.send(frame);
    }
  });

  const server = Bun.serve<WsClientData>({
    hostname: config.host,
    port: config.port,
    async fetch(req, srv) {
      const url = new URL(req.url);

      if (req.method === "OPTIONS") {
        return jsonResponse({ ok: true });
      }

      if (url.pathname === "/health") {
        return jsonResponse(await hub.getHealth());
      }

      if (url.pathname === "/pair-info" && (url.hostname === "127.0.0.1" || url.hostname === "localhost" || isAuthorized(req, url, config.token))) {
        const hubUrl = detectBestHubUrl(srv.port ?? config.port, getPublicUrl?.());
        return jsonResponse({
          hubUrl,
          token: config.token,
          pairingUri: buildPairingUri(hubUrl, config.token),
        });
      }

      if (url.pathname === "/pair" && (url.hostname === "127.0.0.1" || url.hostname === "localhost" || isAuthorized(req, url, config.token))) {
        const hubUrl = detectBestHubUrl(srv.port ?? config.port, getPublicUrl?.());
        const uri = buildPairingUri(hubUrl, config.token);
        const svg = renderQrSvg(uri);
        const html = `<!doctype html>
<html><head><meta charset="utf-8"><title>Pair Agentote</title>
<style>body{font-family:-apple-system,sans-serif;background:#0b0c10;color:#f5f7fa;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0}
.card{background:#151821;border:1px solid #262b3a;border-radius:20px;padding:32px;text-align:center;max-width:360px}
.qr{width:240px;height:240px;margin:16px auto;border-radius:14px;overflow:hidden}
code{display:block;background:#0b0c10;padding:10px;border-radius:10px;font-size:12px;word-break:break-all;color:#9aa7ff;margin-top:12px}</style>
</head><body><div class="card"><h2>Pair Agentote</h2><p style="color:#9aa3b2;font-size:14px">Scan with your iPhone or iPad camera or inside Agentote Settings.</p>
<div class="qr">${svg}</div><code>${hubUrl}</code></div></body></html>`;
        return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } });
      }

      if (!isAuthorized(req, url, config.token)) {
        return jsonResponse({ error: "Unauthorized" }, 401);
      }

      if (url.pathname === "/ws") {
        const rawClient = url.searchParams.get("client");
        const ua = req.headers.get("user-agent") || "";
        const clientType: "desktop" | "mobile" =
          rawClient === "desktop"
            ? "desktop"
            : rawClient === "mobile" || /Agentote|CFNetwork|Darwin/i.test(ua)
              ? "mobile"
              : "mobile";
        const clientName =
          url.searchParams.get("name")?.trim() ||
          (clientType === "desktop" ? "Mac Desktop" : "iPhone / iPad");

        const upgraded = srv.upgrade(req, {
          data: {
            subscribedSessions: new Set<string>(),
            clientType,
            clientName,
            connectedAt: new Date().toISOString(),
          },
        });
        if (upgraded) return undefined;
        return jsonResponse({ error: "WebSocket upgrade failed" }, 400);
      }

      try {
        if (req.method === "GET" && url.pathname === "/api/clients") {
          return jsonResponse(getConnectedClientsSummary());
        }
        // GET/POST /api/tunnel  —— 运行时开关公网隧道（Cloudflare / Pinggy 自动降级）
        if (url.pathname === "/api/tunnel") {
          if (!tunnelCtl) return jsonResponse({ error: "Tunnel unavailable" }, 501);
          if (req.method === "POST") {
            const body = (await req.json().catch(() => ({}))) as { enabled?: boolean };
            if (body.enabled) {
              const res = await tunnelCtl.start();
              if (!res.url) {
                return jsonResponse(
                  {
                    enabled: false,
                    url: null,
                    provider: null,
                    error: res.error || "未能启动公网隧道，请检查网络连接",
                  },
                  502
                );
              }
            } else {
              tunnelCtl.stop();
            }
          }
          return jsonResponse({
            enabled: tunnelCtl.isRunning(),
            url: tunnelCtl.getUrl(),
            provider: tunnelCtl.getProvider(),
            error: tunnelCtl.getError(),
          });
        }

        // GET /api/config
        if (req.method === "GET" && url.pathname === "/api/config") {
          return jsonResponse({
            hasGeminiApiKey: Boolean(config.geminiApiKey),
            hasBarkUrl: Boolean(config.barkUrl),
          });
        }

        // POST /api/config
        if (req.method === "POST" && url.pathname === "/api/config") {
          const body = (await req.json()) as { geminiApiKey?: string; barkUrl?: string };
          if (body.geminiApiKey !== undefined) {
            config.geminiApiKey = body.geminiApiKey.trim() || undefined;
          }
          if (body.barkUrl !== undefined) {
            config.barkUrl = body.barkUrl.trim() || undefined;
          }
          savePersistedConfigPatch({
            geminiApiKey: body.geminiApiKey?.trim(),
            barkUrl: body.barkUrl?.trim(),
          });
          return jsonResponse({
            ok: true,
            hasGeminiApiKey: Boolean(config.geminiApiKey),
          });
        }

        // GET /api/workspaces
        if (req.method === "GET" && url.pathname === "/api/workspaces") {
          return jsonResponse({ workspaces: hub.listWorkspaces() });
        }

        // GET /api/sessions
        if (req.method === "GET" && url.pathname === "/api/sessions") {
          return jsonResponse({
            sessions: hub.listSessions(),
            pendingApprovals: hub.store.listPendingApprovals(),
          });
        }

        // POST /api/sessions
        if (req.method === "POST" && url.pathname === "/api/sessions") {
          const body = (await req.json()) as CreateSessionInput;
          if (!body.agent || !body.cwd) {
            return jsonResponse({ error: "agent and cwd are required" }, 400);
          }
          const session = await hub.createSession(body);
          return jsonResponse({ session }, 201);
        }

        // /api/sessions/:id/...
        const sessionMatch = url.pathname.match(/^\/api\/sessions\/([^/]+)(\/.*)?$/);
        if (sessionMatch) {
          const sessionId = decodeURIComponent(sessionMatch[1]);
          const subPath = sessionMatch[2] || "";

          if (req.method === "GET" && subPath === "") {
            const detail = hub.getSessionDetail(sessionId);
            if (!detail) return jsonResponse({ error: "Not found" }, 404);
            return jsonResponse(detail);
          }

          if (req.method === "GET" && subPath === "/events") {
            const afterSeq = Number(url.searchParams.get("afterSeq") || 0);
            return jsonResponse({ events: hub.getEvents(sessionId, afterSeq) });
          }

          if (req.method === "POST" && subPath === "/messages") {
            const body = (await req.json()) as { text?: string };
            if (!body.text?.trim()) {
              return jsonResponse({ error: "text is required" }, 400);
            }
            await hub.sendMessage(sessionId, body.text.trim());
            return jsonResponse({ ok: true });
          }

          if (req.method === "POST" && subPath === "/cancel") {
            await hub.cancelSession(sessionId);
            return jsonResponse({ ok: true });
          }

          if (req.method === "GET" && subPath === "/diff") {
            const diff = await hub.getDiff(sessionId);
            return jsonResponse({ diff });
          }

          if (req.method === "GET" && subPath === "/artifacts") {
            const artifacts = await hub.getArtifacts(sessionId);
            return jsonResponse({ artifacts });
          }

          if (req.method === "GET" && subPath === "/files") {
            const relPath = url.searchParams.get("path") || "";
            const result = hub.browseFiles(sessionId, relPath);
            return jsonResponse(result);
          }

          if (req.method === "POST" && subPath === "/exec") {
            const body = (await req.json()) as { command?: string };
            if (!body.command?.trim()) {
              return jsonResponse({ error: "command is required" }, 400);
            }
            const result = await hub.execCommand(sessionId, body.command.trim());
            return jsonResponse(result);
          }

          const approvalMatch = subPath.match(/^\/approvals\/([^/]+)$/);
          if (req.method === "POST" && approvalMatch) {
            const approvalId = decodeURIComponent(approvalMatch[1]);
            const body = (await req.json()) as {
              decision?: ApprovalDecision;
              reason?: string;
            };
            if (!body.decision) {
              return jsonResponse({ error: "decision is required" }, 400);
            }
            await hub.respondApproval(sessionId, approvalId, body.decision, body.reason);
            return jsonResponse({ ok: true });
          }
        }

        return jsonResponse({ error: "Route not found" }, 404);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return jsonResponse({ error: message }, 500);
      }
    },
    websocket: {
      open(ws) {
        sockets.add(ws);
        ws.send(
          JSON.stringify({
            type: "hello",
            serverVersion: "0.2.0",
            adapters: ["claude", "codex", "antigravity"],
            ...getConnectedClientsSummary(),
          })
        );
        broadcastClients();
      },
      message(ws, raw) {
        try {
          const msg = JSON.parse(String(raw)) as {
            type: string;
            sessionId?: string;
            afterSeq?: number;
          };
          if (msg.type === "ping") {
            ws.send(JSON.stringify({ type: "pong", timestamp: new Date().toISOString() }));
            return;
          }
          if (msg.type === "subscribe" && msg.sessionId) {
            ws.data.subscribedSessions.add(msg.sessionId);
            const missed = hub.getEvents(msg.sessionId, msg.afterSeq ?? 0);
            for (const event of missed) {
              ws.send(JSON.stringify({ type: "event", event }));
            }
            return;
          }
          if (msg.type === "unsubscribe" && msg.sessionId) {
            ws.data.subscribedSessions.delete(msg.sessionId);
          }
        } catch {
          // ignore malformed frames
        }
      },
      close(ws) {
        sockets.delete(ws);
        broadcastClients();
      },
    },
  });

  return server;
}

if (import.meta.main) {
  const config = loadConfig();
  const hub = new AgentHub(config);
  await hub.start();

  let actualPort = config.port;
  const tunnel = createTunnelController(() => actualPort);
  const server = createServer(config, hub, () => tunnel.getUrl() ?? undefined, tunnel);
  actualPort = server.port ?? config.port;

  if (config.tunnelMode === "cloudflared" && !process.env.AGENTOTE_PUBLIC_URL) {
    console.log("☁️ Starting Public Tunnel (Cloudflare -> Pinggy fallback)...");
    const result = await tunnel.start(10000);
    if (result.url) {
      console.log(`☁️ Public Tunnel ready (${result.provider}): ${result.url}`);
    } else if (result.error) {
      console.warn(`⚠️ Public Tunnel failed: ${result.error}`);
    }
  }

  const bestUrl = detectBestHubUrl(actualPort, tunnel.getUrl() ?? undefined);
  const pairingUri = buildPairingUri(bestUrl, config.token);

  console.log(`\n🚀 Agentote Hub running at http://${server.hostname}:${server.port}`);
  console.log(`🌐 Recommended URL: ${bestUrl}`);
  console.log(`🔑 Pairing Token:   ${config.token}`);
  console.log(`📱 Pairing Page:    http://127.0.0.1:${server.port}/pair`);
  console.log(`💾 SQLite Store:    ${config.dbPath}`);
  console.log(`🧠 Antigravity:     ${config.antigravityBrainDir}\n`);
  console.log("Scan with iPhone / iPad to pair:\n");
  console.log(renderQrTerminal(pairingUri));
  console.log("");

  const shutdown = async () => {
    tunnel.stop();
    server.stop(true);
    await hub.stop();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
