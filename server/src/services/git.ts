import { existsSync } from "node:fs";
import type { GitFileDiff, WorkspaceDiff } from "../protocol/types";

async function runGit(cwd: string, args: string[]): Promise<{ ok: boolean; stdout: string }> {
  if (!cwd || !existsSync(cwd)) {
    return { ok: false, stdout: "" };
  }
  try {
    const proc = Bun.spawn(["git", ...args], {
      cwd,
      stdout: "pipe",
      stderr: "pipe",
    });
    const stdout = await new Response(proc.stdout).text();
    const exitCode = await proc.exited;
    return { ok: exitCode === 0, stdout };
  } catch {
    return { ok: false, stdout: "" };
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
