import { invoke } from "@tauri-apps/api/core";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { decryptBox, encryptBox, importE2eKey } from "./crypto";
import type {
  ApprovalDecision,
  ArtifactItem,
  FileBrowserResult,
  HealthResponse,
  HubEvent,
  HubLocalInfo,
  LaunchAgentStatus,
  PairInfoResponse,
  QuickExecResult,
  RelayStatusResponse,
  SessionSummary,
  TunnelStatusResponse,
  WorkspaceDiff,
  WorkspaceOption,
} from "./types";

export async function getHubLocalInfo(): Promise<HubLocalInfo> {
  return invoke<HubLocalInfo>("get_hub_local_info");
}

export async function startLocalHub(customServerDir?: string): Promise<HubLocalInfo> {
  return invoke<HubLocalInfo>("start_local_hub", {
    customServerDir: customServerDir || null,
  });
}

export async function stopLocalHub(): Promise<HubLocalInfo> {
  return invoke<HubLocalInfo>("stop_local_hub");
}

export async function listSystemFonts(): Promise<string[]> {
  return invoke<string[]>("list_system_fonts");
}

export async function getLaunchAgentStatus(): Promise<LaunchAgentStatus> {
  return invoke<LaunchAgentStatus>("get_launch_agent_status");
}

export async function setLaunchAgentEnabled(
  enabled: boolean,
  customServerDir?: string
): Promise<LaunchAgentStatus> {
  return invoke<LaunchAgentStatus>("set_launch_agent_enabled", {
    enabled,
    customServerDir: customServerDir || null,
  });
}

export async function setNotchVisible(visible: boolean): Promise<boolean> {
  return invoke<boolean>("set_notch_visible", { visible });
}

export async function resizeNotchWindow(width: number, height: number): Promise<void> {
  return invoke<void>("resize_notch_window", { width, height });
}

export async function focusMainWindow(): Promise<void> {
  return invoke<void>("focus_main_window");
}

export async function pickWorkspaceDirectory(defaultPath?: string): Promise<string | null> {
  const res = await openDialog({
    directory: true,
    multiple: false,
    defaultPath,
    title: "选择项目目录",
  });
  return typeof res === "string" ? res : null;
}

export class HubApi {
  private e2eCryptoKeyPromise: Promise<CryptoKey> | null = null;

  constructor(
    public baseUrl: string,
    public token: string,
    public e2eKey?: string
  ) {}

  private getE2eKey(): Promise<CryptoKey> | null {
    if (!this.e2eKey) return null;
    if (!this.e2eCryptoKeyPromise) {
      this.e2eCryptoKeyPromise = importE2eKey(this.e2eKey);
    }
    return this.e2eCryptoKeyPromise;
  }

  private async req<T>(path: string, init?: RequestInit): Promise<T> {
    const keyPromise = this.getE2eKey();
    if (keyPromise && path !== "/health" && path !== "/pair-info") {
      const key = await keyPromise;
      const innerPayload = JSON.stringify({
        method: init?.method || "GET",
        path,
        headers: init?.headers || {},
        body: typeof init?.body === "string" ? init.body : undefined,
      });
      const box = await encryptBox(key, innerPayload);
      const res = await fetch(`${this.baseUrl}/api/e2e`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ v: 1, box }),
      });
      if (!res.ok) {
        const msg = await res.text();
        throw new Error(msg || `HTTP ${res.status}`);
      }
      const env = (await res.json()) as { v: number; box: string };
      const innerText = await decryptBox(key, env.box);
      const innerRes = JSON.parse(innerText) as {
        status: number;
        body: string;
      };
      if (innerRes.status < 200 || innerRes.status >= 300) {
        throw new Error(innerRes.body || `HTTP ${innerRes.status}`);
      }
      return JSON.parse(innerRes.body) as T;
    }

    const res = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${this.token}`,
        "Content-Type": "application/json",
        ...(init?.headers || {}),
      },
    });
    if (!res.ok) {
      const msg = await res.text();
      throw new Error(msg || `HTTP ${res.status}`);
    }
    return res.json() as Promise<T>;
  }

  health(): Promise<HealthResponse> {
    return this.req("/health");
  }

  pairInfo(): Promise<PairInfoResponse> {
    return this.req("/pair-info");
  }

  tunnelStatus(): Promise<TunnelStatusResponse> {
    return this.req("/api/tunnel");
  }

  relayStatus(): Promise<RelayStatusResponse> {
    return this.req("/api/relay");
  }

  setRelay(body: { relayUrl?: string; enabled?: boolean }): Promise<RelayStatusResponse> {
    return this.req("/api/relay", {
      method: "POST",
      body: JSON.stringify(body),
    });
  }

  setTunnel(enabled: boolean): Promise<TunnelStatusResponse> {
    return this.req("/api/tunnel", {
      method: "POST",
      body: JSON.stringify({ enabled }),
    });
  }

  sessions(): Promise<{ sessions: SessionSummary[]; pendingApprovals: any[] }> {
    return this.req("/api/sessions");
  }

  workspaces(): Promise<{ workspaces: WorkspaceOption[] }> {
    return this.req("/api/workspaces");
  }

  events(sessionId: string, afterSeq = 0): Promise<{ events: HubEvent[] }> {
    return this.req(`/api/sessions/${encodeURIComponent(sessionId)}/events?afterSeq=${afterSeq}`);
  }

  markRead(sessionId: string, seq?: number): Promise<{ session: SessionSummary }> {
    return this.req(`/api/sessions/${encodeURIComponent(sessionId)}/read`, {
      method: "POST",
      body: JSON.stringify(seq !== undefined ? { seq } : {}),
    });
  }

  createSession(body: {
    agent: string;
    cwd: string;
    prompt?: string;
    model?: string;
    worktree?: boolean;
    baseBranch?: string;
    permissionMode?: string;
  }): Promise<{ session: SessionSummary }> {
    return this.req("/api/sessions", {
      method: "POST",
      body: JSON.stringify(body),
    });
  }

  branches(cwd: string): Promise<{ branches: string[] }> {
    return this.req(`/api/git/branches?cwd=${encodeURIComponent(cwd)}`);
  }

  cleanupWorktree(sessionId: string, deleteBranch = false): Promise<{ session: SessionSummary }> {
    return this.req(`/api/sessions/${encodeURIComponent(sessionId)}/worktree/cleanup`, {
      method: "POST",
      body: JSON.stringify({ deleteBranch }),
    });
  }

  sendMessage(sessionId: string, text: string): Promise<void> {
    return this.req(`/api/sessions/${encodeURIComponent(sessionId)}/messages`, {
      method: "POST",
      body: JSON.stringify({ text }),
    });
  }

  respondApproval(
    sessionId: string,
    approvalId: string,
    decision: ApprovalDecision
  ): Promise<void> {
    return this.req(
      `/api/sessions/${encodeURIComponent(sessionId)}/approvals/${encodeURIComponent(approvalId)}`,
      {
        method: "POST",
        body: JSON.stringify({ decision }),
      }
    );
  }

  cancelSession(sessionId: string): Promise<void> {
    return this.req(`/api/sessions/${encodeURIComponent(sessionId)}/cancel`, {
      method: "POST",
    });
  }

  diff(sessionId: string): Promise<{ diff: WorkspaceDiff }> {
    return this.req(`/api/sessions/${encodeURIComponent(sessionId)}/diff`);
  }

  files(sessionId: string, path = ""): Promise<FileBrowserResult> {
    return this.req(
      `/api/sessions/${encodeURIComponent(sessionId)}/files?path=${encodeURIComponent(path)}`
    );
  }

  exec(sessionId: string, command: string): Promise<QuickExecResult> {
    return this.req(`/api/sessions/${encodeURIComponent(sessionId)}/exec`, {
      method: "POST",
      body: JSON.stringify({ command }),
    });
  }

  artifacts(sessionId: string): Promise<{ artifacts: ArtifactItem[] }> {
    return this.req(`/api/sessions/${encodeURIComponent(sessionId)}/artifacts`);
  }

  getConfig(): Promise<{ hasGeminiApiKey: boolean; hasBarkUrl: boolean }> {
    return this.req("/api/config");
  }

  saveConfig(body: {
    geminiApiKey?: string;
    barkUrl?: string;
  }): Promise<{ ok: boolean; hasGeminiApiKey: boolean }> {
    return this.req("/api/config", {
      method: "POST",
      body: JSON.stringify(body),
    });
  }
}
