// Optional browser regression. Serve the built Web app against a throwaway local database.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { preview } from "vite";
import { buildApp } from "../apps/server/dist/app.js";
import { hashPassword } from "../apps/server/dist/platform/accounts.js";

const mongoUri = process.env.TEST_MONGODB_URI;
assert.match(mongoUri ?? "", /^mongodb:\/\/127\.0\.0\.1:\d+\/?$/, "Use an isolated local MongoDB");
const dbName = "triangle_studio_ui_" + randomUUID().replaceAll("-", "");
const host = "127.0.0.1";
const shortStory = process.argv.includes("--rc-store");
const mobile = process.argv.includes("--mobile");
const port = mobile ? 5368 : shortStory ? 5367 : 5309;
const origin = `http://${host}:${port}`;
// Never use a configured store or a real GM account for the short story.
const store =
  shortStory || mobile ? await mkdtemp(resolve(tmpdir(), "agency-rc-store-")) : undefined;
if (store) process.env.AGENCY_SCENARIO_STORE = store;
const { app, db } = await buildApp({
  mongoUri,
  dbName,
  installed: ["./examples/modules/dice-chat/index.ts"],
  logger: false,
  openHosting: true,
  ...(shortStory && { keepRulebooksAfterEnd: false }),
  webOrigin: origin,
});

let web;
try {
  assert.equal(db.databaseName, dbName);
  const login = { email: `${randomUUID()}@studio.test`, password: randomUUID() };
  if (store) {
    await mkdir(resolve(store, "scenarios"));
    await db.collection("users").insertOne({
      _id: randomUUID(),
      email: login.email,
      displayName: "验收管理员",
      role: "gm",
      passwordHash: await hashPassword(login.password),
      createdAt: new Date(),
    });
  } else {
    await db
      .collection("platformSettings")
      .updateOne({ _id: "cloudStorage" }, { $set: { enabled: true } }, { upsert: true });
  }
  const target = await app.listen({ host, port: 0 });
  web = await preview({
    configFile: false,
    root: resolve("apps/web"),
    preview: {
      host,
      port,
      strictPort: true,
      proxy: { "/api": target, "/socket.io": { target, ws: true } },
    },
  });
  const script = mobile
    ? "scripts/mobile-browser.py"
    : shortStory
      ? "scripts/rc-store-browser.py"
      : "scripts/studio-browser.py";
  const child = spawn(process.env.PYTHON || "python", [script, origin], {
    stdio: store ? ["pipe", "inherit", "inherit"] : "inherit",
    env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONDONTWRITEBYTECODE: "1" },
  });
  if (store) child.stdin.end(JSON.stringify(login));
  const code = await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", resolve);
  });
  assert.equal(code, 0, "Studio browser regression failed");
} finally {
  try {
    await web?.close();
  } finally {
    try {
      assert.equal(db.databaseName, dbName);
      await db.dropDatabase();
    } finally {
      await app.close();
      if (store) await rm(store, { recursive: true, force: true });
    }
  }
}
