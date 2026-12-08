import { useEffect, useMemo, useState } from "react";
import { Laptop, Palette, RefreshCw, Sparkles } from "lucide-react";
import type { HubApi } from "../api";
import { getHubLocalInfo, getLaunchAgentStatus, setLaunchAgentEnabled, setNotchVisible } from "../api";
import { ZOOM_MAX, ZOOM_MIN, ZOOM_STEP, clampZoom, detectFonts, loadAllSystemFonts } from "../fonts";
import { resolveLocale, tr, type AppLocale } from "../i18n";
import type {
  AppearanceSettings,
  ColorMode,
  EditorTheme,
  FontStyle,
  HealthResponse,
  HubLocalInfo,
  LaunchAgentStatus,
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
  onRestartHub: (dir: string) => Promise<void>;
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
  onRestartHub,
  onReconnect,
  onClose,
}: SettingsModalProps) {
  const [tab, setTab] = useState<SettingsTab>("devices");
  const [dir, setDir] = useState(localInfo?.serverDir || "");
  const [hubBusy, setHubBusy] = useState<null | "starting" | "stopping" | "restarting">(null);
  const [showLogs, setShowLogs] = useState(false);
  const [liveLogs, setLiveLogs] = useState(localInfo?.logs || "");
  const [copiedLogs, setCopiedLogs] = useState(false);
  const [copiedToken, setCopiedToken] = useState(false);
  const [geminiKey, setGeminiKey] = useState("");
  const [hasGeminiKey, setHasGeminiKey] = useState(false);
  const [savedKeyMsg, setSavedKeyMsg] = useState<string | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateMessage, setUpdateMessage] = useState<string | null>(null);
  const locale = resolveLocale(appearance.locale);
  const [customSans, setCustomSans] = useState("");
  const [fonts, setFonts] = useState(() => detectFonts());
  const zoom = appearance.zoom ?? 1;
  const [launchStatus, setLaunchStatus] = useState<LaunchAgentStatus | null>(null);
  const [launchBusy, setLaunchBusy] = useState(false);

  useEffect(() => {
    void loadAllSystemFonts().then(setFonts);
    void getLaunchAgentStatus().then(setLaunchStatus).catch(() => {});
  }, []);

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
      <div className="modal-card wide settings-card" onClick={(e) => e.stopPropagation()}>
        <div className="settings-header">
          <span className="settings-title">{tr(locale, "设置", "Settings")}</span>
          <button className="btn" style={{ marginLeft: "auto" }} onClick={onClose}>
            {tr(locale, "完成", "Done")}
          </button>
        </div>

        <div style={{ display: "flex", flex: 1, minHeight: 0 }}>
          <div className="settings-nav">
            {(
              [
                ["devices", <Laptop size={15} key="i" />, tr(locale, "设备与 Hub", "Devices & Hub")],
                ["appearance", <Palette size={15} key="i" />, tr(locale, "外观与字体", "Appearance & Font")],
                ["updates", <Sparkles size={15} key="i" />, tr(locale, "版本更新", "Updates")],
              ] as Array<[SettingsTab, React.ReactNode, string]>
            ).map(([id, icon, label]) => (
              <button
                key={id}
                className={`ghost-nav-btn ${tab === id ? "active" : ""}`}
                onClick={() => setTab(id)}
              >
                {icon} {label}
              </button>
            ))}
          </div>

          {/* Right Settings Content */}
          <div className="settings-content">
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
                    {isConnected || localInfo?.managedRunning || localInfo?.hubReachable ? (
                      <>
                        <button
                          className="btn btn-danger"
                          disabled={hubBusy !== null}
                          onClick={async () => {
                            setHubBusy("stopping");
                            try {
                              await onStopHub();
                            } finally {
                              setHubBusy(null);
                            }
                          }}
                        >
                          {hubBusy === "stopping" ? "停止中…" : "停止 Hub"}
                        </button>
                        <button
                          className="btn"
                          disabled={hubBusy !== null}
                          onClick={async () => {
                            setHubBusy("restarting");
                            try {
                              await onRestartHub(dir);
                            } finally {
                              setHubBusy(null);
                            }
                          }}
                        >
                          {hubBusy === "restarting" ? "重启中…" : "重启"}
                        </button>
                      </>
                    ) : (
                      <button
                        className="btn btn-primary"
                        disabled={hubBusy !== null}
                        onClick={async () => {
                          setHubBusy("starting");
                          try {
                            await onStartHub(dir);
                          } finally {
                            setHubBusy(null);
                          }
                        }}
                      >
                        {hubBusy === "starting" ? "启动中…" : "启动 Hub"}
                      </button>
                    )}
                    <button
                      className="btn"
                      disabled={hubBusy !== null}
                      onClick={() => void onReconnect()}
                    >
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

                {launchStatus?.supported && (
                  <div
                    style={{
                      padding: 12,
                      borderRadius: 10,
                      background: "var(--bg-card)",
                      display: "flex",
                      flexDirection: "column",
                      gap: 6,
                      fontSize: 12.5,
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
                      <div>
                        <div style={{ fontWeight: 500 }}>
                          {tr(locale, "后台常驻服务（开机自启）", "Background Service (Launch at Login)")}
                        </div>
                        <div style={{ fontSize: 11.5, color: "var(--text-secondary)", marginTop: 2 }}>
                          {tr(
                            locale,
                            "关闭桌面端后 Hub 仍保持运行，手机 iOS 端可随时连接",
                            "Keep Hub running after closing Desktop so iOS stays connected"
                          )}
                        </div>
                      </div>
                      <button
                        className={`btn ${launchStatus.enabled ? "btn-primary" : ""}`}
                        disabled={launchBusy}
                        onClick={async () => {
                          setLaunchBusy(true);
                          try {
                            const next = await setLaunchAgentEnabled(!launchStatus.enabled, dir);
                            setLaunchStatus(next);
                            if (!next.enabled) {
                              await onStartHub(dir);
                            } else {
                              setTimeout(() => void onReconnect(), 800);
                            }
                          } finally {
                            setLaunchBusy(false);
                          }
                        }}
                      >
                        {launchBusy
                          ? tr(locale, "处理中…", "Updating…")
                          : launchStatus.enabled
                            ? tr(locale, "已开启", "Enabled")
                            : tr(locale, "未开启", "Disabled")}
                      </button>
                    </div>
                    {launchStatus.error && (
                      <div style={{ fontSize: 11.5, color: "var(--danger)" }}>{launchStatus.error}</div>
                    )}
                  </div>
                )}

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
                        <span style={{ fontFamily: "var(--font-mono)", color: a.available ? "var(--success)" : "var(--text-muted)" }}>
                          {a.version || (a.available ? "可用" : "未就绪")}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                <div style={{ background: "var(--bg-card)", padding: 12, borderRadius: 10, display: "flex", flexDirection: "column", gap: 8 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span style={{ fontSize: 12, color: "var(--text-secondary)" }}>本机 Hub 运行日志</span>
                    <div style={{ marginLeft: "auto", display: "flex", gap: 6 }}>
                      {showLogs && (
                        <>
                          <button
                            className="btn"
                            onClick={async () => {
                              const latest = await getHubLocalInfo();
                              setLiveLogs(latest.logs || "");
                            }}
                          >
                            刷新
                          </button>
                          <button
                            className="btn"
                            onClick={() => {
                              void navigator.clipboard.writeText(liveLogs || localInfo?.logs || "");
                              setCopiedLogs(true);
                            }}
                          >
                            {copiedLogs ? "已复制" : "复制"}
                          </button>
                        </>
                      )}
                      <button
                        className="btn"
                        onClick={async () => {
                          const next = !showLogs;
                          setShowLogs(next);
                          if (next) {
                            const latest = await getHubLocalInfo().catch(() => null);
                            if (latest) setLiveLogs(latest.logs || "");
                          }
                        }}
                      >
                        {showLogs ? "收起" : "查看日志"}
                      </button>
                    </div>
                  </div>
                  {showLogs && (
                    <pre
                      style={{
                        margin: 0,
                        maxHeight: 180,
                        overflow: "auto",
                        padding: 10,
                        borderRadius: 8,
                        background: "var(--bg-code)",
                        fontFamily: "var(--font-mono)",
                        fontSize: 11,
                        lineHeight: 1.5,
                        whiteSpace: "pre-wrap",
                        color: "var(--text-secondary)",
                      }}
                    >
                      {liveLogs || localInfo?.logs || "暂无运行日志（外部启动的 Hub 请查看终端或 ~/.agentote/logs/）"}
                    </pre>
                  )}
                </div>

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
                <section className="settings-section">
                  <div className="settings-section-title">{tr(locale, "灵动岛", "Dynamic Island")}</div>
                  <div className="settings-group">
                    <div className="settings-row">
                      <div>
                        <div className="settings-row-label">
                          {tr(locale, "顶部灵动岛悬浮窗", "Top Dynamic Island Overlay")}
                        </div>
                        <div className="settings-row-hint">
                          {tr(
                            locale,
                            "macOS 贴合刘海 / Windows 顶部居中悬浮，支持不抢焦点审批",
                            "Hugs macOS notch or floats top-center on Windows for non-activating approvals"
                          )}
                        </div>
                      </div>
                      <button
                        className={`btn ${(appearance.notchEnabled ?? true) ? "btn-primary" : ""}`}
                        onClick={() => {
                          const next = !(appearance.notchEnabled ?? true);
                          onChangeAppearance({
                            ...appearance,
                            notchEnabled: next,
                          });
                          void setNotchVisible(next).catch(() => {});
                        }}
                      >
                        {(appearance.notchEnabled ?? true)
                          ? tr(locale, "已开启", "Enabled")
                          : tr(locale, "已关闭", "Disabled")}
                      </button>
                    </div>
                  </div>
                </section>

                <section className="settings-section">
                  <div className="settings-section-title">{tr(locale, "语言", "Language")}</div>
                  <div className="settings-group">
                    <div className="settings-row">
                      <div className="settings-row-label">{tr(locale, "界面语言", "Interface Language")}</div>
                      <div className="segmented">
                        {(
                          [
                            ["system", tr(locale, "跟随系统", "System")],
                            ["zh-CN", "简体中文"],
                            ["en", "English"],
                          ] as Array<[AppLocale, string]>
                        ).map(([lang, label]) => (
                          <button
                            key={lang}
                            className={(appearance.locale || "system") === lang ? "on" : ""}
                            onClick={() => onChangeAppearance({ ...appearance, locale: lang })}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </section>

                <section className="settings-section">
                  <div className="settings-section-title">{tr(locale, "主题", "Theme")}</div>
                  <div className="settings-group">
                    <div className="settings-row">
                      <div className="settings-row-label">{tr(locale, "颜色模式", "Color Mode")}</div>
                      <div className="segmented">
                        {(
                          [
                            ["system", tr(locale, "跟随系统", "System")],
                            ["dark", tr(locale, "深色", "Dark")],
                            ["light", tr(locale, "浅色", "Light")],
                          ] as Array<[ColorMode, string]>
                        ).map(([mode, label]) => (
                          <button
                            key={mode}
                            className={appearance.colorMode === mode ? "on" : ""}
                            onClick={() => onChangeAppearance({ ...appearance, colorMode: mode })}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="settings-row">
                      <div className="settings-row-label">{tr(locale, "代码块与 Diff 主题", "Code & Diff Theme")}</div>
                      <select
                        className="settings-select"
                        value={appearance.editorTheme}
                        onChange={(e) =>
                          onChangeAppearance({ ...appearance, editorTheme: e.target.value as EditorTheme })
                        }
                      >
                        <option value="midnight">Midnight</option>
                        <option value="monokai">Monokai</option>
                        <option value="onedark">One Dark</option>
                        <option value="github-light">GitHub Light</option>
                      </select>
                    </div>
                  </div>
                </section>

                <section className="settings-section">
                  <div className="settings-section-title">字体</div>
                  <div className="settings-group">
                    <div className="settings-row">
                      <div>
                        <div className="settings-row-label">界面字体</div>
                        <div className="settings-row-hint">列出本机已安装的字体，也可输入任意字体名</div>
                      </div>
                      <div style={{ display: "flex", flexDirection: "column", gap: 6, alignItems: "flex-end" }}>
                        <select
                          className="settings-select"
                          value={
                            appearance.fontFamily
                              ? appearance.fontFamily
                              : `preset:${appearance.fontStyle}`
                          }
                          onChange={(e) => {
                            const v = e.target.value;
                            if (v.startsWith("preset:")) {
                              onChangeAppearance({
                                ...appearance,
                                fontFamily: "",
                                fontStyle: v.slice(7) as FontStyle,
                              });
                            } else {
                              onChangeAppearance({ ...appearance, fontFamily: v });
                            }
                          }}
                        >
                          <option value="preset:system">系统默认 (SF Pro / 苹方)</option>
                          <option value="preset:serif">衬线体 (Serif)</option>
                          <option value="preset:mono">等宽 (Monospace)</option>
                          {appearance.fontFamily && !fonts.sans.some((f) => f.family === appearance.fontFamily) && (
                            <option value={appearance.fontFamily}>自定义：{appearance.fontFamily}</option>
                          )}
                          <optgroup label="本机字体">
                            {fonts.sans.map((f) => (
                              <option key={f.family} value={f.family}>
                                {f.label}
                              </option>
                            ))}
                          </optgroup>
                        </select>
                        <input
                          className="settings-input"
                          placeholder="自定义字体名，如 LXGW WenKai"
                          value={customSans}
                          onChange={(e) => setCustomSans(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && customSans.trim()) {
                              onChangeAppearance({ ...appearance, fontFamily: `"${customSans.trim()}"` });
                              setCustomSans("");
                            }
                          }}
                        />
                      </div>
                    </div>
                    <div className="settings-row">
                      <div>
                        <div className="settings-row-label">代码字体</div>
                        <div className="settings-row-hint">用于代码块、Diff、终端输出</div>
                      </div>
                      <select
                        className="settings-select"
                        value={appearance.monoFamily || ""}
                        onChange={(e) => onChangeAppearance({ ...appearance, monoFamily: e.target.value })}
                      >
                        <option value="">系统默认 (SF Mono / Menlo)</option>
                        {fonts.mono.map((f) => (
                          <option key={f.family} value={f.family}>
                            {f.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="settings-row">
                      <div className="settings-row-label">字号 ({appearance.fontSize}px)</div>
                      <div className="segmented">
                        {[
                          [12.5, "小"],
                          [13.5, "标准"],
                          [15, "大"],
                          [16.5, "超大"],
                        ].map(([size, label]) => (
                          <button
                            key={size}
                            className={appearance.fontSize === size ? "on" : ""}
                            onClick={() => onChangeAppearance({ ...appearance, fontSize: size as number })}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </section>

                <section className="settings-section">
                  <div className="settings-section-title">界面缩放</div>
                  <div className="settings-group">
                    <div className="settings-row">
                      <div>
                        <div className="settings-row-label">缩放 {Math.round(zoom * 100)}%</div>
                        <div className="settings-row-hint">
                          快捷键 <span className="kbd">⌘ +</span> <span className="kbd">⌘ −</span>{" "}
                          <span className="kbd">⌘ 0</span>（Windows 为 Ctrl）
                        </div>
                      </div>
                      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                        <button
                          className="btn"
                          onClick={() => onChangeAppearance({ ...appearance, zoom: clampZoom(zoom - ZOOM_STEP) })}
                        >
                          −
                        </button>
                        <input
                          type="range"
                          className="settings-slider"
                          min={ZOOM_MIN}
                          max={ZOOM_MAX}
                          step={ZOOM_STEP}
                          value={zoom}
                          onChange={(e) =>
                            onChangeAppearance({ ...appearance, zoom: clampZoom(Number(e.target.value)) })
                          }
                        />
                        <button
                          className="btn"
                          onClick={() => onChangeAppearance({ ...appearance, zoom: clampZoom(zoom + ZOOM_STEP) })}
                        >
                          +
                        </button>
                        <button className="btn" onClick={() => onChangeAppearance({ ...appearance, zoom: 1 })}>
                          重置
                        </button>
                      </div>
                    </div>
                  </div>
                </section>

                <section className="settings-section">
                  <div className="settings-section-title">预览</div>
                  <div className="settings-preview">
                    <div>Agentote 统一管理你的 Claude / Codex / Antigravity 会话。The quick brown fox 0123456789</div>
                    <div className="code">
                      <div style={{ color: "var(--text-secondary)" }}>// 编辑器主题预览</div>
                      <div>const agent = "Agentote";</div>
                      <div style={{ color: "var(--success)" }}>+ console.log("Ready on macOS & Windows");</div>
                    </div>
                  </div>
                </section>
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
