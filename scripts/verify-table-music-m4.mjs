// node --import tsx --test scripts/verify-table-music-m4.mjs
// Real Web controllers, HTTP contract and database. No listener, browser or media traffic.
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { data, fakeUrl, startCandidate } from "../apps/server/test/fixtures/music-candidate.ts";
import { musicMode } from "../apps/web/src/coc7/musicMode.ts";
import { musicApi } from "../apps/web/src/platform/music/protocol.ts";
import { startMusicSession } from "../apps/web/src/platform/music/session.ts";
import { FakeAudio } from "../apps/web/test/fixtures/music-audio.ts";

test(
  "M4: six Web seats share one candidate investigation through opt-in, switch and departure",
  { timeout: 30000 },
  async (t) => {
    process.env.TEST_MONGODB_URI = "mongodb://127.0.0.1:27017";
    const { actor, investigation, db, io, mock } = await startCandidate(t);
    const users = await Promise.all(Array.from({ length: 6 }, (_, i) => actor(`seat${i}`)));
    const id = await investigation(
      users[0].id,
      users.slice(1).map((u) => u.id),
    );
    const tracks = Array.from({ length: 30 }, (_, i) => ({
      id: randomUUID(),
      songId: String(1000000000 + i),
      title: i === 3 ? "声".repeat(100) : `模拟场景配乐${String(i + 1).padStart(2, "0")}`,
    }));
    const now = new Date();
    await db.collection("coc7Music").insertOne({
      _id: id,
      version: 33,
      queueVersion: 8,
      tracks,
      playing: true,
      loop: true,
      position: 0,
      currentId: tracks[29].id,
      startedAt: now,
      updatedAt: now,
    });
    const get = async (path) => (await users[0].request("GET", path)).json().data;
    const { capabilities } = await get("/protocol");
    const module = (await get("/modules")).modules.find((m) => m.id === "coc7");
    const has = (key) => capabilities.includes(key);
    assert.equal(musicMode(module, has, true, "active"), "platform");
    assert.equal(musicMode(module, has, false, "active"), undefined);
    assert.ok(has("tables.push-v1"));

    // A per-call tab alias selects an isolated signed-in transport. Actual credentials remain in
    // the fixture. Never swap a process-global token between asynchronous callers.
    const tab = new AsyncLocalStorage();
    const saved = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
    Object.defineProperty(globalThis, "sessionStorage", {
      configurable: true,
      value: { getItem: (key) => (key === "triangle.agency.session" ? tab.getStore() : null) },
    });
    t.after(() => {
      if (saved) Object.defineProperty(globalThis, "sessionStorage", saved);
      else delete globalThis.sessionStorage;
    });
    const traffic = [];
    const violations = [];
    t.mock.method(globalThis, "fetch", async (url, init) => {
      const index = users.findIndex((u) => `Bearer ${u.id}` === init.headers.get("Authorization"));
      if (index < 0 || init.cache !== "no-store" || !url.startsWith("/api/v1/")) {
        violations.push("non-local or unidentified request");
        throw new Error("fixture request rejected");
      }
      const method = init.method ?? "GET";
      const path = url.slice("/api/v1".length);
      const entry = {
        index,
        kind: method === "PATCH" ? "command" : path.endsWith("/source") ? "source" : "read",
      };
      traffic.push(entry);
      const res = await users[index].request(method, path, init.body && JSON.parse(init.body));
      if (res.headers["cache-control"] !== "private, no-store" || res.statusCode !== 200)
        violations.push(res.statusCode);
      entry.bytes = res.rawPayload.length;
      entry.status = res.statusCode;
      return new Response(res.body, {
        status: res.statusCode,
        headers: { "content-type": "application/json" },
      });
    });
    const legacy = new Set();
    const seats = users.map(({ id: userId, user }, index) => {
      mock.permitted.set(userId, randomUUID());
      const api = Object.fromEntries(
        Object.entries(musicApi(id, "coc7")).map(([name, fn]) => [
          name,
          (...args) => tab.run(userId, fn, ...args),
        ]),
      );
      const audio = new FakeAudio();
      const load = audio.load.bind(audio);
      audio.load = () => {
        load();
        if (audio.src) queueMicrotask(() => audio.ready());
      };
      let view, observer;
      const session = startMusicSession({
        api,
        tableId: id,
        module: "coc7",
        host: index === 0,
        userId,
        active: true,
        online: true,
        changed: (next) => {
          view = next;
        },
        media: {
          audio: () => audio,
          channel: () => ({ postMessage() {}, close() {}, onmessage: null }),
        },
        channel(table, sub) {
          assert.equal(table, id);
          observer = sub;
          sub.live(true);
          return () => {
            observer = undefined;
          };
        },
      });
      const socket = {
        data: { user },
        emit(kind, payload) {
          const frame = "42" + JSON.stringify([kind, payload]);
          traffic.push({ index, kind, bytes: Buffer.byteLength(frame) });
          const [, body] = JSON.parse(frame.slice(2));
          if (kind === "table:music") observer?.event(body);
          else if (kind !== "coc7:changed" || body.topic !== "music")
            violations.push("unexpected event");
          else if (legacy.has(index)) {
            // Model the old listener panel: invalidate the full queue on its content-free hint.
            const entry = { index, kind: "legacy" };
            traffic.push(entry);
            entry.response = users[index].request("GET", `/coc7/scenarios/${id}/music`);
          }
        },
      };
      t.after(() => session.dispose());
      return {
        session,
        socket,
        audio,
        get view() {
          return view;
        },
      };
    });
    t.mock.method(io, "in", (room) => ({
      fetchSockets: async () => (room === `table:${id}` ? seats.map((s) => s.socket) : []),
    }));
    const [kp, leaver, , , , late] = seats;
    const desk = kp.session.desk;
    const until = (condition) => t.waitFor(() => assert.ok(condition()), { timeout: 5000 });
    const ready = (group) =>
      until(() => group.every((s) => s.view.player.status === "playing" && !s.audio.paused));
    assert.ok((await Promise.all(seats.map((s) => s.session.check()))).every(Boolean));
    assert.equal(mock.lookups.length, 0);
    assert.ok(seats.slice(1).every((s) => !s.session.desk));
    await desk.expand(true);
    await until(
      () =>
        kp.view.desk.queue?.tracks.length === 30 && kp.view.desk.accounts && !!kp.view.desk.binding,
    );
    const playing = seats.slice(0, 5);
    await Promise.all(playing.map((s) => s.session.join()));
    await ready(playing);

    async function select(n, group) {
      const from = traffic.length,
        before = mock.lookups.length;
      const trackId = kp.view.desk.queue.tracks[n].id;
      assert.equal(trackId, tracks[n].id);
      assert.ok(await desk.send({ action: "select", trackId }));
      await until(
        () =>
          seats.every((s, i) => legacy.has(i) || s.view.summary.currentId === trackId) &&
          traffic.slice(from).filter((e) => e.kind === "coc7:changed").length >= 6,
      );
      for (const entry of traffic.slice(from).filter((e) => e.kind === "legacy")) {
        const res = await entry.response;
        const state = data(res);
        assert.equal(state.currentId, trackId);
        assert.equal(state.tracks.length, 30);
        assert.equal(state.playing, true);
        entry.bytes = res.rawPayload.length;
        const source = await users[entry.index].request(
          "GET",
          `/coc7/scenarios/${id}/music/tracks/${trackId}/source`,
        );
        assert.equal(data(source).songId, tracks[n].songId);
        traffic.push({ index: entry.index, kind: "source", bytes: source.rawPayload.length });
      }
      await ready(group.filter((s) => !legacy.has(seats.indexOf(s))));
      const batch = traffic.slice(from);
      const measured = {};
      for (const [kind, expected] of Object.entries({
        command: [kp],
        "table:music": seats,
        "coc7:changed": seats,
        source: group,
        legacy: seats.filter((_, i) => legacy.has(i)),
      })) {
        const entries = batch.filter((e) => e.kind === kind);
        assert.deepEqual(
          entries.map((e) => e.index).sort(),
          expected.map((s) => seats.indexOf(s)).sort(),
        );
        measured[kind] = entries.reduce((sum, e) => sum + e.bytes, 0);
      }
      assert.equal(batch.length, 13 + group.length + legacy.size);
      const lookups = mock.lookups.slice(before);
      assert.ok(lookups.every((r) => r.tableId === id && r.ref === tracks[n].songId));
      assert.deepEqual(
        lookups.map((r) => r.listenerId).sort(),
        group.map((s) => s.socket.data.user.id).sort(),
      );
      const total = Object.values(measured).reduce((a, b) => a + b, 0);
      t.diagnostic(
        JSON.stringify({
          version: kp.view.summary.version,
          listeners: group.length,
          bytes: measured,
          total,
        }),
      );
      return total;
    }
    await select(0, playing);
    assert.equal(late.audio.plays, 0);
    await late.session.join();
    await ready(seats);
    assert.equal(mock.lookups.at(-1).ref, tracks[0].songId);
    const fixed = await select(1, seats);
    assert.ok(fixed <= 5000);
    const answer = mock.answer;
    mock.answer = async () => ({ ...(await answer()), url: fakeUrl.padEnd(1024, "x") });
    assert.equal(
      await select(3, seats),
      fixed +
        6 * (1024 - 200 + Buffer.byteLength(tracks[3].title) - Buffer.byteLength(tracks[1].title)),
    );
    mock.answer = answer;
    const previous = traffic.length;
    leaver.session.player.volume(0.1);
    assert.equal(leaver.audio.volume, 0.1);
    assert.equal(kp.audio.volume, 0.35);
    leaver.session.player.leave();
    assert.ok(leaver.audio.paused && !leaver.audio.src);
    assert.equal(traffic.length, previous);
    await select(
      2,
      seats.filter((s) => s !== leaver),
    );
    // Same 30 entries (including one 100-character label), but one of six clients is old.
    leaver.session.dispose();
    legacy.add(seats.indexOf(leaver));
    assert.ok((await select(1, seats)) > fixed);
    const end = traffic.length;
    assert.ok(await desk.send({ action: "pause" }));
    await until(
      () =>
        traffic.slice(end).some((e) => e.kind === "legacy") &&
        seats.every((s) => s === leaver || (!s.view.summary.playing && s.audio.paused)),
    );
    assert.equal(
      data(await traffic.slice(end).find((e) => e.kind === "legacy").response).playing,
      false,
    );
    assert.equal(await db.collection("coc7Music").countDocuments(), 1);
    assert.equal(await db.collection("tableMusicStates").countDocuments(), 0);
    assert.deepEqual(violations, []);
  },
);
