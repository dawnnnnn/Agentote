import { useEffect, useState } from "react";
import { Laptop, Palette, RefreshCw, Sparkles } from "lucide-react";
import type { HubApi } from "../api";
import type {
  AppearanceSettings,
  ColorMode,
  EditorTheme,
  FontStyle,
  HealthResponse,
  HubLocalInfo,
  PairInfoResponse,
} from "../types";

type SettingsTab = "devices" | "appearance" | "updates";

interface SettingsModalProps {
  api: HubApi;
  health: HealthResponse | null;
  pairInfo: PairInfoResponse | null;
  localInfo: HubLocalInfo | null;
  isConnected: boolean;
  appearance: AppearanceSettings;
  onChangeAppearance: (next: AppearanceSettings) => void;
  onStartHub: (dir: string) => Promise<void>;
  onStopHub: () => Promise<void>;
  onReconnect: () => Promise<void>;
  onClose: () => void;
}

export function SettingsModal({
  api,
  health,
  pairInfo,
  localInfo,
  isConnected,
  appearance,
  onChangeAppearance,
  onStartHub,
  onStopHub,
  onReconnect,
  onClose,
}: SettingsModalProps) {
  const [tab, setTab] = useState<SettingsTab>("devices");
  const [dir, setDir] = useState(localInfo?.serverDir || "");
  const [copiedToken, setCopiedToken] = useState(false);
  const [geminiKey, setGeminiKey] = useState("");
  const [hasGeminiKey, setHasGeminiKey] = useState(false);
  const [savedKeyMsg, setSavedKeyMsg] = useState<string | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateMessage, setUpdateMessage] = useState<string | null>(null);

  useEffect(() => {
    if (isConnected) {
      void api.getConfig().then((c) => setHasGeminiKey(c.hasGeminiApiKey)).catch(() => {});
    }
  }, [api, isConnected]);

  const token = pairInfo?.token || localInfo?.token || "";
  const hubUrl = pairInfo?.hubUrl || "http://127.0.0.1:8787";

  const checkUpdates = async () => {
    setCheckingUpdate(true);
    setUpdateMessage(null);
    try {
      const res = await fetch("https://api.github.com/repos/dawnnnnn/Agentote/releases/latest");
      if (res.status === 404) {
        setUpdateMessage("当前已是最新版本 v0.1.0（仓库尚未发布 Release 标签）。");
      } else if (res.ok) {
        const data = (await res.json()) as { tag_name?: string; html_url?: string };
        const latest = data.tag_name || "v0.1.0";
        if (latest === "v0.1.0" || latest === "0.1.0") {
          setUpdateMessage("当前已是最新版本 v0.1.0。");
        } else {
          setUpdateMessage(`发现新版本 ${latest}，请前往 GitHub 下载更新。`);
        }
      } else {
        setUpdateMessage(`检查失败（HTTP ${res.status}），可稍后重试。`);
      }
    } catch {
      setUpdateMessage("无法连接 GitHub，请检查网络或代理设置。");
    } finally {
      setCheckingUpdate(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card wide"
        style={{ width: 720, height: 520, padding: 0, overflow: "hidden", gap: 0 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            padding: "14px 18px",
            borderBottom: "1px solid var(--border-subtle)",
          }}
        >
          <span style={{ fontWeight: 600, fontSize: 15 }}>设置</span>
          <button className="btn" style={{ marginLeft: "auto" }} onClick={onClose}>
            完成
          </button>
        </div>

        <div style={{ display: "flex", flex: 1, minHeight: 0 }}>
          {/* Left Settings Nav */}
          <div
            style={{
              width: 176,
              borderRight: "1px solid var(--border-subtle)",
              padding: 10,
              display: "flex",
              flexDirection: "column",
              gap: 4,
              background: "var(--bg-main)",
            }}
          >
            <button
              className={`ghost-nav-btn ${tab === "devices" ? "active" : ""}`}
              style={{
                background: tab === "devices" ? "rgba(92,107,249,0.16)" : "transparent",
                fontWeight: tab === "devices" ? 600 : 400,
              }}
              onClick={() => setTab("devices")}
            >
              <Laptop size={15} /> 设备与 Hub
            </button>
            <button
              className={`ghost-nav-btn ${tab === "appearance" ? "active" : ""}`}
              style={{
                background: tab === "appearance" ? "rgba(92,107,249,0.16)" : "transparent",
                fontWeight: tab === "appearance" ? 600 : 400,
              }}
              onClick={() => setTab("appearance")}
            >
              <Palette size={15} /> 外观与字体
            </button>
            <button
              className={`ghost-nav-btn ${tab === "updates" ? "active" : ""}`}
              style={{
                background: tab === "updates" ? "rgba(92,107,249,0.16)" : "transparent",
                fontWeight: tab === "updates" ? 600 : 400,
              }}
              onClick={() => setTab("updates")}
            >
              <Sparkles size={15} /> 版本更新
            </button>
          </div>

          {/* Right Settings Content */}
          <div style={{ flex: 1, overflowY: "auto", padding: 20, display: "flex", flexDirection: "column", gap: 16 }}>
            {tab === "devices" && (
              <>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 10,
                    padding: 12,
                    borderRadius: 10,
                    background: "var(--bg-card)",
                  }}
                >
                  <span
                    className="status-dot"
                    style={{ background: isConnected ? "var(--success)" : "var(--warning)" }}
                  />
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 600 }}>
                      {health?.deviceName || "本机"} · {isConnected ? "已连接" : "未连接"}
                    </div>
                    <div style={{ fontSize: 11.5, color: "var(--text-secondary)", fontFamily: "monospace" }}>
                      {hubUrl}
                    </div>
                  </div>
                  <div style={{ marginLeft: "auto", display: "flex", gap: 8 }}>
                    {localInfo?.managedRunning ? (
                      <button className="btn btn-danger" onClick={() => void onStopHub()}>
                        停止 Hub
                      </button>
                    ) : (
                      <button className="btn btn-primary" onClick={() => void onStartHub(dir)}>
                        启动 Hub
                      </button>
                    )}
                    <button className="btn" onClick={() => void onReconnect()}>
                      重连
                    </button>
                  </div>
                </div>

                <div
                  style={{
                    padding: 12,
                    borderRadius: 10,
                    background: "var(--bg-card)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    fontSize: 12.5,
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 500 }}>配对 Token</div>
                    <div style={{ fontSize: 11.5, color: "var(--text-secondary)", fontFamily: "monospace" }}>
                      {token ? `${token.slice(0, 16)}…` : "未生成"}
                    </div>
                  </div>
                  <button
                    className="btn"
                    disabled={!token}
                    onClick={() => {
                      void navigator.clipboard.writeText(token);
                      setCopiedToken(true);
                    }}
                  >
                    {copiedToken ? "已复制" : "复制 Token"}
                  </button>
                </div>

                <div>
                  <div style={{ fontSize: 12, color: "var(--text-secondary)", marginBottom: 6 }}>
                    Gemini API Key（用于交互式 Antigravity Python SDK）
                  </div>
                  <div style={{ display: "flex", gap: 8 }}>
                    <input
                      type="password"
                      placeholder={hasGeminiKey ? "已配置（输入新 Key 可覆盖）" : "粘贴 AIza... Key"}
                      value={geminiKey}
                      onChange={(e) => setGeminiKey(e.target.value)}
                      style={{
                        flex: 1,
                        padding: "8px 10px",
                        borderRadius: 8,
                        border: "1px solid var(--border-strong)",
                        background: "var(--bg-card)",
                        color: "var(--text-primary)",
                        fontFamily: "monospace",
                        fontSize: 12,
                      }}
                    />
                    <button
                      className="btn btn-primary"
                      disabled={!geminiKey.trim() || !isConnected}
                      onClick={async () => {
                        const res = await api.saveConfig({ geminiApiKey: geminiKey.trim() });
                        setHasGeminiKey(res.hasGeminiApiKey);
                        setGeminiKey("");
                        setSavedKeyMsg("已保存到 ~/.agentote/config.json");
                      }}
                    >
                      保存
                    </button>
                  </div>
                  {savedKeyMsg && (
                    <div style={{ fontSize: 11.5, color: "var(--success)", marginTop: 4 }}>
                      {savedKeyMsg}
                    </div>
                  )}
                </div>

                <div>
                  <div style={{ fontSize: 12, color: "var(--text-secondary)", marginBottom: 6 }}>
                    Hub Server 目录
                  </div>
                  <input
                    value={dir}
                    onChange={(e) => setDir(e.target.value)}
                    style={{
                      width: "100%",
                      padding: "8px 10px",
                      borderRadius: 8,
                      border: "1px solid var(--border-strong)",
                      background: "var(--bg-card)",
                      color: "var(--text-primary)",
                      fontFamily: "monospace",
                      fontSize: 12,
                    }}
                  />
                </div>

                {health?.adapters && (
                  <div style={{ background: "var(--bg-card)", padding: 12, borderRadius: 10, display: "flex", flexDirection: "column", gap: 8 }}>
                    <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>Agent 适配器状态</div>
                    {health.adapters.map((a) => (
                      <div key={a.kind} style={{ display: "flex", fontSize: 12, gap: 10 }}>
                        <span style={{ fontWeight: 600, width: 90 }}>{a.kind}</span>
                        <span style={{ color: "var(--text-secondary)", flex: 1 }}>{a.mode}</span>
                        <span style={{ fontFamily: "monospace", color: a.available ? "var(--success)" : "var(--text-muted)" }}>
                          {a.version || (a.available ? "可用" : "未就绪")}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                <div>
                  <div style={{ fontSize: 12, color: "var(--text-secondary)", marginBottom: 6 }}>
                    运行日志
                  </div>
                  <pre
                    style={{
                      margin: 0,
                      height: 120,
                      overflow: "auto",
                      padding: 10,
                      borderRadius: 8,
                      background: "var(--bg-code)",
                      fontSize: 11,
                      color: "var(--text-secondary)",
                    }}
                  >
                    {localInfo?.logs || "（如果 Hub 由外部终端启动，日志将显示在该终端中）"}
                  </pre>
                </div>
              </>
            )}

            {tab === "appearance" && (
              <>
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  <div style={{ fontSize: 12.5, fontWeight: 600 }}>深色 / 浅色模式</div>
                  <div style={{ display: "flex", gap: 8 }}>
                    {(
                      [
                        ["system", "跟随系统"],
                        ["dark", "深色"],
                        ["light", "浅色"],
                      ] as Array<[ColorMode, string]>
                    ).map(([mode, label]) => (
                      <button
                        key={mode}
                        className={`btn ${appearance.colorMode === mode ? "btn-primary" : ""}`}
                        onClick={() => onChangeAppearance({ ...appearance, colorMode: mode })}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  <div style={{ fontSize: 12.5, fontWeight: 600 }}>代码块与 Diff 编辑器主题</div>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    {(
                      [
                        ["midnight", "Midnight"],
                        ["monokai", "Monokai"],
                        ["onedark", "One Dark"],
                        ["github-light", "GitHub Light"],
                      ] as Array<[EditorTheme, string]>
                    ).map(([theme, label]) => (
                      <button
                        key={theme}
                        className={`btn ${appearance.editorTheme === theme ? "btn-primary" : ""}`}
                        onClick={() => onChangeAppearance({ ...appearance, editorTheme: theme })}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  <div style={{ fontSize: 12.5, fontWeight: 600 }}>字体样式</div>
                  <div style={{ display: "flex", gap: 8 }}>
                    {(
                      [
                        ["system", "系统默认 (SF Pro)"],
                        ["serif", "衬线体 (Serif)"],
                        ["mono", "等宽编程体 (Monospace)"],
                      ] as Array<[FontStyle, string]>
                    ).map(([font, label]) => (
                      <button
                        key={font}
                        className={`btn ${appearance.fontStyle === font ? "btn-primary" : ""}`}
                        onClick={() => onChangeAppearance({ ...appearance, fontStyle: font })}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  <div style={{ fontSize: 12.5, fontWeight: 600 }}>
                    字体大小 ({appearance.fontSize}px)
                  </div>
                  <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                    {[12.5, 13.5, 15, 16.5].map((size) => (
                      <button
                        key={size}
                        className={`btn ${appearance.fontSize === size ? "btn-primary" : ""}`}
                        onClick={() => onChangeAppearance({ ...appearance, fontSize: size })}
                      >
                        {size === 12.5 ? "小" : size === 13.5 ? "标准" : size === 15 ? "大" : "超大"} ({size})
                      </button>
                    ))}
                  </div>
                </div>

                <div
                  style={{
                    padding: 12,
                    borderRadius: 10,
                    background: "var(--bg-code)",
                    border: "1px solid var(--border-subtle)",
                    fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                    fontSize: 12,
                  }}
                >
                  <div style={{ color: "var(--text-secondary)", marginBottom: 4 }}>// 编辑器主题预览</div>
                  <div>const agent = "Agentote";</div>
                  <div style={{ color: "var(--success)" }}>+ console.log("Ready on macOS & Windows");</div>
                </div>
              </>
            )}

            {tab === "updates" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                <div
                  style={{
                    padding: 16,
                    borderRadius: 12,
                    background: "var(--bg-card)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                  }}
                >
                  <div>
                    <div style={{ fontSize: 15, fontWeight: 600 }}>Agentote Desktop</div>
                    <div style={{ fontSize: 12.5, color: "var(--text-secondary)", marginTop: 4 }}>
                      客户端版本：v0.1.0 · Hub 服务端：v{health?.serverVersion || "0.2.0"}
                    </div>
                  </div>
                  <button className="btn btn-primary" disabled={checkingUpdate} onClick={() => void checkUpdates()}>
                    <RefreshCw size={13} /> {checkingUpdate ? "检查中…" : "检查更新"}
                  </button>
                </div>

                {updateMessage && (
                  <div
                    style={{
                      padding: 12,
                      borderRadius: 10,
                      background: "var(--bg-card)",
                      fontSize: 12.5,
                      color: "var(--text-primary)",
                    }}
                  >
                    {updateMessage}
                  </div>
                )}

                <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                  源码仓库：https://github.com/dawnnnnn/Agentote
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
