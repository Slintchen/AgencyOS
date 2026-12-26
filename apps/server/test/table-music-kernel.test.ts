import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import {
  emptyMusic,
  musicAt,
  musicQueue,
  musicReceipt,
  musicSummary,
  nextMusic,
  type MusicCatalog,
  type MusicCommand,
  type MusicState,
} from "../src/platform/music/kernel.js";

const catalog: MusicCatalog = {
  parse: (input) => (input ? { provider: "fixture", ref: input.toLowerCase() } : null),
  describe: async ({ ref }) => ({ title: ref, duration: 12 }),
};
const blank = () => emptyMusic("example", randomUUID(), 0);
const run = (
  state: MusicState,
  seconds: number,
  action: MusicCommand["action"],
  options: Partial<MusicCommand> = {},
) =>
  nextMusic(
    state,
    { operationId: randomUUID(), version: state.version, action, ...options },
    catalog,
    () => seconds * 1000,
  );

test("music: six controls keep queue revisions independent of time and selection", async () => {
  let state = blank();
  await assert.rejects(run(state, 0, "play"), { reason: "selection" });
  await assert.rejects(run(state, 0, "loop"), { reason: "loop" });
  await assert.rejects(run(state, 0, "add"), { reason: "reference" });
  state = await run(state, 0, "add", { input: "A" });
  const first = state.currentId!;
  state = await run(state, 1, "play");
  state = await run(state, 16.5, "pause");
  assert.equal(state.position, 3.5);
  assert.equal(state.startedAt, null);
  state = await run(state, 70, "play");
  assert.equal(state.position, 3.5);
  state = await run(state, 71, "add", { input: "B" });
  assert.equal(state.position, 4.5);
  const second = state.tracks[1].id;
  const before = structuredClone(state);
  const selected = await run(state, 72, "select", { trackId: second });
  assert.deepEqual(state, before);
  assert.equal(selected.position, 0);
  assert.equal(selected.currentId, second);
  state = await run(selected, 75, "loop", { loop: false });
  assert.equal(state.position, 3);
  assert.equal(state.version, 7);
  assert.equal(state.queueVersion, 2);
  state = await run(state, 76, "remove", { trackId: second });
  assert.equal(state.currentId, first);
  assert.equal(state.position, 0);
  assert.equal(state.playing, true);
  state = await run(state, 77, "remove", { trackId: first });
  assert.equal(state.playing, false);
  assert.equal(state.startedAt, null);
  assert.equal(state.currentId, null);
  assert.equal(state.position, 0);
  assert.deepEqual(musicQueue(state), { queueVersion: 4, tracks: [] });
});

test("music: trusted duration ends without a timer, only deliberate play restarts", async () => {
  const added = await run(blank(), 0, "add", { input: "a" });
  const once = await run(added, 1, "loop", { loop: false });
  const playing = await run(once, 2, "play");
  assert.equal(musicAt(playing, 13999).playing, true);
  const end = musicSummary(playing, "generation", 14000);
  assert.equal(end.playing, false);
  assert.equal(end.position, 12);
  assert.equal(end.startedAt, null);
  assert.equal(end.title, "a");
  assert.equal("tracks" in end, false);
  assert.equal("ref" in end, false);
  assert.equal((await run(playing, 15, "loop", { loop: true })).playing, false);
  assert.equal((await run(playing, 18, "play")).position, 0);
  const unknown = {
    ...playing,
    tracks: playing.tracks.map((t) => ({ ...t, duration: undefined })),
  };
  assert.equal(musicAt(unknown, 90000).playing, true);
  assert.equal(musicAt(unknown, 90000, false).playing, false);
  const orphan = { ...playing, currentId: randomUUID() };
  assert.equal(musicAt(orphan, 3000).playing, false);
  await assert.rejects(run(orphan, 3, "play"), { reason: "selection" });
  assert.equal(orphan.tracks.length, 1);
});

test("music: deduplicate by provider and normalized reference before metadata; cap at 30", async () => {
  let state = await run(blank(), 0, "add", { input: "a", title: "t".repeat(110) });
  assert.equal(state.tracks[0].title.length, 100);
  await assert.rejects(run(state, 1, "add", { input: "A" }), { reason: "duplicate" });
  state.tracks[0].provider = "another";
  state = await run(state, 2, "add", { input: "A" });
  for (let i = 2; i < 30; i++) state = await run(state, i, "add", { input: String(i) });
  assert.equal(state.tracks.length, 30);
  await assert.rejects(run(state, 31, "add", { input: "31" }), { reason: "capacity" });
  await assert.rejects(run(state, 32, "remove", { trackId: randomUUID() }), { reason: "track" });
  await assert.rejects(run(state, 33, "play", { version: 0 }), { reason: "stale" });
});

test("music: receipt is scoped and independent of property order", () => {
  const state = blank();
  const command = { action: "play", operationId: randomUUID(), version: 1 } as const;
  const receipt = musicReceipt(state, "host", command);
  assert.deepEqual(
    musicReceipt(state, "host", { version: 1, action: "play", operationId: command.operationId }),
    receipt,
  );
  assert.notDeepEqual(musicReceipt(state, "other", command), receipt);
  assert.notDeepEqual(musicReceipt(blank(), "host", command), receipt);
  assert.notDeepEqual(musicReceipt(state, "host", { ...command, action: "pause" }), receipt);
});
