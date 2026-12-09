export type AgentKind = "claude" | "codex" | "antigravity" | "deepseek";

export type SessionStatus =
  | "idle"
  | "running"
  | "waiting_approval"
  | "completed"
  | "error";

export type ApprovalDecision = "allow" | "always" | "deny";

export interface SessionSummary {
  id: string;
  externalId: string;
  agent: AgentKind;
  title: string;
  cwd: string;
  branch?: string;
  model?: string;
  status: SessionStatus;
  readOnly: boolean;
  lastMessagePreview?: string;
  pendingApprovalCount: number;
  changedFilesCount: number;
  repoRoot?: string;
  worktreePath?: string;
  worktreeBranch?: string;
  lastEventSeq?: number;
  lastReadSeq?: number;
  createdAt: string;
  updatedAt: string;
}

export interface ApprovalRequest {
  id: string;
  sessionId: string;
  toolName: string;
  title: string;
  summary: string;
  status: string;
  createdAt: string;
}

export interface AdapterHealth {
  kind: AgentKind;
  available: boolean;
  mode: string;
  version?: string;
  detail?: string;
}

export interface HealthResponse {
  ok: boolean;
  serverVersion: string;
  deviceName?: string;
  adapters: AdapterHealth[];
}

export interface PairInfoResponse {
  hubUrl: string;
  lanUrl?: string;
  hubId?: string;
  token: string;
  e2eKey?: string;
  pairingUri: string;
}

export interface RelayStatusResponse {
  enabled: boolean;
  connected: boolean;
  relayUrl: string | null;
  publicUrl: string | null;
  hubId: string;
  error?: string | null;
}

export interface TunnelStatusResponse {
  enabled: boolean;
  url: string | null;
  provider?: "cloudflared" | "pinggy" | "custom" | null;
  error?: string | null;
}

export interface ConnectedMobileClient {
  name: string;
  connectedAt: string;
}

export interface HostProfile {
  id: string;
  name: string;
  baseUrl: string;
  token: string;
  e2eKey?: string;
  isLocal?: boolean;
}

export interface WorkspaceOption {
  name: string;
  path: string;
}

export interface HubEvent {
  seq: number;
  sessionId: string;
  type: string;
  timestamp: string;
  payload: Record<string, unknown>;
}

export interface GitFileDiff {
  path: string;
  status: string;
  additions: number;
  deletions: number;
  patch: string;
}

export interface WorkspaceDiff {
  cwd: string;
  branch: string;
  files: GitFileDiff[];
}

export interface FileEntry {
  name: string;
  path: string;
  isDirectory: boolean;
  sizeBytes: number;
}

export interface FileBrowserResult {
  cwd: string;
  currentPath: string;
  entries?: FileEntry[];
  fileContent?: string;
  truncated?: boolean;
  isBinary?: boolean;
}

export interface QuickExecResult {
  command: string;
  exitCode: number;
  stdout: string;
  stderr: string;
  durationMs: number;
}

export interface ArtifactItem {
  name: string;
  path: string;
  updatedAt: string;
  sizeBytes: number;
  content?: string;
}

export interface HubLocalInfo {
  managedRunning: boolean;
  hubReachable: boolean;
  token: string | null;
  serverDir: string;
  logs: string;
  username: string;
  homeDir: string;
}

export interface LaunchAgentStatus {
  supported: boolean;
  enabled: boolean;
  loaded: boolean;
  plistPath: string;
  error?: string | null;
}

export type ColorMode = "system" | "dark" | "light";
export type EditorTheme = "midnight" | "monokai" | "onedark" | "github-light" | "one-light" | "nord";
export type FontStyle = "system" | "serif" | "mono";
export type ChatWidthMode = "compact" | "medium" | "wide";

export interface AppearanceSettings {
  colorMode: ColorMode;
  editorTheme: EditorTheme;
  lightEditorTheme?: EditorTheme;
  darkEditorTheme?: EditorTheme;
  fontStyle: FontStyle;
  fontSize: number;
  /** 回复正文字体（用于 Agent 回复与 Markdown 阅读） */
  replyFontStyle?: FontStyle;
  replyFontFamily?: string;
  /** 对话宽度：紧凑 / 适中 / 宽屏 */
  chatWidth?: ChatWidthMode;
  /** 是否在会话列表显示 Harness 专属图标 */
  showHarnessIcons?: boolean;
  /** 代码字体大小 (px) */
  codeFontSize?: number;
  /** 界面语言（system 跟随系统 / zh-CN / en） */
  locale?: "system" | "zh-CN" | "en";
  /** 自定义界面字体（CSS font-family），为空则使用 fontStyle 预设 */
  fontFamily?: string;
  /** 自定义代码/等宽字体 */
  monoFamily?: string;
  /** 界面缩放（Cmd/Ctrl +/-），1 = 100% */
  zoom?: number;
  /** 是否启用顶部灵动岛悬浮窗 */
  notchEnabled?: boolean;
  /** 通知偏好 */
  notifyOnComplete?: boolean;
  notifySoundOnApproval?: boolean;
  /** 实时同步移动端草稿 */
  syncMobileDraft?: boolean;
}

export type TimelineEntry =
  | { id: string; kind: "user"; text: string }
  | { id: string; kind: "assistant"; text: string; isStreaming: boolean }
  | { id: string; kind: "thinking"; text: string }
  | {
      id: string;
      kind: "tool";
      toolUseId: string;
      name: string;
      inputSummary: string;
      output?: string;
      status: string;
    }
  | { id: string; kind: "notice"; text: string; isError: boolean };
