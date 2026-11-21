import { spawn } from "node:child_process";
const child = spawn(process.platform === "win32" ? "npm.cmd" : "npm", ["test"], {
  stdio: "inherit",
  shell: process.platform === "win32",
  env: { ...process.env, AGENCY_VALIDATE_CONTRACT: "1" },
});
child.on("error", (e) => {
  console.error(e.message);
  process.exitCode = 1;
});
child.on("exit", (code) => {
  process.exitCode = code ?? 1;
});
