import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import Fastify from "fastify";
import { buildApp } from "../src/app.js";
import { coc7Module } from "../src/coc7/module.js";
import { registerCocMusic } from "../src/coc7/music.js";
import { ApiError } from "../src/platform/errors.js";
import { moduleStorage } from "../src/platform/storage.js";
import { musicTestRegistration } from "./fixtures/coc7-music.js";
import { host, musicDatabase, player } from "./fixtures/music-store.js";

test("CoC7 music: application wiring uses the same legacy record and projects only old fields", async (t) => {
  const { app, db } = await buildApp({
    mongoUri: process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017",
    dbName: "test_music_compat_" + randomUUID().replaceAll("-", ""),
    modules: [coc7Module],
    installed: [],
    themes: [],
    logger: false,
    openHosting: true,
  });
  t.after(async () => {
    try {
      await db.dropDatabase();
    } finally {
      await app.close();
    }
  });
  const registration = await app.inject({
    method: "POST",
    url: "/api/v1/auth/register",
    payload: {
      email: "music@example.test",
      displayName: "音乐主持",
      password: "Music-test-only-349!",
    },
  });
  assert.equal(registration.statusCode, 201);
  const { user, token } = registration.json().data;
  const id = randomUUID(),
    trackId = randomUUID();
  const scenarios = db.collection<{
    _id: string;
    status: string;
    keeperId: string;
    participants: never[];
  }>("coc7Scenarios");
  await scenarios.insertOne({ _id: id, status: "active", keeperId: user.id, participants: [] });
  const rows = db.collection<{ _id: string } & Record<string, unknown>>("coc7Music");
  const tracks = [{ id: trackId, songId: "123", title: "legacy" }];
  await rows.insertOne({
    _id: id,
    version: 8,
    currentId: trackId,
    tracks,
    playing: false,
    position: 4,
    loop: true,
    startedAt: null,
    updatedAt: new Date(),
    _ops: {},
  });
  const url = `/api/v1/coc7/scenarios/${id}/music`;
  const headers = { authorization: `Bearer ${token}` };
  const read = () => app.inject({ method: "GET", url, headers });
  const first = await read();
  assert.equal(first.statusCode, 200, first.body);
  assert.deepEqual(first.json().data.tracks, tracks);
  assert.match(String(first.headers["cache-control"]), /no-store/);
  const payload = { version: 8, action: "play", operationId: randomUUID() };
  const write = () => app.inject({ method: "PATCH", url, payload, headers });
  const changed = await write();
  assert.equal(changed.statusCode, 200, changed.body);
  assert.equal(changed.json().data.playing, true);
  assert.equal(changed.json().data.position, 4);
  assert.equal(changed.json().data.queueVersion, undefined);
  assert.equal(changed.json().data._ops, undefined);
  assert.equal((await write()).json().data.version, 9);
  const saved = await rows.findOne({ _id: id });
  assert.equal(saved?.version, 9);
  assert.equal(saved?.queueVersion, 8);
  assert.deepEqual(saved?.tracks, tracks);
  assert.equal(await db.collection("tableMusicStates").countDocuments(), 0);
  await scenarios.updateOne({ _id: id }, { $set: { status: "completed" } });
  assert.equal((await read()).json().data.playing, false);
  assert.equal((await write()).json().data.playing, false);
  assert.ok(!app.hasRoute({ method: "GET", url: "/api/v1/tables/:id/music" }));
  const get = async (path: string) =>
    (await app.inject({ url: `/api/v1/${path}`, headers })).json();
  assert.equal((await get("modules")).data.modules[0].tables.features.music, false);
  assert.ok(!(await get("protocol")).data.capabilities.includes("tables.music-v1"));
  const spec = await get("openapi.json");
  assert.ok(spec.paths["/coc7/scenarios/{id}/music"]);
  assert.ok(!Object.keys(spec.paths).some((path) => /^\/(tables\/\{id\}|me)\/music/.test(path)));
  assert.equal(spec.components.schemas.TableMusicSummary, undefined);
  assert.equal(spec["x-socket-io"].serverEvents["table:music"], undefined);
  assert.equal(spec["x-socket-io"].tables.audiences.seats, undefined);
});

test("CoC7 music: lost seat, handover or removed track invalidates in-flight results; missing adapter never falls back", async (t) => {
  const db = await musicDatabase(t);
  const storage = moduleStorage(db, { id: "coc7" });
  const id = randomUUID(),
    trackId = randomUUID();
  const seats = storage.collection<{
    _id: string;
    keeperId: string;
    status: string;
    participants: { userId: string }[];
  }>("coc7Scenarios");
  const rows = storage.collection<{ _id: string } & Record<string, unknown>>("coc7Music");
  const table = {
    _id: id,
    keeperId: host.id,
    participants: [{ userId: player.id }],
    status: "active",
  };
  await seats.insertOne(table);
  await rows.insertOne({
    _id: id,
    tracks: [{ id: trackId, title: "test", songId: "123" }],
    version: 1,
    currentId: trackId,
    playing: false,
    position: 0,
    loop: true,
    startedAt: null,
    updatedAt: new Date(),
  });
  const path = `/api/v1/coc7/scenarios/${id}/music`;
  let change: () => Promise<unknown>;
  async function setup(registered: boolean) {
    const app = Fastify();
    t.after(() => app.close());
    app.addHook("onRequest", async (req) => {
      req.user = player;
    });
    app.setErrorHandler((error, _, reply) => {
      if (error instanceof ApiError) return reply.code(error.status).send({ code: error.code });
      throw error;
    });
    await registerCocMusic(app, storage, {
      register: registered ? musicTestRegistration(storage) : undefined,
      apiUrl: "https://fixture.invalid",
      cookieKey: "",
      fetcher: async () => {
        await change();
        return Response.json({
          data: [{ id: "123", code: 200, url: "https://mock.music.126.net/held" }],
        });
      },
    });
    return app;
  }
  const missing = await setup(false);
  assert.equal((await missing.inject({ url: path })).statusCode, 503);
  const app = await setup(true);
  const request = () => app.inject({ url: `${path}/tracks/${trackId}/source` });
  change = () => seats.updateOne({ _id: id }, { $set: { participants: [] } });
  assert.deepEqual((await request()).json(), { code: "COC_MUSIC_ACCESS" });
  await seats.replaceOne({ _id: id }, table);
  change = () => seats.updateOne({ _id: id }, { $set: { keeperId: randomUUID() } });
  assert.deepEqual((await request()).json(), { code: "COC_STALE" });
  change = () => seats.updateOne({ _id: id }, { $set: { status: "completed" } });
  assert.deepEqual((await request()).json(), { code: "COC_MUSIC_CLOSED" });
  await seats.replaceOne({ _id: id }, table);
  change = () => rows.updateOne({ _id: id }, { $set: { tracks: [] } });
  assert.deepEqual((await request()).json(), { code: "COC_STALE" });
  assert.equal(await db.collection("tableMusicStates").countDocuments(), 0);
});
