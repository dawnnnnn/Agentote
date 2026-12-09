import { randomBytes } from "node:crypto";
import { createWorktree, listGitBranches, listWorktrees, removeWorktree } from "../src/services/git";
import { decodeE2eKey, decryptBox, encryptBox } from "../src/services/crypto";
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { HubConfig } from "../src/config";
import { AgentHub } from "../src/hub";
import { createServer } from "../src/index";
import type { AgentAdapter } from "../src/adapters/base";
import type { ApprovalDecision, ApprovalRequest, SessionSummary } from "../src/protocol/types";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "agentote-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    rmSync(d, { recursive: true, force: true });
  }
});

describe("AgentHub REST, WebSocket replay, approval, and Antigravity sync", () => {
  test("syncs Antigravity transcript + artifacts, enforces auth, and replays WS events", async () => {
    const root = makeTempDir();
    const brainDir = join(root, "brain");
    const convDir = join(brainDir, "conv-abc-123");
    const logsDir = join(convDir, ".system_generated", "logs");
    mkdirSync(logsDir, { recursive: true });

    writeFileSync(
      join(logsDir, "transcript.jsonl"),
      [
        JSON.stringify({
          step_index: 0,
          source: "USER_EXPLICIT",
          type: "USER_INPUT",
          created_at: "2026-12-03T10:00:00Z",
          content: "<USER_REQUEST>\n实现远程 Agent Hub\n</USER_REQUEST>",
        }),
        JSON.stringify({
          step_index: 1,
          source: "MODEL",
          type: "PLANNER_RESPONSE",
          created_at: "2026-12-03T10:00:05Z",
          model: "gemini-4-neon-medium",
          content: "已完成服务端与客户端骨架。",
        }),
      ].join("\n") + "\n"
    );
    writeFileSync(join(convDir, "plan.md"), "# Plan\n- Step 1\n- Step 2\n");

    const e2eKey = randomBytes(32).toString("base64url");
    const config: HubConfig = {
      host: "127.0.0.1",
      port: 0,
      token: "test-secret-token",
      hubId: "test-hub-id",
      hubSecret: "test-hub-secret",
      e2eKey,
      dataDir: root,
      dbPath: join(root, "hub.sqlite"),
      claudeBin: "/nonexistent/claude",
      claudeProjectsDir: join(root, "claude-projects"),
      codexBin: "/nonexistent/codex",
      codexSessionsDir: join(root, "codex-sessions"),
      agyBin: "/nonexistent/agy",
      agyPythonBin: "/nonexistent/python",
      antigravityBrainDir: brainDir,
      workspaceRoots: [root],
    };

    const hub = new AgentHub(config);
    await hub.start();

    // Register a mock interactive Claude adapter for approval + streaming verification
    let approvedDecision: ApprovalDecision | null = null;
    const mockClaude: AgentAdapter = {
      kind: "claude",
      async health() {
        return { kind: "claude", available: true, mode: "mock" };
      },
      async createSession(input) {
        const now = new Date().toISOString();
        const s = hub.store.upsertSession({
          id: "claude_test_1",
          externalId: "ext_1",
          agent: "claude",
          title: input.title || "Mock Claude",
          cwd: input.cwd,
          status: "waiting_approval",
          readOnly: false,
          changedFilesCount: 0,
          createdAt: now,
          updatedAt: now,
        });
        hub.store.appendEvent(s.id, "message.user", { text: input.prompt || "hi" });
        const approval: ApprovalRequest = {
          id: "apr_1",
          sessionId: s.id,
          toolName: "Bash",
          title: "Run shell command",
          summary: "git status",
          input: { command: "git status" },
          status: "pending",
          createdAt: now,
        };
        hub.store.createApproval(approval);
        hub.store.appendEvent(s.id, "approval.request", { approval });
        return hub.store.getSession(s.id)!;
      },
      async sendMessage() {},
      async respondApproval(session: SessionSummary, approval: ApprovalRequest, decision: ApprovalDecision) {
        approvedDecision = decision;
        hub.store.resolveApproval(approval.id, decision === "deny" ? "denied" : "allowed");
        hub.store.updateSessionFields(session.id, { status: "running" });
        hub.store.appendEvent(session.id, "approval.resolved", {
          approvalId: approval.id,
          decision,
        });
      },
      async cancel() {},
    };
    hub.registerAdapter(mockClaude);

    const server = createServer(config, hub);
    const baseUrl = `http://127.0.0.1:${server.port}`;

    try {
      // 1. Unauthorized request rejected
      const unauth = await fetch(`${baseUrl}/api/sessions`);
      expect(unauth.status).toBe(401);

      // 2. Authorized request sees synced Antigravity session
      const listRes = await fetch(`${baseUrl}/api/sessions`, {
        headers: { Authorization: `Bearer ${config.token}` },
      });
      expect(listRes.status).toBe(200);
      const listJson = (await listRes.json()) as { sessions: SessionSummary[] };
      const agy = listJson.sessions.find((s) => s.id === "agy_conv-abc-123");
      expect(agy).toBeDefined();
      expect(agy?.title).toBe("实现远程 Agent Hub");

      // 3. Antigravity artifacts endpoint works
      const artRes = await fetch(`${baseUrl}/api/sessions/agy_conv-abc-123/artifacts`, {
        headers: { Authorization: `Bearer ${config.token}` },
      });
      const artJson = (await artRes.json()) as { artifacts: Array<{ name: string; content: string }> };
      expect(artJson.artifacts).toHaveLength(1);
      expect(artJson.artifacts[0].name).toBe("plan.md");

      // 4. Create Claude session -> pending approval -> approve via REST
      const createRes = await fetch(`${baseUrl}/api/sessions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ agent: "claude", cwd: root, prompt: "Check git" }),
      });
      expect(createRes.status).toBe(201);

      const approveRes = await fetch(
        `${baseUrl}/api/sessions/claude_test_1/approvals/apr_1`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${config.token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ decision: "allow" }),
        }
      );
      expect(approveRes.status).toBe(200);
      expect(approvedDecision).toBe("allow");

      // 5. WebSocket subscribe replays events afterSeq=0
      const received: Array<{ type: string; event?: { type: string; seq: number } }> = [];
      await new Promise<void>((resolve, reject) => {
        const ws = new WebSocket(`ws://127.0.0.1:${server.port}/ws?token=${config.token}`);
        const timer = setTimeout(() => {
          ws.close();
          reject(new Error("WS replay timeout"));
        }, 3000);

        ws.onmessage = (e) => {
          const frame = JSON.parse(String(e.data)) as {
            type: string;
            event?: { type: string; seq: number };
          };
          received.push(frame);
          if (frame.type === "hello") {
            ws.send(
              JSON.stringify({
                type: "subscribe",
                sessionId: "claude_test_1",
                afterSeq: 0,
              })
            );
          }
          const eventTypes = received
            .filter((f) => f.type === "event")
            .map((f) => f.event?.type);
          if (eventTypes.includes("approval.resolved")) {
            clearTimeout(timer);
            ws.close();
            resolve();
          }
        };
        ws.onerror = (err) => {
          clearTimeout(timer);
          reject(err);
        };
      });

      const replayedTypes = received
        .filter((f) => f.type === "event")
        .map((f) => f.event?.type);
      expect(replayedTypes).toEqual([
        "message.user",
        "approval.request",
        "approval.resolved",
      ]);

      // 6. Workspace file browser + path traversal guard + quick exec
      writeFileSync(join(root, "hello.txt"), "agentote-ok");
      const filesRes = await fetch(`${baseUrl}/api/sessions/claude_test_1/files`, {
        headers: { Authorization: `Bearer ${config.token}` },
      });
      expect(filesRes.status).toBe(200);
      const filesJson = (await filesRes.json()) as { entries: Array<{ name: string }> };
      expect(filesJson.entries.some((e) => e.name === "hello.txt")).toBe(true);

      const readRes = await fetch(`${baseUrl}/api/sessions/claude_test_1/files?path=hello.txt`, {
        headers: { Authorization: `Bearer ${config.token}` },
      });
      const readJson = (await readRes.json()) as { fileContent: string };
      expect(readJson.fileContent).toBe("agentote-ok");

      const escapeRes = await fetch(`${baseUrl}/api/sessions/claude_test_1/files?path=../../etc/passwd`, {
        headers: { Authorization: `Bearer ${config.token}` },
      });
      expect(escapeRes.status).toBe(500);

      const execRes = await fetch(`${baseUrl}/api/sessions/claude_test_1/exec`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ command: "echo hi-from-mac-mini" }),
      });
      expect(execRes.status).toBe(200);
      const execJson = (await execRes.json()) as { exitCode: number; stdout: string };
      expect(execJson.exitCode).toBe(0);
      expect(execJson.stdout.trim()).toBe("hi-from-mac-mini");

      // 7. Read cursor sync (lastEventSeq / lastReadSeq) and WS sync
      const markRes = await fetch(`${baseUrl}/api/sessions/claude_test_1/read`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ seq: 2 }),
      });
      expect(markRes.status).toBe(200);
      const markJson = (await markRes.json()) as { session: SessionSummary };
      expect(markJson.session.lastReadSeq).toBe(2);
      expect((markJson.session.lastEventSeq ?? 0) >= 3).toBe(true);

      const syncEvents: number[] = [];
      await new Promise<void>((resolve, reject) => {
        const ws = new WebSocket(`ws://127.0.0.1:${server.port}/ws?token=${config.token}`);
        const timer = setTimeout(() => {
          ws.close();
          reject(new Error("WS sync timeout"));
        }, 3000);
        ws.onmessage = (e) => {
          const frame = JSON.parse(String(e.data)) as {
            type: string;
            event?: { seq: number };
          };
          if (frame.type === "hello") {
            ws.send(
              JSON.stringify({
                type: "sync",
                cursors: { claude_test_1: 2 },
              })
            );
          } else if (frame.type === "event" && frame.event) {
            syncEvents.push(frame.event.seq);
            clearTimeout(timer);
            ws.close();
            resolve();
          }
        };
        ws.onerror = (err) => {
          clearTimeout(timer);
          reject(err);
        };
      });
      expect(syncEvents.every((s) => s > 2)).toBe(true);

      // 8. End-to-end encryption (/api/e2e + WS e2e envelope)
      const keyBuf = decodeE2eKey(e2eKey);
      const reqBox = encryptBox(
        keyBuf,
        JSON.stringify({ method: "GET", path: "/api/sessions" })
      );
      const e2eRes = await fetch(`${baseUrl}/api/e2e`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ v: 1, box: reqBox }),
      });
      expect(e2eRes.status).toBe(200);
      const e2eJson = (await e2eRes.json()) as { v: number; box: string };
      const innerRes = JSON.parse(decryptBox(keyBuf, e2eJson.box)) as {
        status: number;
        body: string;
      };
      expect(innerRes.status).toBe(200);
      const innerSessions = JSON.parse(innerRes.body) as { sessions: SessionSummary[] };
      expect(innerSessions.sessions.some((s) => s.id === "claude_test_1")).toBe(true);

      const wsDecryptedSeqs: number[] = [];
      await new Promise<void>((resolve, reject) => {
        const ws = new WebSocket(`ws://127.0.0.1:${server.port}/ws?token=${config.token}&e2e=1`);
        const timer = setTimeout(() => {
          ws.close();
          reject(new Error("WS e2e timeout"));
        }, 3000);
        ws.onmessage = (e) => {
          const frame = JSON.parse(String(e.data)) as { type: string; box?: string };
          if (frame.type === "hello") {
            const subBox = encryptBox(
              keyBuf,
              JSON.stringify({ type: "subscribe", sessionId: "claude_test_1", afterSeq: 0 })
            );
            ws.send(JSON.stringify({ type: "e2e", v: 1, box: subBox }));
          } else if (frame.type === "e2e" && frame.box) {
            const inner = JSON.parse(decryptBox(keyBuf, frame.box)) as {
              type: string;
              event?: { seq: number };
            };
            if (inner.type === "event" && inner.event) {
              wsDecryptedSeqs.push(inner.event.seq);
              clearTimeout(timer);
              ws.close();
              resolve();
            }
          }
        };
        ws.onerror = (err) => {
          clearTimeout(timer);
          reject(err);
        };
      });
      expect(wsDecryptedSeqs.length).toBeGreaterThan(0);
    } finally {
      server.stop(true);
      await hub.stop();
    }
  });

  test("creates, lists, and cleans up isolated git worktree", async () => {
    const repoDir = makeTempDir();
    const run = (args: string[]) =>
      Bun.spawnSync(["git", ...args], { cwd: repoDir, stdout: "pipe", stderr: "pipe" });

    expect(run(["init"]).exitCode).toBe(0);
    expect(run(["config", "user.email", "test@agentote.local"]).exitCode).toBe(0);
    expect(run(["config", "user.name", "Agentote Test"]).exitCode).toBe(0);
    writeFileSync(join(repoDir, "README.md"), "# test\n");
    expect(run(["add", "."]).exitCode).toBe(0);
    expect(run(["commit", "-m", "init"]).exitCode).toBe(0);

    const wt = await createWorktree(repoDir, "fix auth bug");
    expect(wt.branch.startsWith("agentote/fix-auth-bug-")).toBe(true);
    const list = await listWorktrees(repoDir);
    expect(list.some((w) => w.branch === wt.branch)).toBe(true);

    const branchesBefore = await listGitBranches(repoDir);
    expect(branchesBefore).toContain(wt.branch);

    await removeWorktree(wt.repoRoot, wt.worktreePath, wt.branch, true);
    const branchesAfter = await listGitBranches(repoDir);
    expect(branchesAfter).not.toContain(wt.branch);
  });
});
