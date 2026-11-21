import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { spawn } from "node:child_process";
const local = resolve(".tools/dotnet", process.platform === "win32" ? "dotnet.exe" : "dotnet");
const child = spawn(process.execPath, ["scripts/verify-independent-client.mjs", "--csharp"], {
  stdio: "inherit",
  env: { ...process.env, ...(existsSync(local) ? { DOTNET_EXE: local } : {}) },
});
child.on("error", (error) => {
  console.error(error.message);
  process.exitCode = 1;
});
child.on("exit", (code) => {
  process.exitCode = code ?? 1;
});
