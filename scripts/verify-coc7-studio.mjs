// Run from this checkout: node --import tsx scripts/verify-coc7-studio.mjs
// Append --handbook for the separate F2 two-table regression.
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

const handbook = process.argv[2] === "--handbook";
assert.deepEqual(process.argv.slice(2), handbook ? ["--handbook"] : []);
const mongoUri = process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017";
assert.match(mongoUri, /^mongodb:\/\/127\.0\.0\.1:\d+\/?$/, "Use local MongoDB without a DB name");
const suite = handbook ? "handbook" : "studio";
const dbName = `coc7_${suite}_ui_` + randomUUID().replaceAll("-", "");
const host = "127.0.0.1";
const port = handbook ? 5352 : 5347;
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
  cacheDir = await mkdtemp(join(tmpdir(), `coc7-${suite}-vite-`));
  const root = here("../apps/web/");
  const deps = fileURLToPath(new URL("../", import.meta.resolve("vite/package.json")));
  web = await createServer({
    root,
    configFile: false,
    envFile: false,
    cacheDir,
    logLevel: "error",
    optimizeDeps: {
      entries: ["index.html", "studio-lab.html"],
      // TSX injects this after the scan. A late re-bundle would give lazy rooms a second React.
      include: ["react/jsx-dev-runtime"],
    },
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

  // Only the observer is a platform GM. Other users and all grants are created over HTTP.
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
  const args = ["-B", here(`./coc7-${suite}-browser.py`), origin];
  const child = spawn(process.env.PYTHON || "python", args, {
    stdio: ["pipe", "inherit", "inherit"],
    env: { ...process.env, PYTHONIOENCODING: "utf-8" },
  });
  child.stdin.end(JSON.stringify({ email, password }));
  const [code] = await once(child, "close");
  assert.equal(code, 0, `CoC7 ${suite} browser regression failed`);
  assert.equal(await db.collection("genericTables").countDocuments(), 0);
  assert.equal(await db.collection("coc7Scenarios").countDocuments(), handbook ? 2 : 3);
  assert.equal(await db.collection("scenarioReleases").countDocuments(), handbook ? 1 : 2);
  console.log(
    handbook
      ? "PASS one frozen edition, two CoC7 investigations and no generic table"
      : "PASS two frozen editions, three CoC7 investigations and no generic table",
  );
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
