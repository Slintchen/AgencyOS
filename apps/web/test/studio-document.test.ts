import assert from "node:assert/strict";
import test from "node:test";
import { readProject, type Project } from "../../../packages/studio-core/project.js";
import {
  projectDocument,
  type DocumentOptions,
} from "../../../packages/studio-core/projectDocument.js";

function manuscript(): Project<unknown> {
  return {
    id: "id:book",
    formatVersion: 3,
    title: "密室的真相",
    info: { author: "作者甲", version: "r7", language: "zh-CN", description: "私有简介" },
    rules: [{ module: "uninstalled", name: "侦探", edition: "2014", primary: true }],
    outline: "时间线",
    appendix: "主持备忘",
    chapters: [
      {
        id: "id:hidden",
        title: "暗门",
        blocks: [{ id: "id:hidden-text", kind: "公开描述", text: "后续的情节" }],
        resources: [],
      },
      {
        id: "id:start",
        title: "大厅",
        blocks: [
          { id: "id:show", kind: "公开描述", text: "薄雾\r\n微光\r\n\r\n  脚印" },
          { id: "id:note", kind: "主持笔记", text: "谜底" },
          { id: "id:line", kind: "人物对白", text: "「还有谁？」" },
          { id: "id:cue", kind: "演出提示", text: "熄灯" },
          { id: "id:fork", kind: "分支选择", text: "敲门", target: "id:hidden" },
        ],
        resources: ["id:map", "id:private"],
        publicResources: ["id:map"],
      },
      {
        id: "id:end",
        title: "后院",
        blocks: [{ id: "id:last", kind: "主持笔记", text: "第二条暗道" }],
        resources: ["id:map"],
      },
    ],
    library: [
      { id: "id:map", kind: "地图", name: "街道", detail: "房屋交错。" },
      { id: "id:private", kind: "人物", name: "黑衣人", detail: "藏在附近。" },
      { id: "id:unused", kind: "线索", name: "门环", detail: "环上有锈。" },
    ],
  };
}

const player = { audience: "player", chapterIds: ["id:start"] } satisfies DocumentOptions;
const host = { audience: "host", chapterIds: ["id:start"] } satisfies DocumentOptions;

test("STU-07: the entire handout is public, detached text; selection follows source order", () => {
  const project = readProject(manuscript(), "id:local", (_v): _v is never => false);
  const before = structuredClone(project);
  const options = { ...player, chapterIds: ["id:end", "id:start"] };
  const doc = projectDocument(project, options);
  assert.deepEqual(doc, {
    audience: "player",
    title: "玩家讲义",
    fileStem: "玩家讲义",
    blocks: [
      { level: 2, title: "大厅", paragraphs: [] },
      { level: 3, title: "公开描述", paragraphs: ["薄雾\n微光", "  脚印"] },
      { level: 3, title: "人物对白", paragraphs: ["「还有谁？」"] },
      { level: 3, title: "分支选择", paragraphs: ["敲门"] },
      { level: 3, title: "资料 · 街道", paragraphs: ["房屋交错。"] },
      { level: 2, title: "后院", paragraphs: ["本章暂无公开内容。"] },
    ],
  });
  assert.deepEqual(project, before);
  project.chapters.shift();
  project.library.reverse();
  project.chapters[0].blocks[4].target = "id:end";
  assert.deepEqual(projectDocument(project, options), doc);
  project.library[2].detail = "内容变更";
  assert.equal(doc.blocks[4].paragraphs[0], "房屋交错。");
});

test("STU-07: never read media, hidden text, destinations or resources granted elsewhere", () => {
  const project = manuscript();
  function forbid(object: object, ...keys: string[]) {
    for (const key of keys) {
      Object.defineProperty(object, key, {
        enumerable: true,
        get() {
          assert.fail(`read forbidden field: ${key}`);
        },
      });
    }
  }
  for (const item of project.library)
    forbid(item, "image", "setup", "requires", "mapSource", "mapUse");
  projectDocument(project, host);
  forbid(project, "id", "title", "info", "rules", "outline", "appendix");
  forbid(project.chapters[0], "title", "blocks", "resources", "publicResources");
  const { blocks } = project.chapters[1];
  forbid(blocks[1], "text");
  forbid(blocks[3], "text");
  forbid(blocks[4], "id", "target");
  forbid(project.library[1], "name", "detail");
  forbid(project.library[0], "kind");
  assert.equal(projectDocument(project, player).blocks.length, 5);
  forbid(project.library[0], "name", "detail");
  const end = projectDocument(project, { ...player, chapterIds: ["id:end"] });
  assert.equal(end.blocks.length, 1);
});

test("STU-07: host sees secrets, labels and targets, not hidden IDs or unselected prose", () => {
  const project = manuscript();
  const doc = projectDocument(project, host);
  assert.match(doc.title, /主持稿.*密室的真相/);
  assert.match(doc.warning ?? "", /秘密.*玩家/);
  assert.deepEqual(
    doc.blocks.filter((b) => b.level === 2).map((b) => b.title),
    ["作品概览", "第 2 章 · 大厅", "仅主持 · 附录与资源索引"],
  );
  const content = JSON.stringify(doc);
  for (const text of [
    "作者甲",
    "r7",
    "zh-CN",
    "私有简介",
    "主规则",
    "侦探",
    "2014",
    "uninstalled",
    "时间线",
    "主持备忘",
    "仅主持 · 主持笔记",
    "谜底",
    "仅主持 · 演出提示",
    "熄灯",
    "公开 · 分支选择",
    "敲门",
    "仅主持 · 分支去向",
    "第 1 章 · 暗门",
    "本章公开",
    "本章未授权",
    "黑衣人",
    "藏在附近。",
  ])
    assert.ok(content.includes(text), text);
  assert.doesNotMatch(content, /id:|后续的情节|后院|第二条暗道|门环/);
  const full = projectDocument(project, { ...host, chapterIds: project.chapters.map((c) => c.id) });
  const all = JSON.stringify(full);
  assert.match(all, /未关联 · 未授权.*门环/);
  assert.equal(all.split("房屋交错。").length, 2);
});

test("STU-07: group short front and back matter, omit empty sections", () => {
  const project = manuscript();
  const options = { ...host, chapterIds: ["id:hidden"] };
  const first = projectDocument(project, options);
  assert.deepEqual(
    first.blocks.slice(0, 4).map((b) => [b.level, b.title]),
    [
      [2, "作品概览"],
      [3, "剧本信息"],
      [3, "简介"],
      [3, "大纲"],
    ],
  );
  assert.deepEqual(first.blocks.at(-1), { level: 2, title: "附录", paragraphs: ["主持备忘"] });
  project.info = {};
  project.rules = [];
  project.outline = "";
  project.appendix = "";
  const short = projectDocument(project, options);
  assert.deepEqual(
    short.blocks.map((b) => b.level),
    [2, 3],
  );
  const withCatalog = projectDocument(project, host);
  assert.deepEqual(
    withCatalog.blocks.filter((b) => b.level === 2).map((b) => b.title),
    ["第 2 章 · 大厅", "仅主持 · 资源索引"],
  );
});

test("STU-07: missing, duplicate, malformed or ambiguous inputs fail closed", () => {
  function rejectOptions(options: unknown) {
    assert.throws(() => projectDocument(manuscript(), options as DocumentOptions), /无法生成文稿/);
  }
  for (const bad of [
    undefined,
    null,
    {},
    { chapterIds: ["id:start"] },
    { ...player, audience: "gm" },
    Object.create(host),
    { ...player, locale: "de" },
  ])
    rejectOptions(bad);
  const invalidEdits: Array<(p: Project<unknown>) => void> = [
    (p) => p.chapters.push(p.chapters[1]),
    (p) => p.library.push(p.library[0]),
    (p) => Object.assign(p.chapters[1], { publicResources: "id:map" }),
    (p) => p.chapters[1].publicResources!.push("id:unused"),
    (p) => p.chapters[1].publicResources!.push("id:map"),
    (p) => p.chapters[1].resources.push("missing"),
    (p) => Object.assign(p.chapters[1].blocks[0], { text: { raw: "not plain" } }),
    (p) => Object.assign(p.chapters[1].blocks[0], { kind: "未知类型" }),
  ];
  for (const options of [host, player]) {
    for (const chapterIds of [
      undefined,
      [],
      "id:start",
      [null],
      [" "],
      ["id:start", "id:start"],
      ["id:start", "unknown"],
    ]) {
      rejectOptions({ ...options, chapterIds });
    }
    for (const change of invalidEdits) {
      const project = manuscript();
      change(project);
      assert.throws(() => projectDocument(project, options), /无法生成文稿/);
    }
  }
});

test("STU-07: English labels, multiline Unicode and literal markup survive long chapters", () => {
  const project = manuscript();
  const story = "海🌊𠮷e\u0301".repeat(40000);
  const markup = '![图](https://example.invalid/img) [链接](#1) <b title="x">&</b>';
  project.chapters[1].blocks[0].text = `${story}\r\r${markup}\n\t行\0\ud800`;
  const doc = projectDocument(project, { ...player, locale: "en" });
  assert.equal(doc.title, "Player handout");
  assert.equal(doc.fileStem, doc.title);
  assert.equal(doc.blocks[1].title, "Public description");
  assert.deepEqual(doc.blocks[1].paragraphs, [story, `${markup}\n\t行��`]);
  assert.equal(doc.blocks[4].title, "Resource · 街道");
});

test("STU-07: safe filename and neutral fallbacks for unfinished drafts", () => {
  const project = manuscript();
  project.title = '../CON<>:/\\|?*"\t\u202e' + "🌊".repeat(200);
  project.chapters[1].blocks[4].target = "";
  project.chapters[1].title = " ";
  const doc = projectDocument(project, { ...host, locale: "en" });
  assert.match(doc.warning ?? "", /GM only/);
  assert.match(doc.title, /🌊/u);
  assert.doesNotMatch(doc.fileStem, /[.<>:"/\\|?*\u202e\ud800-\udfff]/u);
  assert.ok(Buffer.byteLength(doc.fileStem + ".docx") <= 255);
  assert.match(JSON.stringify(doc), /Chapter 2 · Untitled chapter.*No destination set/);
  project.chapters[1].blocks = [];
  project.chapters[1].resources = [];
  project.chapters[1].publicResources = [];
  assert.match(JSON.stringify(projectDocument(project, host)), /本章暂无内容/);
});
