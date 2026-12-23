import assert from "node:assert/strict";
import test from "node:test";
import {
  block,
  chapter,
  copyDraft,
  draft,
  parseDraft,
  playerChapters,
  type Draft,
} from "../src/platform/studio-lab/local";
import {
  releaseContent,
  releaseIssues,
  setResourceLink,
  setResourcePublic,
} from "../src/platform/studio-lab/resources";

const restore = (source: Draft) => parseDraft(JSON.stringify(source));

test("STU-02: legacy archives stay private; linking and disclosure are independent per chapter", () => {
  const source = draft();
  source.library.push({ id: "npc", kind: "人物", name: "守夜人", detail: "通宵值班" });
  source.chapters.push(chapter("第二幕"));
  source.chapters[0].resources.push("npc");
  const old = restore(source);
  const [first, second] = old.chapters;
  assert.deepEqual(old.chapters, source.chapters);
  assert.equal(playerChapters(old.chapters, old.library)[0].resources, undefined);
  assert.equal(setResourcePublic(second, "npc", true), second);
  const linked = setResourceLink(second, "npc", true);
  assert.equal(setResourceLink(linked, "npc", true), linked);
  const open = setResourcePublic(linked, "npc", true);
  assert.deepEqual(second.resources, []);
  assert.deepEqual(open.resources, ["npc"]);
  assert.deepEqual(open.publicResources, ["npc"]);
  old.library[0].name = "老莫";
  const view = playerChapters([first, open], old.library);
  assert.equal(view[0].resources, undefined);
  assert.deepEqual(view[1].resources, old.library);
  const removed = setResourceLink(open, "npc", false);
  const added = setResourceLink(removed, "npc", true);
  assert.deepEqual(removed.resources, []);
  assert.equal(playerChapters([added], old.library)[0].resources, undefined);
  assert.deepEqual(open.publicResources, ["npc"]);
});

test("STU-02: new examples, backups and copies own independent setups and visibility", () => {
  const source = draft(true);
  const map = source.library[0];
  map.image = "data:image/png;base64,YWJj";
  map.requires = ["expedition.optional-engine-v1"];
  const restored = restore(source);
  assert.notEqual(restored.id, source.id);
  assert.equal(JSON.stringify(restored.library), JSON.stringify(source.library));
  assert.deepEqual(restored.chapters, source.chapters);
  assert.deepEqual(
    restored.library[0].setup?.slots.map((s) => s.id),
    ["hero", "ally"],
  );
  assert.deepEqual(restored.chapters[2].publicResources, ["key"]);
  assert.deepEqual(
    restored.chapters.filter((c) => c.resources.includes("guard")).map((c) => c.title),
    ["牢房醒来", "灯塔来信"],
  );
  const copy = copyDraft(restored, "仅副本");
  for (const d of [copy, source]) {
    d.library[0].setup!.slots[0].id = "changed";
    d.chapters[2].publicResources!.pop();
    d.chapters[0].resources.pop();
  }
  for (const d of [restored, draft(true)]) {
    assert.equal(d.library[0].setup?.slots[0].id, "hero");
    assert.deepEqual(d.chapters[2].publicResources, ["key"]);
    assert.deepEqual(d.chapters[0].resources, ["cell", "guard", "key"]);
  }
});

test("STU-02: preview discloses only linked, opted-in text, in chapter order", () => {
  const d = draft(true);
  const [map, npc] = d.library;
  const c = d.chapters[0];
  c.publicResources = [npc.id, map.id, "inn"];
  Object.assign(map, { image: "private", requires: ["private"], private: "private" });
  const view = playerChapters([c], d.library)[0];
  assert.deepEqual(
    view.resources,
    [map, npc].map(({ id, kind, name, detail }) => ({ id, kind, name, detail })),
  );
  assert.doesNotMatch(
    JSON.stringify(view),
    /private|secretNotes|看守老莫在撒谎|旧旅馆 · 一楼|生锈的铜钥匙/,
  );
  assert.equal(playerChapters([c])[0].resources, undefined);
});

test("STU-02: archive refuses dangling references, untrusted fields and malformed setup data", () => {
  const edits: Array<(d: Draft) => void> = [
    (d) => d.chapters[0].resources.push("missing"),
    (d) => d.chapters[0].resources.push("guard"),
    (d) => (d.chapters[0].publicResources = ["inn"]),
    (d) => (d.chapters[0].publicResources = ["guard", "guard"]),
    (d) => (d.library[0].requires = ["ext", "ext"]),
    (d) => (d.library[0].requires = [" ext"]),
    (d) => (d.library[0].requires = ["one\r\ntwo"]),
    (d) => (d.library[0].requires = Array.from({ length: 65 }, (_, i) => String(i))),
    (d) => (d.library[1].setup = d.library[0].setup),
    (d) => Object.assign(d.library[0].setup!, { scenes: "missing" }),
    (d) => Object.assign(d.library[0].setup!.slots[0], { cardId: "private" }),
    (d) => Object.assign(d.library[0], { owner: "private" }),
    (d) => Object.assign(d, { credentials: "private" }),
  ];
  for (const edit of edits) {
    const d = draft(true);
    edit(d);
    assert.throws(() => restore(d), /工程内容无效/);
  }
});

test("STU-02: preflight identifies affected chapters, assets, missing extensions and map references", () => {
  const d = draft(true);
  assert.deepEqual(releaseIssues(d), []);
  d.library.push({ id: "unused", kind: "线索", name: "时钟", detail: "", requires: ["time.v1"] });
  const missing = releaseIssues(restore(d), []);
  assert.match(missing.join("\n"), /地下牢房.*tables\.tactical-setup-v1/);
  assert.match(missing.join("\n"), /时钟.*time\.v1/);
  assert.deepEqual(releaseIssues(d, ["time.v1", "tables.tactical-setup-v1"]), []);
  d.library[0].setup!.slots[0].scene = "lost";
  d.chapters[0].resources.push("trap");
  d.chapters[1].publicResources = ["guard"];
  d.chapters[1].blocks.push(block("分支选择"));
  const report = releaseIssues(d).join("\n");
  assert.match(report, /地图.*地下牢房/);
  assert.match(report, /牢房醒来.*trap/);
  assert.match(report, /案发现场.*guard/);
  assert.match(report, /案发现场.*分支/);
  assert.throws(() => releaseContent(d));
});

test("STU-02: release keeps private content, remaps legacy branch IDs and excludes local metadata", () => {
  const d = draft(true);
  d.chapters[1].id = "legacy";
  d.chapters[0].blocks.at(-1)!.target = "legacy";
  d.library[0].image = "data:image/png;base64,YWJj";
  d.library[0].requires = ["tables.tactical-events-v1"];
  Object.assign(d.chapters[0].blocks[0], { target: "legacy", metadata: "local" });
  Object.assign(d.library[0], { metadata: "local" });
  const result = releaseContent(d);
  const [first, next, last] = result.chapters;
  assert.equal(first.id, d.chapters[0].id);
  assert.match(next.id, /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/);
  assert.equal(first.blocks.at(-1)?.target, next.id);
  assert.equal(first.blocks[0].target, undefined);
  assert.equal(first.blocks[1].text, d.chapters[0].blocks[1].text);
  assert.deepEqual(last.publicResources, ["key"]);
  assert.deepEqual(result.library[0].setup, d.library[0].setup);
  assert.deepEqual(result.library[0].requires, d.library[0].requires);
  assert.deepEqual(Object.keys(result).sort(), [
    "appendix",
    "chapters",
    "library",
    "outline",
    "title",
  ]);
  assert.doesNotMatch(JSON.stringify(result), /metadata|data:image\/png;base64,YWJj/);
  result.library[0].setup!.slots.pop();
  result.chapters[0].resources.pop();
  assert.equal(d.library[0].setup!.slots.length, 2);
  assert.equal(d.chapters[0].resources.length, 3);
  assert.equal(d.chapters[1].id, "legacy");
  assert.equal(d.chapters[0].blocks.at(-1)!.target, "legacy");
});

test("STU-02: count UTF-8 wire bytes but not local resource illustrations", () => {
  const d = draft();
  const image = "data:image/png;base64," + "A".repeat(8 * 1024 * 1024);
  d.library.push({ id: "map", kind: "地图", name: "旅馆", detail: "", image });
  assert.deepEqual(releaseIssues(d), []);
  d.chapters[0].blocks[0].text = "雨".repeat(3 * 1024 * 1024);
  assert.match(releaseIssues(d).join("\n"), /8 MiB/);
});
