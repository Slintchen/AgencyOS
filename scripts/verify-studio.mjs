// Optional browser regression. Serve the built Web app against a throwaway local database.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { preview } from "vite";
import { buildApp } from "../apps/server/dist/app.js";

const mongoUri = process.env.TEST_MONGODB_URI;
assert.match(mongoUri ?? "", /^mongodb:\/\/127\.0\.0\.1:\d+\/?$/, "Use an isolated local MongoDB");
const dbName = "triangle_studio_ui_" + randomUUID().replaceAll("-", "");
const host = "127.0.0.1";
const port = 5309;
const origin = `http://${host}:${port}`;
const { app, db } = await buildApp({
  mongoUri,
  dbName,
  installed: ["./examples/modules/dice-chat/index.ts"],
  logger: false,
  openHosting: true,
  webOrigin: origin,
});

let web;
try {
  assert.equal(db.databaseName, dbName);
  // Enable personal shelves only inside this run's disposable database.
  await db
    .collection("platformSettings")
    .updateOne({ _id: "cloudStorage" }, { $set: { enabled: true } }, { upsert: true });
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
  const child = spawn(process.env.PYTHON || "python", ["scripts/studio-browser.py", origin], {
    stdio: "inherit",
    env: { ...process.env, PYTHONIOENCODING: "utf-8" },
  });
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
    }
  }
}
