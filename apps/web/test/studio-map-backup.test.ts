import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { setToken } from "../src/api";
import {
  githubBackup,
  shelfProjectLimit,
  uploadShelfProject,
} from "../src/platform/studio-lab/backup";
import { draft, parseDraft } from "../src/platform/studio-lab/local";
import { emptyScene } from "../src/platform/tactical-map/model";

function manuscript(step: object) {
  const d = draft();
  d.formatVersion = 3;
  d.chapters[0].blocks[1].text = "主持秘密：别打开暗门。";
  const event = {
    id: "door",
    home: "hall",
    title: "暗门",
    audience: { kind: "host" },
    triggers: [],
    once: false,
    steps: [{ id: "run", ...step }],
  };
  d.library.push({
    id: "map",
    kind: "地图",
    name: "旧仓库",
    detail: "",
    mapUse: "reference",
    mapSource: {
      format: "agencyos.map.v1",
      active: "hall",
      scenes: [{ id: "hall", scene: emptyScene("大厅", 2, 2) }],
      sheets: [],
      images: {},
      book: { events: [event], variables: [], utcOffsetMinutes: 480 },
    },
  });
  return d;
}

function shelf(t: TestContext, remaining: number, upload = () => Response.json({ data: {} })) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  const values = new Map<string, string>();
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    },
  });
  setToken("author");
  t.after(() => {
    setToken(null);
    if (previous) Object.defineProperty(globalThis, "sessionStorage", previous);
    else Reflect.deleteProperty(globalThis, "sessionStorage");
  });
  const calls: RequestInit[] = [];
  t.mock.method(globalThis, "fetch", async (path: string, init: RequestInit) => {
    assert.equal(path, "/api/v1/bookshelf");
    calls.push(init);
    if (init.method === "POST") return upload();
    return Response.json({ data: { enabled: true, limitBytes: remaining + 42, usedBytes: 42 } });
  });
  return calls;
}

test("STU-06: shelf keeps original JSON, counts UTF-8 and decoded cover bytes against live quota", async (t) => {
  const d = manuscript({ kind: "presentation", text: "未完成的事件" });
  const raw = JSON.stringify(d, null, 2);
  const calls = shelf(t, Buffer.byteLength(raw) + 1);
  await assert.rejects(uploadShelfProject(raw, "YWI="), /书架只剩.*导出本机/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body, undefined);
  await uploadShelfProject(raw, "YQ==");
  assert.deepEqual(JSON.parse(String(calls[2].body)), { payload: raw, cover: "YQ==" });
  assert.equal(shelfProjectLimit, 100 * 1024 * 1024);
});

test("STU-06: shelf rejects even unlinked reference maps with private actions before sending anything", async (t) => {
  const calls = shelf(t, shelfProjectLimit);
  for (const step of [
    { kind: "action", action: "example", payload: { note: "local" } },
    { kind: "tactical_action", action: { op: "manage", id: "hero", controller: "account" } },
  ]) {
    const d = manuscript(step);
    const raw = JSON.stringify(d);
    for (const input of [d, raw])
      await assert.rejects(uploadShelfProject(input, null), /旧仓库.*steps\[0\].*(控制者|模块)/);
    assert.equal(githubBackup(d), raw);
    assert.deepEqual(parseDraft(raw).library, d.library);
  }
  assert.deepEqual(calls, []);
});

test("STU-06: disabled compatibility fallback never strips map sources or retries on an old shelf", async (t) => {
  const d = manuscript({ kind: "presentation", text: "保留原稿" });
  const calls = shelf(t, shelfProjectLimit, () =>
    Response.json({ error: { code: "SHELF_PROJECT", message: "不支持的工程" } }, { status: 400 }),
  );
  await assert.rejects(uploadShelfProject(d, null), /不支持的工程.*格式 3.*导出本机/);
  assert.equal(calls.length, 2);
  assert.equal(JSON.parse(String(calls[1].body)).payload, JSON.stringify(d));
});

test("STU-06: account changes while checking quota stop the upload", async (t) => {
  const calls = shelf(t, shelfProjectLimit);
  const pending = uploadShelfProject(draft(), null);
  setToken("someone-else");
  await assert.rejects(pending, /登录状态已改变/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body, undefined);
});

test("STU-06: GitHub sync enforces 32 MiB UTF-8, not JavaScript string length", () => {
  const d = draft();
  const available = 32 * 1024 * 1024 - Buffer.byteLength(JSON.stringify(d));
  d.appendix = "雨".repeat(Math.floor(available / 3)) + "x".repeat(available % 3);
  assert.equal(Buffer.byteLength(githubBackup(d)), 32 * 1024 * 1024);
  d.appendix += "!";
  assert.throws(() => githubBackup(d), /UTF-8.*32 MiB.*导出本机/);
});
