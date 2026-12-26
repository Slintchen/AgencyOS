import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test from "node:test";
import type { Db } from "mongodb";
import { cocMusicStore, legacyMusicDigest, musicCommand } from "../src/coc7/music-store.js";
import {
  createMusicControls,
  legacyMusicContext,
  type MusicAdapter,
} from "../src/platform/music/service.js";
import { moduleStorage } from "../src/platform/storage.js";
import { host, musicDatabase, testMusicStore } from "./fixtures/music-store.js";

const adapter = (db: Db): MusicAdapter => ({
  store: cocMusicStore(moduleStorage(db, { id: "coc7" })),
  catalog: {
    parse: (ref) => ({ provider: "netease", ref }),
    describe: async () => ({ title: "fixture" }),
  },
  legacyDigest: legacyMusicDigest,
});
testMusicStore("coc7", adapter);

test("music: one registration for the bundled instance only; disabled or replaced modules fail closed", async (t) => {
  const db = await musicDatabase(t);
  const owner = { id: "coc7" },
    replacement = { ...owner };
  let current: typeof owner | undefined = owner;
  const context = legacyMusicContext(
    owner,
    () => current,
    async (id) => ({
      module: owner.id,
      table: { id, module: owner.id, status: "active", hostIds: [host.id] },
      of: () => ({ host: true, member: false }),
    }),
  );
  assert.equal(context(replacement).legacyMusic, undefined);
  const register = context(owner).legacyMusic!;
  const music = register(adapter(db));
  assert.throws(() => register(adapter(db)), { reason: "unavailable" });
  current = replacement;
  await assert.rejects(music.read(randomUUID(), host), { reason: "unavailable" });
  current = undefined;
  await assert.rejects(
    music.control(randomUUID(), host, () => assert.fail("no parse when down")),
    { reason: "unavailable" },
  );
  assert.deepEqual(await db.listCollections().toArray(), []);
});

test("CoC7 music: legacy receipts and anchors survive an in-place write; no platform copy", async (t) => {
  const db = await musicDatabase(t);
  const tableId = randomUUID();
  const tracks = ["101", "102"].map((songId) => ({
    id: randomUUID(),
    songId,
    title: `曲目${songId}`,
  }));
  const old = {
    version: 2,
    operationId: randomUUID(),
    action: "add",
    input: "102",
    title: "曲目102",
  };
  const digest = createHash("sha256").update(JSON.stringify(old)).digest("hex");
  const startedAt = new Date("2025-03-04T00:00:00Z");
  const document = {
    _id: tableId,
    version: 6,
    tracks,
    currentId: tracks[1].id,
    playing: true,
    startedAt,
    position: 13.25,
    loop: false,
    updatedAt: startedAt,
    _ops: { [old.operationId]: digest },
    privateMarker: "preserve",
  };
  const rows = db.collection<{ _id: string } & Record<string, unknown>>("coc7Music");
  await rows.insertOne(document);
  const source = adapter(db);
  let changes = 0;
  let ended = false;
  const controls = createMusicControls(
    "coc7",
    async (id) => ({
      module: "coc7",
      table: { id, module: "coc7", hostIds: [host.id], status: ended ? "ended" : "active" },
      of: () => ({ host: true, member: false }),
    }),
    {
      ...source,
      changed: () => {
        changes++;
      },
    },
  );
  const retry = () =>
    controls.control(tableId, host, () =>
      musicCommand.parse({ extra: "discard", ...old, input: " 102 " }),
    );
  const { state } = await retry();
  assert.equal(state.queueVersion, 6);
  assert.deepEqual(state.startedAt, startedAt);
  assert.equal(state.position, 13.25);
  assert.equal(state.currentId, tracks[1].id);
  assert.deepEqual(
    state.tracks.map((t) => t.ref),
    ["101", "102"],
  );
  assert.equal("_ops" in state, false);
  assert.equal("privateMarker" in state, false);
  await assert.rejects(
    controls.control(tableId, host, () => musicCommand.parse({ ...old, title: "different" })),
    { reason: "conflict" },
  );
  assert.deepEqual(await rows.findOne({ _id: tableId }), document);
  assert.equal(changes, 0);
  await controls.control(tableId, host, () => ({
    action: "pause",
    operationId: randomUUID(),
    version: 6,
  }));
  const saved = await rows.findOne({ _id: tableId });
  assert.equal(saved?.version, 7);
  assert.equal(saved?.queueVersion, 6);
  assert.deepEqual(saved?.tracks, tracks);
  assert.equal(saved?.privateMarker, "preserve");
  assert.equal((await source.store.read(tableId, old.operationId)).receipt, digest);
  ended = true;
  assert.equal((await retry()).state.playing, false);
  assert.equal(changes, 1);
  assert.deepEqual(await db.listCollections({ name: "tableMusicStates" }).toArray(), []);
  const bad = { ...state, version: 8, tracks: [{ ...state.tracks[0], provider: "other" }] };
  await assert.rejects(source.store.commit(bad, { operationId: randomUUID(), digest: "bad" }), {
    reason: "reference",
  });
  assert.deepEqual(await rows.findOne({ _id: tableId }), saved);
});
