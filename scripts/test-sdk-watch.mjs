// Run from the repository root: node scripts/test-sdk-watch.mjs
// Simulate the SDK loader importing an entry and removing its run directory on API reload.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { createRequire } from "node:module";
const root = resolve(import.meta.dirname, "..");
const server = join(root, "apps/server");
const dev = createRequire(import.meta.url)("../apps/server/package.json").scripts.dev;
const args = dev.split(" ").slice(1, -1);
const sdkRoot = join(root, "var/sdk-modules");
await mkdir(sdkRoot, { recursive: true });
const dir = await mkdtemp(join(sdkRoot, "run-watch-test-"));
const fixture = await mkdtemp(join(server, "watch-test-"));
const entry = join(dir, "index.mjs");
const script = join(fixture, "server.ts");
const source = join(fixture, "dependency.ts");
let watcher;
try {
  await writeFile(entry, "export default true;");
  await writeFile(source, "export default 1;");
  await writeFile(
    script,
    [
      'import value from "./dependency.ts";',
      `if(value === 1) await import(${JSON.stringify(pathToFileURL(entry).href)}).catch(()=>{});`,
      'console.log("BOOT:"+value);',
      "setTimeout(()=>process.exit(0), 9000);",
    ].join("\n"),
  );
  watcher = spawn(
    process.execPath,
    [join(root, "node_modules/tsx/dist/cli.mjs"), ...args, script],
    { cwd: server, stdio: ["ignore", "pipe", "inherit"], windowsHide: true },
  );
  let output = "";
  watcher.stdout.on("data", (chunk) => {
    output += chunk;
  });
  async function boot(n) {
    for (let i = 0; i < 100 && !output.includes(`BOOT:${n}`); i++) await delay(50);
    assert.ok(output.includes(`BOOT:${n}`), `missing boot ${n}: ${output}`);
  }
  await boot(1);
  await delay(450);
  await rm(dir, { recursive: true });
  await delay(1100);
  assert.equal(output.match(/BOOT:1/g)?.length, 1, `SDK cleanup restarted API: ${output}`);
  await writeFile(source, "export default 2;");
  await boot(2);
  console.log("PASS: SDK cleanup ignored; application dependency changes still restart API");
} finally {
  if (watcher?.pid && watcher.exitCode === null && !watcher.signalCode) {
    const stopped = once(watcher, "exit");
    watcher.kill("SIGTERM");
    await stopped;
  }
  await rm(fixture, { recursive: true, force: true });
  await rm(dir, { recursive: true, force: true });
}
