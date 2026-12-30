// Run from repo root after building Web: node --import tsx scripts/verify-card-perf.mjs
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { connect, createServer } from "node:net";
import { isAbsolute, resolve } from "node:path";
import { preview } from "vite";
import { buildApp } from "../apps/server/src/app.ts";
import { install } from "./dnd-fixture.mjs";

const host = "127.0.0.1",
  root = process.env.AGENCY_DND_ROOT;
assert.ok(root && isAbsolute(root));
const mongoUri = process.env.TEST_MONGODB_URI;
assert.ok(/^mongodb:\/\/127\.0\.0\.1:\d+\/?$/.test(mongoUri));
process.env.NODE_ENV = "test";
const dbName = "test_card_perf_" + randomUUID().replaceAll("-", "");
const port = 5376,
  web = `http://${host}:${port}`;
const boot = () =>
  buildApp({
    mongoUri,
    dbName,
    modules: [],
    installed: [],
    themes: [],
    logger: false,
    openHosting: true,
    webOrigin: web,
  });
// One aggregate 10 Mbps downlink, including HTTP headers and all tabs. Reserve
// small time slices fairly across sockets. Allow no credit for idle time.
let deadline = 0;
const sockets = new Set();
const gate = createServer((client) => {
  const upstream = connect(port + 1, host);
  const close = () => {
    client.destroy();
    upstream.destroy();
    sockets.delete(client);
  };
  sockets.add(client);
  client.on("error", close).on("close", close).pipe(upstream);
  upstream.on("error", close);
  (async () => {
    for await (const chunk of upstream) {
      for (let i = 0; i < chunk.length; i += 16384) {
        const part = chunk.subarray(i, i + 16384);
        const now = performance.now();
        deadline = Math.max(deadline, now - 3) + part.length / 1250;
        if (deadline > now)
          await new Promise((done) => setTimeout(done, Math.ceil(deadline - now)));
        if (client.destroyed) return;
        client.write(part);
      }
    }
    client.end();
  })().catch(close);
});
let server,
  instance = await boot();
try {
  let previous;
  if (process.env.AGENCY_DND_PREVIOUS) {
    previous = await install(instance, resolve(process.env.AGENCY_DND_PREVIOUS));
    await instance.app.close();
    instance = await boot();
  }
  await install(instance, resolve(root, "dist/dnd5e.zip"), previous);
  await instance.app.close();
  instance = await boot();
  const { app, db } = instance;
  assert.equal(db.databaseName, dbName);
  const users = [];
  for (let i = 0; i < 5; i++) {
    const login = { email: `card${i}@example.test`, password: randomUUID() };
    const result = await app.inject({
      method: "POST",
      url: "/api/v1/auth/register",
      payload: { ...login, displayName: `测试席${i}` },
    });
    assert.equal(result.statusCode, 201);
    const cards = {};
    for (const year of ["2024", "2014"]) {
      cards[year] = [];
      for (const prefix of ["晨星", "远山"]) {
        const name = prefix + i;
        const r = await app.inject({
          method: "POST",
          url: "/api/v1/sheets",
          headers: { authorization: "Bearer " + result.json().data.token },
          payload: {
            module: "dnd5e",
            kind: "adventurer" + year,
            name,
            values: { classId: "fighter" },
          },
        });
        assert.equal(r.statusCode, 201, r.json().error?.code);
        cards[year].push({ id: r.json().data.id, name });
      }
    }
    users.push({ ...login, cards });
  }
  const api = await app.listen({ host, port: 0 });
  server = await preview({
    configFile: false,
    envFile: false,
    root: resolve("apps/web"),
    preview: {
      host,
      port: port + 1,
      strictPort: true,
      proxy: { "/api": api, "/socket.io": { target: api, ws: true } },
    },
  });
  await new Promise((ok, fail) => gate.once("error", fail).listen(port, host, ok));
  const code = await new Promise((ok, fail) => {
    const child = spawn(
      process.env.PYTHON || "python",
      ["-B", "-u", "scripts/card-perf.py", ...process.argv.slice(2)],
      { stdio: ["pipe", "inherit", "inherit"], env: { ...process.env, PYTHONUTF8: "1" } },
    );
    child.once("error", fail).once("close", ok);
    child.stdin.on("error", fail);
    child.stdin.end(JSON.stringify({ web, users }));
  });
  assert.equal(code, 0, "card performance regression");
} finally {
  gate.close();
  for (const socket of sockets) socket.destroy();
  instance.io.disconnectSockets(true);
  try {
    await server?.close();
  } finally {
    try {
      assert.equal(instance.db.databaseName, dbName);
      await instance.db.dropDatabase();
    } finally {
      await instance.app.close();
    }
  }
}
