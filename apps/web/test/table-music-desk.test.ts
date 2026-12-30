import assert from "node:assert/strict";
import test from "node:test";
import { ApiError } from "../src/api";
import { createMusicDesk, emptyDesk } from "../src/platform/music/desk";
import type { MusicApi, MusicCommand, MusicSummary } from "../src/platform/music/protocol";

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
const state = (version: number, queueVersion = 1, sourceRevision = "a"): MusicSummary => ({
  version,
  queueVersion,
  sourceRevision,
  tableId: "room",
  module: "other",
  currentId: "track",
  title: "模拟曲目",
  playing: false,
  startedAt: null,
  position: 0,
  loop: true,
  serverTime: new Date().toISOString(),
});
function setup(library = false) {
  let view = emptyDesk;
  let queueVersion = 1;
  let numQueue = 0,
    personal = 0,
    checks = 0,
    revoked = false;
  const commands: MusicCommand[] = [];
  const receipts: number[] = [];
  const api: Pick<MusicApi, "command" | "accounts" | "binding" | "queue"> = {
    queue: async () => {
      numQueue++;
      return { queueVersion, tracks: [] };
    },
    accounts: async () => {
      personal++;
      return [];
    },
    binding: async () => ({ bound: false, scope: null, provider: null, version: 1 }),
    command: async (body) => {
      commands.push(body);
      return body.version + 1;
    },
  };
  const desk = createMusicDesk({
    api,
    library,
    changed: (v) => {
      view = v;
    },
    receipt: (v) => receipts.push(v),
    check: async () => {
      checks++;
      return true;
    },
    revoked: () => {
      revoked = true;
      desk.dispose();
    },
  });
  desk.update(state(1));
  return {
    api,
    desk,
    commands,
    receipts,
    get view() {
      return view;
    },
    set queue(v: number) {
      queueVersion = v;
    },
    counts: () => [numQueue, personal, checks],
    get revoked() {
      return revoked;
    },
  };
}

test("host desk: no hidden list fetch, separate queue and consent invalidation, cached reopen", async () => {
  const h = setup();
  assert.deepEqual(h.counts(), [0, 0, 0]);
  await h.desk.expand(true);
  await settle();
  assert.deepEqual(h.counts(), [1, 1, 1]);
  h.desk.update(state(2));
  h.desk.update(state(3));
  await settle();
  assert.deepEqual(h.counts(), [1, 1, 1]);
  h.desk.update(state(4, 1, "b"));
  await settle();
  assert.deepEqual(h.counts(), [1, 2, 1]);
  h.queue = 2;
  h.desk.update(state(5, 2, "b"));
  await settle();
  assert.deepEqual(h.counts(), [2, 2, 1]);
  await h.desk.expand(false);
  assert.equal(h.view.accounts, undefined);
  await h.desk.expand(true);
  await settle();
  assert.deepEqual(h.counts(), [2, 3, 2]);
  await h.desk.expand(false);
  h.queue = 3;
  h.desk.update(state(6, 3, "b"));
  assert.deepEqual(h.counts(), [2, 3, 2]);
  await h.desk.expand(true);
  await settle();
  assert.deepEqual(h.counts(), [3, 4, 3]);
  assert.equal(h.view.queue?.queueVersion, 3);
  h.desk.dispose();
});

test("host desk: public library never requests account or binding details", async () => {
  const h = setup(true);
  let bindings = 0;
  h.api.binding = async () => {
    bindings++;
    return { bound: false, scope: null, provider: null, version: 1 };
  };
  await h.desk.expand(true);
  await settle();
  h.desk.update(state(2, 1, "b"));
  await settle();
  assert.deepEqual(h.counts(), [1, 0, 1]);
  assert.equal(bindings, 0);
  assert.ok(h.view.queue);
  h.desk.dispose();
});

test("host desk: an unavailable account list does not prevent local unbinding", async () => {
  const h = setup();
  h.api.accounts = async () => {
    throw new ApiError("private", 503);
  };
  h.api.binding = async () => ({ bound: true, version: 1, provider: "fixture", scope: "catalog" });
  await h.desk.expand(true);
  await settle();
  assert.ok(h.view.problem);
  assert.equal(h.view.binding?.bound, true);
  assert.ok(h.view.queue);
  assert.ok(await h.desk.send({ action: "unbind" }));
  h.desk.dispose();
});

test("host desk: abort stale queue reads on newer revisions and hide personal views on collapse", async () => {
  const h = setup();
  const old = Promise.withResolvers<{ queueVersion: number; tracks: [] }>();
  let prior: AbortSignal | undefined;
  h.api.queue = async (signal) => {
    prior = signal;
    return old.promise;
  };
  await h.desk.expand(true);
  h.api.queue = async () => ({ queueVersion: 3, tracks: [] });
  h.desk.update(state(7, 3));
  assert.equal(prior?.aborted, true);
  old.resolve({ queueVersion: 1, tracks: [] });
  await settle();
  assert.equal(h.view.queue?.queueVersion, 3);
  await h.desk.expand(false);
  assert.equal(h.view.binding, undefined);
  h.desk.dispose();
});

test("host desk: unknown commit only retries the exact body; receipt blocks stale edits until its event", async () => {
  const h = setup();
  h.api.command = async (body) => {
    h.commands.push({ ...body });
    if (h.commands.length === 1) throw new ApiError("private", 0);
    return 4;
  };
  assert.equal(await h.desk.send({ action: "add", input: "123" }), false);
  h.desk.update(state(3));
  assert.ok(h.view.retry);
  assert.doesNotMatch(h.view.feedback, /private/);
  assert.equal(await h.desk.send({ action: "play" }), false);
  assert.ok(await h.desk.send());
  assert.equal(h.commands.length, 2);
  assert.deepEqual(h.commands[1], h.commands[0]);
  assert.equal(h.commands[1].version, 1);
  assert.deepEqual(h.receipts, [4]);
  assert.equal(h.view.busy, true);
  h.desk.update(state(4));
  assert.equal(h.view.busy, false);
  h.desk.dispose();
});

test("host desk: 409 rechecks without resubmission, rate limit and loss of host privilege", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const h = setup();
  h.api.command = async () => {
    throw new ApiError("private", 409, "TABLE_MUSIC_STALE");
  };
  assert.equal(await h.desk.send({ action: "play" }), false);
  assert.deepEqual(h.counts(), [0, 0, 1]);
  assert.equal(h.view.retry, false);
  h.api.command = async () => {
    throw new ApiError("private", 429, "", undefined, 35000);
  };
  await h.desk.send({ action: "pause" });
  t.mock.timers.tick(34999);
  assert.ok(h.view.busy);
  t.mock.timers.tick(1);
  assert.ok(!h.view.busy);
  h.api.command = async () => {
    throw new ApiError("private", 403, "TABLE_HOST_REQUIRED");
  };
  await h.desk.send({ action: "bind", provider: "fixture" });
  assert.equal(h.revoked, true);
  assert.equal(await h.desk.send({ action: "unbind" }), false);
});
