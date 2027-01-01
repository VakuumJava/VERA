// Build the analysis service first, then the window that carries it.
import { spawnSync } from "node:child_process";

const steps = [
  ["uv", "run", "python", "scripts/build_backend.py"],
  ["node", "scripts/desktop.mjs", "build", ...process.argv.slice(2)],
];
for (const [command, ...args] of steps) {
  const { status } = spawnSync(command, args, {
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  if (status !== 0) process.exit(status ?? 1);
}
