import assert from "node:assert/strict";
import test from "node:test";
import { draft, parseDraft } from "../../web/src/platform/studio-lab/local.js";
import { jailSetup } from "../../web/src/platform/tactical-map/setup/jail.js";
import {
  eventSample,
  eventSheets,
} from "../../web/src/platform/tactical-map/events/samples/index.js";
import { serializeProject } from "../../web/src/platform/tactical-map/scenes.js";
import { inspectProject, shelfRequests } from "../src/platform/bookshelf.js";

const map = {
  id: "jail",
  kind: "地图",
  name: "地牢",
  detail: "暗门",
  requires: ["plugin.not-installed"],
  setup: jailSetup(),
};
const clue = { id: "key", kind: "线索", name: "钥匙", detail: "铜制" };
const chapter = {
  id: "one",
  title: "牢房醒来",
  resources: [map.id, clue.id],
  publicResources: [clue.id],
  blocks: [{ id: "note", kind: "主持笔记", text: "看守持有第二把钥匙。" }],
};
const project = {
  id: "demo",
  title: "来信",
  outline: "",
  appendix: "",
  library: [map, clue],
  chapters: [chapter],
};

test("完整备份接收含私密演出和未安装依赖的地图，只提取书架摘要，不改写原文", () => {
  const payload = JSON.stringify(project, null, 2);
  assert.deepEqual(inspectProject(payload), { title: "来信", chapters: 1 });
  assert.equal(shelfRequests["POST /bookshelf"].parse({ payload }).payload, payload);
});

test("书架可重开工作室演示稿及无扩展字段、含空图片的旧稿，副本只重置工程号", () => {
  const old = draft();
  old.library.push({ ...clue, kind: "线索", image: "" });
  old.chapters[0].resources.push(clue.id);
  old.chapters[0].blocks[0].text = "钟响了。";
  for (const source of [draft(true), old]) {
    const payload = JSON.stringify(source);
    assert.deepEqual(inspectProject(payload), {
      title: source.title,
      chapters: source.chapters.length,
    });
    const copy = parseDraft(payload);
    assert.notEqual(copy.id, source.id);
    assert.deepEqual({ ...copy, id: source.id }, JSON.parse(payload));
  }
});

function reject(value: unknown) {
  assert.throws(() => inspectProject(JSON.stringify(value)), {
    status: 400,
    code: "SHELF_PROJECT",
  });
}

test("章节内引用唯一且公开项必须已关联，同一资源可以跨章节复用", () => {
  const next = { ...chapter, id: "two", resources: [clue.id] };
  assert.equal(
    inspectProject(JSON.stringify({ ...project, chapters: [chapter, next] })).chapters,
    2,
  );
  for (const change of [
    { resources: [clue.id, clue.id] },
    { publicResources: [clue.id, clue.id] },
    { publicResources: [map.id] },
    { publicResources: ["missing"] },
  ])
    reject({ ...project, chapters: [chapter, { ...next, ...change }] });
});

test("仅地图可附带工程，依赖须为有界、无重复、无首尾空白的名称", () => {
  for (const change of [
    { kind: "人物" },
    { kind: "线索" },
    { requires: ["plugin", "plugin"] },
    { requires: [" plugin"] },
    { requires: ["plugin\nother"] },
    { requires: [""] },
    { requires: ["x".repeat(257)] },
    { requires: Array.from({ length: 65 }, (_, index) => `plugin-${index}`) },
    { requires: [{ id: "plugin", token: "not-a-field" }] },
  ])
    reject({ ...project, library: [{ ...map, ...change }, clue] });
});

test("完整工程仍拒绝凭据字段、外链、桌内身份及任意模块动作载荷", () => {
  const { scenes, events, slots } = map.setup;
  const withStep = (step: unknown) => ({ events: [{ ...events[0], steps: [step] }] });
  for (const change of [
    { token: "not-a-field" },
    { slots: [{ ...slots[0], cardId: "live-card" }] },
    { scenes: [{ ...scenes[0], privateItems: [] }] },
    { scenes: [{ ...scenes[0], pictures: { "1": "https://example.invalid/image.png" } }] },
    withStep({ id: "execute", kind: "action", action: "custom", payload: {} }),
    withStep({
      id: "bind",
      kind: "tactical_action",
      action: { op: "manage", id: "hero", controller: "live-user" },
    }),
  ])
    reject({ ...project, library: [{ ...map, setup: { ...map.setup, ...change } }, clue] });
  reject({ ...project, library: [map, { ...clue, image: "https://example.invalid/key.png" }] });
  reject({ ...project, library: [map, { ...clue, token: "not-a-field" }] });
  reject({ ...project, publication: { shared: true } });
});

test("STU-04：书架和工作室共用版本、作者字段与多规则校验，书架不改写原文", () => {
  const primary = { module: "homebrew-x", edition: "甲", primary: true };
  const tagged = {
    ...project,
    formatVersion: 2,
    info: { author: "甲" },
    rules: [primary, { module: primary.module, edition: "乙" }],
  };
  const payload = JSON.stringify(tagged, null, 2);
  assert.deepEqual(inspectProject(payload), { title: project.title, chapters: 1 });
  assert.equal(shelfRequests["POST /bookshelf"].parse({ payload }).payload, payload);
  assert.deepEqual(parseDraft(payload).rules, tagged.rules);
  for (const patch of [
    { formatVersion: undefined },
    { formatVersion: 5 },
    { formatVersion: "2" },
    { rules: undefined },
    { info: null },
    { info: { author: 1 } },
    { info: { author: "x".repeat(101) } },
    { info: { token: "not-a-field" } },
    { rules: [null] },
    { rules: [{ module: "coc7" }] },
    { rules: [primary, { module: "coc7", primary: true }] },
    { rules: [primary, { ...primary, primary: false }] },
    { rules: [{ ...primary, module: "invalid--id" }] },
    { rules: [{ ...primary, edition: " " }] },
    { rules: [{ ...primary, primary: "yes" }] },
    { rules: [{ ...primary, action: "run" }] },
    { rules: Array.from({ length: 33 }, (_, i) => ({ module: `test-${i}`, primary: i === 0 })) },
  ]) {
    const malformed = { ...tagged, ...patch };
    reject(malformed);
    assert.throws(() => parseDraft(JSON.stringify(malformed)), /工程内容无效/);
  }
});

test("STU-08 T2：书架原样保存纯名称标记、未标记的扩展和旧版工程", () => {
  const rule = { name: "雾港调查" };
  const manuscript = draft();
  manuscript.chapters[0].blocks[0].text = "一扇铁门挡住了去路。";
  manuscript.rules = [{ ...rule, primary: true }];
  for (const formatVersion of [2, 3, 4] as const) {
    manuscript.formatVersion = formatVersion;
    if (formatVersion === 4) {
      manuscript.chapters[0].blocks[0].adaptations = [
        { ...rule, version: 1, check: "锁匠" },
        { name: "外部扩展", version: 99, fields: [{ key: "custom", value: false }] },
      ];
    }
    const payload = JSON.stringify(manuscript);
    const saved = shelfRequests["POST /bookshelf"].parse({ payload });
    assert.equal(saved.payload, payload);
    assert.deepEqual(inspectProject(payload), { title: manuscript.title, chapters: 1 });
    const reopened = parseDraft(saved.payload);
    assert.deepEqual(reopened, { ...manuscript, id: reopened.id });
  }
});

test("书架上传不能顺便分享，分享另需确认完稿和授权", () => {
  const upload = shelfRequests["POST /bookshelf"];
  const share = shelfRequests["PUT /bookshelf/{id}/sharing"];
  const publication = { shared: true, author: "作者", summary: "来信", license: "CC0" };
  assert.equal(upload.safeParse({ payload: JSON.stringify(project), shared: true }).success, false);
  assert.equal(share.safeParse({ ...publication, completed: true }).success, false);
  assert.equal(share.safeParse({ ...publication, consent: true }).success, false);
  assert.ok(share.safeParse({ ...publication, completed: true, consent: true }).success);
  assert.ok(share.safeParse({ shared: false }).success);
});

test("STU-06：书架保持源稿、旧模板、交互事件和图集，拒绝本机专用动作与未知字段", () => {
  const source = {
    format: "agencyos.map.v1",
    ...serializeProject(eventSample()),
    sheets: eventSheets(),
    images: {},
  };
  const item = {
    id: "editable",
    name: "编辑稿",
    detail: "",
    kind: "地图",
    mapUse: "reference",
    mapSource: source,
  };
  const book = {
    ...project,
    formatVersion: 3,
    info: {},
    rules: [],
    library: [...project.library, item],
  };
  const payload = JSON.stringify(book, null, 2);
  assert.deepEqual(inspectProject(payload), { title: project.title, chapters: 1 });
  assert.deepEqual(parseDraft(payload).library.at(-1), JSON.parse(payload).library.at(-1));
  assert.equal(shelfRequests["POST /bookshelf"].parse({ payload }).payload, payload);
  reject({ ...book, formatVersion: 2 });
  for (const patch of [
    { mapUse: undefined },
    { mapSource: undefined },
    { setup: map.setup },
    { kind: "线索" },
    { mapSource: { ...source, token: "not-a-field" } },
    {
      mapSource: { ...source, sheets: [{ ...source.sheets[0], url: "https://example.invalid/1" }] },
    },
  ])
    reject({ ...book, library: [...project.library, { ...item, ...patch }] });
  for (const step of [
    { id: "exec", kind: "action", action: "custom", payload: { example: "local" } },
    {
      id: "bind",
      kind: "tactical_action",
      action: { op: "manage", id: "hero", controller: "fixed" },
    },
  ]) {
    const bookData = source.book!;
    const mapSource = {
      ...source,
      book: { ...bookData, events: [{ ...bookData.events[0], steps: [step] }] },
    };
    const local = { ...book, library: [...project.library, { ...item, mapSource }] };
    assert.doesNotThrow(() => parseDraft(JSON.stringify(local)));
    reject(local);
  }
});
