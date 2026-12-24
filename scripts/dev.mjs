import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
process.chdir(root);
if (fs.existsSync(".env")) process.loadEnvFile(".env");
const children = [];
const scripts = [
  [
    "API",
    path.join(root, "node_modules/tsx/dist/cli.mjs"),
    // SDK reloads remove imported run directories. Watching them interrupts first activation.
    ["watch", "--exclude", "../../var/sdk-modules/**", "src/index.ts"],
    path.join(root, "apps/server"),
  ],
  [
    "WEB",
    path.join(root, "node_modules/vite/bin/vite.js"),
    ["--host", "127.0.0.1"],
    path.join(root, "apps/web"),
  ],
];
let closing = false;
function close(code = 0) {
  if (closing) return;
  closing = true;
  for (const child of children) child.kill("SIGTERM");
  setTimeout(() => process.exit(code), 400).unref();
}
for (const [label, script, args, cwd] of scripts) {
  const child = spawn(process.execPath, [script, ...args], {
    cwd,
    env: process.env,
    stdio: "inherit",
    windowsHide: true,
  });
  children.push(child);
  child.once("error", (error) => {
    console.error(`${label}: ${error.message}`);
    close(1);
  });
  child.once("exit", (code) => {
    if (!closing) close(code ?? 1);
  });
}
process.on("SIGINT", () => close());
process.on("SIGTERM", () => close());
