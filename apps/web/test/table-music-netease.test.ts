import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { browseNetease, type NeteaseResult } from "../src/platform/music/protocol";
import { initialMusic, startMusicSession } from "../src/platform/music/session";

const tableId = "00000000-0000-4000-8000-000000000001";
const base = `/api/v1/tables/${tableId}/music`;
const track = {
  id: "123456789012345678",
  title: "示例曲目",
  artist: "",
  album: "",
  duration: 2.5,
  inQueue: false,
};
const result: NeteaseResult = { name: "", truncated: false, queueVersion: 0, tracks: [track] };

function mockHttp(t: TestContext, serve: (path: string, init: RequestInit) => unknown) {
  const original = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: { getItem: () => null },
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "sessionStorage", original);
    else Reflect.deleteProperty(globalThis, "sessionStorage");
  });
  t.mock.method(globalThis, "fetch", async (path: string, init: RequestInit) =>
    Response.json({ data: serve(path, init) }),
  );
}

test("netease: POST the original query only to this table, without caching, and cancel stale reads", async (t) => {
  const calls: { path: string; init: RequestInit }[] = [];
  let answer = result;
  mockHttp(t, (path, init) => {
    calls.push({ path, init });
    return answer;
  });
  const controller = new AbortController();
  const { signal } = controller;
  for (const kind of ["search", "song", "playlist"] as const) {
    const query = { kind, input: " 123 & 示例 " };
    assert.deepEqual(await browseNetease(tableId, query, signal), answer);
    const { path, init } = calls.at(-1)!;
    assert.equal(path, `${base}/netease`);
    assert.equal(init.method, "POST");
    assert.equal(init.cache, "no-store");
    assert.equal(init.body, JSON.stringify(query));
    answer = { ...answer, tracks: [] };
  }
  const query = { kind: "song", input: "1" } as const;
  const pending = browseNetease(tableId, query, signal);
  controller.abort();
  assert.equal(calls.at(-1)!.init.signal?.aborted, true);
  await assert.rejects(pending, { name: "AbortError" });
  await assert.rejects(browseNetease(tableId, query, signal), { name: "AbortError" });
  assert.equal(calls.length, 4);
});

test("netease: accept bounded metadata and reject the whole response on any malformed entry", async (t) => {
  const text = "字".repeat(100);
  const full = {
    ...result,
    name: text,
    truncated: true,
    tracks: Array.from({ length: 100 }, (_, i) => ({
      ...track,
      id: String(i + 1),
      title: text,
      artist: text,
      album: text,
      duration: i ? 86400 : null,
      inQueue: true,
    })),
  };
  let answer: unknown = full;
  mockHttp(t, () => answer);
  const signal = new AbortController().signal;
  const read = () => browseNetease(tableId, { kind: "playlist", input: "1" }, signal);
  assert.deepEqual(await read(), full);
  for (const patch of [
    { name: text + "x" },
    { truncated: 0 },
    { queueVersion: -1 },
    { queueVersion: 1.5 },
    { queueVersion: Number.MAX_SAFE_INTEGER + 1 },
    { tracks: null },
    { tracks: [...full.tracks, track] },
    { tracks: [null] },
    { private: true },
    ...[
      ...[0, "", "0", "01", "-1", "1.2", "1e3", track.id + "9"].map((id) => ({ id })),
      { title: "" },
      { title: "  " },
      { title: text + "x" },
      { artist: text + "x" },
      { album: text + "x" },
      { duration: 0 },
      { duration: -1 },
      { duration: 86400.1 },
      { duration: "60" },
      { duration: undefined },
      { inQueue: 0 },
      { url: "private" },
    ].map((bad) => ({ tracks: [track, { ...track, ...bad }] })),
  ]) {
    answer = { ...result, ...patch };
    await assert.rejects(read(), { code: "MUSIC_INVALID_RESPONSE", status: 502 });
  }
});

test("netease: retry the original PATCH verbatim and refresh the queue from the receipt if push is lost", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const patches: string[] = [];
  const reads: string[] = [];
  const state = {
    tableId,
    module: "other",
    version: 5,
    queueVersion: 2,
    currentId: null,
    title: null,
    playing: false,
    loop: true,
    position: 0,
    startedAt: null,
    serverTime: "2026-12-01T00:00:00.000Z",
    sourceRevision: "00000000-0000-4000-8000-000000000000",
  };
  mockHttp(t, (path, init) => {
    if (init.method === "PATCH" && path === base) {
      patches.push(String(init.body));
      if (patches.length === 1) throw new Error("lost reply");
      state.version++;
      state.queueVersion++;
      return { version: state.version };
    }
    reads.push(path);
    if (path === `${base}/queue`) return { queueVersion: state.queueVersion, tracks: [] };
    return state;
  });
  let view = initialMusic;
  const session = startMusicSession({
    tableId,
    module: state.module,
    host: true,
    userId: "host",
    online: true,
    active: true,
    library: true,
    channel(_, observer) {
      observer.live(true);
      return () => {};
    },
    changed(next) {
      view = next;
    },
  });
  t.after(session.dispose);
  const desk = session.desk!;
  await desk.expand(true);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(view.desk.queue?.queueVersion, 2);
  const ids = [track.id, "2"];
  assert.equal(await desk.send({ action: "import", ids }), false);
  assert.ok(view.desk.retry);
  ids.reverse();
  ids.push("3");
  assert.equal(await desk.send({ action: "import", ids }), false);
  assert.equal(await desk.send(), true);
  assert.equal(view.desk.feedback, "已添加 2 首网易云曲目。");
  assert.equal(patches.length, 2);
  assert.equal(patches[1], patches[0]);
  const command = JSON.parse(patches[0]);
  assert.ok(command.operationId);
  assert.deepEqual(command, {
    action: "import",
    ids: [track.id, "2"],
    version: 5,
    operationId: command.operationId,
  });
  assert.ok(view.desk.busy && !view.desk.retry);
  t.mock.timers.tick(2000);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(view.desk.busy, false);
  assert.equal(view.desk.queue?.queueVersion, 3);
  assert.deepEqual(reads, [base, `${base}/queue`, `${base}?since=5`, `${base}/queue`]);
});
