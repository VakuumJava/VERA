// Run the Tauri command line for the desktop window: `dev` or `build`.
import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { resolve } from "node:path";

const args = process.argv.slice(2);
const env = { ...process.env };
if (args[0] === "build")
  // Error messages inside the program contain source paths. A program that
  // is given to others should not name the folders of the person who built it.
  env.CARGO_ENCODED_RUSTFLAGS = [
    `--remap-path-prefix=${homedir()}=home`,
    `--remap-path-prefix=${resolve(".")}=vera`,
  ].join("\x1f");

const tauri = spawn("npx", ["tauri", ...args], {
  cwd: "apps/desktop",
  env,
  stdio: "inherit",
  shell: process.platform === "win32",
});
tauri.on("exit", (code) => (process.exitCode = code ?? 1));
