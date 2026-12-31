import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ApiError, setToken } from "../src/api";
import { musicMode, releaseLegacyAudio } from "../src/coc7/musicMode";
import { MusicControls } from "../src/platform/music/MusicPanel";
import { initialMusic, startMusicSession } from "../src/platform/music/session";
import type { MusicObserver } from "../src/platform/music/feed";
import type {
  MusicApi,
  MusicCommand,
  MusicSource,
  MusicSummary,
} from "../src/platform/music/protocol";
import type { RulesModule } from "../src/platform/types";
import { FakeAudio } from "./fixtures/music-audio";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

test("music entry: require both candidate switches and a seat; old-only capability keeps the legacy path", () => {
  const base: RulesModule = {
    id: "coc7",
    name: "CoC7",
    state: "running",
    capabilities: ["coc7.music"],
    sdk: null,
    version: null,
    bundled: true,
    reason: null,
    offline: false,
    sheets: null,
    entry: { api: null, web: null },
    dice: { freeRolls: false },
    tables: {
      kind: "scenario",
      generic: false,
      chat: true,
      spectators: true,
      openHosting: { enabled: false, supported: true },
      features: {
        music: true,
        chat: true,
        board: false,
        rulebooks: false,
        autoCombat: false,
        tacticalMap: false,
      },
    },
  };
  const old = (name: string) => name === "coc7.music";
  const both = (name: string) => old(name) || name === "tables.music-v1";
  const disabled = {
    ...base,
    tables: { ...base.tables, features: { ...base.tables.features!, music: false } },
  };
  const omitted = { ...base, tables: { ...base.tables, features: undefined } };
  assert.equal(musicMode(base, both, true, "active"), "platform");
  assert.equal(musicMode({ ...base, capabilities: [] }, both, true, "completed"), "platform");
  for (const module of [omitted, disabled]) {
    assert.equal(musicMode(module, old, true, "active"), "legacy");
    assert.equal(musicMode(module, both, true, "active"), undefined);
  }
  for (const capabilities of [both, old]) {
    assert.equal(musicMode(base, capabilities, false, "active"), undefined);
    assert.equal(musicMode(base, capabilities, true, "recruiting"), undefined);
    assert.equal(musicMode({ ...base, state: "failed" }, capabilities, true, "active"), undefined);
    assert.equal(musicMode({ ...base, id: "another" }, capabilities, true, "active"), undefined);
    assert.equal(musicMode(undefined, capabilities, true, "active"), undefined);
  }
  assert.equal(
    musicMode(base, () => false, true, "active"),
    undefined,
  );
  assert.equal(musicMode({ ...base, capabilities: [] }, old, true, "active"), undefined);
  const detached = new FakeAudio();
  detached.src = "fixture";
  detached.paused = false;
  detached.ready();
  releaseLegacyAudio(detached);
  assert.ok(detached.paused && !detached.src && !detached.readyState);
});

function table(t: TestContext) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.UTC(2026, 0, 1) });
  const observers = new Set<MusicObserver>();
  const tracks = Array.from({ length: 30 }, (_, i) => ({
    id: id(i + 1),
    title: `模拟曲目${i + 1}`,
  }));
  let state: MusicSummary = {
    module: "coc7",
    tableId: id(101),
    version: 31,
    queueVersion: 30,
    currentId: tracks[0].id,
    title: tracks[0].title,
    startedAt: new Date().toISOString(),
    serverTime: new Date().toISOString(),
    position: 0,
    loop: true,
    playing: true,
    sourceRevision: id(0),
  };
  function publish(patch: Partial<MusicSummary>) {
    state = {
      ...state,
      ...patch,
      version: state.version + 1,
      serverTime: new Date().toISOString(),
    };
    for (const observer of observers) observer.event(state);
  }
  function seat(n: number, active = true, withdrawn = false) {
    const host = n === 0;
    const audio = new FakeAudio();
    const tab: Pick<BroadcastChannel, "onmessage" | "postMessage" | "close"> = {
      onmessage: null,
      postMessage: (message) => calls.broadcasts.push(message),
      close() {},
    };
    const calls = {
      broadcasts: [] as string[],
      unsubscribed: 0,
      checks: 0,
      queue: 0,
      private: 0,
      sources: [] as string[],
      commands: [] as MusicCommand[],
    };
    let view = initialMusic;
    const api: MusicApi = {
      summary: async (since) => {
        calls.checks++;
        return since === state.version ? null : { ...state };
      },
      queue: async () => {
        calls.queue++;
        return { tracks, queueVersion: state.queueVersion };
      },
      accounts: async () => {
        calls.private++;
        return [];
      },
      binding: async () => {
        calls.private++;
        return { bound: false, scope: null, provider: null, version: state.version };
      },
      command: async (body) => {
        calls.commands.push(body);
        assert.equal(body.version, state.version);
        assert.equal(body.action, "select");
        const next = tracks.find((row) => row.id === body.trackId)!;
        publish({ currentId: next.id, title: next.title, startedAt: new Date().toISOString() });
        return state.version;
      },
      source: async (trackId) => {
        calls.sources.push(trackId);
        return {
          url: `https://fixture.invalid/${n}/${trackId}`,
          sourceRevision: state.sourceRevision,
        };
      },
    };
    const session = startMusicSession({
      host,
      active,
      online: true,
      tableId: state.tableId,
      module: state.module,
      userId: `seat${n}`,
      api: {
        ...api,
        summary: (...args) => api.summary(...args),
        source: (...args) => api.source(...args),
      },
      changed: (next) => {
        view = next;
      },
      channel(tableId, observer) {
        assert.equal(tableId, state.tableId);
        observers.add(observer);
        if (withdrawn) observer.revoked();
        else observer.live(true);
        return () => {
          calls.unsubscribed++;
          observers.delete(observer);
        };
      },
      media: {
        audio: () => audio,
        channel: () => tab,
      },
    });
    t.after(session.dispose);
    return {
      session,
      tab,
      calls,
      audio,
      api,
      get view() {
        return view;
      },
      html: () =>
        renderToStaticMarkup(
          createElement(MusicControls, { session, view, host, active, tableName: "港口" }),
        ),
    };
  }
  async function tick(ms = 0) {
    t.mock.timers.tick(ms);
    await settle();
  }
  return {
    seat,
    publish,
    tick,
    observers,
    get state() {
      return state;
    },
  };
}

test("music room: six isolated seats, opt-in and late join, single push switch without queue or summary amplification", async (t) => {
  const h = table(t);
  const seats = Array.from({ length: 6 }, (_, n) => h.seat(n));
  const [host, listener, , , , late] = seats;
  await h.tick();
  assert.equal(h.observers.size, 6);
  assert.match(host.html(), /展开歌单与账号/);
  assert.match(listener.html(), /加入聆听/);
  assert.doesNotMatch(listener.html(), /主持控制|歌单|账号|本机音量|fixture/);
  assert.ok(seats.every((s) => s.calls.checks === 1 && !s.calls.sources.length && !s.calls.queue));
  await host.session.desk!.expand(true);
  await settle();
  assert.match(host.html(), /30 \/ 30 首/);
  assert.ok(!listener.session.desk);
  await Promise.all(seats.slice(0, 5).map((s) => s.session.join()));
  await settle();
  for (const s of seats.slice(0, 5)) s.audio.ready();
  await settle();
  assert.deepEqual(
    seats.map((s) => s.calls.sources.length),
    [1, 1, 1, 1, 1, 0],
  );
  const select = (trackId: string) => host.session.desk!.send({ action: "select", trackId });
  assert.ok(await select(id(2)));
  await h.tick(6000);
  assert.equal(late.view.summary?.currentId, id(2));
  assert.equal(late.calls.sources.length, 0);
  await late.session.join();
  await settle();
  for (const s of seats) s.audio.ready();
  await settle();
  assert.equal(late.audio.currentTime, 6);
  assert.deepEqual(late.calls.sources, [id(2)]);
  const counts = () => seats.map((s) => [s.calls.checks, s.calls.queue, s.calls.private]);
  const before = counts();
  assert.ok(await select(id(3)));
  for (const observer of h.observers) observer.event(h.state);
  await h.tick(2100);
  for (const s of seats) s.audio.ready();
  await settle();
  assert.deepEqual(counts(), before);
  assert.equal(host.calls.queue, 1);
  assert.equal(host.calls.commands.length, 2);
  for (const s of seats) {
    assert.equal(s.calls.sources.filter((x) => x === id(3)).length, 1);
    assert.equal(s.view.player.status, "playing");
    if (s !== host)
      assert.deepEqual([s.calls.queue, s.calls.private, s.calls.commands.length], [0, 0, 0]);
  }
  listener.session.player!.volume(0.1);
  assert.equal(listener.audio.volume, 0.1);
  assert.equal(host.audio.volume, 0.35);
  assert.equal(listener.calls.commands.length, 0);
  assert.match(listener.html(), /本机音量/);
  assert.doesNotMatch(listener.html(), /fixture.invalid/);
  listener.session.player!.leave();
  assert.ok(listener.audio.paused && !listener.audio.src);
  h.publish({ playing: false, startedAt: null, position: 3 });
  h.publish({ playing: true, startedAt: new Date().toISOString() });
  assert.equal(listener.calls.sources.length, 3);
  assert.equal(host.calls.sources.length, 3);
  assert.equal(host.audio.paused, false);
});

test("companion silences only this seat, follows verified reconnect and preserves mute without taking over", async (t) => {
  const h = table(t);
  const host = h.seat(0);
  const other = h.seat(1);
  const player = host.session.player!;
  await h.tick();
  await Promise.all([host.session.join(), other.session.join()]);
  host.audio.ready();
  other.audio.ready();
  await settle();
  player.volume(0.72);
  player.companion(true);
  player.companion(true);
  assert.ok(host.audio.paused && !host.audio.src && host.view.player.joined);
  assert.equal(host.view.player.volume, 0.72);
  assert.match(host.html(), /本机：副屏静音/);
  assert.doesNotMatch(host.html(), /正在聆听|加入聆听|本机音量/);
  assert.equal(other.audio.paused, false);
  assert.equal(h.state.playing, true);
  player.companion(false);
  await settle();
  host.audio.ready();
  await settle();
  assert.equal(host.audio.volume, 0.72);
  assert.equal(host.audio.paused, false);
  player.toggleMute();
  player.companion(true);
  host.session.network(false);
  const pending = Promise.withResolvers<MusicSummary | null>();
  host.api.summary = () => pending.promise;
  host.session.network(true);
  await h.tick(300);
  h.publish({ currentId: id(2), title: "第二首" });
  await settle();
  other.audio.ready();
  player.companion(false);
  assert.deepEqual(host.calls.sources, [id(1), id(1)]);
  assert.equal(other.audio.paused, false);
  pending.resolve(null);
  await settle();
  host.audio.ready();
  await settle();
  assert.deepEqual(host.calls.sources, [id(1), id(1), id(2)]);
  assert.equal(host.audio.volume, 0);
  player.toggleMute();
  assert.equal(host.audio.volume, 0.72);
  player.companion(true);
  host.tab.onmessage?.call(
    host.tab as BroadcastChannel,
    new MessageEvent("message", { data: "join" }),
  );
  player.companion(false);
  assert.ok(!host.view.player.joined && host.audio.paused);
  assert.deepEqual(host.calls.broadcasts, ["join"]);
  assert.deepEqual(host.calls.commands, []);
});

test("companion blocks opt-in, cancels late sources and stays silent across foreground verification", async (t) => {
  const h = table(t);
  const seat = h.seat(1);
  const player = seat.session.player!;
  await h.tick();
  player.companion(true);
  await seat.session.join();
  player.companion(false);
  assert.ok(!seat.view.player.joined);
  assert.deepEqual(seat.calls.broadcasts, []);
  const late = Promise.withResolvers<MusicSource>();
  const source = seat.api.source;
  let signal: AbortSignal | undefined;
  seat.api.source = (_, abort) => {
    signal = abort;
    return late.promise;
  };
  await seat.session.join();
  player.companion(true);
  assert.ok(signal?.aborted);
  late.resolve({ url: "https://fixture.invalid/late", sourceRevision: id(0) });
  seat.api.source = source;
  seat.session.foreground();
  await settle();
  h.publish({ currentId: id(2), title: "第二首" });
  await settle();
  seat.audio.ready();
  assert.ok(!seat.audio.src && !seat.audio.plays);
  assert.deepEqual(seat.calls.sources, []);
  h.publish({ playing: false, startedAt: null });
  player.companion(false);
  assert.deepEqual(seat.calls.sources, []);
  h.publish({ playing: true, startedAt: new Date().toISOString() });
  assert.deepEqual(seat.calls.sources, [id(2)]);
});

test("music room: withdrawal during subscription or playback unsubscribes once and prevents further requests", async (t) => {
  const h = table(t);
  const stopped = h.seat(0, true, true);
  assert.ok(stopped.view.revoked);
  assert.equal(h.observers.size, 0);
  const live = h.seat(1);
  await h.tick();
  await live.session.join();
  live.audio.ready();
  await settle();
  assert.equal(live.view.player.status, "playing");
  const before = live.calls.checks;
  for (const observer of h.observers) observer.revoked();
  assert.ok(live.view.revoked && live.audio.paused && !live.audio.src);
  for (const seat of [stopped, live]) {
    assert.equal(await seat.session.check(), false);
    await seat.session.join();
    seat.session.dispose();
    assert.equal(seat.calls.unsubscribed, 1);
  }
  await h.tick(120000);
  assert.equal(h.observers.size, 0);
  assert.deepEqual([stopped.calls.checks, stopped.calls.sources.length], [0, 0]);
  assert.deepEqual([live.calls.checks, live.calls.sources.length], [before, 1]);
});

test("music room: background and network recovery wait for live verification even with a newer event", async (t) => {
  const h = table(t);
  const s = h.seat(2);
  await h.tick();
  await s.session.join();
  s.audio.ready();
  await settle();
  s.session.network(false);
  await h.tick(61000);
  assert.equal(s.audio.src, "");
  const pending = Promise.withResolvers<MusicSummary | null>();
  s.api.summary = () => pending.promise;
  s.session.network(true);
  await h.tick(300);
  h.publish({ currentId: id(2), title: "第二首" });
  assert.deepEqual(s.calls.sources, [id(1)]);
  pending.resolve(null);
  await settle();
  assert.deepEqual(s.calls.sources, [id(1), id(2)]);
  s.audio.ready();
  await settle();
  const lost = Promise.withResolvers<MusicSummary | null>();
  s.api.summary = () => lost.promise;
  s.session.foreground();
  h.publish({ currentId: id(3), title: "第三首" });
  lost.reject(new ApiError("private", 403, "TABLE_MUSIC_SEAT"));
  await settle();
  assert.equal(s.view.revoked, true);
  assert.ok(s.audio.paused && !s.audio.src && !s.view.summary);
  assert.equal(h.observers.size, 0);
  assert.deepEqual(s.calls.sources, [id(1), id(2)]);
});

test("music room: logout, switching tables and a late source cannot revive old playback", async (t) => {
  const h = table(t);
  const old = h.seat(1);
  const next = h.seat(2);
  const late = Promise.withResolvers<MusicSource>();
  let signal: AbortSignal | undefined;
  old.api.source = (_, abort) => {
    signal = abort;
    return late.promise;
  };
  await h.tick();
  await old.session.join();
  old.session.dispose();
  assert.ok(signal?.aborted);
  await next.session.join();
  next.audio.ready();
  await settle();
  assert.ok(!next.audio.paused && next.audio.src);
  late.resolve({ sourceRevision: id(0), url: "https://fixture.invalid/old" });
  await settle();
  assert.equal(old.audio.src, "");
  const original = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: { getItem: () => "mock", removeItem() {} },
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "sessionStorage", original);
    else Reflect.deleteProperty(globalThis, "sessionStorage");
  });
  setToken(null);
  assert.ok(next.view.revoked && !next.audio.src && next.audio.paused);
  assert.equal(h.observers.size, 0);
});

test("music room: a single listener denial does not affect the table; sealed seats are read only", async (t) => {
  const h = table(t);
  const denied = h.seat(1);
  const host = h.seat(0);
  denied.api.source = async () => {
    throw new ApiError("private", 403, "TABLE_MUSIC_DENIED");
  };
  await h.tick();
  await Promise.all([host.session.join(), denied.session.join()]);
  host.audio.ready();
  await settle();
  assert.match(denied.html(), /完整播放许可/);
  assert.match(denied.html(), /重试本机播放/);
  assert.doesNotMatch(denied.html(), /private/);
  assert.equal(host.view.player.status, "playing");
  assert.equal(denied.view.player.status, "error");
  host.session.dispose();
  denied.session.dispose();
  const sealed = h.seat(0, false);
  await h.tick();
  await sealed.session.join();
  assert.equal(h.observers.size, 0);
  assert.ok(!sealed.session.desk && !sealed.session.player);
  assert.match(sealed.html(), /已结束/);
  assert.doesNotMatch(sealed.html(), /<button|<input|加入聆听|播放本桌配乐/);
  assert.equal(sealed.calls.sources.length, 0);
});
