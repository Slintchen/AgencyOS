// After building the Web app: node --import tsx scripts/verify-netease.mjs coc7|dnd5e
// Set TEST_MONGODB_URI to a local server and AGENCY_DND_ROOT to the built D&D checkout.
// Optional AGENCY_DND_PREVIOUS points at a trusted previous ZIP for in-place upgrade testing.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { isAbsolute, resolve } from "node:path";
import { readFile } from "node:fs/promises";
import { hashPassword } from "../apps/server/src/platform/accounts.ts";
import { preview } from "vite";
import { buildApp } from "../apps/server/src/app.ts";
import { coc7Module } from "../apps/server/src/coc7/module.ts";
import { musicLibrary } from "../apps/server/src/platform/music/library.ts";
import { withNetease } from "../apps/server/src/platform/music/public-music.ts";

const moduleId = process.argv[2];
const edition = process.argv[3] ?? "2024";
assert.ok(["2014", "2024"].includes(edition));
assert.ok(["coc7", "dnd5e"].includes(moduleId), "Expected coc7 or dnd5e");
const mongoUri = process.env.TEST_MONGODB_URI;
assert.ok(/^mongodb:\/\/127\.0\.0\.1:\d+\/?$/.test(mongoUri), "Local TEST_MONGODB_URI required");
process.env.NODE_ENV = "test";
delete process.env.AGENCY_MUSIC_CATALOG;
delete process.env.AGENCY_MUSIC_NETEASE;
delete process.env.COC7_NETEASE_API_URL;
delete process.env.COC7_MUSIC_COOKIE_KEY;

// Never use a live provider. Browser media requests are intercepted by netease-browser.py.
globalThis.fetch = async () => {
  throw new Error("Network fetch is disabled for this fixture");
};
const songs = [
  ["100101", "雨夜"],
  ["100102", "海潮"],
  ["100103", "灯塔"],
  ["139774", "晨曦"],
].map(([id, title]) => ({ id, title, artist: "测试乐队", album: "雾港", duration: 60 }));
const mock = {
  async browse({ kind, input }) {
    if (kind === "search" && input === "雨")
      return { name: "搜索结果", truncated: false, tracks: [songs[0]] };
    if (kind === "playlist" && input === "19723756")
      return { name: "雾港歌单", truncated: false, tracks: songs.slice(1, 3) };
    if (kind === "song" && input === "139774")
      return { name: "晨曦", truncated: false, tracks: [songs[3]] };
    return { name: "无匹配", truncated: false, tracks: [] };
  },
  async details(ids) {
    return ids.map((id) => songs.find((song) => song.id === id)).filter(Boolean);
  },
};
const library = musicLibrary({
  version: 1,
  license: "public-direct-playback",
  origin: "https://audio.example.org",
  tracks: [{ id: "10001", title: "雨声", duration: 60, path: "/rain.wav" }],
});

async function investigation(kp, players) {
  const { id } = await kp.post("/coc7/scenarios", { title: "雾港末班船", capacity: 2 }, 201);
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
  return id;
}

async function expedition(dm, players) {
  const { id } = await dm.post(
    "/tables",
    { module: moduleId, ruleSet: edition, title: "雾港远征" },
    201,
  );
  for (const [i, player] of players.entries()) {
    const sheet = await player.post(
      "/sheets",
      { module: moduleId, kind: `adventurer${edition}`, name: `冒险者${i + 1}`, values: {} },
      201,
    );
    await player.post(`/tables/${id}/join`, { sheetId: sheet.id });
  }
  assert.equal((await dm.post(`/tables/${id}/start`, {})).status, "active");
  return id;
}

async function prepare(app) {
  async function request(method, path, token, payload, status = 200) {
    const response = await app.inject({
      method,
      url: `/api/v1${path}`,
      headers: token ? { authorization: `Bearer ${token}` } : {},
      payload,
    });
    const result = response.json();
    assert.equal(response.statusCode, status, `${method} ${path}: ${result.error?.code}`);
    return result.data;
  }
  async function register(displayName, i) {
    const login = { email: `seat${i}@example.test`, password: randomUUID() };
    const { user, token } = await request(
      "POST",
      "/auth/register",
      undefined,
      { ...login, displayName },
      201,
    );
    assert.equal(user.role, "player");
    return {
      id: user.id,
      login,
      post: (path, payload, status) => request("POST", path, token, payload, status),
      get: (path) => request("GET", path, token),
    };
  }
  const seats = await Promise.all(["主持", "先锋", "同伴"].map(register));
  const [keeper, ...players] = seats;
  const start = moduleId === "coc7" ? investigation : expedition;
  const tableId = await start(keeper, players);
  const music = `/tables/${tableId}/music`;
  assert.deepEqual((await keeper.get(`${music}/queue`)).tracks, []);
  for (const seat of seats) {
    const state = await seat.get(music);
    assert.equal(state.module, moduleId);
    assert.equal(state.currentId, null);
    assert.equal(state.playing, false);
  }
  return { tableId, users: seats.map(({ login }) => login), module: moduleId };
}

async function install({ app, db }, file, previous) {
  const email = `${randomUUID()}@example.test`;
  const password = randomUUID();
  await db.collection("users").insertOne({
    _id: randomUUID(),
    role: "gm",
    displayName: "验收管理员",
    email,
    passwordHash: await hashPassword(password),
    createdAt: new Date(),
  });
  const login = await app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    payload: { email, password },
  });
  assert.equal(login.statusCode, 200);
  const authorization = `Bearer ${login.json().data.token}`;
  const boundary = randomUUID();
  const url = "/api/v1/admin/modules";
  const stage = await app.inject({
    method: "POST",
    url,
    headers: { authorization, "content-type": `multipart/form-data; boundary=${boundary}` },
    payload: Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="dnd5e.zip"\r\nContent-Type: application/zip\r\n\r\n`,
      ),
      await readFile(file),
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]),
  });
  assert.equal(stage.statusCode, 202, stage.json().error?.code);
  const { id, version, previewId, sha256, upgradeFrom } = stage.json().data;
  assert.equal(id, moduleId);
  assert.equal(upgradeFrom, previous);
  const result = await app.inject({
    method: "POST",
    url: `${url}/confirm`,
    headers: { authorization },
    payload: {
      currentPassword: password,
      previewId,
      sha256,
      trustServerCode: true,
      trustWeb: true,
      upgradeFrom,
    },
  });
  assert.equal(result.statusCode, 202, result.json().error?.code);
  console.log({ id, version, upgradeFrom, sha256 });
  return version;
}
const host = "127.0.0.1";
const port = 5372;
const web = `http://${host}:${port}`;
const dbName = "test_netease_" + randomUUID().replaceAll("-", "");
const boot = () =>
  buildApp({
    mongoUri,
    dbName,
    modules: moduleId === "coc7" ? [coc7Module] : [],
    installed: [],
    themes: [],
    logger: false,
    openHosting: true,
    webOrigin: web,
    tableMusicCandidate: withNetease(library, mock),
  });
let server,
  instance = await boot();
try {
  if (moduleId === "dnd5e") {
    const root = process.env.AGENCY_DND_ROOT;
    assert.ok(root && isAbsolute(root), "Absolute AGENCY_DND_ROOT required");
    const files = [process.env.AGENCY_DND_PREVIOUS, resolve(root, "dist/dnd5e.zip")].filter(
      Boolean,
    );
    let previous;
    for (const file of files) {
      assert.ok(isAbsolute(file));
      previous = await install(instance, file, previous);
      await instance.app.close();
      instance = await boot();
      const doc = await instance.db.collection("modulePackages").findOne({ _id: moduleId });
      assert.equal(doc.sdkPackage.state, "running");
    }
  }
  const { app, db } = instance;
  assert.equal(db.databaseName, dbName);
  const api = await app.listen({ host, port: 0 });
  const fixture = await prepare(app);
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
  const code = await new Promise((resolve, reject) => {
    const child = spawn(process.env.PYTHON || "python", ["scripts/netease-browser.py"], {
      stdio: ["pipe", "inherit", "inherit"],
    });
    child.once("error", reject);
    child.once("close", resolve);
    child.stdin.once("error", reject);
    child.stdin.end(JSON.stringify({ web, ...fixture }) + "\n");
  });
  assert.equal(code, 0, `${moduleId} music browser regression failed`);
} finally {
  const { app, db, io } = instance;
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
