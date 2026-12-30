// Run after building Web: node --import tsx scripts/verify-registration.mjs
// Requires local TEST_MONGODB_URI and Python Playwright with Chromium.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { preview } from "vite";
import { buildApp } from "../apps/server/src/app.ts";
import { hashPassword } from "../apps/server/src/platform/accounts.ts";

const mongoUri = process.env.TEST_MONGODB_URI;
assert.ok(/^mongodb:\/\/127\.0\.0\.1:\d+\/?$/.test(mongoUri), "Local TEST_MONGODB_URI required");
const dbName = "test_registration_" + randomUUID().replaceAll("-", "");
const host = "127.0.0.1";
const port = 5379;
const web = `http://${host}:${port}`;
const gm = { email: "gm@registration.test", password: randomUUID() };
const folder = await mkdtemp(join(tmpdir(), "agency-registration-"));
process.env.AGENCY_SMTP_KEY_FILE = join(folder, "smtp.key");
process.env.NODE_ENV = "test";

let instance, server, child;
let deliveries = 0;
try {
  instance = await buildApp({
    mongoUri,
    dbName,
    modules: [],
    installed: [],
    themes: [],
    logger: false,
    webOrigin: web,
    // Forward only the test inbox, never SMTP credentials or an HTTP test endpoint.
    async mailDelivery(_config, { to, text }) {
      deliveries++;
      child.stdin.write(JSON.stringify({ to, text }) + "\n");
    },
  });
  const { app, db } = instance;
  assert.equal(db.databaseName, dbName);
  await db.collection("users").insertOne({
    _id: randomUUID(),
    displayName: "注册验收管理员",
    role: "gm",
    email: gm.email,
    passwordHash: await hashPassword(gm.password),
    createdAt: new Date(),
  });
  const api = await app.listen({ host, port: 0 });
  server = await preview({
    configFile: false,
    envFile: false,
    root: resolve("apps/web"),
    preview: {
      host,
      port,
      strictPort: true,
      proxy: { "/api": api, "/socket.io": { target: api, ws: true } },
    },
  });
  const code = await new Promise((done, fail) => {
    child = spawn(process.env.PYTHON || "python", ["-B", "-u", "scripts/registration-browser.py"], {
      stdio: ["pipe", "inherit", "inherit"],
      env: { ...process.env, PYTHONUTF8: "1", DEBUG: "" },
      timeout: 120000,
    });
    child.once("error", fail).once("close", done);
    child.stdin.on("error", fail);
    child.stdin.write(JSON.stringify({ web, gm }) + "\n");
  });
  assert.equal(code, 0, "registration browser regression failed");
  assert.equal(deliveries, 2);
  assert.equal(await db.collection("users").countDocuments({ role: "player" }), 4);
  console.log("PASS registration: GM on/off, desktop + mobile, 4 players, 2 simulated emails");
} finally {
  try {
    if (child?.exitCode === null && !child.killed) child.kill();
    instance?.io.disconnectSockets(true);
    await server?.close();
  } finally {
    try {
      if (instance) {
        assert.equal(instance.db.databaseName, dbName);
        await instance.db.dropDatabase();
      }
    } finally {
      try {
        await instance?.app.close();
      } finally {
        await rm(folder, { recursive: true, force: true });
      }
    }
  }
}
