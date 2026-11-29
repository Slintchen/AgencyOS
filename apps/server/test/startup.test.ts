import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createServer, type AddressInfo } from "node:net";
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
// Runs the real entry point. It takes its database from MONGODB_URI, which stays as the tests
// were given it (rewriting its path would change the authentication database, and a URI with
// several hosts is no URL). The database the entry asks for without a name is the test's own.
const entry = `
const { MongoClient } = await import("mongodb");
const db = MongoClient.prototype.db;
MongoClient.prototype.db = function (name, options) {
  return db.call(this, name ?? process.env.START_DB, options);
};
await import("./src/index.ts");
`;

/** Runs node in the server folder until it exits, or kills it after `timeoutMs`. */
function run(args: string[], env: Record<string, string>, timeoutMs = 60_000) {
  return new Promise<{ exited: boolean; code: number | null; stdout: string; stderr: string }>(
    (resolve) => {
      const proc = spawn(process.execPath, args, {
        cwd: serverDir,
        env: { ...process.env, ...env },
      });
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
const build = (dbName: string) =>
  run(["--import", "tsx", "--input-type=module", "--eval", child], {
    START_URI: mongoUri,
    START_DB: dbName,
  });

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

test("服务入口：端口已被占用时关闭已构建的服务，进程以失败退出", async (t) => {
  const client = new MongoClient(mongoUri);
  const dbName = "triangle_startup_" + randomUUID().replaceAll("-", "");
  // Another server holds the port, so the entry point builds the app and then fails to listen.
  const holder = createServer();
  await new Promise<void>((resolve) => holder.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    await new Promise((resolve) => holder.close(resolve));
    try {
      await client.db(dbName).dropDatabase();
    } finally {
      await client.close();
    }
  });
  // Set explicitly: a .env next to the repository never overrides what the environment has.
  const result = await run(["--import", "tsx", "--input-type=module", "--eval", entry], {
    MONGODB_URI: mongoUri,
    START_DB: dbName,
    HOST: "127.0.0.1",
    PORT: String((holder.address() as AddressInfo).port),
  });
  // The server was built (in the test's database) before listening failed.
  const built = await client.db(dbName).listCollections({ name: "users" }).toArray();
  assert.equal(built.length, 1, "the entry point did not build in the test database");
  assert.ok(result.exited, "the server is still running after listening failed:\n" + result.stderr);
  assert.equal(result.code, 1, result.stderr);
  assert.match(result.stderr, /EADDRINUSE/);
});
