import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { MusicObserver } from "../src/platform/music/feed";
import type { MusicSummary } from "../src/platform/music/protocol";
import { startMusicSession } from "../src/platform/music/session";
import { FakeAudio } from "./fixtures/music-audio";

// M4 application-payload model, NOT a network benchmark. Real sessions (including
// createMusicFeed), virtual HTTP/push and audio. Replay the same arrivals at both
// rates: no queue feedback into timers, transport headers, retries or CDN bytes.
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const tracks = Array.from({ length: 30 }, (_, i) => ({
  id: id(i + 1),
  title: `模拟场景配乐${String(i + 1).padStart(2, "0")}`,
}));
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
const step = 50;
const backoff = [5000, 10000, 20000, 30000];
type Packet = { at: number; size: number; kind: "check" | "switch" | "chat" | "roll" };

// One FIFO per run, including all tables. Every 10s each table alternates chat/roll;
// model 6 x 400/800 B fan-out plus 100 B acknowledgement last. All music arrivals
// win ties (including immediate source replies); nearest-rank p95, no fixed RTT.
function replay(tables: number, mbps: number, seconds: number, music: Packet[]) {
  const traffic = [...music];
  for (let s = 0; s < seconds; s += 10) {
    const roll = s % 20 !== 0;
    for (let i = 0; i < tables; i++) {
      traffic.push({
        at: s * 1000,
        size: 100 + 6 * (roll ? 800 : 400),
        kind: roll ? "roll" : "chat",
      });
    }
  }
  const samples = { chat: [] as number[], roll: [] as number[] };
  const buckets = Array<number>(seconds).fill(0);
  let tail = 0;
  let drain = 0;
  for (const { at, size, kind } of traffic.sort((a, b) => a.at - b.at)) {
    // The final virtual tick belongs to this window, not to the next phase.
    buckets[Math.min(seconds - 1, Math.floor(at / 1000))] += size;
    tail = Math.max(tail, at) + size / (125 * mbps);
    drain = Math.max(drain, tail - at);
    if (kind === "chat" || kind === "roll") samples[kind].push(tail - at);
  }
  const p95 = (values: number[]) => {
    assert.equal(values.length, (tables * seconds) / 20);
    return values.toSorted((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1];
  };
  return {
    total: buckets.reduce((a, b) => a + b),
    peak: Math.max(...buckets),
    drain,
    chat: p95(samples.chat),
    roll: p95(samples.roll),
    samples,
  };
}

test("music model: one shared outlet serializes simultaneous tables and idles between batches", () => {
  const run = replay(10, 1, 20, [{ at: 0, size: 46430, kind: "switch" }]);
  assert.equal(run.samples.chat[0].toFixed(2), "391.44");
  assert.equal(run.samples.chat.at(-1)?.toFixed(2), "571.44");
  assert.equal(run.samples.roll[0].toFixed(2), "39.20");
  assert.equal(run.peak, 71430);
});

async function trace(t: TestContext, tables: number, joined: boolean, seed: number) {
  // Seed the feed's ±20% timer jitter at the session boundary. HTTP summary
  // latency is one virtual tick; the clock can round a timer up by <50 ms.
  const rng = t.mock.method(Math, "random", () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  });
  let start = Date.now();
  let packets: Packet[] = [];
  let pending = 0;
  let overlaps = 0;
  let concurrent = 0;
  let queues = 0;
  let commands = 0;
  const record = (kind: Packet["kind"], size: number) =>
    packets.push({ at: Date.now() - start, size, kind });
  async function advance(ms: number) {
    for (let i = 0; i < ms; i += step) {
      const completing = pending > 0;
      t.mock.timers.tick(step);
      if (completing) await settle();
    }
  }
  const rooms = Array.from({ length: tables }, (_, table) => {
    const tableId = id(101 + table);
    const observers: MusicObserver[] = [];
    const time = new Date().toISOString();
    let state: MusicSummary = {
      module: "coc7",
      tableId,
      version: 34,
      queueVersion: 8,
      currentId: tracks[0].id,
      title: tracks[0].title,
      playing: true,
      loop: true,
      position: 0,
      startedAt: time,
      serverTime: time,
      sourceRevision: id(0),
    };
    const seats = Array.from({ length: 6 }, (_, n) => {
      const audio = new FakeAudio();
      const reads: number[] = [];
      const sources: string[] = [];
      let busy = false;
      const session = startMusicSession({
        tableId,
        module: "coc7",
        host: n === 0,
        active: true,
        online: true,
        userId: id(200 + 6 * table + n),
        changed() {},
        media: {
          audio: () => audio,
          channel: () => ({ onmessage: null, postMessage() {}, close() {} }),
        },
        channel(_, observer) {
          observers.push(observer);
          observer.live(true);
          return () => {};
        },
        api: {
          async summary(since) {
            reads.push(Date.now());
            if (busy) overlaps++;
            busy = true;
            concurrent = Math.max(concurrent, ++pending);
            const reply = since === state.version ? null : state;
            record("check", bytes({ data: reply ?? { unchanged: true, version: since } }));
            await new Promise<void>((resolve) => setTimeout(resolve, step));
            pending--;
            busy = false;
            return reply;
          },
          async queue() {
            queues++;
            return { tracks, queueVersion: 8 };
          },
          accounts: async () => [],
          binding: async () => ({
            bound: false,
            scope: null,
            provider: null,
            version: state.version,
          }),
          async command(body) {
            commands++;
            assert.equal(body.action, "select");
            assert.equal(body.version, state.version);
            const track = tracks.find((row) => row.id === body.trackId)!;
            const now = new Date().toISOString();
            state = {
              ...state,
              version: state.version + 1,
              title: track.title,
              currentId: track.id,
              startedAt: now,
              serverTime: now,
            };
            record("switch", bytes({ data: { version: state.version } }));
            const push = 2 + bytes(["table:music", state]);
            const notice = 2 + bytes(["coc7:changed", { tableId, topic: "music" }]);
            for (const observer of observers) {
              record("switch", push + notice);
              observer.event(state);
              observer.event(state); // replay locally; the M2 wire sample has one delivery
            }
            return state.version;
          },
          async source(trackId) {
            sources.push(trackId);
            const data = {
              url: "https://fixture.invalid/".padEnd(200, "x"),
              sourceRevision: state.sourceRevision,
              expiresAt: new Date(Date.now() + 3600000).toISOString(),
            };
            record("switch", bytes({ data }));
            return data;
          },
        },
      });
      return {
        audio,
        reads,
        sources,
        session,
        get busy() {
          return busy;
        },
      };
    });
    return { seats, observers, host: seats[0].session.desk! };
  });
  const seats = rooms.flatMap((room) => room.seats);
  const observers = rooms.flatMap((room) => room.observers);
  const begin = () => {
    start = Date.now();
    packets = [];
    concurrent = pending;
    for (const seat of seats) seat.reads.length = 0;
  };
  try {
    await advance(100);
    if (joined) {
      const joining = Promise.all([
        ...rooms.map((room) => room.host.expand(true)),
        ...seats.map((s) => s.session.join()),
      ]);
      await advance(step);
      await joining;
      for (const seat of seats) seat.audio.ready();
      await settle();
    }
    await advance(120000);
    begin();
    await advance(600000);
    const stable = packets;
    assert.ok(stable.every((p) => p.kind === "check" && p.size === 40));
    for (const seat of seats) {
      assert.equal(seat.sources.length, joined ? 1 : 0);
      if (joined) {
        assert.ok(seat.reads.length >= 5 && seat.reads.length <= 9);
        for (let i = 1; i < seat.reads.length; i++) {
          const delay = seat.reads[i] - seat.reads[i - 1] - step;
          assert.ok(delay >= 72000 && delay <= 108000 + step);
        }
      } else assert.equal(seat.reads.length, 0);
    }
    assert.equal(queues, joined ? tables : 0);
    if (!joined) return { joined, stable } as const;

    // Twelve collisions (six of each kind) keep a single outlier from hiding
    // below p95. Measure a separate 10-minute window, with normal polls intact.
    begin();
    for (let i = 1; i <= 12; i++) {
      const before = packets.length;
      const trackId = tracks[i].id;
      const sent = await Promise.all(
        rooms.map((room) => room.host.send({ action: "select", trackId })),
      );
      assert.ok(sent.every(Boolean));
      await settle();
      const burst = packets.slice(before);
      assert.ok(burst.every((p) => p.kind === "switch"));
      assert.equal(
        burst.reduce((sum, p) => sum + p.size, 0),
        4643 * tables,
      );
      for (const seat of seats) {
        assert.equal(seat.sources.length, i + 1);
        assert.equal(seat.sources[i], trackId);
        seat.audio.ready();
      }
      await settle();
      await advance(50000);
    }
    assert.equal(commands, tables * 12);
    const switches = packets;
    if (pending) await advance(step);
    assert.equal(pending, 0);
    begin();
    for (const observer of observers) observer.live(false);
    await advance(300000);
    const fallback = packets;
    const peakReads = concurrent;
    const ranges = backoff.map(() => [] as number[]);
    for (const seat of seats) {
      assert.ok(seat.reads.length >= 10);
      for (const [i, at] of seat.reads.entries()) {
        const interval = at - (i ? seat.reads[i - 1] + step : start);
        const band = Math.min(i, backoff.length - 1);
        const target = backoff[band];
        assert.ok(interval >= target * 0.8 && interval <= target * 1.2 + step);
        ranges[band].push(interval);
      }
    }
    assert.ok(new Set(ranges[0]).size > 1);
    assert.ok(fallback.every((p) => p.kind === "check" && p.size === 40));
    const inFlight = seats.map((s) => s.busy);
    begin();
    for (const observer of observers) {
      observer.live(true);
      observer.live(true);
    }
    t.mock.timers.tick(0);
    assert.equal(pending, seats.length); // automatic rejoin, before manual coalescing probe
    const checking = seats.map((s) => s.session.check());
    await advance(1000);
    assert.ok((await Promise.all(checking)).every(Boolean));
    for (const [i, seat] of seats.entries())
      assert.equal(seat.reads.length + Number(inFlight[i]), 1);
    const recovery = packets.length;
    for (const observer of observers) observer.live(false);
    for (const seat of seats) seat.session.network(false);
    begin();
    await advance(70000);
    assert.equal(packets.length, 0);
    for (const seat of seats) seat.session.network(true);
    for (const observer of observers) observer.live(true);
    await advance(1000);
    for (const seat of seats) assert.equal(seat.reads.length, 1);
    assert.equal(overlaps, 0);
    assert.equal(queues, tables); // one host open in warm-up only
    return { joined, stable, switches, fallback, recovery, peakReads, ranges } as const;
  } finally {
    for (const seat of seats) seat.session.dispose();
    rng.mock.restore();
  }
}

const median = (values: number[]) => values.toSorted((a, b) => a - b)[1];
const kbps = (size: number, seconds: number) => ((size * 8) / seconds / 1000).toFixed(4);
for (const tables of [1, 10]) {
  test(`music F2–F5 model: ${tables} × 6 sessions, 30 tracks, shared 1/5 Mbps`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.UTC(2026, 0, 1) });
    const runs: Extract<Awaited<ReturnType<typeof trace>>, { joined: true }>[] = [];
    for (const seed of [941, 942, 943]) {
      const idle = await trace(t, tables, false, seed);
      const run = await trace(t, tables, true, seed);
      assert.ok(run.joined);
      assert.equal(idle.stable.length, 0);
      runs.push(run);
    }
    const intervals = runs[0].ranges.map((_, i) => {
      const delays = runs.flatMap((r) => r.ranges[i]);
      return `${Math.min(...delays)}–${Math.max(...delays)}`;
    });
    t.diagnostic(
      [
        `seeds 941–943: ${tables * 4643} B per simultaneous switch`,
        `steady checks ${runs.map((r) => r.stable.length)}`,
        `disconnected ${runs.map((r) => r.fallback.length)}`,
        `peak concurrent ${runs.map((r) => r.peakReads)}`,
        `rejoin ${runs.map((r) => r.recovery)}; waits ms ${intervals}`,
      ].join(", "),
    );
    for (const mbps of [1, 5]) {
      const base = replay(tables, mbps, 600, []);
      const down = replay(tables, mbps, 300, []);
      const stable = runs.map((r) => replay(tables, mbps, 600, r.stable));
      const fallback = runs.map((r) => replay(tables, mbps, 300, r.fallback));
      const switches = runs.map((r) => replay(tables, mbps, 600, r.switches));
      const steadyBytes = stable.map((s) => s.total - base.total);
      const fallbackBytes = fallback.map((s) => s.total - down.total);
      assert.ok(median(steadyBytes) <= 750000);
      const timing = (key: "chat" | "roll") => {
        const delta = switches.map((s) => s[key] - base[key]);
        if (tables === 1) assert.ok(Math.max(...delta) <= 300);
        return `${key} ${base[key].toFixed(2)}+${delta.map((v) => v.toFixed(2))}`;
      };
      const peaks = [stable, fallback, switches].map((group) =>
        Math.max(...group.map((s) => s.peak)),
      );
      t.diagnostic(
        [
          `${mbps} Mbps FIFO: 600s base ${base.total} B, idle +0`,
          `steady +${steadyBytes} B (${kbps(median(steadyBytes), 600)} kbps median)`,
          `300s base ${down.total} B, disconnected +${fallbackBytes} B (${kbps(median(fallbackBytes), 300)} kbps median)`,
          `p95 ms ${timing("chat")} ${timing("roll")}`,
          `peak offered B/s steady/disconnected/switch ${peaks.join("/")}`,
          `max drain ${Math.max(...switches.map((s) => s.drain)).toFixed(2)} ms`,
        ].join("; "),
      );
    }
  });
}
