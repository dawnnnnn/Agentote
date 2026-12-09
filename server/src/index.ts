import type { ServerWebSocket } from "bun";
import { loadConfig, savePersistedConfigPatch, type HubConfig } from "./config";
import { AgentHub } from "./hub";
import type { ApprovalDecision, CreateSessionInput } from "./protocol/types";
import { decodeE2eKey, decryptBox, encryptBox } from "./services/crypto";
import {
  buildPairingUri,
  detectBestHubUrl,
  detectLanHubUrl,
  renderQrSvg,
  renderQrTerminal,
} from "./services/qr";
import { createRelayController, type RelayController } from "./services/relay-client";
import { spawnPtyBridge, type PtyHandle } from "./services/pty";
import { createTunnelController, type TunnelController } from "./services/tunnel";

interface WsClientData {
  mode?: "events" | "pty";
  ptyCwd?: string;
  ptyCols?: number;
  ptyRows?: number;
  pty?: PtyHandle;
  subscribedSessions: Set<string>;
  clientType: "desktop" | "mobile";
  clientName: string;
  connectedAt: string;
  lastPongAt: number;
  useE2e?: boolean;
}

function jsonResponse(data: unknown, status = 200, req?: Request): Response {
  const json = JSON.stringify(data);
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  };
  if (
    req &&
    json.length > 2048 &&
    req.headers.get("accept-encoding")?.toLowerCase().includes("gzip")
  ) {
    const gz = Bun.gzipSync(Buffer.from(json, "utf8"));
    headers["Content-Encoding"] = "gzip";
    headers["Vary"] = "Accept-Encoding";
    return new Response(gz, { status, headers });
  }
  return new Response(json, { status, headers });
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
  tunnelCtl?: TunnelController,
  relayCtl?: RelayController
) {
  const sockets = new Set<ServerWebSocket<WsClientData>>();
  const e2eKeyBuf = config.e2eKey ? decodeE2eKey(config.e2eKey) : null;

  const sendWsFrame = (
    ws: ServerWebSocket<WsClientData>,
    payload: Record<string, unknown>
  ) => {
    const json = JSON.stringify(payload);
    if (
      ws.data.useE2e &&
      e2eKeyBuf &&
      payload.type !== "ping" &&
      payload.type !== "pong" &&
      payload.type !== "hello"
    ) {
      ws.send(JSON.stringify({ type: "e2e", v: 1, box: encryptBox(e2eKeyBuf, json) }));
      return;
    }
    ws.send(json);
  };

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
    const payload = {
      type: "clients.updated",
      ...getConnectedClientsSummary(),
    };
    for (const ws of sockets) {
      sendWsFrame(ws, payload);
    }
  };

  hub.onEvent((event) => {
    const payload = { type: "event", event };
    for (const ws of sockets) {
      if (
        ws.data.subscribedSessions.size === 0 ||
        ws.data.subscribedSessions.has(event.sessionId)
      ) {
        sendWsFrame(ws, payload);
      }
    }
  });

  hub.onSessionUpdate((session) => {
    const payload = { type: "session.updated", session };
    for (const ws of sockets) {
      sendWsFrame(ws, payload);
    }
  });

  const heartbeatTimer = setInterval(() => {
    const now = Date.now();
    const pingFrame = JSON.stringify({
      type: "ping",
      timestamp: new Date(now).toISOString(),
    });
    for (const ws of sockets) {
      if (now - ws.data.lastPongAt > 25_000) {
        sockets.delete(ws);
        try {
          ws.close(4000, "Heartbeat timeout");
        } catch {
          // ignore
        }
        continue;
      }
      try {
        ws.send(pingFrame);
      } catch {
        sockets.delete(ws);
      }
    }
  }, 15_000);
  if (typeof heartbeatTimer.unref === "function") {
    heartbeatTimer.unref();
  }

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
        const port = srv.port ?? config.port;
        const hubUrl = detectBestHubUrl(port, getPublicUrl?.());
        const lanUrl = detectLanHubUrl(port);
        return jsonResponse({
          hubUrl,
          lanUrl,
          hubId: config.hubId,
          token: config.token,
          e2eKey: config.e2eKey,
          pairingUri: buildPairingUri(hubUrl, config.token, {
            lanUrl,
            hubId: config.hubId,
            e2eKey: config.e2eKey,
          }),
        });
      }

      if (url.pathname === "/pair" && (url.hostname === "127.0.0.1" || url.hostname === "localhost" || isAuthorized(req, url, config.token))) {
        const port = srv.port ?? config.port;
        const hubUrl = detectBestHubUrl(port, getPublicUrl?.());
        const lanUrl = detectLanHubUrl(port);
        const uri = buildPairingUri(hubUrl, config.token, { lanUrl, hubId: config.hubId });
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

      if (url.pathname === "/ws/pty") {
        const sessionId = url.searchParams.get("sessionId") || "";
        const detail = sessionId ? hub.getSessionDetail(sessionId) : null;
        const ptyCwd = detail?.session.cwd || config.workspaceRoots[0] || process.cwd();
        const ptyCols = Number(url.searchParams.get("cols") || 80);
        const ptyRows = Number(url.searchParams.get("rows") || 24);
        const upgraded = srv.upgrade(req, {
          data: {
            mode: "pty",
            ptyCwd,
            ptyCols,
            ptyRows,
            subscribedSessions: new Set<string>(),
            clientType: "desktop",
            clientName: "PTY",
            connectedAt: new Date().toISOString(),
          },
        });
        if (upgraded) return undefined;
        return jsonResponse({ error: "PTY WebSocket upgrade failed" }, 400);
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
            lastPongAt: Date.now(),
            useE2e: url.searchParams.get("e2e") === "1",
          },
        });
        if (upgraded) return undefined;
        return jsonResponse({ error: "WebSocket upgrade failed" }, 400);
      }

      try {
        if (req.method === "POST" && url.pathname === "/api/e2e") {
          if (!e2eKeyBuf) {
            return jsonResponse({ error: "E2EE not configured" }, 501);
          }
          const envelope = (await req.json()) as { v?: number; box?: string };
          if (!envelope.box) {
            return jsonResponse({ error: "Missing encrypted box" }, 400);
          }
          const inner = JSON.parse(decryptBox(e2eKeyBuf, envelope.box)) as {
            method?: string;
            path?: string;
            headers?: Record<string, string>;
            body?: string;
          };
          const innerPath = inner.path && inner.path.startsWith("/") ? inner.path : "/health";
          const innerMethod = (inner.method || "GET").toUpperCase();
          const innerHeaders = new Headers(inner.headers || {});
          innerHeaders.set("Authorization", `Bearer ${config.token}`);
          // Avoid double-gzip inside E2EE JSON envelope
          innerHeaders.delete("accept-encoding");
          const innerReq = new Request(`http://127.0.0.1${innerPath}`, {
            method: innerMethod,
            headers: innerHeaders,
            body:
              innerMethod === "GET" || innerMethod === "HEAD"
                ? undefined
                : inner.body,
          });
          const innerRes = await server.fetch(innerReq);
          const resBody = await innerRes.text();
          const resHeaders: Record<string, string> = {};
          innerRes.headers.forEach((v, k) => {
            if (!["content-encoding", "content-length"].includes(k.toLowerCase())) {
              resHeaders[k] = v;
            }
          });
          const resBox = encryptBox(
            e2eKeyBuf,
            JSON.stringify({
              status: innerRes.status,
              headers: resHeaders,
              body: resBody,
            })
          );
          return jsonResponse({ v: 1, box: resBox }, 200, req);
        }

        if (req.method === "GET" && url.pathname === "/api/clients") {
          return jsonResponse(getConnectedClientsSummary());
        }
        // GET/POST /api/relay —— 运行时配置并开关固定公网 Relay 中继
        if (url.pathname === "/api/relay") {
          if (!relayCtl) return jsonResponse({ error: "Relay unavailable" }, 501);
          if (req.method === "POST") {
            const body = (await req.json().catch(() => ({}))) as {
              relayUrl?: string;
              enabled?: boolean;
            };
            if (body.enabled === false) {
              relayCtl.stop();
              if (body.relayUrl !== undefined) {
                config.relayUrl = body.relayUrl.trim() || undefined;
                savePersistedConfigPatch({ relayUrl: config.relayUrl ?? "" });
              }
            } else {
              const nextUrl = (body.relayUrl ?? config.relayUrl ?? "").trim();
              if (!nextUrl) {
                return jsonResponse({ error: "relayUrl is required" }, 400);
              }
              config.relayUrl = nextUrl;
              savePersistedConfigPatch({ relayUrl: nextUrl });
              const status = await relayCtl.start(nextUrl);
              if (!status.connected) {
                return jsonResponse(status, 502);
              }
            }
          }
          return jsonResponse(relayCtl.getStatus());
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

        // GET /api/git/branches?cwd=...
        if (req.method === "GET" && url.pathname === "/api/git/branches") {
          const cwd = url.searchParams.get("cwd") || "";
          const branches = cwd ? await hub.getBranches(cwd) : [];
          return jsonResponse({ branches });
        }

        // GET /api/git/worktrees?cwd=...
        if (req.method === "GET" && url.pathname === "/api/git/worktrees") {
          const cwd = url.searchParams.get("cwd") || "";
          const worktrees = cwd ? await hub.getWorktrees(cwd) : [];
          return jsonResponse({ worktrees });
        }

        // GET /api/sessions
        if (req.method === "GET" && url.pathname === "/api/sessions") {
          return jsonResponse(
            {
              sessions: hub.listSessions(),
              pendingApprovals: hub.store.listPendingApprovals(),
            },
            200,
            req
          );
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
            return jsonResponse({ events: hub.getEvents(sessionId, afterSeq) }, 200, req);
          }

          if (req.method === "POST" && subPath === "/read") {
            const body = (await req.json().catch(() => ({}))) as { seq?: number };
            const session = hub.markSessionRead(sessionId, body.seq);
            if (!session) return jsonResponse({ error: "Not found" }, 404);
            return jsonResponse({ session });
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
            return jsonResponse({ diff }, 200, req);
          }

          if (req.method === "POST" && subPath === "/worktree/cleanup") {
            const body = (await req.json().catch(() => ({}))) as { deleteBranch?: boolean };
            const session = await hub.cleanupWorktree(sessionId, Boolean(body.deleteBranch));
            return jsonResponse({ session });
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
        if (ws.data.mode === "pty") {
          ws.data.pty = spawnPtyBridge({
            cwd: ws.data.ptyCwd || process.cwd(),
            cols: ws.data.ptyCols || 80,
            rows: ws.data.ptyRows || 24,
            onOutput: (data) => {
              try {
                ws.send(JSON.stringify({ type: "output", data }));
              } catch {
                // ignore
              }
            },
            onExit: (code) => {
              try {
                ws.send(JSON.stringify({ type: "exit", code }));
                ws.close(1000, "PTY exited");
              } catch {
                // ignore
              }
            },
          });
          return;
        }
        sockets.add(ws);
        ws.send(
          JSON.stringify({
            type: "hello",
            serverVersion: "0.4.0",
            e2e: Boolean(e2eKeyBuf),
            adapters: ["claude", "codex", "antigravity"],
            ...getConnectedClientsSummary(),
          })
        );
        broadcastClients();
      },
      message(ws, raw) {
        if (ws.data.mode === "pty") {
          try {
            const msg = JSON.parse(String(raw)) as {
              type?: string;
              data?: string;
              cols?: number;
              rows?: number;
            };
            if (msg.type === "input" && typeof msg.data === "string") {
              ws.data.pty?.write(msg.data);
            } else if (msg.type === "resize" && msg.cols && msg.rows) {
              ws.data.pty?.resize(msg.cols, msg.rows);
            }
          } catch {
            // ignore
          }
          return;
        }
        try {
          ws.data.lastPongAt = Date.now();
          let rawPayload = JSON.parse(String(raw)) as {
            type: string;
            box?: string;
            sessionId?: string;
            afterSeq?: number;
            seq?: number;
            text?: string;
            approvalId?: string;
            decision?: ApprovalDecision;
            reason?: string;
            clientMsgId?: string;
            cursors?: Record<string, number>;
          };
          if (rawPayload.type === "e2e" && typeof rawPayload.box === "string" && e2eKeyBuf) {
            ws.data.useE2e = true;
            rawPayload = JSON.parse(decryptBox(e2eKeyBuf, rawPayload.box));
          }
          const msg = rawPayload;
          if (msg.type === "pong") {
            return;
          }
          if (msg.type === "ping") {
            ws.send(JSON.stringify({ type: "pong", timestamp: new Date().toISOString() }));
            return;
          }
          if (msg.type === "session.send" && msg.sessionId && msg.text?.trim()) {
            const sid = msg.sessionId;
            const text = msg.text.trim();
            const clientMsgId = msg.clientMsgId;
            void hub
              .sendMessage(sid, text)
              .then(() => {
                sendWsFrame(ws, {
                  type: "ack",
                  action: "session.send",
                  sessionId: sid,
                  clientMsgId,
                  ok: true,
                });
              })
              .catch((err) => {
                sendWsFrame(ws, {
                  type: "ack",
                  action: "session.send",
                  sessionId: sid,
                  clientMsgId,
                  ok: false,
                  error: err instanceof Error ? err.message : String(err),
                });
              });
            return;
          }
          if (
            msg.type === "approval.respond" &&
            msg.sessionId &&
            msg.approvalId &&
            msg.decision
          ) {
            const sid = msg.sessionId;
            const aid = msg.approvalId;
            const decision = msg.decision;
            const reason = msg.reason;
            const clientMsgId = msg.clientMsgId;
            void hub
              .respondApproval(sid, aid, decision, reason)
              .then(() => {
                sendWsFrame(ws, {
                  type: "ack",
                  action: "approval.respond",
                  sessionId: sid,
                  clientMsgId,
                  ok: true,
                });
              })
              .catch((err) => {
                sendWsFrame(ws, {
                  type: "ack",
                  action: "approval.respond",
                  sessionId: sid,
                  clientMsgId,
                  ok: false,
                  error: err instanceof Error ? err.message : String(err),
                });
              });
            return;
          }
          if (msg.type === "session.read" && msg.sessionId) {
            hub.markSessionRead(msg.sessionId, msg.seq);
            return;
          }
          if (msg.type === "sync" && msg.cursors && typeof msg.cursors === "object") {
            for (const [sid, afterSeq] of Object.entries(msg.cursors)) {
              if (!sid) continue;
              ws.data.subscribedSessions.add(sid);
              const missed = hub.getEvents(sid, Number(afterSeq) || 0);
              for (const event of missed) {
                sendWsFrame(ws, { type: "event", event });
              }
            }
            return;
          }
          if (msg.type === "subscribe" && msg.sessionId) {
            ws.data.subscribedSessions.add(msg.sessionId);
            const missed = hub.getEvents(msg.sessionId, msg.afterSeq ?? 0);
            for (const event of missed) {
              sendWsFrame(ws, { type: "event", event });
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
        if (ws.data.mode === "pty") {
          ws.data.pty?.close();
          ws.data.pty = undefined;
          return;
        }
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
  const relay = createRelayController(config, () => actualPort);
  const server = createServer(
    config,
    hub,
    () => relay.getPublicUrl() ?? tunnel.getUrl() ?? undefined,
    tunnel,
    relay
  );
  actualPort = server.port ?? config.port;

  if (config.relayUrl) {
    console.log(`🔗 Connecting to Relay: ${config.relayUrl} (hubId=${config.hubId})...`);
    const relayStatus = await relay.start(config.relayUrl);
    if (relayStatus.connected) {
      console.log(`🔗 Relay ready: ${relayStatus.publicUrl}`);
    } else if (relayStatus.error) {
      console.warn(`⚠️ Relay connect failed: ${relayStatus.error}`);
    }
  }

  if (config.tunnelMode === "cloudflared" && !process.env.AGENTOTE_PUBLIC_URL && !relay.getPublicUrl()) {
    console.log("☁️ Starting Public Tunnel (Cloudflare -> Pinggy fallback)...");
    const result = await tunnel.start(10000);
    if (result.url) {
      console.log(`☁️ Public Tunnel ready (${result.provider}): ${result.url}`);
    } else if (result.error) {
      console.warn(`⚠️ Public Tunnel failed: ${result.error}`);
    }
  }

  const bestUrl = detectBestHubUrl(actualPort, relay.getPublicUrl() ?? tunnel.getUrl() ?? undefined);
  const lanUrl = detectLanHubUrl(actualPort);
  const pairingUri = buildPairingUri(bestUrl, config.token, { lanUrl, hubId: config.hubId });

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
    relay.stop();
    tunnel.stop();
    server.stop(true);
    await hub.stop();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
