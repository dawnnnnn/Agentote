# Agentote v0.4 开发计划与技术方案

> 本文档面向 Agentote 的 **v0.4 核心演进阶段**，聚焦 **“单人多设备跨端协同 + 出门随时跟进远程 Agent”** 定位，优先推进 **P0（跨端长连接续传、Git Worktree 隔离）** 与 **P1（低延迟链路、端到端加密、iOS 外出跟进体验）**。
>
> *注：多人协作（RBAC 权限分级/操作审计）、Web 端与 Android 端列入后续里程碑；原 `roadmap-v0.3.md` 中的 M5（草稿/搜索排序/Hub 日志）已落地，M6–M7（`@` 文件联想、图片附件、用量面板）作为体验补充排期在 P1 核心链路之后。*

---

## 一、总体里程碑与依赖关系

```mermaid
flowchart LR
    M8["M8 (P0): 跨端长连接与增量续传"] --> M10["M10 (P1): 低延迟链路与乐观 UI"]
    M9["M9 (P0): Git Worktree 一键隔离与清理"] --> M12["M12 (P1): iOS 外出跟进体验"]
    M10 --> M11["M11 (P1): 客户端↔Hub 端到端加密 (E2EE)"]
    M10 --> M12
```

| 阶段 | 优先级 | 核心目标 | 涉及端 | 预计工作量 | 可独立验收标准 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **M8** | **P0** | WS `afterSeq` 增量续传 + 切网快恢复 + 已读状态同步 | Server / Desktop / iOS | 2–3 天 | 地铁切网/杀进程重开后秒级补齐断线事件，双端已读与红点一致 |
| **M9** | **P0** | Git Worktree 一键创建、分支徽标展示与一键清理 | Server / Desktop / iOS | 2 天 | 同仓库并发 3 个会话互不冲突，任务结束可一键清理 Worktree |
| **M10** | **P1** | WS 上行直发 + 流式微批聚合 + 大载荷压缩 + 乐观 UI | Server / Relay / Clients | 2 天 | 弱网下首字与审批响应体感明显提升，长输出不阻塞审批弹出 |
| **M11** | **P1** | 客户端 ↔ Hub 端到端加密（Relay 仅透传密文） | Server / Desktop / iOS | 2–3 天 | Relay 节点抓包无法解析对话文本、代码 Diff 与工具参数 |
| **M12** | **P1** | iOS 灵动岛/锁屏实时进度 + 审批风险分级 + 快捷追问 | iOS / Server | 2–3 天 | 锁屏可实时看进度与等待审批状态，高危命令标红高亮 |

---

## 二、M8 (P0)：跨端长连接与增量续传

### 1. 增量事件游标（`afterSeq`）
- **现状问题**：目前断线重连后要么全量拉取历史事件（弱网慢），要么可能遗漏断线窗口内的 `tool_call` 与 `approval.request`。
- **Server (`server/src/hub.ts`, `index.ts`)**：
  - `WS /ws` 支持查询参数 `?afterSeq=<n>`（或连接后发送 `ws.sync { sessionId, afterSeq }`）。
  - 利用 `HubStore.getEvents(sessionId, afterSeq, limit)` 在建连瞬间自动补发 `seq > afterSeq` 的增量事件。
  - 心跳收紧为 **15s ping / 5s pong 超时**，及时摘除半开连接（Half-open TCP）。
- **Clients (`desktop/src/`, `ios/Agentote/`)**：
  - 本地持久化每个会话已接收的最大 `seq`（Desktop 存 `localStorage`/IndexedDB，iOS 存 SwiftData/UserDefaults）。
  - iOS 监听 `NWPathMonitor` 网络切换与 `scenePhase == .active` 回前台事件，立即触发 LAN（`500ms` 超时）→ Relay 并发探测并带 `afterSeq` 重连。

### 2. 跨端已读游标同步（`lastReadSeq`）
- **Server**：在 `sessions` 表增加 `last_read_seq` 字段，新增 WS 消息或 `POST /api/sessions/:id/read { seq }` 更新并广播 `session.updated`。
- **Clients**：在桌面端读完回复或处理完审批后，iPhone 端的未读红点与 `Needs Attention` 队列立即同步消退。

---

## 三、M9 (P0)：Git Worktree 一键创建 / 切换 / 清理

### 1. 服务端 Worktree 生命周期（`server/src/services/git.ts`）
- 新增以下方法（基于 `git worktree` CLI）：
  - `createWorktree(repoCwd, sessionId, baseBranch?)`：在 `~/.agentote/worktrees/<repo>-<shortId>` 创建隔离目录并切出分支 `agentote/<slug>`。
  - `listWorktrees(repoCwd)`：返回当前仓库所有关联 Worktree 与分支状态。
  - `removeWorktree(repoCwd, worktreePath, deleteBranch)`：安全移除 Worktree 目录并按需清理临时分支。
- **数据模型**：`SessionSummary` 与 `CreateSessionInput` 新增 `useWorktree?: boolean`、`baseBranch?: string`、`worktreePath?: string`、`worktreeBranch?: string`、`repoRoot?: string`。

### 2. 客户端交互与并发预警
- **新建会话**：Desktop 与 iOS 新建会话面板增加 **`Use Isolated Worktree`** 开关（默认关闭或按项目记住偏好），开启后可选基准分支。
- **并发冲突提醒**：若检测到同一 `repoRoot` 下已有另一个处于 `running` 状态且未使用 Worktree 的会话，前端弹出轻量提示建议开启 Worktree 隔离。
- **任务收尾动作**：在会话 Diff 页 / 顶部栏提供轻量收尾菜单：
  - 查看相对主分支的完整 Diff；
  - 保留分支（回去后直接提 PR）；
  - **一键清理 Worktree 并删除临时分支**（避免长期运行占用大量磁盘）。

---

## 四、M10 (P1)：低延迟会话链路与乐观 UI

### 1. WS 上行直发（绕开 `relay.http.req` 封装开销）
- **现状问题**：当前通过 Relay 发消息或提交审批需走 HTTP 请求，在 `relay-client.ts` 中被封装为 `relay.http.req`（含 Base64 编解码与本地 `fetch` 转发），增加额外延迟。
- **优化**：在 `WS /ws` 协议中新增上行指令帧（如 `session.send`、`approval.respond`），客户端已连上 WS 时直接通过长连接发送，Hub 返回带 `clientMsgId` 的 `ack` 事件。

### 2. 流式微批聚合与大载荷分离
- **流式微批聚合（`hub.ts`）**：同一会话的 `text.delta` / `thinking.delta` 在 Hub 侧做 **30ms–50ms 窗口合并**后再广播，减少弱网下小帧数量与移动端 UI 频繁重绘。
- **大载荷压缩与分离**：`WorkspaceDiff`、Artifact 全文与文件内容预览启用 gzip/brotli 压缩，并与高频实时文本流分离传输，防止大 Diff 阻塞 `approval.request` 弹出。

### 3. 客户端乐观 UI
- 手机端发送消息或点击 `Allow / Always / Deny` 后立即在本地时间线插入/更新状态为 `sending`，收到 Hub `ack` 后转为正式状态；超时未确认则展示重发按钮。

---

## 五、M11 (P1)：客户端 ↔ Hub 端到端加密（E2EE）

### 1. 零信任 Relay 架构
- **目标**：即使使用公网自建或 Cloudflare Workers Relay，中继节点仅负责按 `hubId` 路由密文帧，无法解密任何对话文本、终端输出、代码 Diff 或审批内容。
- **密钥协商与配对（`server/src/services/qr.ts`）**：
  - Hub 首次初始化生成持久化密钥对（或主对称根密钥），通过配对二维码 URI（`agentote://pair?...&e2eKey=<base64url>`）安全分发给本人名下的 Desktop 与 iOS 客户端。
  - 配对参数仅通过本地局域网扫码或剪贴板传递，**不经过 Relay**。

### 2. 密文帧封装（`relay-client.ts` & 客户端加密层）
- **加密算法**：采用 **X25519 + AES-256-GCM**（或 ChaCha20-Poly1305，iOS 原生 `CryptoKit` 与 Bun/Rust 原生支持，性能极高）。
- **传输边界**：
  - 外层路由信封保持明文（`hubId`、`streamId`、`reqId`、`type` 仅限路由标识）；
  - 业务载荷（`relay.ws.msg` 中的消息体、`relay.http.req` / `relay.http.res` 的敏感路径、Headers 与 Body）全部在进入 Relay 前加密、到达对端后解密。
- **向后兼容**：本地 LAN 直连可复用同一套会话校验与可选加密开关，确保开发调试无阻。

---

## 六、M12 (P1)：iOS 外出跟进体验升级

### 1. 灵动岛与锁屏实时活动（Live Activities）
- 利用 `ios/AgentoteWidgets` 扩展新增 `ActivityAttributes`：
  - 当用户切出 App 且有任务在跑时，自动在锁屏和灵动岛展示当前活跃会话数、最新任务标题、当前状态（`Running · Editing auth.ts` / 红色高亮 `Waiting Approval`）。
  - 结合已有可交互通知（Allow / Deny），实现“出门不解锁/不进 App 也能跟进并放行”。

### 2. 审批风险分级与手机端降噪
- **命令风险分级**：`hub.ts` / 客户端对 `approval.request` 中的工具与命令行参数做规则识别：
  - **低危（绿/灰）**：只读检索、单文件读取、常规测试命令。
  - **高危（红）**：`rm`、`git push`、`git reset --hard`、系统路径写入等，在底部毛玻璃审批条中标红并默认展开完整命令。
- **超长输出默认折叠**：移动端默认折叠超过 8 行的 Tool Call 终端输出，仅展示执行状态与关键报错摘要，点击后再按需展开。
- **快捷追问胶囊**：在输入框上方提供可自定义的快捷指令胶囊（如 *“继续执行”*、*“先跑测试验证”*、*“只改当前文件，不要动其他模块”*），减少户外单手打字成本。
