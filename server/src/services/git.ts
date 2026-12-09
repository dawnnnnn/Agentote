import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import type { GitFileDiff, WorkspaceDiff } from "../protocol/types";

async function runGit(
  cwd: string,
  args: string[]
): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  if (!cwd || !existsSync(cwd)) {
    return { ok: false, stdout: "", stderr: "Directory does not exist" };
  }
  try {
    const proc = Bun.spawn(["git", ...args], {
      cwd,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    return { ok: exitCode === 0, stdout, stderr };
  } catch (err) {
    return { ok: false, stdout: "", stderr: String(err) };
  }
}

export async function getGitRepoRoot(cwd: string): Promise<string | undefined> {
  const res = await runGit(cwd, ["rev-parse", "--show-toplevel"]);
  const root = res.stdout.trim();
  return res.ok && root ? root : undefined;
}

export async function listGitBranches(cwd: string): Promise<string[]> {
  const res = await runGit(cwd, ["branch", "--format=%(refname:short)"]);
  if (!res.ok) return [];
  return res.stdout
    .split("\n")
    .map((b) => b.trim())
    .filter(Boolean);
}

export interface WorktreeInfo {
  path: string;
  branch?: string;
  head?: string;
}

export async function listWorktrees(cwd: string): Promise<WorktreeInfo[]> {
  const res = await runGit(cwd, ["worktree", "list", "--porcelain"]);
  if (!res.ok) return [];
  const items: WorktreeInfo[] = [];
  let current: WorktreeInfo | null = null;
  for (const rawLine of res.stdout.split("\n")) {
    const line = rawLine.trim();
    if (!line) {
      if (current) {
        items.push(current);
        current = null;
      }
      continue;
    }
    if (line.startsWith("worktree ")) {
      current = { path: line.slice("worktree ".length).trim() };
    } else if (current && line.startsWith("HEAD ")) {
      current.head = line.slice("HEAD ".length).trim();
    } else if (current && line.startsWith("branch ")) {
      current.branch = line.slice("branch ".length).trim().replace(/^refs\/heads\//, "");
    }
  }
  if (current) items.push(current);
  return items;
}

function sanitizeSlug(raw?: string): string {
  const cleaned = (raw || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 28);
  return cleaned || "task";
}

export async function createWorktree(
  cwd: string,
  slugHint?: string,
  baseBranch?: string
): Promise<{ repoRoot: string; worktreePath: string; branch: string }> {
  const repoRoot = await getGitRepoRoot(cwd);
  if (!repoRoot) {
    throw new Error(`Not a git repository: ${cwd}`);
  }
  const shortId = Math.random().toString(36).slice(2, 7);
  const slug = sanitizeSlug(slugHint);
  const branch = `agentote/${slug}-${shortId}`;
  const worktreesDir = join(homedir(), ".agentote", "worktrees");
  mkdirSync(worktreesDir, { recursive: true });
  const repoName = sanitizeSlug(basename(repoRoot));
  const worktreePath = join(worktreesDir, `${repoName}-${slug}-${shortId}`);

  const args = ["worktree", "add", "-b", branch, worktreePath];
  if (baseBranch?.trim()) {
    args.push(baseBranch.trim());
  }
  const res = await runGit(repoRoot, args);
  if (!res.ok) {
    throw new Error(res.stderr.trim() || `git worktree add failed in ${repoRoot}`);
  }
  return { repoRoot, worktreePath, branch };
}

export async function removeWorktree(
  repoRoot: string,
  worktreePath: string,
  branch?: string,
  deleteBranch = false
): Promise<void> {
  if (existsSync(worktreePath)) {
    const res = await runGit(repoRoot, ["worktree", "remove", "--force", worktreePath]);
    if (!res.ok) {
      throw new Error(res.stderr.trim() || `git worktree remove failed for ${worktreePath}`);
    }
  }
  await runGit(repoRoot, ["worktree", "prune"]);
  if (deleteBranch && branch) {
    await runGit(repoRoot, ["branch", "-D", branch]);
  }
}

export async function getGitBranch(cwd: string): Promise<string | undefined> {
  const res = await runGit(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const branch = res.stdout.trim();
  return res.ok && branch ? branch : undefined;
}

export async function getWorkspaceDiff(cwd: string): Promise<WorkspaceDiff> {
  const branch = (await getGitBranch(cwd)) ?? "detached";
  const statusRes = await runGit(cwd, ["status", "--porcelain=v1"]);
  if (!statusRes.ok) {
    return { cwd, branch, files: [] };
  }

  const lines = statusRes.stdout
    .split("\n")
    .map((l) => l.trimEnd())
    .filter(Boolean);

  const files: GitFileDiff[] = [];

  for (const line of lines.slice(0, 50)) {
    const code = line.slice(0, 2);
    const rawPath = line.slice(3).trim();
    const filePath = rawPath.includes(" -> ")
      ? rawPath.split(" -> ").pop()!
      : rawPath;

    let status: GitFileDiff["status"] = "modified";
    if (code === "??") status = "untracked";
    else if (code.includes("A")) status = "added";
    else if (code.includes("D")) status = "deleted";
    else if (code.includes("R")) status = "renamed";

    let patch = "";
    if (status === "untracked") {
      try {
        const content = await Bun.file(`${cwd}/${filePath}`).text();
        patch = content
          .split("\n")
          .slice(0, 200)
          .map((l) => `+${l}`)
          .join("\n");
      } catch {
        patch = "+[binary or unreadable file]";
      }
    } else {
      const diffRes = await runGit(cwd, ["diff", "HEAD", "--", filePath]);
      patch = diffRes.stdout.slice(0, 24000);
    }

    let additions = 0;
    let deletions = 0;
    for (const pLine of patch.split("\n")) {
      if (pLine.startsWith("+") && !pLine.startsWith("+++")) additions++;
      else if (pLine.startsWith("-") && !pLine.startsWith("---")) deletions++;
    }

    files.push({
      path: filePath,
      status,
      additions,
      deletions,
      patch,
    });
  }

  return { cwd, branch, files };
}
