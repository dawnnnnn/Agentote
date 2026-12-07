# Agentote v0.3 开发计划与技术方案

> 本文档面向 Agentote 的下一阶段演进，覆盖 **固定公网中继（方案 B）**、**多主机聚合切换**、**ACP 长连接适配器** 与 **交互式 PTY 终端 / 通知快捷审批** 四个核心方向。

---

## 一、总体里程碑与依赖关系

```mermaid
flowchart LR
    M1["M1 (P0): 公网 Relay 中继 + LAN/公网自动切换"] --> M2["M2 (P1): 多主机聚合与 Linux Headless 接入"]
    M2 --> M3["M3 (P1): 通用 ACP 适配器 (agy acp 长连接)"]
    M3 --> M4["M4 (P2): 交互式 PTY 终端 & iOS 通知快捷审批"]
```

| 阶段 | 优先级 | 核心目标 | 预计工作量 | 可独立验收标准 |
| :--- | :--- | :--- | :--- | :--- |
| **M1** | **P0** | 消除临时隧道过期与重扫码，一次配对永久可用 | 2–3 天 | Hub 重启/换网/休眠唤醒后，iOS 端无需重扫码自动恢复连接 |
| **M2** | **P1** | 桌面端与 iOS 端支持挂载并切换多台 Mac / Linux | 2–3 天 | 侧边栏「设备」列表可添加/切换多台主机，会话列表与草稿隔离 |
| **M3** | **P1** | 用 `agy acp` 常驻长连接替代单轮冷启动 | 1–2 天 | Antigravity 会话首字延迟显著降低，支持中断与通用 ACP Agent |
| **M4** | **P2** | 远程交互式终端 + 锁屏通知直接 Allow/Deny | 2–3 天 | 手机/桌面可交互操作 `vim`/`top`；iOS 通知栏长按直接审批 |

---

## 二、M1 (P0)：公网 WebSocket Relay 中继与双路自动切换

### 1. 架构设计（方案 B：Hub 主动出站中继）

参考 Agents-Anywhere 的出站连接模型，但保持极简无状态（**Relay 不存储业务数据库，不落盘对话内容**）：

```mermaid
flowchart LR
    iOS["iOS / Desktop 客户端"] <-->|"1. 优先尝试局域网直连 (<800ms)"| Hub["本机 Agentote Hub (:8787)"]
    iOS <-->|"2. 外网自动切 HTTPS / WSS"| Relay["无状态 Relay (CF Workers / 自建 VPS)"]
    Hub -->|"主动出站长连接 (WSS + 心跳)"| Relay
```

- **新增轻量包 `relay/`**（约 200–300 行 TypeScript）：
  - 支持两种运行形态：
    1. **Cloudflare Workers + Durable Objects**（零服务器运维，全球边缘节点，免费额度即可支撑个人使用）。
    2. **单文件 Bun/Docker 服务**（部署在自有轻量 VPS，配合 Caddy/Nginx 自动 HTTPS）。
- **核心路由与帧封装**：
  - `GET /relay/hub?hubId=<id>&secret=<hubSecret>`：Hub 启动时主动建立出站 WSS 长连接（断线指数退避重连 + 25s ping 保活）。
  - **HTTP 隧道化**：客户端请求 `https://<relay-domain>/h/<hubId>/api/...` 时，Relay 将请求头/Body 封装为 `relay.http.req`（带 `reqId`）通过 WSS 发给 Hub；Hub 在本地转发给 `127.0.0.1:8787` 并将响应封装为 `relay.http.res` 返回。
  - **WebSocket 透传**：客户端连接 `wss://<relay-domain>/h/<hubId>/ws?...` 时，Relay 分配 `streamId`，在客户端 WS 与 Hub 出站 WS 之间双向透传文本/二进制帧。
- **端到端安全**：
  - `Bearer <pairingToken>` 仍在 **Hub 本机** 校验，Relay 仅校验 `hubSecret` 防止恶意占用 `hubId`；即使 Relay 被窥探，攻击者也无法在没有 `pairingToken` 的情况下调用任何 Hub 接口。

### 2. 客户端智能选路（LAN 优先 + 公网兜底）

- 配对二维码 URI 升级为同时携带局域网地址与 Relay 固定地址：
  `agentote://pair?url=<relayUrl>&lanUrl=<http://192.168.x.x:8787>&hubId=<id>&token=<token>`
- iOS (`AppStore.swift`) 与 Desktop (`api.ts`) 重连时：
  1. 并发或优先探测 `lanUrl/health`（超时 `800ms`）；
  2. 局域网通畅则直连（零延迟、不走公网流量）；
  3. 局域网不可达则无缝切换至 `relayUrl`；
  4. **仅需首次配对扫码一次，后续永久有效**。

---

## 三、M2 (P1)：多主机 / 多设备聚合切换

### 1. 数据模型扩展

在 Desktop (`localStorage` / `~/.agentote/hosts.json`) 与 iOS (`UserDefaults` / Keychain) 中，将单一 `hubURL + token` 升级为 `HostProfile[]`：

```ts
interface HostProfile {
  id: string;          // hubId
  name: string;        // 如 "Jyxx MacBook Air", "Ubuntu-GPU-02"
  lanUrl?: string;     // 局域网地址（可选）
  publicUrl: string;   // Relay 地址或固定域名
  token: string;
  isLocal?: boolean;   // 桌面端标识本机自动拉起的 Hub
}
```

### 2. 服务端 Headless 接入（Linux / 远程 Mac）

- 复用现有 `server/`，新增 `bun run src/index.ts --headless --relay <relayUrl>` 启动参数。
- 首次启动自动生成 `hubId` 与 `hubSecret` 持久化到 `~/.agentote/config.json`，连接 Relay 后在终端打印配对二维码，iOS 与桌面端扫码即可将该主机加入侧边栏「设备」列表。

### 3. 前端多设备交互

- **Desktop**：`Sidebar.tsx` 的「设备」列表已按 Stitch 设计稿预留切换结构；点击「+」弹窗新增 **「添加远程主机（粘贴配对链接/Token）」** Tab，切换设备时切换当前 `HubApi` 与 WebSocket 实例，并按 `hostId` 缓存会话列表与输入框草稿。
- **iOS**：`SidebarView.swift` 的 `Devices` 列表展示全部已配对主机及在线状态点，支持左滑删除或点击切换当前激活主机。

---

## 四、M3 (P1)：通用 ACP 适配器与 `agy acp` 长连接

### 1. 现状问题

当前 `AntigravityAdapter` 每次发消息都冷启动一次 `agy --output-format stream-json -p <text>`，存在进程冷启动耗时且依赖命令行参数拼接。

### 2. 技术方案

- 新增 `server/src/adapters/acp.ts` 实现通用 **Agent Client Protocol (ACP)** 客户端（JSON-RPC 2.0 over stdio）：
  - 启动常驻子进程：`agy acp`（或配置任意 ACP 兼容命令，如 Pi）。
  - 维护标准 ACP 生命周期：`initialize` → `session/new` / `session/load` → `session/prompt` → 流式接收 `session/update` 通知（文本 delta、thinking、tool_call、权限请求）→ 映射为 Hub 标准 `HubEvent`。
  - 支持 `session/cancel` 中断当前生成。
- `AntigravityAdapter` 保留 `~/.gemini/antigravity/brain/` 镜像同步（用于查看 IDE 历史会话与产物），所有交互式会话统一由 `AcpAdapter` 驱动。

---

## 五、M4 (P2)：交互式 PTY 终端 & iOS 通知快捷审批

### 1. 交互式 PTY 终端

- **Server**：新增 `pty` 管理服务（使用 Bun 原生/Node `node-pty` 或 `python3 -c 'import pty...'` 轻量桥接，避免原生编译兼容问题），暴露 `WS /ws/pty?sessionId=<id>&cols=80&rows=24`，支持输入写入、窗口 resize 与输出流推送。
- **Desktop**：`InspectorPane.tsx` 的「终端」Tab 接入 `xterm.js`（或 `@xterm/xterm`），替换现有的单次 `/exec` 历史卡片。
- **iOS**：`QuickTerminalSheetView.swift` 增加实时流式终端视图与常用快捷键栏（`Ctrl+C`、`Tab`、`Esc`、方向键）。

### 2. iOS 通知快捷审批（无需打开 App）

- **Server**：当 `hub.ts` 收到 `approval.request` 且已配置推送通道时，在推送 payload 中携带 `sessionId`、`approvalId`、`hubId` 与一次性/签名操作链接。
- **iOS**：
  - 若走 **APNs 远程推送**（需自建轻量推送转发或 Apple Developer 证书）：注册 `UNNotificationCategory`（`AGENTOTE_APPROVAL`），挂载 `ALLOW`（前景/后台执行）与 `DENY` 两个 `UNNotificationAction`，在 `UNUserNotificationCenterDelegate.didReceive` 中直接后台调用 `HubClient.respondApproval(...)`。
  - 若继续使用 **Bark / 本地通知**：可在 App 后台保活或 WebSocket 收到审批时触发带 `AGENTOTE_APPROVAL` 的本地通知，用户锁屏长按通知即可直接点 **允许 / 拒绝**。

---

## 六、如果你选择 P0 方案 B（WebSocket Relay），你需要额外做哪些操作？

方案 B 需要一个**拥有固定公网地址的轻量中继点**（二选一即可，**推荐方式一**，零服务器运维且免费）：

### 方式一：使用 Cloudflare Workers（推荐，约 5 分钟，零费用）

1. **准备账号与域名（可选）**：
   - 拥有一个 Cloudflare 免费账号（使用自带的 `*.workers.dev` 子域名即可，无需购买域名；若国内访问 `workers.dev` 不稳定，建议绑定一个自己的便宜域名走 Cloudflare DNS）。
2. **安装并登录 Wrangler CLI**：
   ```bash
   npm install -g wrangler
   wrangler login
   ```
3. **部署我们后续提供的 `relay/` Worker**：
   ```bash
   cd relay && wrangler deploy
   ```
   - 部署后会获得一个固定地址，例如 `https://agentote-relay.<your-subdomain>.workers.dev`（或你绑定的 `https://relay.yourdomain.com`）。
4. **在 Agentote 桌面端设置填入一次**：
   - 将该固定 Relay URL 填入桌面端「设置 → 公网中继地址」即可（之后永久生效，不再需要开 `cloudflared` 或 Pinggy）。

### 方式二：使用你自己的轻量云服务器 / VPS（如国内阿里云/腾讯云，延迟最低）

1. **准备条件**：
   - 1 台带公网 IP 的 Linux 服务器（1C1G 即可）+ 1 个解析到该 IP 的域名。
2. **启动 Relay 容器**：
   - 运行我们后续提供的 `docker compose up -d`（内置 Caddy 自动申请 Let's Encrypt HTTPS 证书并反代 WSS）。
3. **防火墙放行**：
   - 在云厂商安全组放行 `80` 和 `443` 端口。
4. **在 Agentote 桌面端填写你的 `https://relay.yourdomain.com`** 即可永久使用。
