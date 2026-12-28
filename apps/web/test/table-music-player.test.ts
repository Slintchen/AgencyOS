import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { ApiError } from "../src/api";
import { createMusicPlayer, initialPlayerView } from "../src/platform/music/player";
import type { MusicSource, MusicSummary } from "../src/platform/music/protocol";

const revision = "00000000-0000-4000-8000-000000000001";
const replacement = "00000000-0000-4000-8000-000000000002";
const now = Date.UTC(2026, 0, 2);
const server = (ms = 0) => new Date(now + 300_000 + ms).toISOString();
const grant = (sourceRevision = revision): MusicSource => ({
  url: "https://fixture.invalid/synthetic?private=DO_NOT_DISPLAY",
  sourceRevision,
});
const summary = (changes: Partial<MusicSummary> = {}): MusicSummary => ({
  module: "sample",
  tableId: "table",
  version: 1,
  queueVersion: 1,
  currentId: "a",
  title: "A",
  playing: true,
  loop: true,
  position: 0,
  startedAt: server(),
  serverTime: server(),
  sourceRevision: revision,
  ...changes,
});

// No DOM, real device, network, or media file. Metadata and play completion are independent.
class FakeAudio extends EventTarget {
  src = "";
  volume = 1;
  loop = false;
  preload: HTMLAudioElement["preload"] = "";
  readyState = 0;
  currentTime = 0;
  duration = 30;
  error: MediaError | null = null;
  paused = true;
  plays = 0;
  start = async () => {};
  play() {
    this.plays++;
    this.paused = false;
    return this.start();
  }
  pause() {
    this.paused = true;
  }
  removeAttribute(name: string) {
    assert.equal(name, "src");
    this.src = "";
  }
  load() {
    this.currentTime = this.readyState = 0;
    this.error = null;
  }
  ready() {
    this.readyState = 1;
    this.dispatchEvent(new Event("loadedmetadata"));
  }
}

type Options = Parameters<typeof createMusicPlayer>[0];
function listener(t: TestContext, options: Partial<Options> = {}) {
  const audio = new FakeAudio();
  const calls: { id: string; signal: AbortSignal }[] = [];
  const stats = { revoked: 0, checks: 0, elements: 0, view: initialPlayerView };
  const player = createMusicPlayer({
    userId: "listener",
    module: "sample",
    tableId: "table",
    audio: () => {
      stats.elements++;
      return audio;
    },
    changed: (view) => {
      assert.doesNotMatch(JSON.stringify(view), /DO_NOT_DISPLAY|fixture\.invalid/);
      stats.view = view;
    },
    revoked: () => stats.revoked++,
    recheck: () => stats.checks++,
    random: () => 0.5,
    channel: () => {
      throw new Error("No tab support");
    },
    ...options,
    source(id, signal) {
      calls.push({ id, signal });
      return options.source?.(id, signal) ?? Promise.resolve(grant());
    },
  });
  t.after(() => player.dispose());
  return { player, audio, calls, stats };
}

test("opt-in, local volume, calibrated loop on metadata, no drift chasing; resume reuses one element", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now });
  const { player, audio, calls, stats } = listener(t);
  const first = summary({ position: 20, startedAt: server(-16_000) });
  player.update(first);
  assert.equal(calls.length, 0);
  assert.equal(stats.elements, 0);
  player.join();
  player.join();
  await Promise.resolve();
  assert.equal(stats.view.coordination, false);
  assert.equal(audio.volume, 0.35);
  assert.equal(audio.plays, 0);
  t.mock.timers.tick(1000);
  audio.ready();
  await Promise.resolve();
  assert.equal(audio.currentTime, 7);
  assert.equal(stats.view.status, "playing");
  player.volume(2);
  assert.equal(audio.volume, 1);
  player.volume(-2);
  assert.equal(audio.volume, 0);
  player.volume(0.25);
  t.mock.timers.tick(8000);
  player.update(first);
  assert.equal(audio.currentTime, 7);
  player.update({ ...first, serverTime: server(4000) });
  assert.equal(audio.currentTime, 7, "exactly 3s drift needs no seek");
  player.update({ ...first, serverTime: server(9000) });
  assert.equal(audio.currentTime, 15);
  assert.equal(audio.plays, 1);
  player.update(summary({ version: 2, playing: false, startedAt: null, position: 15 }));
  assert.ok(audio.paused && audio.src);
  t.mock.timers.tick(15_000);
  player.update(
    summary({
      version: 3,
      position: 15,
      loop: false,
      startedAt: server(24_000),
      serverTime: server(24_000),
    }),
  );
  await Promise.resolve();
  assert.equal(audio.currentTime, 15);
  assert.equal(audio.loop, false);
  assert.equal(audio.plays, 2);
  assert.equal(audio.volume, 0.25);
  assert.equal(calls.length, 1);
  player.leave();
  assert.equal(stats.view.joined, false);
  assert.equal(audio.src, "");
  assert.ok(audio.paused);
  player.join();
  await Promise.resolve();
  assert.equal(stats.elements, 1);
  assert.equal(calls.length, 2);
});

test("paused join waits; non-loop end never restarts for duplicate state or another queue edit", async (t) => {
  const { player, audio, stats, calls } = listener(t);
  player.update(summary({ playing: false, startedAt: null }));
  player.join();
  assert.equal(calls.length, 0);
  const last = summary({ version: 2, position: 30, loop: false });
  player.update(last);
  await Promise.resolve();
  audio.ready();
  assert.equal(stats.view.status, "ended");
  player.update(last);
  player.update({ ...last, version: 3, queueVersion: 2 });
  assert.equal(audio.plays, 0);
  player.update(summary({ version: 4, loop: false, startedAt: server(1000) }));
  await Promise.resolve();
  assert.equal(audio.plays, 1);
  audio.dispatchEvent(new Event("ended"));
  player.update(
    summary({ version: 4, loop: false, startedAt: server(1000), serverTime: server(60_000) }),
  );
  assert.equal(stats.view.status, "ended");
  assert.equal(audio.plays, 1);
  assert.equal(calls.length, 1);
});

test("a non-seekable source may still start; autoplay refusal requires synchronous manual retry", async (t) => {
  const { player, audio, stats, calls } = listener(t);
  player.update(summary({ position: 16 }));
  player.join();
  await Promise.resolve();
  Object.defineProperty(audio, "currentTime", {
    get: () => 0,
    set: (value: number) => {
      if (value) throw new Error("Not seekable");
    },
  });
  audio.start = () => Promise.reject(new DOMException("DO_NOT_DISPLAY", "NotAllowedError"));
  audio.ready();
  await Promise.resolve();
  assert.equal(stats.view.status, "blocked");
  player.update(summary({ version: 2, queueVersion: 2 }));
  assert.equal(audio.plays, 1);
  audio.start = () => Promise.resolve();
  player.retry();
  assert.equal(audio.plays, 2);
  await Promise.resolve();
  assert.equal(stats.view.status, "playing");
  assert.equal(calls.length, 1);
});

test("aborts old requests on rapid track/revision changes, ignores late answers, play failures and disposal", async (t) => {
  const sources = Array.from({ length: 5 }, () => Promise.withResolvers<MusicSource>());
  let i = 0;
  const { player, audio, calls, stats } = listener(t, { source: () => sources[i++].promise });
  player.update(summary());
  player.join();
  player.update(summary({ version: 2, currentId: "b" }));
  player.update(summary({ version: 3, currentId: "c" }));
  player.update(summary({ version: 2, currentId: "x" }));
  player.update(summary({ version: 4, module: "other" }));
  player.update(summary({ version: 4, tableId: "other" }));
  assert.deepEqual(
    calls.map(({ id, signal }) => [id, signal.aborted]),
    [
      ["a", true],
      ["b", true],
      ["c", false],
    ],
  );
  sources[0].resolve(grant());
  sources[1].reject(new ApiError("DO_NOT_DISPLAY", 401));
  await Promise.resolve();
  assert.equal(audio.src, "");
  assert.equal(stats.revoked, 0);
  const play = Promise.withResolvers<void>();
  audio.start = () => play.promise;
  sources[2].resolve(grant());
  await Promise.resolve();
  audio.ready();
  assert.equal(audio.plays, 1);
  player.update(summary({ version: 4, currentId: "c", sourceRevision: replacement }));
  assert.ok(audio.paused && !audio.src);
  play.reject(new DOMException("DO_NOT_DISPLAY", "NotAllowedError"));
  audio.ready();
  await Promise.resolve();
  assert.equal(audio.plays, 1);
  assert.equal(stats.view.status, "loading");
  player.update(
    summary({
      version: 5,
      playing: false,
      currentId: "c",
      sourceRevision: replacement,
      startedAt: null,
    }),
  );
  assert.ok(calls[3].signal.aborted);
  sources[3].resolve(grant(replacement));
  player.update(summary({ version: 6 }));
  player.dispose();
  assert.ok(calls[4].signal.aborted);
  sources[4].resolve(grant());
  await Promise.resolve();
  assert.equal(audio.src, "");
  player.join();
  assert.equal(calls.length, 5);
});

test("a transient media failure gets one jittered source retry; later failure waits for a gesture", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now });
  const { player, audio, stats, calls } = listener(t);
  player.update(summary());
  player.join();
  await Promise.resolve();
  audio.ready();
  await Promise.resolve();
  audio.dispatchEvent(new Event("error"));
  assert.equal(audio.src, "");
  t.mock.timers.tick(999);
  assert.equal(calls.length, 1);
  t.mock.timers.tick(1);
  await Promise.resolve();
  assert.equal(calls.length, 2);
  audio.dispatchEvent(new Event("error"));
  t.mock.timers.tick(100_000);
  assert.equal(calls.length, 2);
  assert.equal(stats.view.status, "error");
  player.retry();
  assert.equal(calls.length, 3);
  await Promise.resolve();
  audio.dispatchEvent(new Event("error"));
  player.leave();
  t.mock.timers.tick(5000);
  assert.equal(calls.length, 3);
});

test("stale source waits for a confirmed summary and retries at most once on the same track", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now });
  const { player, stats, calls } = listener(t, {
    source: async () => {
      throw new ApiError("DO_NOT_DISPLAY", 409, "TABLE_MUSIC_STALE");
    },
  });
  player.update(summary());
  player.join();
  player.update(summary({ version: 2, queueVersion: 2 }));
  await Promise.resolve();
  assert.equal(stats.checks, 1);
  t.mock.timers.tick(10_000);
  assert.equal(calls.length, 1);
  player.update(summary({ version: 2, queueVersion: 2, serverTime: server(10_000) }));
  t.mock.timers.tick(1000);
  await Promise.resolve();
  assert.equal(stats.checks, 2);
  player.update(summary({ version: 2, queueVersion: 2, serverTime: server(11_000) }));
  t.mock.timers.tick(20_000);
  assert.equal(calls.length, 2);
  assert.equal(stats.view.status, "error");
});

test("metadata timeout is bounded, rearmed on resume and cancelled on leave", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now });
  const { player, stats, calls, audio } = listener(t);
  player.update(summary());
  player.join();
  await Promise.resolve();
  player.update(summary({ version: 2, playing: false, startedAt: null }));
  t.mock.timers.tick(30_000);
  assert.ok(audio.src);
  assert.equal(stats.view.status, "waiting");
  player.update(summary({ version: 3, startedAt: server(30_000), serverTime: server(30_000) }));
  t.mock.timers.tick(15_000);
  assert.equal(audio.src, "");
  t.mock.timers.tick(1000);
  await Promise.resolve();
  assert.equal(calls.length, 2);
  t.mock.timers.tick(15_000);
  assert.equal(stats.view.status, "error");
  player.retry();
  await Promise.resolve();
  player.leave();
  t.mock.timers.tick(30_000);
  assert.equal(stats.view.status, "idle");
  assert.equal(calls.length, 3);
});

test("429 respects Retry-After plus jitter, then preserves the default cooldown on manual retry", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now });
  let delay: number | undefined = 12_000;
  const { player, stats, calls } = listener(t, {
    source: async () => {
      throw new ApiError("DO_NOT_DISPLAY", 429, "TABLE_MUSIC_RATE", undefined, delay);
    },
  });
  player.update(summary());
  player.join();
  await Promise.resolve();
  delay = undefined;
  t.mock.timers.tick(12_999);
  assert.equal(calls.length, 1);
  t.mock.timers.tick(1);
  await Promise.resolve();
  assert.equal(calls.length, 2);
  assert.equal(stats.view.status, "error");
  player.retry();
  t.mock.timers.tick(29_999);
  assert.equal(calls.length, 2);
  t.mock.timers.tick(1);
  assert.equal(calls.length, 3);
});

test("invalid, trial, credentialed, expired and wrong-generation sources cannot reach Audio", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now });
  for (const result of [
    { ...grant(), url: "http://fixture.invalid/" },
    { ...grant(), url: "https://user@fixture.invalid/" },
    { ...grant(), trial: true },
    { ...grant(), expiresAt: "invalid" },
    { ...grant(), expiresAt: server() },
    grant(replacement),
  ]) {
    const { player, stats, calls } = listener(t, { source: async () => result });
    player.update(summary());
    player.join();
    await Promise.resolve();
    assert.equal(stats.view.status, "error");
    assert.equal(stats.elements, 0);
    assert.equal(stats.checks, Number(result.sourceRevision === replacement));
    t.mock.timers.tick(60_000);
    assert.equal(calls.length, 1);
  }
});

test("distinguishes revoked seats from provider denial, stale state and invalid responses", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now });
  for (const [status, code, revoked, checks] of [
    [403, "TABLE_MUSIC_DENIED", 0, 0],
    [409, "TABLE_MUSIC_ACCOUNT", 0, 0],
    [502, "MUSIC_INVALID_RESPONSE", 0, 0],
    [403, "TABLE_MUSIC_SEAT", 1, 0],
    [409, "TABLE_STATUS", 1, 0],
    [404, "TABLE_NOT_FOUND", 1, 0],
    [404, "TABLE_MUSIC_UNSUPPORTED", 1, 0],
    [401, "UNAUTHORIZED", 1, 0],
    [409, "TABLE_MUSIC_CURRENT", 0, 1],
    [409, "TABLE_MUSIC_STALE", 0, 1],
    [404, "TABLE_MUSIC_TRACK", 0, 1],
  ] as const) {
    const { player, stats, calls } = listener(t, {
      source: async () => {
        throw new ApiError("DO_NOT_DISPLAY", status, code);
      },
    });
    player.update(summary());
    player.join();
    await Promise.resolve();
    t.mock.timers.tick(60_000);
    assert.equal(stats.revoked, revoked, code);
    assert.equal(stats.checks, checks, code);
    assert.equal(stats.view.joined, !revoked, code);
    assert.equal(calls.length, 1, code);
  }
});

test("duplicate summaries do not extend an expiring grant, including offline or while blocked", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now });
  const { player, stats, audio, calls } = listener(t, {
    source: async () => ({ ...grant(), expiresAt: server(5000) }),
  });
  player.update(summary());
  player.join();
  await Promise.resolve();
  audio.start = () => Promise.reject(new DOMException("DO_NOT_DISPLAY", "NotAllowedError"));
  audio.ready();
  await Promise.resolve();
  assert.equal(stats.view.status, "blocked");
  t.mock.timers.tick(4000);
  player.update(summary());
  player.online(false);
  t.mock.timers.tick(1000);
  assert.equal(audio.src, "");
  assert.equal(stats.view.status, "error");
  assert.equal(calls.length, 1);
});

test("short offline gap keeps audio; timeout, pending requests and reconnect wait for confirmed state", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now });
  const { player, audio, calls } = listener(t);
  player.update(summary());
  player.join();
  player.online(false);
  assert.ok(calls[0].signal.aborted);
  await Promise.resolve();
  assert.equal(audio.src, "");
  player.online(true);
  assert.equal(calls.length, 1);
  player.update(summary());
  await Promise.resolve();
  audio.ready();
  await Promise.resolve();
  player.online(false);
  t.mock.timers.tick(59_000);
  assert.ok(!audio.paused && audio.src);
  player.online(true);
  t.mock.timers.tick(1000);
  assert.equal(audio.src, "");
  assert.equal(calls.length, 2);
  player.update(summary({ serverTime: server(60_000) }));
  assert.equal(calls.length, 3);
});

test("a new listener takes over only the same account, table and module and closes peers on exit", async (t) => {
  const tabs = new Set<Tab>();
  class Tab {
    onmessage: ((event: MessageEvent) => void) | null = null;
    constructor(readonly name: string) {
      tabs.add(this);
    }
    postMessage(data: unknown) {
      assert.equal(data, "join");
      for (const tab of tabs) {
        if (tab !== this && tab.name === this.name)
          tab.onmessage?.(new MessageEvent("message", { data }));
      }
    }
    close() {
      tabs.delete(this);
    }
  }
  const channel = (name: string) => new Tab(name);
  const first = listener(t, { channel });
  first.player.update(summary());
  first.player.join();
  await Promise.resolve();
  first.audio.ready();
  await Promise.resolve();
  for (const scope of [{ userId: "other" }, { module: "other" }, { tableId: "other" }]) {
    listener(t, { channel, ...scope }).player.join();
  }
  assert.ok(first.stats.view.joined && first.stats.view.coordination);
  const next = listener(t, { channel });
  next.player.update(summary());
  assert.equal(first.audio.paused, false);
  next.player.join();
  assert.equal(first.stats.view.joined, false);
  assert.equal(first.audio.src, "");
  assert.equal(first.audio.paused, true);
  assert.equal(tabs.size, 4);
  next.player.dispose();
  assert.equal(tabs.size, 3);
});
