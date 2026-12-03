import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { resolve, relative, sep } from "node:path";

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

const IGNORED_NAMES = new Set([".git", "node_modules", ".build", ".DS_Store"]);

function resolveJailedPath(rootCwd: string, relPath: string): string {
  const normalizedRoot = resolve(rootCwd);
  const candidate = resolve(normalizedRoot, relPath || ".");
  const rel = relative(normalizedRoot, candidate);
  if (rel.startsWith("..") || rel.includes(`..${sep}`)) {
    throw new Error("Path escapes workspace root");
  }
  return candidate;
}

export function browseWorkspace(rootCwd: string, relPath = ""): FileBrowserResult {
  const target = resolveJailedPath(rootCwd, relPath);
  if (!existsSync(target)) {
    throw new Error(`Path not found: ${relPath || "."}`);
  }

  const st = statSync(target);
  const currentRel = relative(resolve(rootCwd), target) || "";

  if (st.isDirectory()) {
    const rawEntries = readdirSync(target, { withFileTypes: true });
    const entries: FileEntry[] = [];

    for (const item of rawEntries) {
      if (IGNORED_NAMES.has(item.name)) continue;
      const full = resolve(target, item.name);
      let sizeBytes = 0;
      try {
        sizeBytes = statSync(full).size;
      } catch {
        continue;
      }
      entries.push({
        name: item.name,
        path: relative(resolve(rootCwd), full),
        isDirectory: item.isDirectory(),
        sizeBytes,
      });
    }

    entries.sort((a, b) => {
      if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

    return {
      cwd: rootCwd,
      currentPath: currentRel,
      entries: entries.slice(0, 200),
    };
  }

  const maxBytes = 128 * 1024;
  const buf = readFileSync(target);
  const slice = buf.subarray(0, maxBytes);
  const isBinary = slice.includes(0);

  return {
    cwd: rootCwd,
    currentPath: currentRel,
    isBinary,
    truncated: buf.length > maxBytes,
    fileContent: isBinary ? undefined : slice.toString("utf8"),
  };
}

export async function runQuickCommand(
  cwd: string,
  command: string,
  timeoutMs = 15_000
): Promise<QuickExecResult> {
  const started = Date.now();
  const proc = Bun.spawn(["/bin/zsh", "-lc", command], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
    env: {
      ...process.env,
      FORCE_COLOR: "0",
    },
  });

  const timeout = setTimeout(() => {
    try {
      proc.kill("SIGKILL");
    } catch {
      // ignore
    }
  }, timeoutMs);

  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  clearTimeout(timeout);

  return {
    command,
    exitCode,
    stdout: stdout.slice(0, 32_000),
    stderr: stderr.slice(0, 16_000),
    durationMs: Date.now() - started,
  };
}
