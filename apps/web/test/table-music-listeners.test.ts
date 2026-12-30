import assert from "node:assert/strict";
import test from "node:test";
import type { MusicObserver } from "../src/platform/music/feed";
import type { MusicApi, MusicSource, MusicSummary } from "../src/platform/music/protocol";
import { initialMusic, startMusicSession } from "../src/platform/music/session";
import { FakeAudio } from "./fixtures/music-audio";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

test("music room: six seats isolate delayed sources, blocked autoplay, expiry and a missed pause across three rapid switches", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.UTC(2026, 0, 1) });
  const now = () => new Date().toISOString();
  const observers = new Map<string, MusicObserver>();
  let state: MusicSummary = {
    tableId: id(100),
    module: "coc7",
    version: 5,
    queueVersion: 4,
    currentId: id(1),
    title: "曲目一",
    playing: true,
    loop: true,
    position: 0,
    startedAt: now(),
    serverTime: now(),
    sourceRevision: id(0),
  };
  const delayed = Promise.withResolvers<MusicSource>();
  const interrupted = Promise.withResolvers<MusicSource>();
  const cancelled: string[] = [];
  const unexpected = t.mock.fn(async (): Promise<never> => assert.fail("unexpected desk read"));
  function seat(userId: string) {
    const audio = new FakeAudio();
    const sources: string[] = [];
    const reads: (number | undefined)[] = [];
    let view = initialMusic;
    const api: MusicApi = {
      async summary(since) {
        reads.push(since);
        return since === state.version ? null : { ...state, serverTime: now() };
      },
      async command(body) {
        assert.equal(userId, "kp");
        assert.equal(body.version, state.version);
        const time = now();
        if (body.action === "select") {
          state = { ...state, currentId: body.trackId, title: body.trackId, startedAt: time };
        } else if (body.action === "pause") {
          state = { ...state, playing: false, startedAt: null, position: 4 };
        } else {
          assert.equal(body.action, "play");
          state = { ...state, playing: true, startedAt: time };
        }
        state = { ...state, serverTime: time, version: state.version + 1 };
        for (const observer of observers.values()) observer.event(state);
        return state.version;
      },
      async source(trackId, signal) {
        const first = !sources.includes(trackId);
        sources.push(trackId);
        if (userId === "slow" && first && (trackId === id(2) || trackId === id(4))) {
          // Upstream still answers after cancellation, even for the same track on resume.
          signal.addEventListener("abort", () => cancelled.push(trackId));
          return trackId === id(2) ? delayed.promise : interrupted.promise;
        }
        const result: MusicSource = {
          url: `https://fixture.invalid/${userId}/${trackId}`,
          sourceRevision: state.sourceRevision,
        };
        if (userId === "expiring" && first && trackId === id(4)) {
          result.expiresAt = new Date(Date.now() + 1000).toISOString();
        }
        return result;
      },
      queue: unexpected,
      accounts: unexpected,
      binding: unexpected,
    };
    const session = startMusicSession({
      userId,
      host: userId === "kp",
      active: true,
      online: true,
      tableId: state.tableId,
      module: state.module,
      api,
      changed(next) {
        view = next;
      },
      channel(_, observer) {
        observers.set(userId, observer);
        observer.live(true);
        return () => observers.delete(userId);
      },
      media: {
        audio: () => audio,
        channel: () => ({ onmessage: null, postMessage() {}, close() {} }),
      },
    });
    t.after(session.dispose);
    return { userId, audio, session, sources, reads, view: () => view };
  }

  const seats = ["kp", "fast", "slow", "blocked", "expiring", "missed"].map(seat);
  const [kp, fast, slow, blocked, expiring, missed] = seats;
  const desk = kp.session.desk!;
  async function ready() {
    await settle();
    for (const { audio } of seats) if (audio.src && !audio.readyState) audio.ready();
    await settle();
  }
  const statuses = () => seats.map((s) => s.view().player.status);
  await Promise.all(seats.map((s) => s.session.join()));
  await ready();
  assert.ok(seats.every((s) => !s.audio.paused && s.view().player.status === "playing"));
  for (const s of seats) s.reads.length = 0;

  for (const n of [2, 3, 4]) {
    assert.ok(await desk.send({ action: "select", trackId: id(n) }));
    if (n === 4) {
      blocked.audio.start = async () => {
        blocked.audio.pause();
        throw new DOMException("gesture required", "NotAllowedError");
      };
    }
    await ready();
    assert.equal(fast.audio.src, `https://fixture.invalid/fast/${id(n)}`);
    assert.equal(fast.view().player.status, "playing");
    assert.equal(fast.audio.paused, false);
    assert.equal(slow.audio.plays, n === 2 ? 1 : 2);
  }
  assert.deepEqual(statuses(), ["playing", "playing", "loading", "blocked", "playing", "playing"]);
  assert.equal(slow.audio.src, "");
  assert.deepEqual(cancelled, [id(2)]);
  t.mock.timers.tick(4000);
  await settle();
  assert.deepEqual(statuses(), ["playing", "playing", "loading", "blocked", "error", "playing"]);
  assert.match(blocked.view().player.message, /点击恢复/);
  assert.match(expiring.view().player.message, /许可已过期/);
  assert.ok(expiring.audio.paused && !expiring.audio.src && !expiring.view().revoked);
  for (const s of seats) assert.deepEqual(s.sources, [id(1), id(2), id(3), id(4)]);

  const push = observers.get("missed")!;
  push.live(false);
  assert.ok(await desk.send({ action: "pause" }));
  assert.deepEqual(cancelled, [id(2), id(4)]);
  assert.ok(seats.every((s) => s.audio.paused === (s !== missed)));
  delayed.resolve({ url: "https://fixture.invalid/old", sourceRevision: id(0) });
  await ready();
  assert.equal(slow.audio.src, "");
  assert.equal(slow.audio.plays, 2);
  // Cover the entire first fallback jitter window without calling check() ourselves.
  t.mock.timers.tick(6100);
  await settle();
  assert.ok(missed.audio.paused && !missed.view().summary?.playing);
  assert.deepEqual(missed.reads, [8]);
  push.live(true);
  t.mock.timers.tick(0);
  await settle();
  assert.deepEqual(missed.reads, [8, 9]);
  assert.ok(await desk.send({ action: "play" }));
  await ready();
  assert.deepEqual(statuses(), ["playing", "playing", "playing", "blocked", "error", "playing"]);
  assert.equal(blocked.audio.plays, 4);
  assert.equal(expiring.sources.length, 4);
  interrupted.resolve({ url: "https://fixture.invalid/interrupted", sourceRevision: id(0) });
  await ready();
  assert.equal(slow.audio.plays, 3);
  assert.equal(slow.audio.src, `https://fixture.invalid/slow/${id(4)}`);

  blocked.audio.start = async () => {};
  blocked.session.player!.retry();
  expiring.session.player!.retry();
  await ready();
  for (const s of seats) {
    assert.equal(s.view().player.status, "playing", s.userId);
    assert.equal(s.audio.paused, false, s.userId);
    assert.equal(s.audio.src, `https://fixture.invalid/${s.userId}/${id(4)}`);
    assert.equal(s.audio.currentTime, 4, s.userId);
    if (s !== missed) assert.deepEqual(s.reads, []);
  }
  assert.deepEqual(
    seats.map((s) => s.sources.length),
    [4, 4, 5, 4, 5, 4],
  );
  assert.equal(unexpected.mock.callCount(), 0);
});
