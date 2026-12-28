import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { ApiError } from "../src/api";
import { createMusicFeed, type MusicObserver } from "../src/platform/music/feed";
import type { MusicApi, MusicSummary } from "../src/platform/music/protocol";

const tableId = "00000000-0000-4000-8000-000000000001";
function state(version: number): MusicSummary {
  return {
    tableId,
    module: "room",
    version,
    queueVersion: 1,
    currentId: "00000000-0000-4000-8000-000000000002",
    title: "模拟提示",
    playing: true,
    loop: true,
    position: 0,
    startedAt: "2026-01-01T00:00:00.000Z",
    serverTime: new Date().toISOString(),
    sourceRevision: "00000000-0000-4000-8000-000000000000",
  };
}
function setup(t: TestContext, live = true, active = true) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.UTC(2026, 0, 1) });
  const calls: (number | undefined)[] = [];
  const applied: MusicSummary[] = [];
  const problems: string[] = [];
  let sink: MusicObserver | undefined;
  let revoked = false;
  let read: MusicApi["summary"] = async (since) => (since === undefined ? state(1) : null);
  const feed = createMusicFeed({
    tableId,
    module: "room",
    active,
    online: true,
    random: () => 0.5,
    channel(id, observer) {
      assert.equal(id, tableId);
      sink = observer;
      sink.live(live);
      return () => {
        sink = undefined;
      };
    },
    read: (since, signal) => {
      calls.push(since);
      return read(since, signal);
    },
    apply: (s) => applied.push(s),
    problem: (message) => problems.push(message),
    revoked: () => {
      revoked = true;
    },
  });
  t.after(feed.dispose);
  async function tick(ms: number) {
    t.mock.timers.tick(ms);
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  return {
    feed,
    calls,
    applied,
    problems,
    tick,
    handler(fn: typeof read) {
      read = fn;
    },
    get sink() {
      return sink!;
    },
    get revoked() {
      return revoked;
    },
  };
}

test("music feed: push wins over receipts in either order; duplicate, cross-table and late HTTP never rewind", async (t) => {
  const h = setup(t);
  await h.tick(0);
  h.feed.receipt(2);
  await h.tick(1999);
  h.sink.event(state(2));
  h.sink.event(state(2));
  h.sink.event(state(5));
  h.feed.receipt(5);
  h.sink.event(state(3));
  h.sink.event({ ...state(10), module: "other" });
  h.sink.event({ ...state(10), tableId: "other" });
  await h.tick(100000);
  assert.deepEqual(h.calls, [undefined]);
  assert.deepEqual(
    h.applied.map((s) => s.version),
    [1, 2, 5],
  );
  const wait = Promise.withResolvers<MusicSummary>();
  h.handler(() => wait.promise);
  const check = h.feed.check();
  h.sink.event(state(8));
  wait.resolve(state(6));
  await check;
  assert.equal(h.applied.at(-1)?.version, 8);
});

test("music feed: one repair after a missing event, collapsed hints and one active check at 90s", async (t) => {
  const h = setup(t);
  await h.tick(0);
  h.feed.engage(true);
  h.feed.receipt(2);
  h.feed.receipt(2);
  h.handler(async () => state(2));
  await h.tick(1999);
  assert.equal(h.calls.length, 1);
  await h.tick(1);
  assert.deepEqual(h.calls, [undefined, 1]);
  h.handler(async () => null);
  h.sink.event({ tableId });
  h.sink.event({ tableId });
  await h.tick(100);
  await h.tick(89999);
  assert.deepEqual(h.calls, [undefined, 1, 2]);
  await h.tick(1);
  assert.deepEqual(h.calls, [undefined, 1, 2, 2]);
  assert.deepEqual(
    h.applied.map((s) => s.version),
    [1, 2],
  );
  h.feed.engage(false);
  await h.tick(200000);
  assert.equal(h.calls.length, 4);
});

test("music feed: initial join coalesces, disconnected poll backs off, offline pauses, rejoin checks only once", async (t) => {
  const h = setup(t, false);
  await h.tick(150);
  h.sink.live(true);
  await h.tick(300);
  assert.deepEqual(h.calls, [undefined]);
  h.sink.live(false);
  h.sink.event(state(7));
  for (const [index, ms] of [5000, 10000, 20000, 30000, 30000].entries()) {
    await h.tick(ms - 1);
    assert.equal(h.calls.length, index + 1);
    await h.tick(1);
    assert.equal(h.calls.length, index + 2);
  }
  h.feed.online(false);
  assert.equal(await h.feed.check(), false);
  await h.tick(300000);
  assert.equal(h.calls.length, 6);
  h.feed.online(true);
  h.sink.live(true);
  h.sink.live(true);
  await h.tick(300);
  assert.equal(h.calls.length, 7);
  assert.equal(h.applied.length, 2);
  assert.equal(h.applied[1].serverTime, new Date().toISOString());
  assert.equal(h.applied[1].version, 1);
});

test("music feed: a single in-flight read, abort on offline, permission loss is final", async (t) => {
  const h = setup(t);
  let scope: AbortSignal | undefined;
  const wait = Promise.withResolvers<MusicSummary>();
  h.handler((_, signal) => {
    scope = signal;
    return wait.promise;
  });
  await h.tick(0);
  const checks = [h.feed.check(), h.feed.check(true)];
  h.sink.event({ tableId });
  await h.tick(150000);
  assert.equal(h.calls.length, 1);
  h.feed.online(false);
  assert.equal(scope?.aborted, true);
  wait.resolve(state(2));
  assert.deepEqual(await Promise.all(checks), [false, false]);
  assert.equal(h.applied.length, 0);
  h.handler(async () => {
    throw new ApiError("private", 403, "TABLE_MUSIC_SEAT");
  });
  h.feed.online(true);
  const previous = h.sink;
  await h.tick(300);
  assert.equal(h.revoked, true);
  assert.equal(h.sink, undefined);
  previous.event(state(10));
  await h.tick(150000);
  assert.equal(h.applied.length, 0);
  assert.equal(h.calls.length, 2);
});

test("music feed: Retry-After blocks even manual and push-triggered refreshes, disposal cancels timers", async (t) => {
  const h = setup(t);
  h.handler(async () => {
    throw new ApiError("private", 429, "TABLE_MUSIC_RATE", undefined, 40000);
  });
  await h.tick(0);
  h.sink.event({ tableId });
  assert.equal(await h.feed.check(), false);
  await h.tick(39999);
  assert.equal(h.calls.length, 1);
  h.handler(async () => state(3));
  await h.tick(1);
  assert.equal(h.applied[0].version, 3);
  h.feed.receipt(4);
  h.feed.dispose();
  await h.tick(100000);
  assert.equal(h.calls.length, 2);
});

test("music feed: a sealed table reads a summary once without joining a channel", async (t) => {
  const h = setup(t, false, false);
  await h.tick(0);
  await h.tick(200000);
  assert.equal(h.sink, undefined);
  assert.deepEqual(h.calls, [undefined]);
});
