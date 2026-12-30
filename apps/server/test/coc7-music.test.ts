import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import { MongoClient } from "mongodb";
import { ZodError } from "zod";
import { ApiError } from "../src/platform/errors.js";
import { moduleStorage } from "../src/platform/storage.js";
import {
  allowedMusicSource,
  musicPosition,
  neteaseSongId,
  registerCocMusic,
} from "../src/coc7/music.js";
import { musicTestRegistration } from "./fixtures/coc7-music.js";
import { createCoc7Push } from "../src/coc7/push.js";

test("CoC7 BGM：网易云ID与链接解析、CDN白名单及播放时间", () => {
  assert.equal(neteaseSongId("1963390642"), "1963390642");
  assert.equal(neteaseSongId("https://music.163.com/#/song?id=1963390642"), "1963390642");
  assert.equal(neteaseSongId("https://y.music.163.com/m/song?id=1963390642"), "1963390642");
  for (const value of [
    "https://example.com/song?id=1",
    "https://music.163.com@localhost/song?id=1",
    "https://music.163.com/playlist?id=1",
    "file:///song?id=1",
    "-1",
    "1e3",
  ])
    assert.equal(neteaseSongId(value), null);
  assert.equal(
    allowedMusicSource("http://m801.music.126.net/song.mp3"),
    "https://m801.music.126.net/song.mp3",
  );
  for (const value of [
    "http://127.0.0.1/private",
    "https://music.126.net.evil.test/x",
    "https://m1.music.126.net:3003/x",
    "https://u:p@m1.music.126.net/x",
    "data:audio/mp3;base64,xxx",
  ])
    assert.equal(allowedMusicSource(value), null);
  assert.equal(musicPosition({ position: 10, playing: true, startedAt: new Date(1000) }, 6000), 15);
  assert.equal(
    musicPosition({ position: 10, playing: false, startedAt: new Date(1000) }, 6000),
    10,
  );
});
test("CoC7 BGM：KP权限、持久队列、CAS去重与匿名来源约束", { timeout: 120000 }, async () => {
  const client = new MongoClient(process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017");
  await client.connect();
  const db = client.db("triangle_coc_music_test_" + randomUUID().replaceAll("-", "")),
    app = Fastify();
  const actors = {
    kp: { id: randomUUID(), role: "gm", displayName: "守密人" },
    player: { id: randomUUID(), role: "player", displayName: "调查员" },
    other: { id: randomUUID(), role: "gm", displayName: "其他KP" },
  };
  app.decorateRequest("user", null as any);
  app.addHook("onRequest", async (req) => {
    req.user = (actors as any)[req.headers["x-actor"] as string] ?? actors.other;
  });
  app.setErrorHandler((error, req, reply) => {
    if (error instanceof ApiError)
      return reply.code(error.status).send({ error: { code: error.code, message: error.message } });
    if (error instanceof ZodError) return reply.code(400).send({ error: { code: "VALIDATION" } });
    return reply.code(500).send({ message: error instanceof Error ? error.message : "INTERNAL" });
  });
  let answer: any = {
      data: [
        {
          id: 1963390642,
          code: 200,
          url: "http://m801.music.126.net/music.mp3",
          payed: 0,
          freeTrialInfo: null,
        },
      ],
    },
    throwProvider = false;
  const calls: URL[] = [];
  const fetcher = (async (url: any, init: any) => {
    calls.push(new URL(String(url)));
    assert.equal(init.redirect, "error");
    assert.equal(new Headers(init.headers).get("cookie"), null);
    if (throwProvider) throw new Error("provider offline");
    return new Response(JSON.stringify(answer), {
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;
  const notices: unknown[] = [];
  const storage = moduleStorage(db, { id: "coc7" });
  await registerCocMusic(app, storage, {
    register: musicTestRegistration(storage),
    push: createCoc7Push({
      toTable: async (id, audience, event, payload) => {
        notices.push({ id, audience, event, payload });
      },
      broadcast: () => {
        assert.fail("music must not broadcast globally");
      },
    }),
    apiUrl: "http://127.0.0.1:3004",
    fetcher,
  });
  const id = randomUUID(),
    path = "/api/v1/coc7/scenarios/" + id + "/music";
  await db.collection<any>("coc7Scenarios").insertOne({
    _id: id,
    keeperId: actors.kp.id,
    status: "active",
    participants: [{ userId: actors.player.id }],
  });
  const req = (method: string, actor: keyof typeof actors, payload?: unknown, route = path) =>
    app.inject({
      method: method as any,
      url: route,
      headers: { "x-actor": actor },
      ...(payload ? { payload } : {}),
    });
  const data = (r: any, status = 200) => {
    assert.equal(r.statusCode, status, r.body);
    return r.json().data;
  };
  try {
    assert.equal((await req("GET", "other")).statusCode, 403);
    let state = data(await req("GET", "player"));
    assert.equal(state.version, 0);
    assert.equal(state.provider, "api-enhanced");
    const add = {
      version: 0,
      operationId: randomUUID(),
      action: "add",
      input: "https://music.163.com/song?id=1963390642",
      title: "匿名纯音乐",
    };
    assert.equal((await req("PATCH", "player", add)).statusCode, 403);
    assert.equal(
      (
        await req("PATCH", "kp", {
          ...add,
          input: "https://localhost/private",
        })
      ).statusCode,
      400,
    );
    assert.equal(calls.length, 0);
    state = data(await req("PATCH", "kp", add));
    assert.equal(state.tracks.length, 1);
    assert.equal(state.version, 1);
    assert.equal(state._ops, undefined);
    assert.equal(state.queueVersion, undefined);
    assert.deepEqual(Object.keys(state.tracks[0]).sort(), ["id", "songId", "title"]);
    assert.equal(data(await req("PATCH", "kp", add)).version, 1);
    assert.equal((await req("PATCH", "kp", { ...add, title: "different" })).statusCode, 409);
    assert.deepEqual(notices, [
      { id, audience: "table", event: "coc7:changed", payload: { tableId: id, topic: "music" } },
    ]);
    const source = path + "/tracks/" + state.tracks[0].id + "/source";
    assert.equal(
      data(await req("GET", "player", undefined, source)).url,
      "https://m801.music.126.net/music.mp3",
    );
    assert.equal(calls[0].pathname, "/song/url/v1");
    assert.equal(calls[0].searchParams.get("level"), "standard");
    assert.equal(calls[0].searchParams.has("cookie"), false);
    assert.equal(calls[0].searchParams.has("unblock"), false);
    assert.equal((await req("GET", "other", undefined, source)).statusCode, 403);
    answer = { data: { url: "https://m801.music.126.net/music.mp3" } };
    assert.equal((await req("GET", "player", undefined, source)).statusCode, 503);
    answer = {
      data: [
        {
          id: 1963390642,
          code: 200,
          url: "http://127.0.0.1/admin",
          payed: 0,
        },
      ],
    };
    assert.equal((await req("GET", "player", undefined, source)).statusCode, 503);
    answer = {
      data: [
        {
          id: 1963390642,
          code: 200,
          url: "https://m801.music.126.net/x",
          payed: 0,
          freeTrialInfo: { start: 0, end: 30 },
        },
      ],
    };
    assert.equal((await req("GET", "player", undefined, source)).statusCode, 503);
    throwProvider = true;
    assert.equal((await req("GET", "player", undefined, source)).statusCode, 503);
    throwProvider = false;
    state = data(
      await req("PATCH", "kp", {
        version: state.version,
        operationId: randomUUID(),
        action: "play",
      }),
    );
    assert.equal(state.playing, true);
    const pause = {
      version: state.version,
      operationId: randomUUID(),
      action: "pause",
    };
    const paused = await Promise.all([req("PATCH", "kp", pause), req("PATCH", "kp", pause)]);
    paused.forEach((r) => assert.equal(r.statusCode, 200, r.body));
    state = data(paused[0]);
    assert.equal(state.version, 3);
    assert.equal(state.playing, false);
    assert.equal(notices.length, 3);
    assert.equal(
      (
        await req("PATCH", "kp", {
          version: 0,
          operationId: randomUUID(),
          action: "play",
        })
      ).statusCode,
      409,
    );
    answer = { songs: [{ name: "第二首" }] };
    state = data(
      await req("PATCH", "kp", {
        version: state.version,
        operationId: randomUUID(),
        action: "add",
        input: "12345",
      }),
    );
    assert.equal(state.tracks[1].title, "第二首");
    assert.equal(calls.at(-1)!.pathname, "/song/detail");
    state = data(
      await req("PATCH", "kp", {
        version: state.version,
        operationId: randomUUID(),
        action: "select",
        trackId: state.tracks[1].id,
      }),
    );
    assert.equal(state.currentId, state.tracks[1].id);
    assert.equal(state.position, 0);
    state = data(
      await req("PATCH", "kp", {
        version: state.version,
        operationId: randomUUID(),
        action: "loop",
        loop: false,
      }),
    );
    assert.equal(state.loop, false);
    state = data(
      await req("PATCH", "kp", {
        version: state.version,
        operationId: randomUUID(),
        action: "remove",
        trackId: state.tracks[1].id,
      }),
    );
    assert.equal(state.tracks.length, 1);
    assert.equal(state.currentId, state.tracks[0].id);
    state = data(
      await req("PATCH", "kp", {
        version: state.version,
        operationId: randomUUID(),
        action: "play",
      }),
    );
    await db
      .collection<any>("coc7Scenarios")
      .updateOne({ _id: id }, { $set: { status: "completed" } });
    assert.equal(data(await req("GET", "player")).playing, false);
    const beforeClosed = calls.length;
    const closed = await req("GET", "player", undefined, source);
    assert.equal(closed.statusCode, 409);
    assert.equal(calls.length, beforeClosed);
    assert.equal(
      (
        await req("PATCH", "kp", {
          version: state.version,
          operationId: randomUUID(),
          action: "pause",
        })
      ).statusCode,
      409,
    );
    assert.equal(
      (await db.collection<any>("coc7Music").findOne({ _id: id }))?.tracks[0].songId,
      "1963390642",
    );
  } finally {
    await app.close();
    await db.dropDatabase();
    await client.close();
  }
});
