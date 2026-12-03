# AgentDeck

随时随地通过 iPhone / iPad 原生 SwiftUI App 连接家里的 Mac mini，统一管理与操控 **Claude Code**、**Antigravity**（以及后续扩展的 Codex 等）本地 Agent。

## 目录结构

- `server/` — Mac mini 端 Agent Hub Daemon（Bun + SQLite + WebSocket）
  - `ClaudeCodeAdapter`：基于 `claude 2.1.x` 双向 `stream-json` 与 `--permission-prompts host` 宿主审批协议
  - `AntigravityAdapter`：实时监听 `~/.gemini/antigravity/brain/<id>/transcript.jsonl` + Artifact 预览 + `ConversationService` 联动
  - `Git Diff` 服务 + 可选 Bark 推送通知 + `launchd` 开机自启脚本
- `ios/` — 通用 iPhone & iPad 原生 SwiftUI 工程（`AgentDeck.xcodeproj`）
  - Mission Control 指挥中心首页（Needs Attention / Running / Recent）
  - 线性时间线聊天 + 折叠 Thinking / Tool Call 卡片 + 快捷回复建议胶囊
  - 底部毛玻璃权限审批条（Allow / Always / Deny）
  - 移动端单栏 Git Diff 视图 + Antigravity Artifact 预览
- `docs/protocol.md` — Hub 与 SwiftUI 之间的 REST + WebSocket 协议说明

## 快速启动

### 1. 启动 Mac mini 端 Hub

```bash
cd server
bun run dev
```

首次启动会自动在 `~/.agent-deck/config.json` 生成配对 Token 并在终端打印：

```text
🚀 AgentDeck Hub running at http://0.0.0.0:8787
🔑 Pairing Token: <your-token>
```

运行自动化测试：

```bash
cd server
bun test
```

配置 Mac mini 开机自启（`launchd`）：

```bash
bash server/scripts/install-launchd.sh
```

配置 Bark 手机推送（可选）：

```bash
AGENT_DECK_BARK_URL="https://api.day.app/<your-key>" bun run start
```

### 2. 打开并运行 iPhone / iPad 原生 App

1. 用 Xcode 打开 `ios/AgentDeck.xcodeproj`。
2. 在 Signing & Capabilities 中选择你自己的 Apple Team。
3. 运行到 iPhone / iPad（或模拟器）。
4. 点左上角齿轮打开 **Connection**，填入：
   - **Hub URL**：本机调试填 `http://127.0.0.1:8787`，外出通过 Tailscale 连家里填 `http://<mac-mini-tailscale-name>.ts.net:8787`（或配合 `tailscale serve` 使用 `https://...`）
   - **Pairing Token**：粘贴 Mac mini 启动时打印的 Token
5. 点击 **Test & Connect** 即可看到家里正在同步的 Antigravity 对话，并可点右上角 `+` 直接发起新的 Claude Code 会话。
