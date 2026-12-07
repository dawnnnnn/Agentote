import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";

export interface HubConfig {
  host: string;
  port: number;
  token: string;
  dataDir: string;
  dbPath: string;
  claudeBin: string;
  claudeProjectsDir: string;
  codexBin: string;
  codexSessionsDir: string;
  agyBin: string;
  agyPythonBin: string;
  antigravityBrainDir: string;
  antigravityLsAddress?: string;
  antigravityCsrfToken?: string;
  geminiApiKey?: string;
  barkUrl?: string;
  tunnelMode?: "cloudflared";
  workspaceRoots: string[];
}

interface PersistedConfig {
  token: string;
  barkUrl?: string;
  geminiApiKey?: string;
  workspaceRoots?: string[];
}

export function loadConfig(): HubConfig {
  const home = homedir();
  const dataDir = process.env.AGENTOTE_DATA_DIR || join(home, ".agentote");
  mkdirSync(dataDir, { recursive: true });

  const configPath = join(dataDir, "config.json");
  let persisted: PersistedConfig;

  if (existsSync(configPath)) {
    persisted = JSON.parse(readFileSync(configPath, "utf8")) as PersistedConfig;
  } else {
    persisted = {
      token: randomBytes(24).toString("hex"),
      workspaceRoots: [
        join(home, "Mist", "labs"),
        join(home, "Projects"),
        join(home, "source"),
      ].filter((dir) => existsSync(dir)),
    };
    writeFileSync(configPath, JSON.stringify(persisted, null, 2), {
      mode: 0o600,
    });
  }

  const defaultClaude = existsSync(join(home, ".local", "bin", "claude"))
    ? join(home, ".local", "bin", "claude")
    : "claude";
  const defaultAgy = existsSync(join(home, ".local", "bin", "agy"))
    ? join(home, ".local", "bin", "agy")
    : "agy";
  const venvPython = join(home, ".agentote", "venv", "bin", "python");
  const defaultAgyPython = existsSync(venvPython) ? venvPython : "python3";

  const hasTunnelFlag =
    process.argv.includes("--tunnel") ||
    process.argv.includes("--tunnel=cloudflared") ||
    process.env.AGENTOTE_TUNNEL === "cloudflared";

  return {
    host: process.env.AGENTOTE_HOST || "0.0.0.0",
    port: Number(process.env.AGENTOTE_PORT || 8787),
    token: process.env.AGENTOTE_TOKEN || persisted.token,
    dataDir,
    dbPath: process.env.AGENTOTE_DB_PATH || join(dataDir, "hub.sqlite"),
    claudeBin: process.env.CLAUDE_BIN || defaultClaude,
    claudeProjectsDir:
      process.env.CLAUDE_PROJECTS_DIR || join(home, ".claude", "projects"),
    codexBin: process.env.CODEX_BIN || "codex",
    codexSessionsDir:
      process.env.CODEX_SESSIONS_DIR || join(home, ".codex", "sessions"),
    agyBin: process.env.AGY_BIN || defaultAgy,
    agyPythonBin: process.env.AGY_PYTHON_BIN || defaultAgyPython,
    antigravityBrainDir:
      process.env.ANTIGRAVITY_BRAIN_DIR ||
      join(home, ".gemini", "antigravity", "brain"),
    antigravityLsAddress: process.env.ANTIGRAVITY_LS_ADDRESS,
    antigravityCsrfToken: process.env.ANTIGRAVITY_CSRF_TOKEN,
    geminiApiKey: process.env.GEMINI_API_KEY || persisted.geminiApiKey,
    barkUrl: process.env.AGENTOTE_BARK_URL || persisted.barkUrl,
    tunnelMode: hasTunnelFlag ? "cloudflared" : undefined,
    workspaceRoots: (persisted.workspaceRoots || []).filter(
      (dir) => dir !== home && existsSync(dir)
    ),
  };
}

export function savePersistedConfigPatch(patch: {
  geminiApiKey?: string;
  barkUrl?: string;
}): void {
  const home = homedir();
  const dataDir = process.env.AGENTOTE_DATA_DIR || join(home, ".agentote");
  mkdirSync(dataDir, { recursive: true });
  const configPath = join(dataDir, "config.json");
  const existing = existsSync(configPath)
    ? (JSON.parse(readFileSync(configPath, "utf8")) as PersistedConfig)
    : { token: randomBytes(24).toString("hex") };

  const updated: PersistedConfig = {
    ...existing,
    ...(patch.geminiApiKey !== undefined ? { geminiApiKey: patch.geminiApiKey || undefined } : {}),
    ...(patch.barkUrl !== undefined ? { barkUrl: patch.barkUrl || undefined } : {}),
  };
  writeFileSync(configPath, JSON.stringify(updated, null, 2), { mode: 0o600 });
}
