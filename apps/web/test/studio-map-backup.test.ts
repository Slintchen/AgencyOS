import assert from "node:assert/strict";
import { resolve } from "node:path";
import test, { after, type TestContext } from "node:test";
import { createServer } from "vite";
import { emptyScene } from "../src/platform/tactical-map/model";

// Load the same map assets as the browser without opening a listening port.
const vite = await createServer({
  root: resolve(import.meta.dirname, ".."),
  configFile: false,
  appType: "custom",
  logLevel: "error",
  optimizeDeps: { noDiscovery: true, include: [] },
  server: { middlewareMode: true, hmr: false, ws: false, watch: null },
});
after(() => vite.close());
const { setToken } = (await vite.ssrLoadModule("/src/api.ts")) as typeof import("../src/api");
const { githubBackup, shelfProjectLimit, uploadShelfProject } = (await vite.ssrLoadModule(
  "/src/platform/studio-lab/backup.ts",
)) as typeof import("../src/platform/studio-lab/backup");
const { draft, parseDraft, verifyDraftMaps } = (await vite.ssrLoadModule(
  "/src/platform/studio-lab/local.ts",
)) as typeof import("../src/platform/studio-lab/local");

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

function browserGlobal(t: TestContext, key: string, value: unknown) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { value, configurable: true });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, key, previous);
    else Reflect.deleteProperty(globalThis, key);
  });
}

function shelf(t: TestContext, remaining: number, upload = () => Response.json({ data: {} })) {
  const values = new Map<string, string>();
  browserGlobal(t, "location", { search: "" });
  browserGlobal(t, "document", { createElement: () => ({ getContext: () => ({}) }) });
  browserGlobal(t, "sessionStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  });
  setToken("author");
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

// A transparent 16 x 16 PNG. The first 24 bytes alone pass the file header check.
const png =
  "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAEklEQVR4nGNgGAWjYBSMAggAAAQQAAFVN1rQAAAAAElFTkSuQmCC";
function illustrated(t: TestContext, data = png, onDecode?: () => void) {
  const d = manuscript({ kind: "presentation", text: "未完成的事件" });
  d.library[0].mapSource!.sheets.push({
    name: "自定义图集",
    size: 16,
    columns: 1,
    rows: 1,
    url: `data:image/png;base64,${data}`,
  });
  browserGlobal(
    t,
    "FileReader",
    class {
      result = "";
      onload?: () => void;
      async readAsDataURL(blob: Blob) {
        this.result = `data:${blob.type};base64,${Buffer.from(await blob.arrayBuffer()).toString("base64")}`;
        this.onload?.();
      }
    },
  );
  browserGlobal(
    t,
    "Image",
    class {
      src = "";
      naturalWidth = 16;
      naturalHeight = 16;
      async decode() {
        onDecode?.();
        if (this.src !== `data:image/png;base64,${png}`) throw Error("incomplete PNG");
      }
    },
  );
  return d;
}

test("STU-06: direct shelf upload names the map with a truncated PNG before any request", async (t) => {
  const calls = shelf(t, shelfProjectLimit);
  const d = illustrated(t, Buffer.from(png, "base64").subarray(0, 24).toString("base64"));
  await assert.rejects(uploadShelfProject(JSON.stringify(d), null), /地图「旧仓库」.*PNG 解码失败/);
  assert.deepEqual(calls, []);
});

test("STU-06: a valid v3 file round-trips as written; Studio drafts need no second preflight decode", async (t) => {
  const calls = shelf(t, shelfProjectLimit);
  const decoded = t.mock.fn();
  const d = illustrated(t, png, decoded);
  const raw = JSON.stringify(d, null, 2) + "\n";
  await uploadShelfProject(raw, null);
  assert.equal(decoded.mock.callCount(), 1);
  const { payload } = JSON.parse(String(calls[1].body));
  assert.equal(payload, raw);
  const restored = parseDraft(payload);
  await verifyDraftMaps(restored);
  assert.deepEqual(restored.library, d.library);
  assert.equal(decoded.mock.callCount(), 2);
  await uploadShelfProject(restored, null);
  assert.equal(decoded.mock.callCount(), 2);
  assert.equal(JSON.parse(String(calls[3].body)).payload, JSON.stringify(restored));
});

test("STU-06: account changes while decoding a file stop even the quota request", async (t) => {
  const calls = shelf(t, shelfProjectLimit);
  const d = illustrated(t, png, () => setToken("someone-else"));
  await assert.rejects(uploadShelfProject(JSON.stringify(d), null), /登录状态已改变/);
  assert.deepEqual(calls, []);
});

test("STU-06: direct shelf upload preserves map-free legacy JSON without a format upgrade", async (t) => {
  const calls = shelf(t, shelfProjectLimit);
  const raw = JSON.stringify(draft(), (key, value) =>
    ["info", "rules", "formatVersion"].includes(key) ? undefined : value,
  );
  await uploadShelfProject(raw, null);
  assert.equal(JSON.parse(String(calls[1].body)).payload, raw);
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
