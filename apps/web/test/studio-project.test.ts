import assert from "node:assert/strict";
import test from "node:test";
import { readProject } from "../../../packages/studio-core/project.js";
import { assertMapSource } from "../../../packages/studio-core/mapSource.js";
import { bundledTileCounts } from "../src/platform/tactical-map/bundledSheets";
import { eventSample, eventSheets } from "../src/platform/tactical-map/events/samples";
import { serializeProject } from "../src/platform/tactical-map/scenes";
import {
  draft,
  parseDraft,
  copyDraft,
  ruleTargetHint,
  importStudioFile,
  playerChapters,
} from "../src/platform/studio-lab/local";
import { releaseContent, releaseIssues } from "../src/platform/studio-lab/resources";

test("STU-04: migrate an unversioned project without inventing rules, assets or disclosures", () => {
  const { id, title, outline, appendix, chapters, library } = draft(true);
  const legacy = { id, title, outline, appendix, chapters, library };
  const raw = JSON.stringify(legacy);
  const upgraded = parseDraft(raw);
  assert.deepEqual(upgraded, {
    ...JSON.parse(raw),
    id: upgraded.id,
    formatVersion: 2,
    info: {},
    rules: [],
  });
  assert.notEqual(upgraded.id, id);
  assert.deepEqual(importStudioFile("开场.md", "正文").rules, []);
  assert.throws(() => readProject(legacy, id, (_v): _v is never => false), /沙盘工程/);
  assert.equal(JSON.stringify(legacy), raw);
});

test("STU-04: local copies and exchange keep uninstalled modules and multiple editions out of player and release views", () => {
  const original = draft(true);
  const before = releaseContent(original);
  original.info = {
    author: "作者甲",
    language: "zh-CN",
    version: "r900",
    description: "主持专用\n记录",
  };
  original.rules = [
    { module: "future-game", edition: "2024", primary: true },
    { module: "future-game", edition: "2014" },
    { module: "coc7", name: "调查" },
  ];
  const restored = parseDraft(JSON.stringify(original));
  assert.deepEqual(restored, { ...JSON.parse(JSON.stringify(original)), id: restored.id });
  const copy = copyDraft(restored, "另一版");
  copy.info.version = "r901";
  copy.rules[0].edition = "2025";
  assert.equal(restored.info.version, "r900");
  assert.equal(restored.rules[0].edition, "2024");
  assert.doesNotMatch(
    JSON.stringify(playerChapters(restored.chapters, restored.library)),
    /作者甲|主持专用|future-game/,
  );
  assert.deepEqual(releaseContent(original), before);
  assert.deepEqual(releaseIssues(original), []);
  assert.equal(ruleTargetHint([], "any"), undefined);
  assert.equal(ruleTargetHint(original.rules, "coc7"), undefined);
  assert.match(ruleTargetHint(original.rules, "future-game")!, /未校验/);
  assert.match(ruleTargetHint(original.rules, "dice-chat")!, /仍可发布/);
});

function fullMap() {
  const project = eventSample();
  const [first, second] = project.rooms;
  project.book!.events[0].positions = { "@root": { x: -25, y: 15 } };
  first.free = true;
  first.locked = { objects: true };
  const id = crypto.randomUUID();
  const sheets = eventSheets();
  const bg = { id, width: 64, height: 32, pitch: 16.75, pitchY: 18.5, zoom: 1, offsetX: -4.25 };
  first.history.scene.background = bg;
  second.history.scene.background = { ...bg, offsetY: 2.5 };
  first.history.scene.props[0] = 500_004_097;
  sheets.push({ removed: true, name: "已移除", url: "", rows: 0, columns: 0, size: 16 });
  return {
    format: "agencyos.map.v1" as const,
    ...serializeProject(project),
    sheets,
    images: { [id]: sheets[0].url },
  };
}

test("STU-06: one portable source keeps the editor design, interactive events and original image bytes", () => {
  const book = draft(true);
  const mapSource = fullMap();
  const r = {
    kind: "地图" as const,
    id: "source",
    name: "长廊",
    detail: "公开文字",
    mapUse: "reference" as const,
    mapSource,
  };
  book.library.push(r);
  for (const c of book.chapters) {
    c.resources.push(r.id);
    c.publicResources = [...(c.publicResources ?? []), r.id];
  }
  assert.throws(() => parseDraft(JSON.stringify(book)), /格式 3/);
  book.formatVersion = 3;
  const raw = JSON.stringify(book);
  const restored = parseDraft(raw);
  assert.notEqual(restored.id, book.id);
  assert.deepEqual({ ...restored, id: book.id }, JSON.parse(raw));
  assert.deepEqual(restored.library.at(-1)?.mapSource, JSON.parse(JSON.stringify(mapSource)));
  assert.doesNotMatch(
    JSON.stringify(playerChapters(book.chapters, book.library)),
    /mapSource|mapUse|守夜人|data:image|positions/,
  );
  const copy = copyDraft(restored, "副本");
  copy.library.at(-1)!.mapSource!.scenes[0].scene.name = "另一条长廊";
  assert.notEqual(restored.library.at(-1)?.mapSource?.scenes[0].scene.name, "另一条长廊");
  assert.equal(parseDraft(JSON.stringify({ ...draft(), formatVersion: 3 })).formatVersion, 3);
});

test("STU-06: source + purpose are exclusive to maps and cannot shadow a template", () => {
  const mapSource = fullMap();
  const r = { id: "map", kind: "地图", name: "旧海关", detail: "", mapUse: "setup", mapSource };
  for (const patch of [
    { mapUse: "other" },
    { kind: "人物" },
    { mapUse: undefined },
    { mapSource: undefined },
    { setup: draft(true).library[0].setup },
    { mapSource: null },
    { mapSource: { ...mapSource, account: {} } },
  ])
    assert.throws(
      () =>
        parseDraft(JSON.stringify({ ...draft(), formatVersion: 3, library: [{ ...r, ...patch }] })),
      /工程内容无效/,
    );
});

test("STU-06: reject invalid embedded images, layer references, live fields and lost event homes", () => {
  const source = fullMap();
  const [room] = source.scenes;
  const key = room.scene.background!.id;
  const scene = (patch: object) => ({
    ...source,
    scenes: [{ ...room, scene: { ...room.scene, ...patch } }, ...source.scenes.slice(1)],
  });
  for (const value of [
    { ...source, images: {} },
    { ...source, images: { [key]: "https://example.invalid/file.png" } },
    { ...source, images: { ...source.images, extra: "data" } },
    { ...source, sheets: [] },
    { ...source, active: "gone" },
    { ...source, format: "agencyos.map.v2" },
    { ...source, book: { ...source.book, events: [{ ...source.book!.events[0], home: "gone" }] } },
    scene({ width: 0 }),
    scene({ ground: [1] }),
    scene({ fog: [] }),
    scene({ marks: [] }),
    scene({ background: { ...room.scene.background, width: 60 } }),
    scene({ pawns: [{ ...room.scene.pawns[0], owner: "table-user" }] }),
    scene({
      portals: [{ x: 1, y: 1, kind: "door", target: room.id, name: "门", to: { x: 300, y: 0 } }],
    }),
  ])
    assert.throws(() => assertMapSource(value));
});

test("STU-06: v1 built-in tile bounds stay aligned with the editor", () => {
  const source = fullMap();
  const cells = source.scenes[0].scene.objects;
  for (const [slot, count] of bundledTileCounts) {
    cells[0] = slot * 4096 + count;
    assertMapSource(source);
    cells[0]++;
    assert.throws(() => assertMapSource(source), /图块/);
  }
});
