import type { Subprocess } from "bun";

export type TunnelProvider = "cloudflared" | "pinggy" | "custom";

export interface TunnelHandle {
  provider: TunnelProvider;
  getUrl: () => string | null;
  getError: () => string | null;
  isRunning: () => boolean;
  waitForUrl: (timeoutMs?: number) => Promise<string | null>;
  stop: () => void;
}

export interface TunnelStartResult {
  url: string | null;
  provider?: TunnelProvider;
  error?: string;
}

const TRY_CLOUDFLARE_RE = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i;
const PINGGY_URL_RE =
  /https:\/\/[a-z0-9-]+\.(?:free\.pinggy\.net|a\.free\.pinggy\.link|pinggy-free\.link)/i;

function createSubprocessTunnel(options: {
  provider: TunnelProvider;
  command: string[];
  urlPattern: RegExp;
  onUrl?: (url: string) => void;
  extractError?: (text: string) => string | null;
  spawnMissingHint: string;
}): TunnelHandle {
  let currentUrl: string | null = null;
  let lastError: string | null = null;
  let exited = false;
  let proc: Subprocess<"ignore", "pipe", "pipe"> | null = null;
  let resolveWait: ((url: string | null) => void) | null = null;

  const finishWait = (url: string | null) => {
    if (resolveWait) {
      const done = resolveWait;
      resolveWait = null;
      done(url);
    }
  };

  const handleChunk = (text: string) => {
    const match = text.match(options.urlPattern);
    if (match && match[0] && match[0] !== currentUrl) {
      currentUrl = match[0];
      options.onUrl?.(currentUrl);
      finishWait(currentUrl);
      return;
    }
    const err = options.extractError?.(text);
    if (err) {
      lastError = err;
    }
  };

  const pump = async (stream: ReadableStream<Uint8Array> | null) => {
    if (!stream) return;
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        handleChunk(decoder.decode(value, { stream: true }));
      }
    } catch {
      // ignore stream close
    }
  };

  try {
    proc = Bun.spawn(options.command, {
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
    void pump(proc.stdout);
    void pump(proc.stderr);
    void proc.exited.then((code) => {
      exited = true;
      if (!currentUrl && !lastError && code !== 0) {
        lastError = `${options.provider} exited with code ${code}`;
      }
      finishWait(currentUrl);
    });
  } catch (err) {
    exited = true;
    lastError = `${options.spawnMissingHint}: ${String(err)}`;
    console.warn(`⚠️ ${lastError}`);
  }

  return {
    provider: options.provider,
    getUrl: () => (exited ? null : currentUrl),
    getError: () => lastError,
    isRunning: () => proc !== null && !exited,
    waitForUrl: (timeoutMs = 10000) => {
      if (currentUrl) return Promise.resolve(currentUrl);
      if (!proc || exited) return Promise.resolve(null);
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          if (resolveWait) {
            resolveWait = null;
            resolve(currentUrl);
          }
        }, timeoutMs);
        resolveWait = (url) => {
          clearTimeout(timer);
          resolve(url);
        };
      });
    },
    stop: () => {
      exited = true;
      if (proc) {
        try {
          proc.kill("SIGTERM");
        } catch {
          // ignore
        }
        proc = null;
      }
      finishWait(null);
    },
  };
}

/**
 * Starts a Cloudflare Quick Tunnel (`cloudflared --protocol http2`) pointing to
 * the local Hub port. Using `--protocol http2` avoids UDP/QUIC drops under Clash TUN.
 */
export function startCloudflaredTunnel(
  port: number,
  onUrl?: (url: string) => void
): TunnelHandle {
  const bin = process.env.CLOUDFLARED_BIN || "cloudflared";
  return createSubprocessTunnel({
    provider: "cloudflared",
    command: [
      bin,
      "tunnel",
      "--no-autoupdate",
      "--protocol",
      "http2",
      "--url",
      `http://127.0.0.1:${port}`,
    ],
    urlPattern: TRY_CLOUDFLARE_RE,
    onUrl,
    spawnMissingHint: `Failed to launch cloudflared (${bin}). Install with: brew install cloudflared`,
    extractError: (text) => {
      if (text.includes("429")) {
        return "Cloudflare Quick Tunnel returned 429 (rate limited on current exit IP)";
      }
      if (/failed to request quick Tunnel/i.test(text) || /ERR\s+/.test(text)) {
        const line = text
          .split(/\r?\n/)
          .find((l) => /429|failed|error/i.test(l));
        return line?.trim() || "cloudflared failed to start";
      }
      return null;
    },
  });
}

/**
 * Starts a Pinggy SSH reverse tunnel over port 443 (`a.pinggy.io`), which
 * bypasses both Clash TUN UDP/QUIC issues and Cloudflare 429 rate limits.
 */
export function startPinggyTunnel(
  port: number,
  onUrl?: (url: string) => void
): TunnelHandle {
  return createSubprocessTunnel({
    provider: "pinggy",
    command: [
      "ssh",
      "-T",
      "-p",
      "443",
      "-o",
      "StrictHostKeyChecking=no",
      "-o",
      "UserKnownHostsFile=/dev/null",
      "-o",
      "ExitOnForwardFailure=yes",
      "-o",
      "ConnectTimeout=10",
      "-o",
      "ServerAliveInterval=30",
      "-o",
      "ServerAliveCountMax=3",
      `-R0:127.0.0.1:${port}`,
      "qr@a.pinggy.io",
    ],
    urlPattern: PINGGY_URL_RE,
    onUrl,
    spawnMissingHint: "Failed to launch ssh for Pinggy tunnel",
    extractError: (text) => {
      if (/Permission denied|Connection closed|Connection refused|timed out/i.test(text)) {
        return text.trim().split(/\r?\n/)[0] || "Pinggy SSH connection failed";
      }
      return null;
    },
  });
}

export interface TunnelController {
  getUrl: () => string | null;
  getProvider: () => TunnelProvider | null;
  getError: () => string | null;
  isRunning: () => boolean;
  start: (timeoutMs?: number) => Promise<TunnelStartResult>;
  stop: () => void;
}

/**
 * 运行时可开关的公网隧道控制器：
 * 1. 优先尝试 Cloudflare Quick Tunnel (`cloudflared --protocol http2`)
 * 2. 若遇 429 限流或未安装 cloudflared，自动降级为 Pinggy 443 隧道
 */
export function createTunnelController(getPort: () => number): TunnelController {
  let handle: TunnelHandle | null = null;
  let lastError: string | null = null;

  return {
    getUrl: () => (handle?.isRunning() ? handle.getUrl() : null),
    getProvider: () => (handle?.isRunning() ? handle.provider : null),
    getError: () => lastError,
    isRunning: () => Boolean(handle?.isRunning()),
    start: async (timeoutMs = 12000): Promise<TunnelStartResult> => {
      if (handle?.isRunning()) {
        const existingUrl = handle.getUrl();
        if (existingUrl) {
          return { url: existingUrl, provider: handle.provider };
        }
      }
      handle?.stop();
      handle = null;
      lastError = null;

      const port = getPort();
      const cf = startCloudflaredTunnel(port);
      const cfUrl = await cf.waitForUrl(Math.min(timeoutMs, 9000));
      if (cfUrl && cf.isRunning()) {
        handle = cf;
        return { url: cfUrl, provider: "cloudflared" };
      }
      const cfErr = cf.getError();
      cf.stop();

      console.warn(
        `⚠️ Cloudflare Quick Tunnel unavailable (${cfErr || "timeout"}), falling back to Pinggy (443)...`
      );

      const pinggy = startPinggyTunnel(port);
      const pinggyUrl = await pinggy.waitForUrl(timeoutMs);
      if (pinggyUrl && pinggy.isRunning()) {
        handle = pinggy;
        return { url: pinggyUrl, provider: "pinggy" };
      }
      const pinggyErr = pinggy.getError();
      pinggy.stop();

      lastError = [cfErr, pinggyErr].filter(Boolean).join(" | ") || "公网隧道启动超时，请检查网络连接";
      return { url: null, error: lastError };
    },
    stop: () => {
      handle?.stop();
      handle = null;
      lastError = null;
    },
  };
}
