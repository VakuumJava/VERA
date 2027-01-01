// Start the analysis service and the interface together, stop them together.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { resolve } from "node:path";

const windows = process.platform === "win32";
const env = {
  ...process.env,
  // Only the service and the Vite proxy know the token of this session.
  VERA_TOKEN: randomBytes(32).toString("hex"),
  PYTHONPATH: resolve("services/analysis"),
};
const programs = [
  ["uv", "run", "python", "-m", "vera"],
  ["npm", "run", "dev:ui"],
].map(([command, ...args]) =>
  // A group of its own lets one signal reach everything the program started.
  spawn(command, args, {
    env,
    stdio: "inherit",
    detached: !windows,
    shell: windows,
  }),
);

let closing = false;
function close() {
  if (closing) return;
  closing = true;
  for (const program of programs) {
    try {
      if (windows) program.kill();
      else process.kill(-program.pid, "SIGTERM");
    } catch {
      program.kill();
    }
  }
}

for (const program of programs)
  program.on("exit", (code) => {
    if (closing) return;
    process.exitCode = code || 0;
    close();
  });
process.on("SIGINT", close);
process.on("SIGTERM", close);
