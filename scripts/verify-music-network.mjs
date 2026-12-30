// Run via python scripts/music-network.py after building the Web app.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { preview } from "vite";
import { buildApp } from "../apps/server/src/app.ts";
import { coc7Module } from "../apps/server/src/coc7/module.ts";
import { hashPassword } from "../apps/server/src/platform/accounts.ts";
import { command, musicClient } from "../apps/server/test/fixtures/music-client.ts";

const [python, ...args] = process.argv.slice(2);
assert.ok(python && args.length, "Expected the Python browser command");
const mongoUri = process.env.TEST_MONGODB_URI;
assert.ok(/^mongodb:\/\/127\.0\.0\.1:\d+\/?$/.test(mongoUri), "Local MongoDB required");
const catalog = process.env.AGENCY_MUSIC_CATALOG;
assert.ok(catalog && process.env.AGENCY_MUSIC_TEST_SPKI, "Use the local HTTPS fixture");
const manifest = JSON.parse(await readFile(catalog, "utf8"));
assert.ok(/^https:\/\/127\.0\.0\.1:\d+$/.test(manifest.origin), "Local media required");
delete process.env.COC7_NETEASE_API_URL;
delete process.env.COC7_MUSIC_COOKIE_KEY;

async function prepare(db, api) {
  async function request(method, path, token, payload, status = 200) {
    const response = await fetch(`${api}/api/v1${path}`, {
      method,
      redirect: "error",
      headers: {
        ...(token && { authorization: `Bearer ${token}` }),
        ...(payload && { "content-type": "application/json" }),
      },
      body: JSON.stringify(payload),
    });
    const result = await response.json();
    assert.equal(response.status, status, `${method} ${path}: ${result.error?.code}`);
    return result.data;
  }

  // Only the off-table GM is seeded. Every seat joins through the normal APIs.
  const login = { email: "gm@example.test", password: randomUUID() };
  await db.collection("users").insertOne({
    _id: randomUUID(),
    email: login.email,
    passwordHash: await hashPassword(login.password),
    role: "gm",
    displayName: "验收管理员",
    createdAt: new Date(),
  });
  const gm = await request("POST", "/auth/login", undefined, login);
  async function register(displayName, i) {
    const credentials = { email: `seat${i}@example.test`, password: randomUUID() };
    const { token, user } = await request(
      "POST",
      "/auth/register",
      undefined,
      { ...credentials, displayName },
      201,
    );
    assert.notEqual(user.role, "gm");
    return {
      id: user.id,
      login: { ...credentials, token },
      post: (path, payload, status) => request("POST", path, token, payload, status),
    };
  }
  const seats = await Promise.all(["守密人", "记者", "医生", "警探", "水手", "学者"].map(register));
  const [kp, ...players] = seats;
  await request("POST", "/grants", gm.token, { module: "coc7", userId: kp.id }, 201);
  const { id } = await kp.post("/coc7/scenarios", { title: "雾港末班船", capacity: 5 }, 201);
  const room = `/coc7/scenarios/${id}`;
  for (const [i, player] of players.entries()) {
    const batch = await player.post("/coc7/generation-batches", undefined, 201);
    const card = await player.post(
      "/coc7/characters",
      {
        batchId: batch.id,
        method: "random",
        choice: 0,
        profile: { name: `调查员${i + 1}`, age: 27, occupationId: "occ-2" },
      },
      201,
    );
    await player.post(`${room}/join`, { characterId: card.id });
    await kp.post(`${room}/reviews/${player.id}`, {
      characterId: card.id,
      cardVersion: card.version,
      decision: "approved",
    });
  }
  assert.equal((await kp.post(`${room}/start`)).status, "active");
  const desk = musicClient((method, path, payload) =>
    request(method, path, kp.login.token, payload),
  ).at(id);
  for (let i = 0; i < 30; i++) {
    await desk.command(command(i, "add", { input: `library:${10001 + i}` }));
  }
  const { tracks } = await desk.queue();
  const summary = await desk.read();
  assert.equal(tracks.length, 30);
  assert.equal(summary.currentId, tracks[0].id);
  assert.equal(summary.playing, false);
  return {
    tableId: id,
    users: seats.map(({ login: { email, password } }) => ({ email, password })),
  };
}

const host = "127.0.0.1";
const port = 5371;
const web = `http://${host}:${port}`;
const dbName = "test_music_network_" + randomUUID().replaceAll("-", "");
const { app, db, io } = await buildApp({
  mongoUri,
  dbName,
  modules: [coc7Module],
  installed: [],
  themes: [],
  logger: false,
  openHosting: false,
  webOrigin: web,
});
let server;
try {
  assert.equal(db.databaseName, dbName);
  const api = await app.listen({ host, port: 0 });
  const fixture = await prepare(db, api);
  server = await preview({
    configFile: false,
    root: resolve("apps/web"),
    plugins: [
      {
        name: "local-link-calibration",
        configurePreviewServer(server) {
          server.middlewares.use("/__calibrate", (_req, res) => res.end(Buffer.alloc(250000)));
        },
      },
    ],
    preview: {
      host,
      port: port + 1,
      strictPort: true,
      proxy: { "/api": api, "/socket.io": { target: api, ws: true } },
    },
  });
  const code = await new Promise((resolve, reject) => {
    const child = spawn(python, args, { stdio: ["pipe", "inherit", "inherit"] });
    child.once("error", reject);
    child.once("close", resolve);
    child.stdin.once("error", reject);
    child.stdin.end(JSON.stringify({ web, ...fixture }) + "\n");
  });
  assert.equal(code, 0, "Music browser regression failed");
} finally {
  try {
    io.disconnectSockets(true);
    await server?.close();
  } finally {
    try {
      assert.equal(db.databaseName, dbName);
      await db.dropDatabase();
    } finally {
      await app.close();
    }
  }
}
