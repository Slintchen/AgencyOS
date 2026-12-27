import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { createTableMusic } from "../src/platform/music/runtime.js";
import { createTableService, type TableProjection } from "../src/platform/tables.js";
import {
  candidateFixture,
  data,
  fails,
  fakeUrl,
  startCandidate,
} from "./fixtures/music-candidate.js";
import { command } from "./fixtures/music-client.js";
import { host, musicDatabase, player } from "./fixtures/music-store.js";

const bind = (version: number) => command(version, "bind", { provider: "fixture" });
const add = (version: number) => command(version, "add", { input: "123", title: "fixture" });

test("music consent: explicit per table, local revocation across tables and former keeper cleanup", async (t) => {
  const { actor, mock, db, investigation } = await startCandidate(t);
  const kp = await actor("keeper"),
    former = await actor("former");
  const id = await investigation(kp.id, [former.id]);
  const other = await investigation(kp.id);
  const a = kp.at(id),
    b = kp.at(other);
  mock.connected.set(kp.id, "private-marker");
  mock.connected.set(former.id, "another");
  const accounts = db.collection<{ _id: string } & Record<string, unknown>>("coc7MusicAccounts");
  for (const user of [kp, former])
    await accounts.insertOne({
      _id: user.id,
      revision: randomUUID(),
      encrypted: { data: "private-marker" },
      nickname: "private-marker",
      vipType: 99,
    });
  const initial = data(await kp.accounts());
  assert.deepEqual(initial.accounts, [
    { provider: "fixture", status: "connected", tableIds: [] },
    { provider: "netease", status: "cleanup-only", tableIds: [] },
  ]);
  fails(await former.request("GET", "/coc7/music/account"), 403, "COC_KEEPER");
  assert.deepEqual(data(await former.remove("netease")), { removed: true });
  assert.deepEqual(data(await former.remove("netease")), { removed: true });
  assert.equal((await accounts.findOne({ _id: former.id }))?.encrypted, undefined);
  assert.ok((await accounts.findOne({ _id: kp.id }))?.encrypted);
  fails(await kp.remove("missing"), 503, "TABLE_MUSIC_UNAVAILABLE");
  fails(await a.consent(command(0, "bind", { provider: "netease" })), 409, "TABLE_MUSIC_ACCOUNT");
  assert.deepEqual(data(await a.binding()), {
    bound: false,
    version: 0,
    provider: null,
    scope: null,
  });
  const first = bind(0);
  assert.deepEqual(data(await a.consent(first)), { version: 1 });
  assert.deepEqual(data(await a.consent(first)), { version: 1 });
  fails(await a.consent({ ...first, provider: "other" }), 409, "TABLE_MUSIC_CONFLICT");
  fails(
    await a.command({ ...command(1, "play"), operationId: first.operationId }),
    409,
    "TABLE_MUSIC_CONFLICT",
  );
  assert.deepEqual(data(await a.binding()), {
    version: 1,
    bound: true,
    provider: "fixture",
    scope: "catalog",
  });
  assert.equal(data(await b.binding()).bound, false);
  assert.deepEqual(data(await kp.accounts()).accounts[0].tableIds, [id]);
  assert.deepEqual(data(await former.accounts()).accounts[0].tableIds, []);
  data(await b.consent(bind(0)));
  data(await a.command(add(1)));
  data(await a.command(command(2, "play")));
  const before = data(await a.read());
  // A host's connected account never grants a player playback.
  fails(await former.at(id).source(before.currentId), 403, "TABLE_MUSIC_DENIED");
  assert.deepEqual(data(await a.consent(command(3, "unbind"))), { version: 4 });
  const after = data(await a.read(3));
  assert.equal(after.playing, false);
  assert.equal(after.queueVersion, before.queueVersion);
  assert.notEqual(after.sourceRevision, before.sourceRevision);
  assert.deepEqual(data(await kp.accounts()).accounts[0].tableIds, [other]);
  data(await a.consent(bind(4)));
  data(await a.command(command(5, "play")));
  assert.deepEqual(data(await kp.remove("fixture")), { removed: true });
  assert.equal(mock.connected.get(former.id), "another");
  assert.equal(data(await a.binding()).bound, false);
  assert.equal(data(await b.binding()).bound, false);
  assert.equal(data(await a.read(6)).playing, false);
  assert.deepEqual(data(await a.read(7)), { version: 7, unchanged: true });
  assert.deepEqual(data(await kp.remove("fixture")), { removed: true });
  assert.equal(data(await a.read()).version, 7);
});

test("music in flight: listener revision, replacement, handover ABA, departure and closing win", async (t) => {
  const { actor, mock, db, tables, investigation } = await startCandidate(t);
  const kp = await actor("keeper"),
    listener = await actor("player"),
    other = await actor("newhost");
  const id = await investigation(kp.id, [listener.id]);
  const a = kp.at(id),
    b = listener.at(id);
  mock.connected.set(kp.id, "one");
  mock.permitted.set(listener.id, "first");
  data(await a.command(add(0)));
  data(await a.consent(bind(1)));
  data(await a.command(command(2, "play")));
  const { currentId, sourceRevision } = data(await b.read());
  const pending = (fn: () => Promise<unknown>) => {
    mock.answer = async () => {
      await fn();
      return { kind: "allowed", url: fakeUrl };
    };
    return b.source(currentId);
  };
  fails(
    await pending(async () => mock.permitted.set(listener.id, "second")),
    403,
    "TABLE_MUSIC_DENIED",
  );
  fails(
    await pending(async () => mock.connected.set(kp.id, "replacement")),
    409,
    "TABLE_MUSIC_STALE",
  );
  const stopped = data(await b.read(3));
  assert.equal(stopped.playing, false);
  assert.equal(stopped.queueVersion, 1);
  assert.notEqual(stopped.sourceRevision, sourceRevision);
  data(await a.consent(bind(4)));
  data(await a.command(command(5, "play")));
  const adapter = tables.module("coc7")!;
  fails(
    await pending(async () => {
      assert.equal(await adapter.transferHost(id, other.user), "moved");
      assert.equal(data(await other.at(id).binding()).bound, false);
      assert.equal(await adapter.transferHost(id, kp.user), "moved");
    }),
    409,
    "TABLE_MUSIC_STALE",
  );
  assert.equal(data(await a.binding()).bound, false);
  assert.equal(data(await b.read(6)).playing, false);
  data(await a.consent(bind(8)));
  await adapter.transferHost(id, kp.user);
  assert.equal(data(await a.binding()).bound, true);
  data(await a.command(command(9, "play")));
  fails(await pending(() => a.command(command(10, "pause"))), 409, "TABLE_MUSIC_STALE");
  data(await a.command(command(11, "play")));
  const rows = db.collection<{ _id: string; status: string; participants: { userId: string }[] }>(
    "coc7Scenarios",
  );
  fails(
    await pending(() => rows.updateOne({ _id: id }, { $set: { participants: [] } })),
    403,
    "TABLE_MUSIC_SEAT",
  );
  await rows.updateOne({ _id: id }, { $set: { participants: [{ userId: listener.id }] } });
  fails(
    await pending(async () => {
      await rows.updateOne({ _id: id }, { $set: { status: "completed" } });
      await tables.refresh("coc7", id);
      await tables.refresh("coc7", id);
    }),
    409,
    "TABLE_STATUS",
  );
  assert.equal(data(await b.read(12)).playing, false);
  assert.deepEqual(data(await b.read(13)), { version: 13, unchanged: true });
  fails(await a.binding(), 409, "TABLE_STATUS");
  fails(await a.queue(), 409, "TABLE_STATUS");
  fails(await a.command(command(13, "play")), 409, "TABLE_STATUS");
  const legacy = `/coc7/scenarios/${id}/music`;
  assert.equal(data(await listener.request("GET", legacy)).tracks[0].id, currentId);
  fails(
    await listener.request("GET", `${legacy}/tracks/${currentId}/source`),
    409,
    "COC_MUSIC_CLOSED",
  );
});

test("music in flight: no provider fallback or late grant across the last permission callback", async (t) => {
  const { actor, mock, investigation, candidate } = await startCandidate(t);
  const kp = await actor("owner"),
    listener = await actor("listener");
  const id = await investigation(kp.id, [listener.id]);
  const controls = kp.at(id);
  data(await controls.command(add(0)));
  data(await controls.command(command(1, "play")));
  const { currentId } = data(await controls.read());
  const source = () => listener.at(id).source(currentId);
  const queued = () =>
    listener.request("GET", `/coc7/scenarios/${id}/music/tracks/${currentId}/source`);
  const provider = candidate.source!;
  delete candidate.source;
  fails(await source(), 503, "TABLE_MUSIC_UNAVAILABLE");
  fails(await queued(), 503, "COC_MUSIC_PROVIDER");
  candidate.source = provider;
  provider.permission = async () => {
    throw new Error("private-marker");
  };
  fails(await source(), 503, "TABLE_MUSIC_UNAVAILABLE");
  fails(await queued(), 503, "COC_MUSIC_PROVIDER");
  assert.equal(mock.lookups.length, 0);
  let calls = 0;
  provider.permission = async () => {
    if (++calls === 2) data(await controls.command(command(2, "pause")));
    return "permission";
  };
  fails(await source(), 409, "TABLE_MUSIC_STALE");
  assert.equal(data(await controls.read()).playing, false);
  assert.equal(mock.lookups.length, 1);
});

test("music sources: distinguish permission, temporary failures and rate limits without leaking provider details", async (t) => {
  const { actor, mock, investigation } = await startCandidate(t);
  const kp = await actor("owner");
  const id = await investigation(kp.id);
  const a = kp.at(id);
  mock.permitted.set(kp.id, "test");
  data(await a.command(add(0)));
  data(await a.command(command(1, "play")));
  const { currentId } = data(await a.read());
  const source = () => a.source(currentId);
  for (const kind of ["denied", "trial", "expired"] as const) {
    mock.answer = async () => ({ kind });
    fails(await source(), 403, "TABLE_MUSIC_DENIED");
  }
  for (const url of [
    "http://audio.invalid/",
    "https://other.invalid/",
    "https://user@audio.invalid/",
    "invalid",
  ]) {
    mock.answer = async () => ({ kind: "allowed", url });
    fails(await source(), 403, "TABLE_MUSIC_DENIED");
  }
  mock.answer = async () => ({ kind: "allowed", url: fakeUrl, expiresAt: new Date(0) });
  fails(await source(), 403, "TABLE_MUSIC_DENIED");
  mock.answer = async () => {
    throw new Error("private-marker");
  };
  fails(await source(), 503, "TABLE_MUSIC_UNAVAILABLE");
  mock.answer = async () => ({ kind: "rate" });
  const limited = await source();
  fails(limited, 429, "TABLE_MUSIC_RATE");
  assert.equal(limited.headers["retry-after"], "30");
  mock.answer = async () => ({ kind: "allowed", url: fakeUrl });
  for (let i = 10; i < 30; i++) data(await source());
  const local = await source();
  fails(local, 429, "REQUEST_ERROR");
  assert.ok(Number(local.headers["retry-after"]) > 0);
  assert.equal(mock.lookups.length, 30);
  assert.equal(data(await a.read()).playing, true);
});

test("music startup: resume unchanged, invalidate disabled module, reconcile interrupted closure once", async (t) => {
  const db = await musicDatabase(t);
  const { mock, candidate } = candidateFixture();
  mock.connected.set(host.id, "test");
  const tables = await createTableService(db);
  const id = randomUUID();
  const table: TableProjection = {
    id,
    module: "demo",
    kind: "demo",
    title: "demo",
    status: "active",
    hostIds: [host.id],
    participantIds: [player.id],
    createdBy: host.id,
    createdAt: new Date(),
    musicHostTerm: 0,
  };
  tables.registerModule({
    id: "demo",
    load: async () => table,
    transferHost: async () => "missing",
  });
  await tables.sync(table);
  const events: number[] = [];
  const start = async (enabled = true, ids = ["demo"]) => {
    const runtime = createTableMusic(db, {
      owner: { id: "legacy" },
      tables,
      running: () => ({}),
      available: () => (enabled ? "on" : "off"),
      candidate,
      push: async (summary) => {
        events.push(summary.version);
      },
      failed: () => assert.fail("recovery"),
    });
    await runtime.recover(ids);
    return runtime;
  };
  const first = await (await start()).forTable(id);
  await first.control(id, host, () => ({
    operationId: randomUUID(),
    action: "add",
    input: "signal-1",
    version: 0,
  }));
  await first.control(id, host, () => ({
    operationId: randomUUID(),
    action: "bind",
    provider: "fixture",
    version: 1,
  }));
  const { state } = await first.control(id, host, () => ({
    operationId: randomUUID(),
    action: "play",
    version: 2,
  }));
  const restart = await (await start()).forTable(id);
  assert.deepEqual((await restart.read(id, host)).state, state);
  const disabled = await start(false);
  await assert.rejects(disabled.forTable(id), { reason: "unsupported" });
  const recovered = await (await start()).forTable(id);
  const stopped = (await recovered.read(id, host)).state;
  assert.equal(stopped.binding, null);
  assert.equal(stopped.playing, false);
  assert.equal(stopped.currentId, state.currentId);
  const unbound = await recovered.control(id, host, () => ({
    operationId: randomUUID(),
    action: "play",
    version: 4,
  }));
  // A table using independently permitted playback has no host account to invalidate.
  const continued = await (await start()).forTable(id);
  assert.deepEqual((await continued.read(id, player)).state, unbound.state);
  await start(false, []); // Even an absent module (no adapter to sweep) invalidates playback.
  assert.deepEqual(events, [1, 2, 3, 4, 5]);
  const restored = await (await start()).forTable(id);
  const paused = (await restored.read(id, player)).state;
  assert.equal(paused.playing, false);
  assert.equal(paused.version, 6);
  assert.notEqual(paused.sourceRevision, unbound.state.sourceRevision);
  assert.deepEqual(paused.tracks, unbound.state.tracks);
  assert.equal(paused.queueVersion, unbound.state.queueVersion);
  await restored.control(id, host, () => ({
    operationId: randomUUID(),
    action: "play",
    version: 6,
  }));
  table.status = "ended";
  await start();
  await start();
  assert.deepEqual(events, [1, 2, 3, 4, 5, 6, 7, 8]);
});
