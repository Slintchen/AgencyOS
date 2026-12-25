import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { MapSource } from "../../../packages/studio-core/mapSource.js";
import {
  chapter,
  draft,
  parseDraft,
  playerChapters,
  type Draft,
} from "../src/platform/studio-lab/local";
import { projectReleaseMaps } from "../src/platform/studio-lab/release/mapProjection";
import { prepareRelease, type Target } from "../src/platform/studio-lab/release/publication";
import { releaseContent, releaseIssues } from "../src/platform/studio-lab/resources";
import { blood, eventSheets } from "../src/platform/tactical-map/events/samples/props";
import type { Script } from "../src/platform/tactical-map/events/types";
import { emptyScene } from "../src/platform/tactical-map/model";
import { makeRoom, restoreProject, serializeProject } from "../src/platform/tactical-map/scenes";
import { jailSetup } from "../src/platform/tactical-map/setup";

const signal = new AbortController().signal;
const target: Target = {
  id: "test",
  name: "测试规则",
  launch: "generic",
  capabilities: ["tables.tactical-setup-v1", "tables.scenario-adapters-v1", "explicit"],
  tacticalMap: true,
};

function manuscript(): Draft {
  const d = draft();
  d.formatVersion = 3;
  const script: Script = {
    id: "bell",
    title: "敲钟",
    home: "first",
    once: true,
    positions: { "@root": { x: 100, y: 150 } },
    audience: { kind: "host" },
    triggers: [{ id: "start", type: "manual" }],
    steps: [{ id: "sound", kind: "presentation", text: "钟声响起。" }],
  };
  const design = serializeProject({
    active: "first",
    rooms: [makeRoom(emptyScene("钟楼", 4, 4), "first")],
    book: { events: [script], variables: [], utcOffsetMinutes: 480 },
  });
  d.library.push({
    id: "tower",
    kind: "地图",
    name: "港口",
    detail: "向北走",
    image: eventSheets()[0].url,
    requires: ["explicit"],
    mapUse: "setup",
    mapSource: {
      format: "agencyos.map.v1",
      ...design,
      sheets: [{ ...eventSheets()[0], name: "PRIVATE-source" }],
      images: {},
    },
  });
  d.chapters.push(chapter("尾声"));
  for (const c of d.chapters) c.resources.push("tower");
  d.chapters[0].publicResources = ["tower"];
  return parseDraft(JSON.stringify(d));
}

// Substitute just the browser-only file decoder. Exercise the production setup converter.
async function open(source: MapSource) {
  const scene = emptyScene(source.scenes[0].scene.name, 4, 4);
  return { project: restoreProject({ scene, book: source.book }), sheets: [], images: new Map() };
}

function stubGlobal(t: TestContext, key: string, value: unknown) {
  const old = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { configurable: true, value });
  t.after(() => {
    if (old) Object.defineProperty(globalThis, key, old);
    else Reflect.deleteProperty(globalThis, key);
  });
}

test("STU-06: shared maps convert once, unlinked maps still convert, and old templates remain independent", async () => {
  const d = manuscript();
  d.library.push({ ...structuredClone(d.library[0]), id: "unused", name: "未挂接" });
  d.library.push({ id: "old", kind: "地图", name: "旧模板", detail: "", setup: jailSetup() });
  const before = structuredClone(d);
  const calls: MapSource[] = [];
  const pending = projectReleaseMaps(d, signal, async (source) => {
    calls.push(source);
    return open(source);
  });
  d.chapters[0].title = "新章节";
  d.library[1].mapSource!.scenes[0].scene.name = "新地图";
  d.library[2].setup!.slots.pop();
  const copy = await pending;
  assert.equal(calls.length, 2);
  assert.deepEqual(copy.chapters, before.chapters);
  assert.deepEqual(copy.library[2], before.library[2]);
  assert.deepEqual(d.library[0], before.library[0]);
  assert.equal(copy.library[1].setup?.scenes[0].name, "钟楼");
  assert.equal(copy.library[0].setup?.events[0].title, "敲钟");
  assert.deepEqual(releaseIssues(copy, target.capabilities), []);
  assert.match(
    prepareRelease(copy, { ...target, tacticalMap: false }).issues.join(),
    /未启用战术地图/,
  );
  assert.doesNotMatch(JSON.stringify(copy), /mapSource|mapUse|PRIVATE-|positions|agencyos\.map/);
});

test("STU-06: interactive maps block setup with chapter context; reference releases only text and explicit requirements", async () => {
  const d = manuscript();
  const map = d.library[0];
  const event = map.mapSource!.book!.events[0] as Script;
  event.binding = { kind: "interact", point: { x: 1, y: 1 }, range: 1 };
  await assert.rejects(
    projectReleaseMaps(d, signal, open),
    /港口.*第一幕.*尾声.*敲钟.*交互触发.*创作参考/,
  );
  for (const c of d.chapters) c.resources = [];
  await assert.rejects(projectReleaseMaps(d, signal, open), /港口.*未关联章节.*交互触发/);
  d.chapters[0].resources = [map.id];
  map.mapUse = "reference";
  const copy = await projectReleaseMaps(d, signal, async () => assert.fail("unexpected decoding"));
  const { id, kind, name, detail, requires } = map;
  assert.deepEqual(copy.library, [{ id, kind, name, detail, requires }]);
  assert.deepEqual(releaseContent(copy).library, copy.library);
  assert.deepEqual(releaseIssues(copy, ["explicit"]), []);
  assert.match(releaseIssues(copy, []).join(), /explicit/);
  assert.deepEqual(playerChapters(d.chapters, d.library)[0].resources, [
    { id, kind, name, detail },
  ]);
  assert.equal(playerChapters(d.chapters, d.library)[1].resources, undefined);
});

test("STU-06: neither local checks nor network actions can bypass projection or trust a stale template", async (t) => {
  stubGlobal(t, "sessionStorage", { getItem: () => "test" });
  const fetch = t.mock.method(globalThis, "fetch", async () => assert.fail("unexpected upload"));
  const d = manuscript();
  assert.match(releaseIssues(d).join(), /尚未生成随稿实桌模板/);
  assert.throws(() => releaseContent(d), /尚未生成随稿实桌模板/);
  const plan = prepareRelease(d, target);
  await assert.rejects(plan.check(signal), /不能单独检查/);
  await assert.rejects(plan.confirm(signal), /修正/);
  assert.equal(fetch.mock.callCount(), 0);
  for (const patch of [{ mapUse: undefined }, { mapSource: undefined }, { setup: jailSetup() }]) {
    const invalid = structuredClone(d);
    Object.assign(invalid.library[0], patch);
    assert.throws(() => releaseContent(invalid), /地图源稿/);
    await assert.rejects(projectReleaseMaps(invalid, signal, open), /地图源稿/);
  }
});

test("STU-06: closing or changing drafts discards late results before processing another map", async () => {
  const d = manuscript();
  d.library.push({ ...d.library[0], id: "other" });
  const controller = new AbortController();
  let calls = 0;
  const pending = projectReleaseMaps(d, controller.signal, async (source) => {
    calls++;
    return open(source);
  });
  controller.abort();
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(calls, 1);
  assert.ok(d.library.every((r) => r.mapSource && !r.setup));
});

test("STU-06: explicit check, upload and retry reuse one event-only slice without source images or author metadata", async (t) => {
  const d = manuscript();
  d.chapters[0].id = "legacy";
  const event = d.library[0].mapSource!.book!.events[0] as Script;
  event.steps = [
    {
      id: "place",
      kind: "tactical_action",
      action: { op: "cell", kind: "prop", scene: "first", x: 1, y: 1, tile: blood },
    },
  ];
  const png =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
  const drawImage = t.mock.fn();
  stubGlobal(t, "document", {
    createElement: () => ({ getContext: () => ({ drawImage }), toDataURL: () => png }),
  });
  stubGlobal(
    t,
    "Image",
    class {
      async decode() {}
    },
  );
  stubGlobal(t, "sessionStorage", { getItem: () => "test" });
  const saved = { id: crypto.randomUUID(), revision: 1, module: target.id };
  const requests: string[] = [];
  t.mock.method(globalThis, "fetch", async (path: string, init: RequestInit) => {
    requests.push(String(init.body));
    if (path.endsWith("/check")) return Response.json({ module: target.id, valid: true });
    if (requests.length === 2) throw Error("network");
    if (path.endsWith("/releases"))
      return Response.json({ ...saved, id: crypto.randomUUID(), draftId: saved.id });
    return Response.json(saved);
  });
  const copy = await projectReleaseMaps(d, signal, async (source) => {
    const [sheet] = eventSheets();
    return { ...(await open(source)), sheets: [sheet, sheet] };
  });
  const plan = prepareRelease(copy, target);
  assert.deepEqual(plan.issues, []);
  assert.equal(requests.length, 0);
  await plan.check(signal);
  await assert.rejects(plan.confirm(signal), /无法连接/);
  await plan.confirm(signal);
  assert.equal(drawImage.mock.callCount(), 1);
  assert.equal(requests.length, 4);
  assert.equal(requests[0], requests[1]);
  assert.equal(requests[1], requests[2]);
  assert.deepEqual(JSON.parse(requests[3]), { revision: 1 });
  assert.deepEqual(JSON.parse(requests[0]).library[0].setup.scenes[0].pictures, { [blood]: png });
  assert.doesNotMatch(requests.join(), /mapSource|mapUse|PRIVATE-|positions|"home"|agencyos\.map/);
  assert.ok(!requests.join().includes(eventSheets()[0].url));
});
