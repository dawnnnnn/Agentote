import { dirname, resolve } from "node:path";
import type { Subprocess } from "bun";

export interface PtyHandle {
  write: (data: string) => void;
  resize: (cols: number, rows: number) => void;
  close: () => void;
}

export function spawnPtyBridge(options: {
  cwd: string;
  cols?: number;
  rows?: number;
  pythonBin?: string;
  onOutput: (data: string) => void;
  onExit: (code: number) => void;
}): PtyHandle {
  const scriptPath = resolve(dirname(import.meta.path), "../../scripts/pty_bridge.py");
  const cols = options.cols ?? 80;
  const rows = options.rows ?? 24;
  const python = options.pythonBin || "python3";

  const proc: Subprocess<"pipe", "pipe", "pipe"> = Bun.spawn(
    [python, scriptPath, options.cwd, String(cols), String(rows)],
    {
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    }
  );

  let exited = false;

  const pump = async () => {
    const reader = proc.stdout.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let idx: number;
        while ((idx = buffer.indexOf("\n")) !== -1) {
          const line = buffer.slice(0, idx).trim();
          buffer = buffer.slice(idx + 1);
          if (!line) continue;
          try {
            const msg = JSON.parse(line) as { type?: string; data?: string; code?: number };
            if (msg.type === "output" && typeof msg.data === "string") {
              options.onOutput(msg.data);
            } else if (msg.type === "exit" && !exited) {
              exited = true;
              options.onExit(msg.code ?? 0);
            }
          } catch {
            // ignore
          }
        }
      }
    } catch {
      // ignore
    } finally {
      const code = await proc.exited;
      if (!exited) {
        exited = true;
        options.onExit(code);
      }
    }
  };
  void pump();

  return {
    write: (data: string) => {
      if (proc.exitCode !== null) return;
      proc.stdin.write(`${JSON.stringify({ type: "input", data })}\n`);
    },
    resize: (nextCols: number, nextRows: number) => {
      if (proc.exitCode !== null) return;
      proc.stdin.write(`${JSON.stringify({ type: "resize", cols: nextCols, rows: nextRows })}\n`);
    },
    close: () => {
      if (proc.exitCode === null) {
        try {
          proc.kill("SIGTERM");
        } catch {
          // ignore
        }
      }
    },
  };
}
