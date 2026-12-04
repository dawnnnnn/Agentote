import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";

const cargoBin = join(homedir(), ".cargo", "bin");
const env = {
  ...process.env,
  PATH: `${cargoBin}${delimiter}${process.env.PATH || ""}`,
};

const args = process.argv.slice(2);
const tauriBin = join(
  process.cwd(),
  "node_modules",
  ".bin",
  process.platform === "win32" ? "tauri.cmd" : "tauri"
);

const res = spawnSync(tauriBin, args, {
  stdio: "inherit",
  env,
  shell: process.platform === "win32",
});

process.exit(res.status ?? 1);
