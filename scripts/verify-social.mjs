// After building Web: node --import tsx scripts/verify-social.mjs
// TEST_MONGODB_URI must be loopback; AGENCY_DND_ROOT points at a trusted built D&D checkout.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { access, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, resolve } from "node:path";
import { MongoClient } from "mongodb";
import { preview } from "vite";
import { buildApp } from "../apps/server/src/app.ts";
import { hashPassword } from "../apps/server/src/platform/accounts.ts";
import { install } from "./dnd-fixture.mjs";

const mongoUri = process.env.TEST_MONGODB_URI;
assert.match(
  mongoUri ?? "",
  /^mongodb:\/\/127\.0\.0\.1:\d+\/?$/,
  "Local TEST_MONGODB_URI required",
);
const root = process.env.AGENCY_DND_ROOT;
assert.ok(root && isAbsolute(root), "Absolute AGENCY_DND_ROOT required");
const file = resolve(root, "dist/dnd5e.zip");
await Promise.all([access(file), access("apps/web/dist/index.html")]);
const dbName = "test_social_" + randomUUID().replaceAll("-", "");
const host = "127.0.0.1";
const port = 5386;
const web = `http://${host}:${port}`;
process.env.NODE_ENV = "test";
delete process.env.AGENCY_MUSIC_CATALOG;
delete process.env.AGENCY_MUSIC_NETEASE;
delete process.env.COC7_NETEASE_API_URL;
globalThis.fetch = async () => {
  throw new Error("Network fetch is disabled for this fixture");
};

const boot = () =>
  buildApp({
    mongoUri,
    dbName,
    installed: ["./examples/modules/dice-chat/index.ts"],
    themes: [],
    logger: false,
    openHosting: true,
    webOrigin: web,
    async mailDelivery() {
      throw new Error("Mail is disabled for this fixture");
    },
  });

async function accounts({ app, db }) {
  assert.equal(db.databaseName, dbName);
  const users = [];
  for (const displayName of ["雾港主持", "受邀旅人", "候场旅人", "持码旅人"]) {
    const login = { email: `${randomUUID()}@example.test`, password: randomUUID() };
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/auth/register",
      payload: { ...login, displayName },
    });
    assert.equal(res.statusCode, 201, res.json().error?.code);
    assert.equal(res.json().data.user.role, "player");
    users.push(login);
  }
  // Reuse the installer as the unrelated GM, keeping exactly five distinct accounts.
  const gm = { email: `${randomUUID()}@example.test`, password: randomUUID() };
  const collection = db.collection("users");
  assert.equal(await collection.countDocuments(), 5);
  const result = await collection.updateOne(
    { role: "gm" },
    { $set: { email: gm.email, passwordHash: await hashPassword(gm.password) } },
  );
  assert.equal(result.matchedCount, 1);
  return [...users, gm];
}

// A separate client keeps cleanup possible even if the post-install restart fails.
const cleanup = new MongoClient(mongoUri, { serverSelectionTimeoutMS: 5000 });
const folder = await mkdtemp(resolve(tmpdir(), "agencyos-social-"));
process.env.AGENCY_SOCIAL_KEY_FILE = resolve(folder, "social.key");
process.env.AGENCY_SMTP_KEY_FILE = resolve(folder, "smtp.key");
let instance, server, child;
const interrupt = () => {
  process.exitCode = 1;
  child?.kill();
};
process.on("SIGINT", interrupt);
process.on("SIGTERM", interrupt);
try {
  await cleanup.connect();
  instance = await boot();
  await install(instance, file);
  await instance.app.close();
  instance = undefined;
  instance = await boot();
  const dnd = await instance.db.collection("modulePackages").findOne({ _id: "dnd5e" });
  assert.equal(dnd?.sdkPackage.state, "running", "D&D module failed to start");
  const users = await accounts(instance);
  const api = await instance.app.listen({ host, port: 0 });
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
  assert.ok(!process.exitCode, "Interrupted before browser launch");
  const code = await new Promise((done, fail) => {
    child = spawn(process.env.PYTHON || "python", ["-B", "-u", "scripts/social-browser.py"], {
      stdio: ["pipe", "inherit", "inherit"],
      env: { ...process.env, PYTHONUTF8: "1", PYTHONOPTIMIZE: "", DEBUG: "" },
      timeout: 240000,
    });
    child.once("error", fail).once("close", done);
    child.stdin.on("error", fail);
    child.stdin.end(JSON.stringify({ web, users }) + "\n");
  });
  assert.equal(code, 0, "SOC-01D browser regression failed");
} finally {
  try {
    if (child?.exitCode === null && !child.killed) child.kill();
    instance?.io.disconnectSockets(true);
    await server?.close();
  } finally {
    try {
      await instance?.app.close();
    } finally {
      try {
        assert.match(dbName, /^test_social_[0-9a-f]{32}$/);
        await cleanup.db(dbName).dropDatabase();
      } finally {
        await cleanup.close();
        await rm(folder, { recursive: true, force: true });
        process.off("SIGINT", interrupt);
        process.off("SIGTERM", interrupt);
      }
    }
  }
}
