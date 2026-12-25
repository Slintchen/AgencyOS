// Run from this checkout: node --import tsx scripts/verify-coc7-studio.mjs
// Requires local MongoDB and Python Playwright with Chromium, like verify-studio.mjs.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { buildApp } from "../apps/server/src/app.ts";
import { hashPassword } from "../apps/server/src/platform/accounts.ts";

const mongoUri = process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017";
assert.match(mongoUri, /^mongodb:\/\/127\.0\.0\.1:\d+\/?$/, "Use local MongoDB without a DB name");
const dbName = "coc7_studio_ui_" + randomUUID().replaceAll("-", "");
const host = "127.0.0.1";
const port = 5347;
const origin = `http://${host}:${port}`;
const here = (relative) => fileURLToPath(new URL(relative, import.meta.url));
process.env.AGENCY_VALIDATE_CONTRACT = "1";
process.env.NODE_ENV = "test";
const { app, db } = await buildApp({
  mongoUri,
  dbName,
  installed: [],
  logger: false,
  openHosting: false,
  webOrigin: origin,
});

let web, cacheDir;
try {
  assert.equal(db.databaseName, dbName);
  const target = await app.listen({ host, port: 0 });
  // No shared dist, .env, Vite cache or default proxy to the main preview.
  cacheDir = await mkdtemp(join(tmpdir(), "coc7-studio-vite-"));
  const root = here("../apps/web/");
  const deps = fileURLToPath(new URL("../", import.meta.resolve("vite/package.json")));
  web = await createServer({
    root,
    configFile: false,
    envFile: false,
    cacheDir,
    logLevel: "error",
    optimizeDeps: { entries: ["index.html", "studio-lab.html"] },
    server: {
      host,
      port,
      strictPort: true,
      hmr: false,
      watch: null,
      fs: {
        allow: [
          root,
          deps,
          cacheDir,
          here("../packages/studio-core/"),
          here("../packages/character-pack-format/"),
        ],
      },
      proxy: { "/api": target, "/socket.io": { target, ws: true } },
    },
  });
  await web.listen();

  // Only the observer is a platform GM. Both other users and all grants are created over HTTP.
  const email = randomUUID() + "@studio.test";
  const password = randomUUID();
  await db.collection("users").insertOne({
    _id: randomUUID(),
    displayName: "旁观平台 GM",
    role: "gm",
    email,
    passwordHash: await hashPassword(password),
    createdAt: new Date(),
  });
  const child = spawn(process.env.PYTHON || "python", [here("./coc7-studio-browser.py"), origin], {
    stdio: ["pipe", "inherit", "inherit"],
    env: { ...process.env, PYTHONIOENCODING: "utf-8" },
  });
  child.stdin.end(JSON.stringify({ email, password }));
  const [code] = await once(child, "close");
  assert.equal(code, 0, "CoC7 Studio browser regression failed");
  assert.equal(await db.collection("genericTables").countDocuments(), 0);
  assert.equal(await db.collection("coc7Scenarios").countDocuments(), 3);
  assert.equal(await db.collection("scenarioReleases").countDocuments(), 2);
  console.log("PASS two frozen editions, three CoC7 investigations and no generic table");
} finally {
  try {
    await web?.close();
    if (cacheDir) await rm(cacheDir, { recursive: true, force: true });
  } finally {
    try {
      assert.equal(db.databaseName, dbName);
      await db.dropDatabase();
    } finally {
      await app.close();
    }
  }
}
