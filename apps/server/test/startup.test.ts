import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { MongoClient } from "mongodb";

const mongoUri = process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017";
const serverDir = fileURLToPath(new URL("..", import.meta.url));

// Builds a server in a child process and reports how the build ended, and how many Socket.IO
// servers it closed. The child does nothing else, so it exits on its own only if the failed
// build left nothing open (a database client keeps a process running).
const child = `
const { Server } = await import("socket.io");
let ioClosed = 0;
const close = Server.prototype.close;
Server.prototype.close = function (...args) {
  ioClosed++;
  return close.apply(this, args);
};
const { buildApp } = await import("./src/app.ts");
try {
  await buildApp({ mongoUri: process.env.START_URI, dbName: process.env.START_DB, logger: false });
  console.log(JSON.stringify({ started: true }));
} catch (error) {
  console.log(JSON.stringify({ failed: error.codeName ?? error.message, ioClosed }));
}
`;

function build(dbName: string, timeoutMs = 60_000) {
  return new Promise<{ exited: boolean; code: number | null; stdout: string; stderr: string }>(
    (resolve) => {
      const proc = spawn(
        process.execPath,
        ["--import", "tsx", "--input-type=module", "--eval", child],
        { cwd: serverDir, env: { ...process.env, START_URI: mongoUri, START_DB: dbName } },
      );
      let stdout = "",
        stderr = "";
      proc.stdout.on("data", (chunk) => (stdout += chunk));
      proc.stderr.on("data", (chunk) => (stderr += chunk));
      const timer = setTimeout(() => {
        proc.kill();
        resolve({ exited: false, code: null, stdout, stderr });
      }, timeoutMs);
      proc.on("exit", (code) => {
        clearTimeout(timer);
        resolve({ exited: true, code, stdout, stderr });
      });
    },
  );
}

test("启动在连上数据库之后失败时，关闭连接与 Socket.IO，进程可以退出", async (t) => {
  const client = new MongoClient(mongoUri);
  t.after(() => client.close());
  // An index already present under the name the start uses, with other options, makes the
  // start's createIndex fail: once before the Socket.IO server exists, once after it.
  const cases = [
    {
      name: "users index, before Socket.IO",
      collection: "users",
      index: { email: 1 },
      options: {},
      ioClosed: 0,
    },
    {
      name: "dice index, after Socket.IO and the platform routes",
      collection: "diceRolls",
      index: { tableId: 1, createdAt: 1 },
      options: { unique: true },
      ioClosed: 1,
    },
  ];
  for (const c of cases)
    await t.test(c.name, async (subtest) => {
      const dbName = "triangle_startup_" + randomUUID().replaceAll("-", "");
      const db = client.db(dbName);
      subtest.after(() => db.dropDatabase());
      await db.collection(c.collection).createIndex(c.index, c.options);
      const result = await build(dbName);
      assert.ok(
        result.exited,
        "the child is still running after its start failed:\n" + result.stderr,
      );
      assert.equal(result.code, 0, result.stderr);
      const report = JSON.parse(result.stdout.trim().split("\n").at(-1)!);
      assert.match(report.failed, /^Index(?:Options|KeySpecs)Conflict$/);
      assert.equal(report.ioClosed, c.ioClosed);
    });
});
