import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test from "node:test";
import { cocMusicStore, legacyMusicDigest, storedTrack } from "../src/coc7/music-store.js";
import {
  musicCommandSchema,
  musicCommandWithoutImportSchema,
} from "../src/platform/music/contract.js";
import {
  emptyMusic,
  musicReceipt,
  nextMusic,
  type MusicCatalog,
  type MusicCommand,
} from "../src/platform/music/kernel.js";
import { createMusicControls } from "../src/platform/music/service.js";
import type { ModuleStorage } from "../src/sdk/index.js";
import { host } from "./fixtures/music-store.js";

const batch = (ids: string[], version = 0): MusicCommand => ({
  version,
  operationId: randomUUID(),
  action: "import",
  ids,
});
const catalog: MusicCatalog = {
  parse: () => assert.fail("import does not parse individual references"),
  describe: async () => assert.fail("import does not issue individual lookups"),
  importNetease: async (ids) => ids.map((id) => ({ title: `曲目 ${id}`, duration: 65.5 })),
};
const full = Array.from({ length: 30 }, (_, i) => String(i + 1));

test("music import: strict body accepts only 1–30 canonical string ids", () => {
  const body = batch(["999999999999999999"]);
  assert.deepEqual(musicCommandSchema.parse(body), body);
  assert.ok(!musicCommandWithoutImportSchema.safeParse(body).success);
  assert.ok(musicCommandSchema.safeParse(batch(full)).success);
  for (const ids of [
    undefined,
    [],
    [1],
    ["0"],
    ["01"],
    [" 1"],
    ["1e2"],
    ["9".repeat(19)],
    [...full, "31"],
  ])
    assert.ok(!musicCommandSchema.safeParse({ ...body, ids }).success);
  for (const extra of [
    { operationId: "bad" },
    { version: -1 },
    { title: "override" },
    { action: "play" },
  ])
    assert.ok(!musicCommandSchema.safeParse({ ...body, ...extra }).success);
});

test("music import: append in order with one revision and preserve playback", async () => {
  const initial = emptyMusic("coc7", randomUUID(), 0);
  const first = await nextMusic(initial, batch(["7", "2"]), catalog, () => 0);
  assert.deepEqual(initial.tracks, []);
  assert.equal(first.version, 1);
  assert.equal(first.queueVersion, 1);
  assert.equal(first.currentId, first.tracks[0].id);
  assert.equal(first.playing, false);
  assert.equal(first.startedAt, null);
  assert.notEqual(first.tracks[0].id, first.tracks[1].id);
  assert.deepEqual(
    first.tracks.map(({ provider, ref, title, duration }) => ({ provider, ref, title, duration })),
    ["7", "2"].map((ref) => ({ provider: "netease", ref, title: `曲目 ${ref}`, duration: 65.5 })),
  );
  const playing = { ...first, version: 2, playing: true, startedAt: new Date(0) };
  const next = await nextMusic(playing, batch(["4", "1"], 2), catalog, () => 2500);
  assert.equal(next.version, 3);
  assert.equal(next.queueVersion, 2);
  assert.equal(next.playing, true);
  assert.equal(next.currentId, first.currentId);
  assert.equal(next.position, 2.5);
  assert.deepEqual(
    next.tracks.map((t) => t.ref),
    ["7", "2", "4", "1"],
  );
});

test("music import: reject invalid, duplicate and over-capacity batches before lookup", async () => {
  const initial = emptyMusic("coc7", randomUUID());
  const state = await nextMusic(initial, batch(["7"]), catalog);
  const fail = { ...catalog, importNetease: async () => assert.fail("unexpected lookup") };
  await assert.rejects(
    nextMusic(state, batch(["8"], 1), { ...catalog, importNetease: undefined }),
    {
      reason: "unsupported",
    },
  );
  for (const [ids, reason] of [
    [[], "reference"],
    [["8", "09"], "reference"],
    [["8", "8"], "duplicate"],
    [["8", "7"], "duplicate"],
    [full, "capacity"],
  ] as [string[], string][])
    await assert.rejects(nextMusic(state, batch(ids, 1), fail), { reason });
  await assert.rejects(nextMusic(state, batch(["8"]), fail), { reason: "stale" });
  const library = { ...state, tracks: [{ ...state.tracks[0], provider: "library" }] };
  assert.equal((await nextMusic(library, batch(["7"], 1), catalog)).tracks.length, 2);
  assert.equal((await nextMusic(initial, batch(full), catalog)).tracks.length, 30);
});

test("music import: incomplete metadata never commits; retries and reordered ids use one receipt", async () => {
  const tableId = randomUUID();
  let state = emptyMusic("coc7", tableId);
  let digest: string | undefined;
  let commits = 0;
  let calls = 0;
  const controls = createMusicControls(
    "coc7",
    async (id) => ({
      module: "coc7",
      table: { id, module: "coc7", status: "active", hostIds: [host.id] },
      of: () => ({ host: true, member: false }),
    }),
    {
      legacyDigest: legacyMusicDigest,
      catalog: {
        ...catalog,
        async importNetease(ids) {
          assert.deepEqual(ids, ["9", "1"]);
          return ++calls === 1 ? [{ title: "partial" }] : catalog.importNetease!(ids);
        },
      },
      store: {
        read: async () => ({ state, receipt: digest }),
        async commit(next, receipt) {
          commits++;
          state = next;
          digest = receipt?.digest;
          return true;
        },
        pending: () => assert.fail("not a reconciliation"),
      },
    },
  );
  const command = batch(["9", "1"]);
  const send = (body = command) => controls.control(tableId, host, () => body);
  await assert.rejects(send(), { reason: "reference" });
  assert.equal(commits, 0);
  assert.deepEqual(state.tracks, []);
  const first = await send();
  assert.deepEqual(await send(), first);
  await assert.rejects(send({ ...command, ids: ["1", "9"] }), { reason: "conflict" });
  assert.equal(commits, 1);
  assert.equal(calls, 2);
  const old = { version: 0, operationId: randomUUID(), action: "add", input: "9" } as const;
  const bytes = JSON.stringify(["coc7", tableId, host.id, old]);
  assert.equal(
    musicReceipt(state, host.id, old).digest,
    `v1:${createHash("sha256").update(bytes).digest("hex")}`,
  );
});

test("music import: CoC7 storage round-trips known duration alongside legacy tracks", async () => {
  const initial = emptyMusic("coc7", randomUUID());
  const state = await nextMusic(initial, batch(["1", "2"]), catalog);
  delete state.tracks[1].duration;
  const tracks = state.tracks.map(storedTrack);
  assert.equal(tracks[0].duration, 65.5);
  assert.ok(!("duration" in tracks[1]));
  const store = cocMusicStore({
    collection: () => ({ findOne: async () => ({ ...state, tracks }) }),
  } as unknown as ModuleStorage);
  assert.deepEqual((await store.read(state.tableId)).state.tracks, state.tracks);
});
