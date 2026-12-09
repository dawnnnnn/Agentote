import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { HubApi } from "../api";
import type {
  ArtifactItem,
  ConnectedMobileClient,
  FileBrowserResult,
  HealthResponse,
  HostProfile,
  HubLocalInfo,
  PairInfoResponse,
  QuickExecResult,
  WorkspaceDiff,
} from "../types";

export function PairPhoneModal({
  api,
  pairInfo,
  localInfo,
  isConnected,
  mobileClients,
  onPairInfoChange,
  onBootstrap,
  onClose,
}: {
  api: HubApi;
  pairInfo: PairInfoResponse | null;
  localInfo: HubLocalInfo | null;
  isConnected: boolean;
  mobileClients: ConnectedMobileClient[];
  onPairInfoChange: (next: PairInfoResponse) => void;
  onBootstrap: () => Promise<void>;
  onClose: () => void;
}) {
  const [qrDataUrl, setQrDataUrl] = useState<string>("");
  const [copied, setCopied] = useState(false);
  const [tunnelEnabled, setTunnelEnabled] = useState(false);
  const [tunnelProvider, setTunnelProvider] = useState<string | null>(null);
  const [tunnelBusy, setTunnelBusy] = useState(false);
  const [tunnelError, setTunnelError] = useState<string | null>(null);

  const token = pairInfo?.token || localInfo?.token || "";
  const hubUrl = pairInfo?.hubUrl || "http://127.0.0.1:8787";
  const pairingUri =
    pairInfo?.pairingUri ||
    `agentote://pair?url=${encodeURIComponent(hubUrl)}&token=${encodeURIComponent(token)}`;

  useEffect(() => {
    void QRCode.toDataURL(pairingUri, { width: 240, margin: 2 }).then(setQrDataUrl);
  }, [pairingUri]);

  useEffect(() => {
    if (!isConnected) return;
    void api
      .tunnelStatus()
      .then((res) => {
        setTunnelEnabled(Boolean(res.enabled));
        setTunnelProvider(res.provider ?? null);
      })
      .catch(() => {});
    void api
      .pairInfo()
      .then(onPairInfoChange)
      .catch(() => {});
  }, [api, isConnected, onPairInfoChange]);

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
      let msg = err instanceof Error ? err.message : String(err);
      try {
        const parsed = JSON.parse(msg) as { error?: string };
        if (parsed.error) msg = parsed.error;
      } catch {
        // use raw message
      }
      setTunnelError(msg);
    } finally {
      setTunnelBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()} style={{ alignItems: "center" }}>
        <div style={{ display: "flex", width: "100%", alignItems: "center" }}>
          <span style={{ fontWeight: 600, fontSize: 16 }}>手机连接</span>
          <button className="btn" style={{ marginLeft: "auto" }} onClick={onClose}>
            完成
          </button>
        </div>

        {mobileClients.length > 0 && (
          <div
            style={{
              width: "100%",
              padding: "10px 12px",
              borderRadius: 10,
              background: "rgba(34, 197, 94, 0.14)",
              border: "1px solid rgba(34, 197, 94, 0.35)",
              color: "#4ade80",
              fontSize: 12.5,
              display: "flex",
              alignItems: "center",
              gap: 8,
            }}
          >
            <span className="status-dot" style={{ background: "var(--success)", flexShrink: 0 }} />
            <span>
              <strong>手机已连接</strong>：{mobileClients.map((c) => c.name).join("、")}
            </span>
          </div>
        )}

        {!isConnected && (
          <div
            style={{
              width: "100%",
              padding: 10,
              borderRadius: 10,
              background: "rgba(245,158,35,0.14)",
              fontSize: 12,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <span>本地 Hub 未连接</span>
            <button className="btn" onClick={() => void onBootstrap()}>
              启动 Hub
            </button>
          </div>
        )}

        {qrDataUrl && (
          <div style={{ background: "#fff", padding: 12, borderRadius: 16 }}>
            <img src={qrDataUrl} alt="Pair QR" style={{ width: 210, height: 210, display: "block" }} />
          </div>
        )}

        <div style={{ textAlign: "center", fontSize: 12.5, color: "var(--text-secondary)" }}>
          使用 iPhone / iPad 上的 Agentote 扫码即可自动配对。
          <br />
          {tunnelEnabled
            ? `当前已开启公网隧道${tunnelProvider === "pinggy" ? " (Pinggy)" : tunnelProvider === "cloudflared" ? " (Cloudflare)" : ""}，手机在任意网络下均可扫码连接。`
            : "请确保手机与电脑在同一 Wi-Fi，或开启下方公网穿透。"}
        </div>

        <div
          style={{
            width: "100%",
            background: "var(--bg-card)",
            padding: 12,
            borderRadius: 10,
            fontSize: 12,
            display: "flex",
            flexDirection: "column",
            gap: 8,
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
            <div>
              <div style={{ fontWeight: 500 }}>公网地址配对 (公网穿透)</div>
              <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>
                {tunnelEnabled
                  ? tunnelProvider === "pinggy"
                    ? "已通过 Pinggy (443) 穿透（免费隧道约 60 分钟有效期）"
                    : "已开启 Cloudflare 穿透，无需域名与服务器"
                  : "兼容 Clash/Stash，外网直接扫码连接"}
              </div>
            </div>
            <button
              className={`btn ${tunnelEnabled ? "" : "primary"}`}
              disabled={!isConnected || tunnelBusy}
              onClick={() => void toggleTunnel()}
            >
              {tunnelBusy ? "连接中…" : tunnelEnabled ? "关闭公网" : "开启公网"}
            </button>
          </div>
          {tunnelError && (
            <div style={{ color: "#f87171", fontSize: 11.5, lineHeight: 1.4 }}>{tunnelError}</div>
          )}
          <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
            <span style={{ color: "var(--text-secondary)", flexShrink: 0 }}>Hub 地址</span>
            <span style={{ fontFamily: "monospace", wordBreak: "break-all", textAlign: "right" }}>{hubUrl}</span>
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span style={{ color: "var(--text-secondary)" }}>Pairing Token</span>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ fontFamily: "monospace" }}>
                {token ? `${token.slice(0, 12)}…` : "未生成"}
              </span>
              <button
                className="btn"
                disabled={!token}
                onClick={() => {
                  void navigator.clipboard.writeText(token);
                  setCopied(true);
                }}
              >
                {copied ? "已复制" : "复制"}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function HubSettingsModal({
  health,
  localInfo,
  isConnected,
  onStart,
  onStop,
  onReconnect,
  onClose,
}: {
  health: HealthResponse | null;
  localInfo: HubLocalInfo | null;
  isConnected: boolean;
  onStart: (dir: string) => Promise<void>;
  onStop: () => Promise<void>;
  onReconnect: () => Promise<void>;
  onClose: () => void;
}) {
  const [dir, setDir] = useState(localInfo?.serverDir || "");

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card wide" style={{ height: "auto" }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", alignItems: "center" }}>
          <span style={{ fontWeight: 600, fontSize: 16 }}>本地 Hub 服务与状态</span>
          <button className="btn" style={{ marginLeft: "auto" }} onClick={onClose}>
            完成
          </button>
        </div>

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
          <span style={{ fontSize: 13, fontWeight: 500 }}>
            {isConnected ? "Hub 运行中 (http://127.0.0.1:8787)" : "Hub 未连接"}
          </span>
          <div style={{ marginLeft: "auto", display: "flex", gap: 8 }}>
            {localInfo?.managedRunning ? (
              <button className="btn btn-danger" onClick={() => void onStop()}>
                停止
              </button>
            ) : (
              <button className="btn btn-primary" onClick={() => void onStart(dir)}>
                启动
              </button>
            )}
            <button className="btn" onClick={() => void onReconnect()}>
              重连
            </button>
          </div>
        </div>

        <div>
          <div style={{ fontSize: 12, color: "var(--text-secondary)", marginBottom: 6 }}>
            Server 目录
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
          <div style={{ background: "var(--bg-card)", padding: 12, borderRadius: 10, display: "flex", flexDirection: "column", gap: 6 }}>
            <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>本地 Agent 适配器</div>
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
              height: 150,
              overflow: "auto",
              padding: 10,
              borderRadius: 8,
              background: "#09090b",
              fontSize: 11,
              color: "var(--text-secondary)",
            }}
          >
            {localInfo?.logs || "（如果 Hub 由外部终端启动，日志将显示在该终端中）"}
          </pre>
        </div>
      </div>
    </div>
  );
}

export function DiffModal({
  api,
  sessionId,
  onClose,
}: {
  api: HubApi;
  sessionId: string;
  onClose: () => void;
}) {
  const [diff, setDiff] = useState<WorkspaceDiff | null>(null);
  const [selected, setSelected] = useState<string>("");

  useEffect(() => {
    void api.diff(sessionId).then((r) => {
      setDiff(r.diff);
      if (r.diff.files[0]) setSelected(r.diff.files[0].path);
    });
  }, [api, sessionId]);

  const current = diff?.files.find((f) => f.path === selected) || diff?.files[0];

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card wide" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", alignItems: "center" }}>
          <span style={{ fontWeight: 600 }}>Git Diff · {diff?.branch || ""}</span>
          <button className="btn" style={{ marginLeft: "auto" }} onClick={onClose}>
            关闭
          </button>
        </div>
        {!diff ? (
          <div style={{ color: "var(--text-secondary)", fontSize: 13 }}>加载中…</div>
        ) : diff.files.length === 0 ? (
          <div style={{ color: "var(--text-secondary)", fontSize: 13 }}>当前工作区无未提交改动</div>
        ) : (
          <div style={{ display: "flex", flex: 1, gap: 12, minHeight: 0 }}>
            <div style={{ width: 220, overflowY: "auto", borderRight: "1px solid var(--border-subtle)", paddingRight: 8 }}>
              {diff.files.map((f) => (
                <button
                  key={f.path}
                  className={`session-item ${f.path === current?.path ? "active" : ""}`}
                  style={{ paddingLeft: 10 }}
                  onClick={() => setSelected(f.path)}
                >
                  <span className="truncate" style={{ flex: 1 }}>{f.path}</span>
                  <span style={{ color: "var(--success)", fontSize: 11 }}>+{f.additions}</span>
                </button>
              ))}
            </div>
            <pre style={{ flex: 1, margin: 0, overflow: "auto", fontSize: 11.5, lineHeight: 1.5 }}>
              {current?.patch}
            </pre>
          </div>
        )}
      </div>
    </div>
  );
}

export function FilesModal({
  api,
  sessionId,
  onClose,
}: {
  api: HubApi;
  sessionId: string;
  onClose: () => void;
}) {
  const [res, setRes] = useState<FileBrowserResult | null>(null);
  const load = (p: string) => {
    void api.files(sessionId, p).then(setRes);
  };
  useEffect(() => load(""), [sessionId]);

  const goUp = () => {
    if (!res?.currentPath) return;
    const parts = res.currentPath.split("/");
    parts.pop();
    load(parts.join("/"));
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card wide" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          {res?.currentPath && (
            <button className="btn" onClick={goUp}>
              返回上级
            </button>
          )}
          <span className="truncate" style={{ fontWeight: 600 }}>
            {res?.currentPath || "工作区文件"}
          </span>
          <button className="btn" style={{ marginLeft: "auto" }} onClick={onClose}>
            关闭
          </button>
        </div>
        <div style={{ flex: 1, overflow: "auto" }}>
          {res?.entries ? (
            res.entries.map((entry) => (
              <button
                key={entry.path}
                className="session-item"
                style={{ paddingLeft: 10 }}
                onClick={() => load(entry.path)}
              >
                <span style={{ flex: 1 }} className="truncate">
                  {entry.isDirectory ? "📁 " : "📄 "}
                  {entry.name}
                </span>
              </button>
            ))
          ) : (
            <pre style={{ margin: 0, fontSize: 12, whiteSpace: "pre-wrap" }}>
              {res?.isBinary ? "二进制文件" : res?.fileContent || "加载中…"}
            </pre>
          )}
        </div>
      </div>
    </div>
  );
}

export function TerminalModal({
  api,
  sessionId,
  onClose,
}: {
  api: HubApi;
  sessionId: string;
  onClose: () => void;
}) {
  const [cmd, setCmd] = useState("");
  const [history, setHistory] = useState<QuickExecResult[]>([]);
  const [running, setRunning] = useState(false);

  const run = async () => {
    const c = cmd.trim();
    if (!c || running) return;
    setCmd("");
    setRunning(true);
    try {
      const r = await api.exec(sessionId, c);
      setHistory((prev) => [r, ...prev]);
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card wide" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", alignItems: "center" }}>
          <span style={{ fontWeight: 600 }}>快捷终端</span>
          <button className="btn" style={{ marginLeft: "auto" }} onClick={onClose}>
            关闭
          </button>
        </div>
        <div style={{ flex: 1, overflow: "auto", display: "flex", flexDirection: "column", gap: 10 }}>
          {history.map((h, idx) => (
            <div key={idx} style={{ background: "var(--bg-card)", padding: 10, borderRadius: 8, fontSize: 12 }}>
              <div style={{ fontFamily: "monospace", fontWeight: 600 }}>$ {h.command}</div>
              {h.stdout && <pre style={{ margin: "6px 0 0", whiteSpace: "pre-wrap" }}>{h.stdout}</pre>}
              {h.stderr && (
                <pre style={{ margin: "6px 0 0", whiteSpace: "pre-wrap", color: "var(--danger)" }}>
                  {h.stderr}
                </pre>
              )}
            </div>
          ))}
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <input
            value={cmd}
            onChange={(e) => setCmd(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && void run()}
            placeholder="输入命令在工作区执行…"
            style={{
              flex: 1,
              padding: "8px 12px",
              borderRadius: 8,
              border: "1px solid var(--border-strong)",
              background: "var(--bg-card)",
              color: "var(--text-primary)",
              fontFamily: "monospace",
            }}
          />
          <button className="btn btn-primary" disabled={running} onClick={() => void run()}>
            运行
          </button>
        </div>
      </div>
    </div>
  );
}

export function ArtifactsModal({
  api,
  sessionId,
  onClose,
}: {
  api: HubApi;
  sessionId: string;
  onClose: () => void;
}) {
  const [items, setItems] = useState<ArtifactItem[]>([]);
  const [selected, setSelected] = useState<ArtifactItem | null>(null);

  useEffect(() => {
    void api.artifacts(sessionId).then((r) => {
      setItems(r.artifacts);
      setSelected(r.artifacts[0] || null);
    });
  }, [api, sessionId]);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card wide" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", alignItems: "center" }}>
          <span style={{ fontWeight: 600 }}>Antigravity Artifacts</span>
          <button className="btn" style={{ marginLeft: "auto" }} onClick={onClose}>
            关闭
          </button>
        </div>
        {items.length === 0 ? (
          <div style={{ color: "var(--text-secondary)", fontSize: 13 }}>暂无产物</div>
        ) : (
          <div style={{ display: "flex", flex: 1, gap: 12, minHeight: 0 }}>
            <div style={{ width: 200, overflowY: "auto", borderRight: "1px solid var(--border-subtle)" }}>
              {items.map((a) => (
                <button
                  key={a.path}
                  className={`session-item ${a.path === selected?.path ? "active" : ""}`}
                  style={{ paddingLeft: 10 }}
                  onClick={() => setSelected(a)}
                >
                  <span className="truncate">{a.name}</span>
                </button>
              ))}
            </div>
            <pre style={{ flex: 1, margin: 0, overflow: "auto", fontSize: 12.5, whiteSpace: "pre-wrap" }}>
              {selected?.content || ""}
            </pre>
          </div>
        )}
      </div>
    </div>
  );
}

export function AddHostModal({
  remoteHosts,
  onAdd,
  onRemove,
  onClose,
}: {
  remoteHosts: HostProfile[];
  onAdd: (host: HostProfile) => Promise<void>;
  onRemove: (id: string) => void;
  onClose: () => void;
}) {
  const [pairingUri, setPairingUri] = useState("");
  const [name, setName] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [token, setToken] = useState("");
  const [e2eKey, setE2eKey] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleParseUri = (raw: string) => {
    setPairingUri(raw);
    const trimmed = raw.trim();
    if (trimmed.startsWith("agentote://pair")) {
      try {
        const parsed = new URL(trimmed.replace("agentote://", "https://"));
        const u = parsed.searchParams.get("url") || "";
        const t = parsed.searchParams.get("token") || "";
        const h = parsed.searchParams.get("hubId") || "";
        const ek = parsed.searchParams.get("ek") || parsed.searchParams.get("e2eKey") || "";
        if (u) setBaseUrl(u);
        if (t) setToken(t);
        if (ek) setE2eKey(ek);
        if (h && !name) setName(`Host ${h.slice(0, 6)}`);
      } catch {
        // ignore invalid uri
      }
    }
  };

  const submit = async () => {
    const cleanUrl = baseUrl.trim().replace(/\/$/, "");
    const cleanTok = token.trim();
    if (!cleanUrl || !cleanTok) {
      setError("请填写 Hub 地址与 Pairing Token（或粘贴 agentote://pair 链接）");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const api = new HubApi(cleanUrl, cleanTok);
      const h = await api.health();
      await onAdd({
        id: `remote_${Date.now()}`,
        name: name.trim() || h.deviceName || cleanUrl,
        baseUrl: cleanUrl,
        token: cleanTok,
        e2eKey: e2eKey.trim() || undefined,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "无法连接到该主机");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", alignItems: "center" }}>
          <span style={{ fontWeight: 600, fontSize: 16 }}>添加远程主机</span>
          <button className="btn" style={{ marginLeft: "auto" }} onClick={onClose}>
            关闭
          </button>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 8, fontSize: 12 }}>
          <label style={{ color: "var(--text-secondary)" }}>快捷粘贴配对链接（可选）</label>
          <input
            value={pairingUri}
            onChange={(e) => handleParseUri(e.target.value)}
            placeholder="agentote://pair?url=https://...&token=..."
            style={{
              width: "100%",
              padding: "7px 10px",
              borderRadius: 8,
              border: "1px solid var(--border-strong)",
              background: "var(--bg-card)",
              color: "var(--text-primary)",
              fontFamily: "var(--font-mono)",
              fontSize: 11.5,
            }}
          />

          <label style={{ color: "var(--text-secondary)", marginTop: 4 }}>主机名称</label>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="如：Ubuntu-GPU-02 / Studio Mac mini"
            style={{
              width: "100%",
              padding: "7px 10px",
              borderRadius: 8,
              border: "1px solid var(--border-strong)",
              background: "var(--bg-card)",
              color: "var(--text-primary)",
            }}
          />

          <label style={{ color: "var(--text-secondary)", marginTop: 4 }}>Hub / Relay 地址</label>
          <input
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            placeholder="https://relay.example.com/h/<hubId> 或 http://192.168.1.50:8787"
            style={{
              width: "100%",
              padding: "7px 10px",
              borderRadius: 8,
              border: "1px solid var(--border-strong)",
              background: "var(--bg-card)",
              color: "var(--text-primary)",
              fontFamily: "var(--font-mono)",
              fontSize: 11.5,
            }}
          />

          <label style={{ color: "var(--text-secondary)", marginTop: 4 }}>Pairing Token</label>
          <input
            type="password"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="粘贴目标主机启动时打印的 Token"
            style={{
              width: "100%",
              padding: "7px 10px",
              borderRadius: 8,
              border: "1px solid var(--border-strong)",
              background: "var(--bg-card)",
              color: "var(--text-primary)",
              fontFamily: "var(--font-mono)",
              fontSize: 11.5,
            }}
          />

          <label style={{ color: "var(--text-secondary)", marginTop: 4 }}>
            E2EE Key（可选，粘贴配对链接自动填入）
          </label>
          <input
            type="password"
            value={e2eKey}
            onChange={(e) => setE2eKey(e.target.value)}
            placeholder="32-byte base64url key (ek)"
            style={{
              width: "100%",
              padding: "7px 10px",
              borderRadius: 8,
              border: "1px solid var(--border-strong)",
              background: "var(--bg-card)",
              color: "var(--text-primary)",
              fontFamily: "var(--font-mono)",
              fontSize: 11.5,
            }}
          />
        </div>

        {error && <div style={{ color: "var(--danger)", fontSize: 12 }}>{error}</div>}

        <button className="btn btn-primary" disabled={busy} onClick={() => void submit()}>
          {busy ? "验证连接中…" : "测试并添加主机"}
        </button>

        {remoteHosts.length > 0 && (
          <div style={{ borderTop: "1px solid var(--border-subtle)", paddingTop: 10, display: "flex", flexDirection: "column", gap: 6 }}>
            <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>已添加的远程主机</div>
            {remoteHosts.map((h) => (
              <div key={h.id} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12 }}>
                <span className="truncate" style={{ flex: 1 }}>{h.name}</span>
                <button className="btn btn-danger" onClick={() => onRemove(h.id)}>移除</button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
