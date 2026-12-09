import { useEffect, useState } from "react";
import QRCode from "qrcode";
import {
  Archive,
  Bell,
  CheckCircle2,
  Download,
  Info,
  Monitor,
  Palette,
  RefreshCw,
  ScrollText,
  Search,
  Smartphone,
  X,
} from "lucide-react";
import type { HubApi } from "../api";
import { FlatSelect } from "./FlatSelect";
import { getHubLocalInfo, getLaunchAgentStatus, setLaunchAgentEnabled, setNotchVisible } from "../api";
import { ZOOM_MAX, ZOOM_MIN, ZOOM_STEP, clampZoom, detectFonts, loadAllSystemFonts } from "../fonts";
import { resolveLocale, tr, type AppLocale } from "../i18n";
import type {
  AppearanceSettings,
  ChatWidthMode,
  ColorMode,
  ConnectedMobileClient,
  EditorTheme,
  FontStyle,
  HealthResponse,
  HubLocalInfo,
  LaunchAgentStatus,
  PairInfoResponse,
} from "../types";

type SettingsTab = "appearance" | "phone" | "desktop" | "notifications" | "logs" | "archived" | "about";

interface SettingsModalProps {
  api: HubApi;
  health: HealthResponse | null;
  pairInfo: PairInfoResponse | null;
  localInfo: HubLocalInfo | null;
  isConnected: boolean;
  mobileClients: ConnectedMobileClient[];
  appearance: AppearanceSettings;
  onChangeAppearance: (next: AppearanceSettings) => void;
  onPairInfoChange: (next: PairInfoResponse) => void;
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
  mobileClients,
  appearance,
  onChangeAppearance,
  onPairInfoChange,
  onStartHub,
  onStopHub,
  onRestartHub,
  onReconnect,
  onClose,
}: SettingsModalProps) {
  const [tab, setTab] = useState<SettingsTab>("appearance");
  const [navSearch, setNavSearch] = useState("");
  const [dir, setDir] = useState(localInfo?.serverDir || "");
  const [hubBusy, setHubBusy] = useState<null | "starting" | "stopping" | "restarting">(null);
  const [liveLogs, setLiveLogs] = useState(localInfo?.logs || "");
  const [logsCleared, setLogsCleared] = useState(false);
  const [copiedLogs, setCopiedLogs] = useState(false);
  const [copiedToken, setCopiedToken] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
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

  // Phone tab state
  const [phoneStatePreview, setPhoneStatePreview] = useState<"waiting" | "connected">(
    mobileClients.length > 0 ? "connected" : "waiting"
  );
  const [qrDataUrl, setQrDataUrl] = useState("");
  const [tunnelEnabled, setTunnelEnabled] = useState(false);
  const [tunnelProvider, setTunnelProvider] = useState<string | null>(null);
  const [tunnelBusy, setTunnelBusy] = useState(false);
  const [tunnelError, setTunnelError] = useState<string | null>(null);
  const [downloadHint, setDownloadHint] = useState(false);

  useEffect(() => {
    void loadAllSystemFonts().then(setFonts);
    void getLaunchAgentStatus().then(setLaunchStatus).catch(() => {});
  }, []);

  useEffect(() => {
    if (isConnected) {
      void api.getConfig().then((c) => setHasGeminiKey(c.hasGeminiApiKey)).catch(() => {});
      void api.tunnelStatus().then((res) => {
        setTunnelEnabled(Boolean(res.enabled));
        setTunnelProvider(res.provider ?? null);
      }).catch(() => {});
      void api.pairInfo().then(onPairInfoChange).catch(() => {});
    }
  }, [api, isConnected, onPairInfoChange]);

  const token = pairInfo?.token || localInfo?.token || "";
  const hubUrl = pairInfo?.hubUrl || "http://127.0.0.1:8787";
  const pairingUri =
    pairInfo?.pairingUri ||
    `agentote://pair?url=${encodeURIComponent(hubUrl)}&token=${encodeURIComponent(token)}`;
  const shortPairCode = token
    ? `${token.slice(0, 3).toUpperCase()} - ${token.slice(3, 6).toUpperCase()}`
    : "849 - 216";

  useEffect(() => {
    void QRCode.toDataURL(pairingUri, { width: 180, margin: 2 }).then(setQrDataUrl);
  }, [pairingUri]);

  const toggleTunnel = async () => {
    setTunnelBusy(true);
    setTunnelError(null);
    try {
      const nextEnabled = !tunnelEnabled;
      const res = await api.setTunnel(nextEnabled);
      setTunnelEnabled(Boolean(res.enabled));
      setTunnelProvider(res.provider ?? null);
      const nextPair = await api.pairInfo();
      onPairInfoChange(nextPair);
    } catch (err) {
      setTunnelError(err instanceof Error ? err.message : String(err));
    } finally {
      setTunnelBusy(false);
    }
  };

  const checkUpdates = async () => {
    setCheckingUpdate(true);
    setUpdateMessage(null);
    try {
      const res = await fetch("https://api.github.com/repos/dawnnnnn/Agentote/releases/latest");
      if (res.status === 404) {
        setUpdateMessage("当前已是最新版本 v0.1.0（仓库尚未发布 Release 标签）。");
      } else if (res.ok) {
        const data = (await res.json()) as { tag_name?: string };
        const latest = data.tag_name || "v0.1.0";
        setUpdateMessage(
          latest === "v0.1.0" || latest === "0.1.0"
            ? "当前已是最新版本 v0.1.0。"
            : `发现新版本 ${latest}，请前往 GitHub 下载更新。`
        );
      } else {
        setUpdateMessage(`检查失败（HTTP ${res.status}），可稍后重试。`);
      }
    } catch {
      setUpdateMessage("无法连接 GitHub，请检查网络或代理设置。");
    } finally {
      setCheckingUpdate(false);
    }
  };

  const navPrimary: Array<[SettingsTab, React.ReactNode, string]> = [
    ["appearance", <Palette size={17} key="a" />, tr(locale, "外观", "Appearance")],
    ["phone", <Smartphone size={17} key="p" />, tr(locale, "手机连接", "Phone Link")],
    ["desktop", <Monitor size={17} key="d" />, tr(locale, "此 Desktop", "This Desktop")],
    ["notifications", <Bell size={17} key="n" />, tr(locale, "通知", "Notifications")],
  ];

  const navSecondary: Array<[SettingsTab, React.ReactNode, string]> = [
    ["logs", <ScrollText size={17} key="l" />, tr(locale, "日志", "Logs")],
    ["archived", <Archive size={17} key="ar" />, tr(locale, "已归档", "Archived")],
    ["about", <Info size={17} key="ab" />, tr(locale, "关于", "About")],
  ];

  const q = navSearch.trim().toLowerCase();
  const filterItem = ([, , label]: [SettingsTab, React.ReactNode, string]) =>
    !q || label.toLowerCase().includes(q);

  const renderToggle = (checked: boolean, onToggle: () => void, label: string) => (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className={`settings-toggle ${checked ? "on" : "off"}`}
      onClick={onToggle}
    >
      <span className="settings-toggle-knob" />
    </button>
  );

  const adapters = health?.adapters || [];
  const runningAdapters = adapters.filter((a) => a.available).length;
  const lightTheme = appearance.lightEditorTheme || "one-light";
  const darkTheme = appearance.darkEditorTheme || appearance.editorTheme || "nord";

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card wide settings-card" onClick={(e) => e.stopPropagation()}>
        <div className="settings-header">
          <span className="settings-title">{tr(locale, "设置", "Settings")}</span>
          <button
            type="button"
            aria-label="关闭设置窗口"
            onClick={onClose}
            style={{
              width: 32,
              height: 32,
              borderRadius: "50%",
              border: "none",
              background: "var(--bg-elevated)",
              color: "var(--text-secondary)",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
            }}
          >
            <X size={16} />
          </button>
        </div>

        <div style={{ display: "flex", flex: 1, minHeight: 0 }}>
          <nav className="settings-nav" aria-label="设置分类">
            <div className="settings-search">
              <Search size={15} color="var(--text-muted)" style={{ flexShrink: 0 }} />
              <input
                type="text"
                value={navSearch}
                onChange={(e) => setNavSearch(e.target.value)}
                placeholder={tr(locale, "搜索", "Search")}
                aria-label="搜索设置项"
              />
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              {navPrimary.filter(filterItem).map(([id, icon, label]) => (
                <button
                  key={id}
                  className={`ghost-nav-btn ${tab === id ? "active" : ""}`}
                  onClick={() => setTab(id)}
                >
                  {icon} <span>{label}</span>
                </button>
              ))}

              <div style={{ height: 8 }} />

              {navSecondary.filter(filterItem).map(([id, icon, label]) => (
                <button
                  key={id}
                  className={`ghost-nav-btn ${tab === id ? "active" : ""}`}
                  onClick={() => setTab(id)}
                >
                  {icon} <span>{label}</span>
                </button>
              ))}
            </div>
          </nav>

          <div className="settings-content">
            {/* TAB 1: 外观 */}
            {tab === "appearance" && (
              <>
                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  <h2 style={{ margin: 0, fontFamily: "var(--font-headline)", fontSize: 17, fontWeight: 600 }}>
                    {tr(locale, "外观", "Appearance")}
                  </h2>
                  <p style={{ margin: 0, fontSize: 13, color: "var(--text-secondary)" }}>
                    自定义工作台的色彩模式、字体排版与代码高亮主题。
                  </p>
                </div>

                {/* 主题模式三卡片 */}
                <section className="settings-section">
                  <div className="settings-section-title">{tr(locale, "主题模式", "Theme Mode")}</div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 12 }}>
                    {(
                      [
                        ["light", tr(locale, "日间模式", "Light")],
                        ["dark", tr(locale, "夜间模式", "Dark")],
                        ["system", tr(locale, "跟随系统", "System")],
                      ] as Array<[ColorMode, string]>
                    ).map(([mode, label]) => {
                      const active = appearance.colorMode === mode;
                      return (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => onChangeAppearance({ ...appearance, colorMode: mode })}
                          style={{
                            borderRadius: 22,
                            border: "none",
                            padding: 12,
                            display: "flex",
                            flexDirection: "column",
                            alignItems: "flex-start",
                            gap: 10,
                            cursor: "pointer",
                            textAlign: "left",
                            background: active ? "var(--primary-container)" : "var(--bg-card)",
                            color: active ? "var(--on-primary-container)" : "var(--text-primary)",
                            boxShadow: active ? "0 2px 8px rgba(0,0,0,0.12)" : "none",
                            transition: "background 0.12s ease-out",
                          }}
                        >
                          <div
                            style={{
                              width: "100%",
                              height: 48,
                              borderRadius: 12,
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "space-between",
                              padding: "0 10px",
                              background:
                                mode === "light"
                                  ? "#ffffff"
                                  : mode === "dark"
                                    ? "#141317"
                                    : "linear-gradient(90deg, #ffffff 50%, #141317 50%)",
                              boxShadow: "0 1px 3px rgba(0,0,0,0.1)",
                            }}
                          >
                            <span
                              style={{
                                width: 11,
                                height: 11,
                                borderRadius: "50%",
                                background: mode === "dark" ? "#d1bcff" : "#62508c",
                              }}
                            />
                            {mode !== "system" && (
                              <span
                                style={{
                                  width: 40,
                                  height: 7,
                                  borderRadius: 999,
                                  background: mode === "dark" ? "#2b292e" : "#efebf4",
                                }}
                              />
                            )}
                          </div>
                          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", width: "100%" }}>
                            <span style={{ fontSize: 13, fontWeight: 600 }}>{label}</span>
                            {active && <CheckCircle2 size={16} color="var(--accent)" />}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </section>

                {/* 排版、宽度与 Harness 图标 */}
                <div className="settings-group">
                  <div className="settings-row">
                    <div>
                      <div className="settings-row-label">界面字体</div>
                      <div className="settings-row-hint">用于侧边栏、设备列表与设置面板的界面文字</div>
                    </div>
                    <div style={{ display: "flex", flexDirection: "column", gap: 6, alignItems: "flex-end" }}>
                      <FlatSelect
                        variant="settings"
                        ariaLabel="界面字体"
                        value={
                          appearance.fontFamily
                            ? appearance.fontFamily
                            : `preset:${appearance.fontStyle}`
                        }
                        onChange={(v) => {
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
                        options={[
                          { value: "preset:system", label: "Poppins · 系统默认" },
                          { value: "preset:serif", label: "衬线体 (Serif)" },
                          { value: "preset:mono", label: "等宽 (Monospace)" },
                          ...(appearance.fontFamily &&
                          !fonts.sans.some((f) => f.family === appearance.fontFamily)
                            ? [{ value: appearance.fontFamily, label: `自定义：${appearance.fontFamily}` }]
                            : []),
                          ...fonts.sans.map((f) => ({
                            value: f.family,
                            label: f.label,
                            group: "本机字体",
                          })),
                        ]}
                      />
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
                      <div className="settings-row-label">回复字体</div>
                      <div className="settings-row-hint">用于 Agent 回复正文与 Markdown 文档阅读</div>
                    </div>
                    <FlatSelect
                      variant="settings"
                      ariaLabel="回复字体"
                      value={
                        appearance.replyFontFamily
                          ? appearance.replyFontFamily
                          : `preset:${appearance.replyFontStyle || "system"}`
                      }
                      onChange={(v) => {
                        if (v.startsWith("preset:")) {
                          onChangeAppearance({
                            ...appearance,
                            replyFontFamily: "",
                            replyFontStyle: v.slice(7) as FontStyle,
                          });
                        } else {
                          onChangeAppearance({ ...appearance, replyFontFamily: v });
                        }
                      }}
                      options={[
                        { value: "preset:system", label: "Commissioner" },
                        { value: "preset:serif", label: "衬线体 (Serif)" },
                        { value: "preset:mono", label: "等宽 (Monospace)" },
                        ...fonts.sans.map((f) => ({
                          value: f.family,
                          label: f.label,
                          group: "本机字体",
                        })),
                      ]}
                    />
                  </div>

                  <div className="settings-row">
                    <div>
                      <div className="settings-row-label">对话宽度</div>
                      <div className="settings-row-hint">控制主会话流与长文回复的最大阅读栏宽</div>
                    </div>
                    <div className="segmented">
                      {(
                        [
                          ["compact", "紧凑"],
                          ["medium", "适中"],
                          ["wide", "宽屏"],
                        ] as Array<[ChatWidthMode, string]>
                      ).map(([mode, label]) => (
                        <button
                          key={mode}
                          className={(appearance.chatWidth || "medium") === mode ? "on" : ""}
                          onClick={() => onChangeAppearance({ ...appearance, chatWidth: mode })}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="settings-row">
                    <div>
                      <div className="settings-row-label">显示 Harness 专属图标</div>
                      <div className="settings-row-hint">在会话列表区分 Claude Code、Codex、Antigravity 与 DeepSeek</div>
                    </div>
                    {renderToggle(
                      appearance.showHarnessIcons ?? true,
                      () =>
                        onChangeAppearance({
                          ...appearance,
                          showHarnessIcons: !(appearance.showHarnessIcons ?? true),
                        }),
                      "显示 Harness 专属图标"
                    )}
                  </div>

                  <div className="settings-row">
                    <div>
                      <div className="settings-row-label">{tr(locale, "顶部灵动岛悬浮窗", "Top Dynamic Island")}</div>
                      <div className="settings-row-hint">macOS 贴合刘海 / Windows 顶部居中悬浮，支持不抢焦点审批</div>
                    </div>
                    {renderToggle(
                      appearance.notchEnabled ?? true,
                      () => {
                        const next = !(appearance.notchEnabled ?? true);
                        onChangeAppearance({ ...appearance, notchEnabled: next });
                        void setNotchVisible(next).catch(() => {});
                      },
                      "顶部灵动岛悬浮窗"
                    )}
                  </div>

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

                {/* 代码区 */}
                <section className="settings-section">
                  <h3 style={{ margin: 0, fontFamily: "var(--font-headline)", fontSize: 15, fontWeight: 600 }}>
                    代码
                  </h3>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                    {/* Light Code Theme Preview */}
                    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                      <FlatSelect
                        variant="settings"
                        align="left"
                        ariaLabel="日间代码高亮主题"
                        style={{ width: "100%", minWidth: 0 }}
                        menuStyle={{ width: "100%", minWidth: 0 }}
                        value={lightTheme}
                        onChange={(v) => {
                          const t = v as EditorTheme;
                          onChangeAppearance({ ...appearance, lightEditorTheme: t, editorTheme: t });
                        }}
                        options={[
                          { value: "one-light", label: "One Light" },
                          { value: "github-light", label: "GitHub Light" },
                        ]}
                      />
                      <div
                        style={{
                          borderRadius: 18,
                          background: "#ffffff",
                          color: "#1d1b1f",
                          fontFamily: "var(--font-mono)",
                          fontSize: 12,
                          padding: "6px 0",
                          boxShadow: "0 1px 4px rgba(0,0,0,0.08)",
                          overflow: "hidden",
                        }}
                      >
                        <div style={{ padding: "2px 12px", display: "flex", gap: 12 }}>
                          <span style={{ color: "#7a7580" }}>1</span>
                          <span><span style={{ color: "#62508c" }}>function</span> greet(name: string) {"{"}</span>
                        </div>
                        <div style={{ padding: "2px 12px", display: "flex", gap: 12, background: "#ffdad6", color: "#410002" }}>
                          <span>2</span>
                          <span>return &quot;Hello, &quot; + name;</span>
                        </div>
                        <div style={{ padding: "2px 12px", display: "flex", gap: 12, background: "#eaddff", color: "#220e49" }}>
                          <span>2</span>
                          <span>return `Hello, ${"{"}name{"}"}!`;</span>
                        </div>
                        <div style={{ padding: "2px 12px", display: "flex", gap: 12 }}>
                          <span style={{ color: "#7a7580" }}>3</span>
                          <span>{"}"}</span>
                        </div>
                      </div>
                    </div>

                    {/* Dark Code Theme Preview */}
                    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                      <FlatSelect
                        variant="settings"
                        align="left"
                        ariaLabel="夜间代码高亮主题"
                        style={{ width: "100%", minWidth: 0 }}
                        menuStyle={{ width: "100%", minWidth: 0 }}
                        value={darkTheme}
                        onChange={(v) => {
                          const t = v as EditorTheme;
                          onChangeAppearance({ ...appearance, darkEditorTheme: t, editorTheme: t });
                        }}
                        options={[
                          { value: "nord", label: "Nord" },
                          { value: "midnight", label: "Midnight" },
                          { value: "monokai", label: "Monokai" },
                          { value: "onedark", label: "One Dark" },
                        ]}
                      />
                      <div
                        style={{
                          borderRadius: 18,
                          background: "#211f23",
                          color: "#e6e1e7",
                          fontFamily: "var(--font-mono)",
                          fontSize: 12,
                          padding: "6px 0",
                          boxShadow: "0 1px 4px rgba(0,0,0,0.2)",
                          overflow: "hidden",
                        }}
                      >
                        <div style={{ padding: "2px 12px", display: "flex", gap: 12 }}>
                          <span style={{ color: "#948e9a" }}>1</span>
                          <span><span style={{ color: "#d1bcff" }}>function</span> greet(name: string) {"{"}</span>
                        </div>
                        <div style={{ padding: "2px 12px", display: "flex", gap: 12, background: "#93000a", color: "#ffdad6" }}>
                          <span>2</span>
                          <span>return &quot;Hello, &quot; + name;</span>
                        </div>
                        <div style={{ padding: "2px 12px", display: "flex", gap: 12, background: "#4e3c77", color: "#eaddff" }}>
                          <span>2</span>
                          <span>return `Hello, ${"{"}name{"}"}!`;</span>
                        </div>
                        <div style={{ padding: "2px 12px", display: "flex", gap: 12 }}>
                          <span style={{ color: "#948e9a" }}>3</span>
                          <span>{"}"}</span>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="settings-group">
                    <div className="settings-row">
                      <div>
                        <div className="settings-row-label">代码字体</div>
                        <div className="settings-row-hint">为代码和终端使用您自己的等宽字体。</div>
                      </div>
                      <FlatSelect
                        variant="settings"
                        ariaLabel="代码字体"
                        value={appearance.monoFamily || ""}
                        onChange={(v) => onChangeAppearance({ ...appearance, monoFamily: v })}
                        options={[
                          { value: "", label: "Source Code Pro (默认)" },
                          ...fonts.mono.map((f) => ({
                            value: f.family,
                            label: f.label,
                          })),
                        ]}
                      />
                    </div>
                    <div className="settings-row">
                      <div>
                        <div className="settings-row-label">代码字体大小</div>
                        <div className="settings-row-hint">适用于已打开的文件、差异、代码块、命令输出和终端。</div>
                      </div>
                      <FlatSelect
                        variant="settings"
                        ariaLabel="代码字体大小"
                        style={{ minWidth: 140 }}
                        menuStyle={{ minWidth: 160 }}
                        value={String(appearance.codeFontSize ?? 13)}
                        onChange={(v) =>
                          onChangeAppearance({ ...appearance, codeFontSize: Number(v) })
                        }
                        options={[
                          { value: "12", label: "12 px" },
                          { value: "13", label: "默认 · 13 px" },
                          { value: "14", label: "14 px" },
                          { value: "15", label: "15 px" },
                        ]}
                      />
                    </div>
                    <div className="settings-row">
                      <div>
                        <div className="settings-row-label">界面缩放 ({Math.round(zoom * 100)}%)</div>
                        <div className="settings-row-hint">
                          快捷键 <span className="kbd">⌘ +</span> <span className="kbd">⌘ −</span>{" "}
                          <span className="kbd">⌘ 0</span>
                        </div>
                      </div>
                      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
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
                        <button className="btn" onClick={() => onChangeAppearance({ ...appearance, zoom: 1 })}>
                          重置
                        </button>
                      </div>
                    </div>
                  </div>
                </section>
              </>
            )}

            {/* TAB 2: 手机连接 */}
            {tab === "phone" && (
              <>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
                  <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                    <h2 style={{ margin: 0, fontFamily: "var(--font-headline)", fontSize: 17, fontWeight: 600 }}>
                      手机连接
                    </h2>
                    <p style={{ margin: 0, fontSize: 13, color: "var(--text-secondary)" }}>
                      通过端到端加密通道在移动端同步浏览会话与文档。
                    </p>
                  </div>
                  <div className="segmented">
                    <button
                      className={phoneStatePreview === "waiting" ? "on" : ""}
                      onClick={() => setPhoneStatePreview("waiting")}
                    >
                      等待扫码
                    </button>
                    <button
                      className={phoneStatePreview === "connected" ? "on" : ""}
                      onClick={() => setPhoneStatePreview("connected")}
                    >
                      匹配成功
                    </button>
                  </div>
                </div>

                {phoneStatePreview === "waiting" ? (
                  <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                    <div
                      style={{
                        borderRadius: 24,
                        background: "var(--bg-surface-container-low)",
                        padding: 20,
                        display: "flex",
                        flexDirection: "column",
                        alignItems: "center",
                        textAlign: "center",
                        gap: 14,
                      }}
                    >
                      {qrDataUrl && (
                        <div style={{ padding: 12, borderRadius: 20, background: "#ffffff", boxShadow: "0 2px 8px rgba(0,0,0,0.08)" }}>
                          <img src={qrDataUrl} alt="手机配对二维码" style={{ width: 152, height: 152, display: "block" }} />
                        </div>
                      )}
                      <span
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 6,
                          padding: "4px 12px",
                          borderRadius: 999,
                          background: "var(--primary-container)",
                          color: "var(--on-primary-container)",
                          fontSize: 12,
                          fontWeight: 500,
                        }}
                      >
                        <span className="status-dot" style={{ background: "var(--accent)" }} />
                        <span>等待扫码连接...</span>
                      </span>
                      <p style={{ margin: 0, fontSize: 12.5, color: "var(--text-secondary)" }}>
                        打开手机端 Agentote 扫一扫，或开启公网穿透在任意网络下连接
                      </p>
                      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <button
                          className="stitch-pill-btn"
                          disabled={!isConnected || tunnelBusy}
                          onClick={() => void toggleTunnel()}
                        >
                          {tunnelBusy ? "连接中…" : tunnelEnabled ? `关闭公网 (${tunnelProvider || "Tunnel"})` : "开启公网穿透"}
                        </button>
                      </div>
                      {tunnelError && (
                        <div style={{ color: "var(--danger)", fontSize: 12 }}>{tunnelError}</div>
                      )}
                    </div>

                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                      <div
                        style={{
                          borderRadius: 22,
                          background: "var(--bg-surface-container-low)",
                          padding: 14,
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 8,
                        }}
                      >
                        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                          <span style={{ fontSize: 12, color: "var(--text-secondary)" }}>本机匹配码</span>
                          <span style={{ fontFamily: "var(--font-mono)", fontSize: 16, fontWeight: 600, color: "var(--accent)" }}>
                            {shortPairCode}
                          </span>
                        </div>
                        <button
                          className="stitch-pill-btn"
                          disabled={!token}
                          onClick={() => {
                            void navigator.clipboard.writeText(token);
                            setCopiedCode(true);
                            setTimeout(() => setCopiedCode(false), 1500);
                          }}
                        >
                          {copiedCode ? "已复制" : "复制"}
                        </button>
                      </div>

                      <div
                        style={{
                          borderRadius: 22,
                          background: "var(--bg-surface-container-low)",
                          padding: 14,
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 8,
                        }}
                      >
                        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                          <span style={{ fontSize: 14, fontWeight: 600 }}>还没有手机端？</span>
                          <span style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                            {downloadHint ? "请使用 TestFlight 或 Xcode 安装 iOS 端" : "支持 iOS / Android"}
                          </span>
                        </div>
                        <button
                          className="btn btn-primary"
                          style={{ borderRadius: 999 }}
                          onClick={() => setDownloadHint((v) => !v)}
                        >
                          <Download size={14} /> 下载
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                    <div
                      style={{
                        borderRadius: 24,
                        background: "color-mix(in srgb, var(--primary-container) 60%, transparent)",
                        padding: 16,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 12,
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                        <div
                          style={{
                            width: 44,
                            height: 44,
                            borderRadius: "50%",
                            background: "var(--accent)",
                            color: "var(--on-accent)",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            flexShrink: 0,
                          }}
                        >
                          <CheckCircle2 size={22} />
                        </div>
                        <div>
                          <div style={{ fontSize: 14.5, fontWeight: 600, color: "var(--on-primary-container)" }}>
                            {mobileClients.length > 0 ? "扫码匹配成功" : "等待移动端设备接入"}
                          </div>
                          <div style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>
                            {mobileClients.length > 0
                              ? "已完成设备密钥交换，跨设备会话与文档流已就绪"
                              : "当前暂无已连接移动设备，可点击重新扫码配对"}
                          </div>
                        </div>
                      </div>
                      <button className="stitch-pill-btn" onClick={() => setPhoneStatePreview("waiting")}>
                        重新扫码
                      </button>
                    </div>

                    {mobileClients.map((client, i) => (
                      <div
                        key={`${client.name}-${i}`}
                        style={{
                          borderRadius: 22,
                          background: "var(--bg-surface-container-low)",
                          padding: 14,
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                        }}
                      >
                        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                          <div
                            style={{
                              width: 40,
                              height: 40,
                              borderRadius: "50%",
                              background: "var(--primary-container)",
                              color: "var(--on-primary-container)",
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "center",
                            }}
                          >
                            <Smartphone size={18} />
                          </div>
                          <div>
                            <div style={{ fontSize: 14, fontWeight: 600 }}>{client.name}</div>
                            <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                              实时同步已连接 · {new Date(client.connectedAt).toLocaleTimeString()}
                            </div>
                          </div>
                        </div>
                        <span className="device-agent-pill">
                          <span className="status-dot" style={{ background: "var(--success)" }} />
                          <span>已连接</span>
                        </span>
                      </div>
                    ))}

                    <div className="settings-group">
                      <div className="settings-row">
                        <div>
                          <div className="settings-row-label">实时同步移动端草稿</div>
                          <div className="settings-row-hint">切换设备时自动保留当前会话滚动位置与输入框草稿</div>
                        </div>
                        {renderToggle(
                          appearance.syncMobileDraft ?? true,
                          () =>
                            onChangeAppearance({
                              ...appearance,
                              syncMobileDraft: !(appearance.syncMobileDraft ?? true),
                            }),
                          "实时同步移动端草稿"
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </>
            )}

            {/* TAB 3: 此 Desktop */}
            {tab === "desktop" && (
              <>
                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  <h2 style={{ margin: 0, fontFamily: "var(--font-headline)", fontSize: 17, fontWeight: 600 }}>
                    此 Desktop
                  </h2>
                  <p style={{ margin: 0, fontSize: 13, color: "var(--text-secondary)" }}>
                    管理本机主机标识、本地守护进程与 Agent Harness 监听端口。
                  </p>
                </div>

                <div className="settings-group">
                  <div className="settings-row">
                    <span style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>主机名称</span>
                    <span style={{ fontSize: 14.5, fontWeight: 600 }}>{health?.deviceName || "本机"}</span>
                  </div>
                  <div className="settings-row">
                    <span style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>本地桥接地址</span>
                    <code style={{ fontFamily: "var(--font-mono)", fontSize: 12.5, color: "var(--accent)" }}>
                      {hubUrl}
                    </code>
                  </div>
                  <div className="settings-row">
                    <span style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>已探测 Harness</span>
                    <span style={{ fontSize: 12.5, fontWeight: 500 }}>
                      {runningAdapters} / {adapters.length || 3} 运行中
                    </span>
                  </div>
                </div>

                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 10,
                    padding: 14,
                    borderRadius: 20,
                    background: "var(--bg-card)",
                  }}
                >
                  <span
                    className="status-dot"
                    style={{ background: isConnected ? "var(--success)" : "var(--warning)" }}
                  />
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 600 }}>
                      Hub 状态 · {isConnected ? "已连接" : "未连接"}
                    </div>
                    <div style={{ fontSize: 11.5, color: "var(--text-secondary)", fontFamily: "var(--font-mono)" }}>
                      Token: {token ? `${token.slice(0, 12)}…` : "未生成"}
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
                </div>

                {launchStatus?.supported && (
                  <div className="settings-group">
                    <div className="settings-row">
                      <div>
                        <div className="settings-row-label">
                          {tr(locale, "后台常驻服务（开机自启）", "Background Service (Launch at Login)")}
                        </div>
                        <div className="settings-row-hint">
                          关闭桌面端后 Hub 仍保持运行，手机 iOS 端可随时连接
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
                            if (!next.enabled) await onStartHub(dir);
                            else setTimeout(() => void onReconnect(), 800);
                          } finally {
                            setLaunchBusy(false);
                          }
                        }}
                      >
                        {launchBusy ? "处理中…" : launchStatus.enabled ? "已开启" : "未开启"}
                      </button>
                    </div>
                  </div>
                )}

                <div className="settings-group">
                  <div className="settings-row">
                    <div>
                      <div className="settings-row-label">Gemini API Key</div>
                      <div className="settings-row-hint">用于交互式 Antigravity Python SDK</div>
                    </div>
                    <div style={{ display: "flex", gap: 8 }}>
                      <input
                        type="password"
                        className="settings-input"
                        placeholder={hasGeminiKey ? "已配置（输入覆盖）" : "粘贴 AIza... Key"}
                        value={geminiKey}
                        onChange={(e) => setGeminiKey(e.target.value)}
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
                  </div>
                  {savedKeyMsg && (
                    <div style={{ padding: "0 2px 10px", fontSize: 11.5, color: "var(--success)" }}>
                      {savedKeyMsg}
                    </div>
                  )}
                  <div className="settings-row">
                    <div>
                      <div className="settings-row-label">Hub Server 目录</div>
                    </div>
                    <input
                      className="settings-input"
                      value={dir}
                      onChange={(e) => setDir(e.target.value)}
                      style={{ fontFamily: "var(--font-mono)" }}
                    />
                  </div>
                </div>

                {adapters.length > 0 && (
                  <div className="settings-group">
                    {adapters.map((a) => (
                      <div key={a.kind} className="settings-row">
                        <span style={{ fontWeight: 600, fontSize: 13 }}>{a.kind}</span>
                        <span style={{ color: "var(--text-secondary)", fontSize: 12 }}>{a.mode}</span>
                        <span
                          style={{
                            fontFamily: "var(--font-mono)",
                            fontSize: 12,
                            color: a.available ? "var(--success)" : "var(--text-muted)",
                          }}
                        >
                          {a.version || (a.available ? "可用" : "未就绪")}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}

            {/* TAB 4: 通知 */}
            {tab === "notifications" && (
              <>
                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  <h2 style={{ margin: 0, fontFamily: "var(--font-headline)", fontSize: 17, fontWeight: 600 }}>
                    通知
                  </h2>
                  <p style={{ margin: 0, fontSize: 13, color: "var(--text-secondary)" }}>
                    控制跨设备推理完成与权限审批的桌面通知策略。
                  </p>
                </div>
                <div className="settings-group">
                  <div className="settings-row">
                    <div>
                      <div className="settings-row-label">Agent 任务完成提醒</div>
                      <div className="settings-row-hint">远程设备上的长任务执行完毕时弹出桌面通知</div>
                    </div>
                    {renderToggle(
                      appearance.notifyOnComplete ?? true,
                      () =>
                        onChangeAppearance({
                          ...appearance,
                          notifyOnComplete: !(appearance.notifyOnComplete ?? true),
                        }),
                      "Agent 任务完成提醒"
                    )}
                  </div>
                  <div className="settings-row">
                    <div>
                      <div className="settings-row-label">危险命令权限审批声音</div>
                      <div className="settings-row-hint">需要人工接管或确认 shell 执行时播放提示音</div>
                    </div>
                    {renderToggle(
                      appearance.notifySoundOnApproval ?? false,
                      () =>
                        onChangeAppearance({
                          ...appearance,
                          notifySoundOnApproval: !(appearance.notifySoundOnApproval ?? false),
                        }),
                      "危险命令权限审批声音"
                    )}
                  </div>
                </div>
              </>
            )}

            {/* TAB 5: 日志 */}
            {tab === "logs" && (
              <>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
                  <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                    <h2 style={{ margin: 0, fontFamily: "var(--font-headline)", fontSize: 17, fontWeight: 600 }}>
                      日志
                    </h2>
                    <p style={{ margin: 0, fontSize: 13, color: "var(--text-secondary)" }}>
                      查看多设备同步桥接与 Harness 事件流诊断记录。
                    </p>
                  </div>
                  <div style={{ display: "flex", gap: 8 }}>
                    <button
                      className="stitch-pill-btn"
                      onClick={async () => {
                        const latest = await getHubLocalInfo().catch(() => null);
                        if (latest) {
                          setLiveLogs(latest.logs || "");
                          setLogsCleared(false);
                        }
                      }}
                    >
                      <RefreshCw size={12} /> 刷新
                    </button>
                    <button
                      className="stitch-pill-btn"
                      onClick={() => {
                        void navigator.clipboard.writeText(liveLogs || localInfo?.logs || "");
                        setCopiedLogs(true);
                        setTimeout(() => setCopiedLogs(false), 1400);
                      }}
                    >
                      {copiedLogs ? "已复制" : "复制"}
                    </button>
                    <button
                      className="stitch-pill-btn"
                      onClick={() => {
                        setLiveLogs("");
                        setLogsCleared(true);
                      }}
                    >
                      清空日志
                    </button>
                  </div>
                </div>
                <pre
                  style={{
                    margin: 0,
                    padding: 16,
                    borderRadius: 22,
                    background: "var(--bg-surface-container-low)",
                    fontFamily: "var(--font-mono)",
                    fontSize: 12,
                    lineHeight: 1.6,
                    whiteSpace: "pre-wrap",
                    color: "var(--text-primary)",
                    fontVariantNumeric: "tabular-nums",
                    minHeight: 220,
                    overflow: "auto",
                  }}
                >
                  {logsCleared
                    ? "日志已清空。"
                    : liveLogs || localInfo?.logs || "暂无运行日志（外部启动的 Hub 请查看终端或 ~/.agentote/logs/）"}
                </pre>
              </>
            )}

            {/* TAB 6: 已归档 */}
            {tab === "archived" && (
              <>
                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  <h2 style={{ margin: 0, fontFamily: "var(--font-headline)", fontSize: 17, fontWeight: 600 }}>
                    已归档
                  </h2>
                  <p style={{ margin: 0, fontSize: 13, color: "var(--text-secondary)" }}>
                    已归档的历史会话仍保留完整的 Markdown 记录与上下文。
                  </p>
                </div>
                <div
                  style={{
                    borderRadius: 22,
                    background: "var(--bg-surface-container-low)",
                    padding: 24,
                    textAlign: "center",
                    color: "var(--text-secondary)",
                    fontSize: 13,
                  }}
                >
                  暂无已归档会话。后续归档的历史会话将在此处展示，支持一键恢复到侧边栏列表。
                </div>
              </>
            )}

            {/* TAB 7: 关于 */}
            {tab === "about" && (
              <>
                <div
                  style={{
                    borderRadius: 24,
                    background: "var(--bg-surface-container-low)",
                    padding: 18,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 14,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
                    <div
                      style={{
                        width: 48,
                        height: 48,
                        borderRadius: 18,
                        background: "var(--accent)",
                        color: "var(--on-accent)",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        fontFamily: "var(--font-headline)",
                        fontSize: 20,
                        fontWeight: 700,
                      }}
                    >
                      A
                    </div>
                    <div>
                      <div style={{ fontFamily: "var(--font-headline)", fontSize: 17, fontWeight: 600 }}>
                        Agentote
                      </div>
                      <div style={{ fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--text-secondary)" }}>
                        Version 0.1.0 · Hub v{health?.serverVersion || "0.2.0"}
                      </div>
                    </div>
                  </div>
                  <button
                    className="btn btn-primary"
                    style={{ borderRadius: 999, padding: "8px 16px" }}
                    disabled={checkingUpdate}
                    onClick={() => void checkUpdates()}
                  >
                    <RefreshCw size={13} /> {checkingUpdate ? "检查中…" : "检查更新"}
                  </button>
                </div>

                {updateMessage && (
                  <div
                    style={{
                      padding: 14,
                      borderRadius: 18,
                      background: "var(--bg-card)",
                      fontSize: 13,
                    }}
                  >
                    {updateMessage}
                  </div>
                )}

                <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                  源码仓库：https://github.com/dawnnnnn/Agentote
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
