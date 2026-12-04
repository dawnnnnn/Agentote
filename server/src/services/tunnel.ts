import type { Subprocess } from "bun";

export interface TunnelHandle {
  getUrl: () => string | null;
  waitForUrl: (timeoutMs?: number) => Promise<string | null>;
  stop: () => void;
}

const TRY_CLOUDFLARE_RE = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i;

/**
 * Starts a Cloudflare Quick Tunnel (`cloudflared --protocol http2`) pointing to
 * the local Hub port. Using `--protocol http2` avoids UDP/QUIC drops under Clash TUN.
 */
export function startCloudflaredTunnel(
  port: number,
  onUrl?: (url: string) => void
): TunnelHandle {
  const bin = process.env.CLOUDFLARED_BIN || "cloudflared";
  let currentUrl: string | null = null;
  let proc: Subprocess<"ignore", "pipe", "pipe"> | null = null;
  let resolveWait: ((url: string | null) => void) | null = null;

  const handleChunk = (text: string) => {
    const match = text.match(TRY_CLOUDFLARE_RE);
    if (match && match[0] && match[0] !== currentUrl) {
      currentUrl = match[0];
      onUrl?.(currentUrl);
      if (resolveWait) {
        const done = resolveWait;
        resolveWait = null;
        done(currentUrl);
      }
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
    proc = Bun.spawn(
      [bin, "tunnel", "--no-autoupdate", "--protocol", "http2", "--url", `http://127.0.0.1:${port}`],
      {
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
      }
    );
    void pump(proc.stdout);
    void pump(proc.stderr);
    void proc.exited.then(() => {
      if (resolveWait) {
        const done = resolveWait;
        resolveWait = null;
        done(currentUrl);
      }
    });
  } catch (err) {
    console.warn(`⚠️ Failed to launch cloudflared (${bin}): ${String(err)}`);
    console.warn("   Install with: brew install cloudflared");
  }

  return {
    getUrl: () => currentUrl,
    waitForUrl: (timeoutMs = 8000) => {
      if (currentUrl) return Promise.resolve(currentUrl);
      if (!proc) return Promise.resolve(null);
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
      if (proc) {
        try {
          proc.kill("SIGTERM");
        } catch {
          // ignore
        }
        proc = null;
      }
    },
  };
}

export interface TunnelController {
  getUrl: () => string | null;
  isRunning: () => boolean;
  start: (timeoutMs?: number) => Promise<string | null>;
  stop: () => void;
}

/** 运行时可开关的隧道控制器（供桌面端设置页使用）。 */
export function createTunnelController(getPort: () => number): TunnelController {
  let handle: TunnelHandle | null = null;
  return {
    getUrl: () => handle?.getUrl() ?? null,
    isRunning: () => handle !== null,
    start: async (timeoutMs = 20000) => {
      if (!handle) {
        handle = startCloudflaredTunnel(getPort());
      }
      const url = await handle.waitForUrl(timeoutMs);
      if (!url) {
        handle.stop();
        handle = null;
      }
      return url;
    },
    stop: () => {
      handle?.stop();
      handle = null;
    },
  };
}
