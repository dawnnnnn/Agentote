# AgentDeck Protocol Specification (v0.1)

Mac mini `AgentDeck Hub` 与 iPhone/iPad SwiftUI App 之间使用统一的 **REST + WebSocket** 协议。所有底层 Agent（Claude Code、Antigravity、后续 Codex）均在服务端归一化为同一套数据模型。

## 1. 认证

- REST 请求携带 `Authorization: Bearer <token>`（健康检查 `GET /health` 除外）。
- WebSocket 连接地址：`ws://<host>:<port>/ws?token=<token>`（或通过 Tailscale Serve 使用 `wss://`）。

## 2. REST API

| Method | Path | 说明 |
| :--- | :--- | :--- |
| `GET` | `/health` | 服务健康状态、本机各 Adapter 可用性 |
| `GET` | `/api/sessions` | 获取所有会话列表（含 Claude Code 与 Antigravity 同步会话） |
| `POST` | `/api/sessions` | 创建新会话 `{ agent, cwd, title?, model?, prompt?, worktree? }` |
| `GET` | `/api/sessions/:id` | 获取单个会话详情与待处理审批 |
| `GET` | `/api/sessions/:id/events?afterSeq=0` | 增量拉取历史事件（断线续传） |
| `POST` | `/api/sessions/:id/messages` | 发送用户消息 `{ text }` |
| `POST` | `/api/sessions/:id/approvals/:approvalId` | 响应权限审批 `{ decision: "allow" \| "always" \| "deny", reason? }` |
| `POST` | `/api/sessions/:id/cancel` | 中断当前正在执行的 Turn |
| `GET` | `/api/sessions/:id/diff` | 获取会话对应工作区的 Git 状态与单栏 Diff |
| `GET` | `/api/sessions/:id/artifacts` | 获取会话生成的 Artifact 列表与内容（Antigravity） |
| `GET` | `/api/workspaces` | 列出 Mac mini 上可快捷选中的本地工作区目录 |

## 3. WebSocket 事件流

连接建立后服务端推送：
```json
{ "type": "hello", "serverVersion": "0.1.0", "adapters": ["claude", "antigravity"] }
```

客户端可发送订阅控制帧：
```json
{ "type": "subscribe", "sessionId": "<id>", "afterSeq": 42 }
{ "type": "unsubscribe", "sessionId": "<id>" }
{ "type": "ping" }
```

服务端实时推送归一化 `HubEvent`（按单调递增 `seq` 排序，支持断线补发）：
- `session.status`: 会话状态变化（`idle | running | waiting_approval | completed | error`）
- `message.user`: 用户消息
- `message.delta`: 助手流式正文增量
- `message.done`: 助手完整回复
- `thinking.delta`: 思考过程流式/块内容
- `tool.call`: 工具调用开始/完成（名称、入参、结果摘要、是否错误）
- `approval.request`: 权限审批请求（命令/路径/工具名/详情）
- `approval.resolved`: 审批结果已处理
- `prompt.suggestions`: 推荐的下一句快捷 Prompt 胶囊
- `error`: 异常信息
