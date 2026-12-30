import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test, { type TestContext } from "node:test";
import { buildApp } from "../src/app.js";
import { coc7Module } from "../src/coc7/module.js";
import { data, fails, startCandidate } from "./fixtures/music-candidate.js";
import { command, musicClient } from "./fixtures/music-client.js";

type Instance = Awaited<ReturnType<typeof buildApp>>;

async function rehearsal(t: TestContext) {
  // The fixture owns the random database and cleanup. Only the short-lived instances below
  // receive music requests; each closes its Mongo client before the next instance starts.
  const { db, app, investigation, candidate, mock } = await startCandidate(t);
  async function register(name: string) {
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/auth/register",
      payload: {
        email: `${name}@example.test`,
        displayName: `演练-${name}`,
        password: "rollback-test-only-9485!",
      },
    });
    assert.equal(response.statusCode, 201);
    const { user, token } = response.json().data;
    return {
      user,
      on(server: Instance["app"]) {
        const request = async (
          method: "GET" | "PATCH" | "DELETE",
          path: string,
          payload?: object,
        ) =>
          server.inject({
            method,
            url: `/api/v1${path}`,
            headers: { authorization: `Bearer ${token}` },
            payload,
          });
        return { request, ...musicClient(request) };
      },
    };
  }
  const [keeper, player] = await Promise.all([register("keeper"), register("player")]);
  const id = await investigation(keeper.user.id, [player.user.id]);
  const old = `/coc7/scenarios/${id}/music`;
  const rows = db.collection<{ _id: string } & Record<string, unknown>>("coc7Music");
  async function run(
    mode: "ordinary" | "candidate" | "no-source",
    exercise: (server: Instance) => Promise<void>,
  ) {
    const server = await buildApp({
      mongoUri: process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017",
      dbName: db.databaseName,
      modules: [coc7Module],
      installed: [],
      themes: [],
      logger: false,
      openHosting: false,
      tableMusicCandidate:
        mode === "ordinary"
          ? undefined
          : mode === "candidate"
            ? candidate
            : { ...candidate, source: undefined },
    });
    try {
      await exercise(server);
    } finally {
      await server.app.close();
    }
  }
  return { db, investigation, mock, register, keeper, player, id, old, rows, run };
}

test("music upgrade: old receipts, mixed clients, source shutdown and panel rollback share one queue", async (t) => {
  const { db, investigation, mock, keeper, player, id, old, rows, run } = await rehearsal(t);
  const empty = await investigation(keeper.user.id);
  const ended = await investigation(keeper.user.id);
  const looping = await investigation(keeper.user.id);
  await db
    .collection<{ _id: string; status: string }>("coc7Scenarios")
    .updateOne({ _id: ended }, { $set: { status: "completed" } });
  const tracks = ["101", "102"].map((songId) => ({
    id: randomUUID(),
    songId,
    title: `曲目${songId}`,
  }));
  const prior = command(4, "add", { input: "102", title: "曲目102" });
  const anchor = new Date("2025-03-04T00:00:00Z");
  const paused = {
    _id: id,
    version: 8,
    tracks,
    currentId: tracks[1].id,
    playing: false,
    loop: true,
    position: 13.25,
    startedAt: null,
    updatedAt: anchor,
    _ops: { [prior.operationId]: createHash("sha256").update(JSON.stringify(prior)).digest("hex") },
  };
  const running = { ...paused, _id: looping, playing: true, startedAt: anchor };
  await rows.insertMany([paused, running, { ...running, _id: ended }]);
  mock.connected.set(keeper.user.id, "private-marker");
  mock.permitted.set(player.user.id, "listener");
  const add = command(8, "add", { input: "103", title: "曲目103" });
  const bind = command(9, "bind", { provider: "fixture" });
  const play = command(10, "play");
  const unbind = command(11, "unbind");
  const remove = command(12, "remove", { trackId: tracks[0].id });
  let addedId: string;
  let startedAt: string;
  let position: number;
  let revision: string;
  const queued = `${old}/tracks/${tracks[0].id}/source`;
  await run("ordinary", async ({ app }) => {
    const kp = keeper.on(app);
    assert.ok(
      !(await kp.request("GET", "/protocol")).json().data.capabilities.includes("tables.music-v1"),
    );
    const before = data(await kp.request("GET", old));
    assert.deepEqual(before.tracks, tracks);
    assert.equal(before.currentId, tracks[1].id);
    assert.equal(before.position, 13.25);
    assert.equal(before.version, 8);
    assert.equal(data(await kp.request("PATCH", old, prior)).version, 8);
    assert.deepEqual(await rows.findOne({ _id: id }), paused);
  });
  await run("candidate", async ({ app }) => {
    const kp = keeper.on(app),
      listener = player.on(app);
    const host = kp.at(id),
      reader = listener.at(id);
    assert.equal(data(await kp.at(empty).read()).version, 0);
    assert.equal(await rows.findOne({ _id: empty }), null);
    assert.equal(data(await kp.at(ended).read()).playing, false);
    assert.deepEqual(
      data(await kp.request("GET", `/coc7/scenarios/${ended}/music`)).tracks,
      tracks,
    );
    const initial = data(await reader.read());
    assert.equal(initial.currentId, tracks[1].id);
    assert.equal(initial.queueVersion, 8);
    assert.equal(initial.position, 13.25);
    assert.equal(data(await host.binding()).bound, false);
    assert.deepEqual(data(await host.command(prior)), { version: 8 });
    fails(await host.command({ ...prior, title: "other" }), 409, "TABLE_MUSIC_CONFLICT");
    assert.deepEqual(await rows.findOne({ _id: id }), paused);
    const updated = data(await kp.request("PATCH", old, add));
    addedId = updated.tracks[2].id;
    assert.deepEqual(data(await host.command(add)), { version: 9 });
    assert.equal(data(await reader.read()).queueVersion, 9);
    assert.equal(data(await listener.request("GET", queued)).songId, "101");
    fails(await reader.source(tracks[0].id), 409, "TABLE_MUSIC_CURRENT");
    assert.deepEqual(data(await host.consent(bind)), { version: 10 });
    assert.deepEqual(data(await host.command(play)), { version: 11 });
    const legacy = data(await listener.request("GET", old));
    assert.equal(legacy.playing, true);
    assert.equal(legacy.position, 13.25);
    startedAt = legacy.startedAt;
    assert.ok(startedAt);
    assert.equal(data(await kp.request("PATCH", old, play)).version, 11);
    revision = data(await reader.source(tracks[1].id)).sourceRevision;
  });
  await run("no-source", async ({ app }) => {
    const kp = keeper.on(app),
      listener = player.on(app);
    const host = kp.at(id),
      reader = listener.at(id);
    assert.equal(data(await host.binding()).bound, true);
    assert.equal(data(await reader.read()).startedAt, startedAt);
    fails(await reader.source(tracks[1].id), 503, "TABLE_MUSIC_UNAVAILABLE");
    fails(await listener.request("GET", queued), 503, "COC_MUSIC_PROVIDER");
    assert.equal(mock.lookups.length, 2);
    assert.deepEqual(data(await host.consent(unbind)), { version: 12 });
    // Only the panel rolls back: the old client keeps using the candidate's compatibility path.
    const stopped = data(await kp.request("GET", old));
    assert.equal(stopped.playing, false);
    assert.notEqual(stopped.sourceRevision, revision);
    position = stopped.position;
    assert.ok(position >= 13.25);
    fails(await kp.request("PATCH", old, command(11, "play")), 409, "COC_STALE");
    assert.equal(data(await kp.request("PATCH", old, remove)).version, 13);
    assert.equal(data(await kp.request("PATCH", old, prior)).version, 13);
  });
  await run("candidate", async ({ app }) => {
    const kp = keeper.on(app),
      host = kp.at(id);
    for (const action of [prior, add, play, remove])
      assert.deepEqual(data(await host.command(action)), { version: 13 });
    for (const action of [bind, unbind])
      assert.deepEqual(data(await host.consent(action)), { version: 13 });
    assert.equal(data(await host.binding()).bound, false);
    assert.deepEqual(data(await kp.accounts()).accounts[0].tableIds, []);
    const final = data(await player.on(app).request("GET", old));
    assert.deepEqual(final.tracks, [tracks[1], { id: addedId, songId: "103", title: "曲目103" }]);
    assert.equal(final.currentId, tracks[1].id);
    assert.equal(final.playing, false);
    assert.equal(final.position, position);
    assert.deepEqual(data(await host.queue()), {
      queueVersion: 10,
      tracks: [
        { id: tracks[1].id, title: "曲目102" },
        { id: addedId, title: "曲目103" },
      ],
    });
    const loop = data(await kp.at(looping).read());
    assert.equal(loop.startedAt, anchor.toISOString());
    assert.equal(loop.position, 13.25);
    assert.equal(loop.version, 8);
    assert.equal(loop.playing, true);
    assert.equal(data(await kp.at(ended).read()).playing, false);
    assert.equal(await rows.countDocuments(), 3);
    assert.equal(await db.collection("tableMusicStates").countDocuments(), 0);
  });
});

test("music rollback: host ABA and an ordinary restart invalidate consent even without a legacy read", async (t) => {
  const { db, investigation, mock, register, keeper, id, old, run } = await rehearsal(t);
  const next = await register("successor");
  const untouched = await investigation(keeper.user.id);
  const bind = command(1, "bind", { provider: "fixture" });
  const play = command(2, "play");
  const rebind = command(5, "bind", { provider: "fixture" });
  const scenarios = db.collection<{
    _id: string;
    keeperId: string;
    version: number;
    title: string;
  }>("coc7Scenarios");
  mock.connected.set(keeper.user.id, "private-marker");
  let trackId: string;
  let otherTrackId: string;
  await run("candidate", async ({ app, tables }) => {
    const kp = keeper.on(app);
    for (const table of [id, untouched]) {
      const host = kp.at(table);
      data(await host.command(command(0, "add", { input: "104", title: "第四曲" })));
      data(await host.consent(bind));
      data(await host.command(play));
      assert.equal(data(await host.binding()).bound, true);
      assert.equal(data(await host.read()).playing, true);
    }
    const host = kp.at(id);
    trackId = data(await host.read()).currentId;
    otherTrackId = data(await kp.at(untouched).read()).currentId;
    const adapter = tables.module("coc7")!;
    assert.equal(await adapter.transferHost(id, next.user), "moved");
    assert.equal(data(await next.on(app).at(id).binding()).bound, false);
    assert.equal(await adapter.transferHost(id, keeper.user), "moved");
    assert.deepEqual(data(await host.consent(bind)), { version: 5 });
    assert.equal(data(await host.binding()).bound, false);
    assert.equal(data(await host.read()).playing, false);
    assert.deepEqual(data(await host.consent(rebind)), { version: 6 });
    data(await host.command(command(6, "play")));
    assert.equal(data(await host.binding()).bound, true);
  });
  // This is the current build with the candidate disabled, not a historical binary. Even
  // without a user command its first legacy read can mutate playback. Never mix writers.
  await run("ordinary", async ({ app }) => {
    const kp = keeper.on(app);
    assert.ok(!app.hasRoute({ method: "GET", url: "/api/v1/tables/:id/music" }));
    const suspended = data(await kp.request("GET", old));
    assert.equal(suspended.version, 8);
    assert.equal(suspended.playing, false);
    assert.equal(suspended.currentId, trackId);
    fails(await kp.request("PATCH", old, command(7, "play")), 409, "COC_STALE");
    // Simulate unrelated game progress during the maintenance window. Do not restore a dump.
    await scenarios.updateOne({ _id: id }, { $set: { title: "第二幕" }, $inc: { version: 1 } });
  });
  await run("candidate", async ({ app }) => {
    const kp = keeper.on(app);
    for (const [table, version, currentId] of [
      [id, 8, trackId],
      [untouched, 4, otherTrackId],
    ] as const) {
      const host = kp.at(table);
      assert.deepEqual(data(await host.consent(bind)), { version });
      assert.deepEqual(data(await host.command(play)), { version });
      assert.equal(data(await host.binding()).bound, false);
      const state = data(await host.read());
      assert.equal(state.currentId, currentId);
      assert.equal(state.playing, false);
      assert.deepEqual(data(await host.queue()), {
        queueVersion: 1,
        tracks: [{ id: currentId, title: "第四曲" }],
      });
    }
    assert.deepEqual(data(await kp.at(id).consent(rebind)), { version: 8 });
    assert.deepEqual(data(await kp.accounts()).accounts[0], {
      provider: "fixture",
      status: "connected",
      tableIds: [],
    });
    const scenario = await scenarios.findOne({ _id: id });
    assert.equal(scenario?.title, "第二幕");
    assert.equal(scenario?.keeperId, keeper.user.id);
    assert.equal(scenario?.version, 4);
  });
});
