import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { defineModule, sdkVersion } from "../src/sdk/index.js";
import { data, fails, fakeUrl, startCandidate } from "./fixtures/music-candidate.js";
import { command } from "./fixtures/music-client.js";

test("music candidate: both clients serialize a single CoC7 queue and replay each other's writes", async (t) => {
  const { db, actor, app, investigation, mock } = await startCandidate(t);
  const [kp, player, outsider] = await Promise.all(["host", "player", "other"].map(actor));
  const id = await investigation(kp.id, [player.id]);
  const other = await investigation(outsider.id);
  const old = `/coc7/scenarios/${id}/music`;
  const path = `/tables/${id}/music`;
  const host = kp.at(id),
    reader = player.at(id);
  const protocol = (await kp.request("GET", "/protocol")).json().data;
  assert.ok(protocol.capabilities.includes("tables.music-v1"));
  assert.equal(protocol.contractVersion, "1.62.0");
  assert.equal(protocol.minimumClientContract, "1.0.0");
  const modules = (await kp.request("GET", "/modules")).json().data;
  assert.equal(modules.modules[0].tables.features.music, true);
  const spec = (await kp.request("GET", "/openapi.json")).json();
  assert.ok(spec["x-socket-io"].serverEvents["table:music"]);
  const operations = Object.entries(spec.paths).filter(([key]) =>
    /^\/(tables\/\{id\}|me)\/music/.test(key),
  );
  assert.equal(operations.flatMap(([, methods]) => Object.keys(methods as object)).length, 8);
  assert.equal((await app.inject({ url: `/api/v1${path}` })).statusCode, 401);
  assert.equal(data(await reader.read()).version, 0);
  assert.equal(await db.collection("coc7Music").countDocuments(), 0);
  fails(await kp.request("GET", `${path}?since=0&since=0`), 400, "VALIDATION_ERROR");
  fails(await kp.at(randomUUID()).read(), 404, "TABLE_NOT_FOUND");
  fails(await outsider.at(id).read(0), 403, "TABLE_MUSIC_SEAT");
  fails(await kp.at(other).queue(), 403, "TABLE_MUSIC_SEAT");
  fails(await reader.queue(), 403, "TABLE_HOST_REQUIRED");
  fails(await reader.command(command(0, "play")), 403, "TABLE_HOST_REQUIRED");
  fails(
    await reader.consent(command(0, "bind", { provider: "fixture" })),
    403,
    "TABLE_HOST_REQUIRED",
  );
  fails(await host.command(command(0, "play", { url: fakeUrl })), 400, "VALIDATION_ERROR");
  fails(await host.command(command(0, "add", { input: fakeUrl })), 400, "TABLE_MUSIC_REFERENCE");
  const add = command(0, "add", { input: "123", title: " A " });
  const first = data(await kp.request("PATCH", old, add));
  assert.equal(first.version, 1);
  assert.deepEqual(data(await host.command(add)), { version: 1 });
  fails(await host.command({ ...add, input: "456" }), 409, "TABLE_MUSIC_CONFLICT");
  fails(await host.command(command(0, "play")), 409, "TABLE_MUSIC_STALE");
  const second = command(1, "add", { input: "456", title: "B" });
  const replies = await Promise.all([host.command(second), host.command(second)]);
  for (const response of replies) assert.deepEqual(data(response), { version: 2 });
  const legacy = data(await kp.request("PATCH", old, second));
  assert.equal(legacy.version, 2);
  assert.equal(legacy.queueVersion, undefined);
  const [a, b] = legacy.tracks;
  assert.deepEqual(data(await host.queue()), {
    queueVersion: 2,
    tracks: [
      { id: a.id, title: "A" },
      { id: b.id, title: "B" },
    ],
  });
  assert.deepEqual(data(await reader.read(2)), { unchanged: true, version: 2 });
  assert.equal(data(await reader.read(5)).title, "A");
  fails(await reader.source(b.id), 409, "TABLE_MUSIC_CURRENT");
  const queued = () => player.request("GET", `${old}/tracks/${b.id}/source`);
  fails(await queued(), 503, "COC_MUSIC_UNAVAILABLE");
  assert.equal(mock.lookups.length, 0);
  mock.permitted.set(player.id, "allowed");
  assert.equal(data(await queued()).songId, "456");
  assert.deepEqual(data(await host.command(command(2, "play"))), { version: 3 });
  fails(await reader.source(b.id), 409, "TABLE_MUSIC_CURRENT");
  fails(await outsider.at(id).source(a.id), 403, "TABLE_MUSIC_SEAT");
  fails(await outsider.at(other).source(a.id), 404, "TABLE_MUSIC_TRACK");
  assert.equal(data(await reader.source(a.id)).url, fakeUrl);
  assert.equal(data(await reader.read(2)).queueVersion, 2);
  assert.equal(data(await player.request("GET", old)).playing, true);
  assert.equal(await db.collection("tableMusicStates").countDocuments(), 0);
  assert.equal(await db.collection("coc7Music").countDocuments(), 1);
});

test(
  "music candidate: one switch, six distinct listeners, measured serialized payloads including old notice",
  { timeout: 30000 },
  async (t) => {
    const { actor, io, db, investigation, mock } = await startCandidate(t);
    const users = await Promise.all(Array.from({ length: 6 }, (_, i) => actor(`actor${i}`)));
    const id = await investigation(
      users[0].id,
      users.slice(1).map((user) => user.id),
    );
    const tracks = Array.from({ length: 30 }, (_, i) => ({
      id: randomUUID(),
      songId: String(1000000000 + i),
      title: `模拟场景配乐${String(i + 1).padStart(2, "0")}`,
    }));
    const now = new Date();
    await db.collection<{ _id: string } & Record<string, unknown>>("coc7Music").insertOne({
      _id: id,
      version: 34,
      queueVersion: 8,
      tracks,
      playing: true,
      loop: true,
      position: 0,
      currentId: tracks[0].id,
      startedAt: now,
      updatedAt: now,
    });
    // Replace only Socket.IO's final transport. The application creates and filters both events.
    const delivered: string[] = [];
    let complete!: () => void;
    const done = new Promise<void>((resolve) => {
      complete = resolve;
    });
    const sockets = users.map(({ user }) => ({
      data: { user },
      emit(name: string, payload: unknown) {
        delivered.push("42" + JSON.stringify([name, payload]));
        if (delivered.length === 12) complete();
      },
    }));
    t.mock.method(io, "in", (room: string) => ({
      fetchSockets: async () => (room === `table:${id}` ? sockets : []),
    }));
    const body = command(34, "select", { trackId: tracks[1].id });
    const receipt = await users[0].at(id).command(body);
    assert.deepEqual(data(receipt), { version: 35 });
    await done;
    const [summary, notice] = [delivered[0], delivered[6]];
    assert.deepEqual(delivered, [...Array(6).fill(summary), ...Array(6).fill(notice)]);
    const [event, view] = JSON.parse(summary.slice(2));
    assert.equal(event, "table:music");
    assert.equal(view.currentId, tracks[1].id);
    assert.equal(view.queueVersion, 8);
    assert.equal(view.version, 35);
    assert.doesNotMatch(summary, /tracks|songId|owner|account|_ops|url|fixture/);
    assert.deepEqual(JSON.parse(notice.slice(2)), [
      "coc7:changed",
      { tableId: id, topic: "music" },
    ]);
    const sources = await Promise.all(
      users.map(async (user) => {
        mock.permitted.set(user.id, randomUUID());
        const response = await user.at(id).source(view.currentId);
        assert.equal(data(response).sourceRevision, view.sourceRevision);
        return response.rawPayload.length;
      }),
    );
    assert.equal(mock.lookups.length, 6);
    assert.equal(new Set(mock.lookups.map((v) => v.listenerId)).size, 6);
    const sizes = [
      receipt.rawPayload.length,
      Buffer.byteLength(summary),
      Buffer.byteLength(notice),
      ...sources,
    ];
    const bytes = sizes[0] + 6 * (sizes[1] + sizes[2]) + sources.reduce((a, b) => a + b);
    t.diagnostic(
      `receipt, summary, notice, six sources: ${sizes.join(", ")} bytes; total ${bytes}`,
    );
    assert.ok(bytes <= 5000);
    assert.deepEqual(data(await users[0].at(id).command(body)), { version: 35 });
    assert.equal(delivered.length, 12);
  },
);

test("music candidate: a minimal generic module without CoC7, omitted and disabled switches, no source", async (t) => {
  const example = (id: string, music?: boolean) =>
    defineModule({
      id,
      name: id,
      version: "1.0.0",
      sdk: music ? sdkVersion : "0.3.13",
      routePrefixes: [`/${id}`],
      capabilities: [],
      tables: {
        openHosting: false,
        generic: {},
        ...(music !== undefined && { features: { music } }),
      },
      dice: { freeRolls: false },
      async register() {
        return {};
      },
    });
  const { db, actor, mock } = await startCandidate(t, [
    example("example", true),
    example("old"),
    example("silent", false),
  ]);
  const host = await actor("host");
  const docs = db.collection<{ _id: string } & Record<string, unknown>>("genericTables");
  for (const module of ["old", "silent", "example"]) {
    const id = randomUUID();
    await docs.insertOne({
      _id: id,
      module,
      kind: "example",
      title: "fixture",
      status: "active",
      version: 1,
      createdBy: host.id,
      createdAt: new Date(),
      hostIds: [host.id],
      participantIds: [],
      playedBy: [],
    });
    const music = host.at(id);
    const add = command(0, "add", { input: "signal-1" });
    if (module !== "example") {
      fails(await music.read(), 404, "TABLE_MUSIC_UNSUPPORTED");
      fails(await music.command(add), 404, "TABLE_MUSIC_UNSUPPORTED");
      continue;
    }
    assert.deepEqual(data(await music.command(add)), { version: 1 });
    assert.deepEqual(data(await music.command(command(1, "loop", { loop: false }))), {
      version: 2,
    });
    assert.deepEqual(data(await music.command(command(2, "play"))), { version: 3 });
    const before = data(await music.read());
    assert.equal(before.title, "signal-1");
    fails(await music.source(before.currentId), 403, "TABLE_MUSIC_DENIED");
    assert.equal(mock.lookups.length, 0);
    await db
      .collection<{ _id: string; startedAt: Date }>("tableMusicStates")
      .updateOne({ _id: id }, { $set: { startedAt: new Date(0) } });
    const ended = data(await music.read(3));
    assert.equal(ended.playing, false);
    assert.equal(ended.position, 12);
    assert.deepEqual(data(await music.read(4)), { unchanged: true, version: 4 });
  }
  assert.equal(await db.collection("tableMusicStates").countDocuments(), 1);
  assert.equal(await db.collection("coc7Music").countDocuments(), 0);
});
