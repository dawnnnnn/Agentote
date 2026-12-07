# Agentote Relay

无状态公网 WebSocket 中继服务，用于让本机 Hub 主动建立出站长连接，为桌面端与 iOS 端提供**永久固定公网地址**（无需每次重启或切换网络重新扫码）。

## 部署方式 1：Cloudflare Workers（免费，推荐）

```bash
npm install -g wrangler
wrangler login
cd relay
wrangler deploy
```

部署完成后会得到固定地址（如 `https://agentote-relay.<subdomain>.workers.dev`），填入 Agentote 桌面端 **手机连接 → 公网中继 (Relay)** 即可。

## 部署方式 2：自有 VPS / Docker

```bash
cd relay
docker build -t agentote-relay .
docker run -d --name agentote-relay -p 8790:8790 agentote-relay
```

配合 Caddy / Nginx 反代 HTTPS（含 WebSocket `Upgrade`）后，将 `https://relay.yourdomain.com` 填入桌面端即可。
