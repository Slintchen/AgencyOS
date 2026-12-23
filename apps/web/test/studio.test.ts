import test from "node:test";
import assert from "node:assert/strict";
import {
  chapter,
  copyDraft,
  playerChapters,
  draft,
  visible,
  toSource,
  fromSource,
  importMarkdown,
  importStudioFile,
  parseDraft,
  block,
} from "../src/platform/studio-lab/local";
import { seal, unlock, github } from "../src/platform/sync/providers";

test("studio: large Markdown scripts, private blocks and stable branching survive an exchange", () => {
  const chapters = importMarkdown(
    Array.from({ length: 270 }, (_, i) => `# 幕 ${i + 1}\n\n**${i}**`).join("\n\n"),
  );
  assert.equal(chapters.length, 270);
  chapters.push(chapter());
  const choice = { ...block("分支选择", "向东"), target: chapters[269].id };
  const first = chapters[0];
  first.blocks.push(choice, block("演出提示", "主持秘密"));
  first.blocks[1].text = "笔记";
  const original = toSource(first.blocks);
  const imported = fromSource(original, chapters);
  assert.equal(toSource(imported), original);
  assert.deepEqual(
    visible(imported).map((b) => b.text),
    ["**0**", "向东"],
  );
  const source = { ...draft(), chapters: chapters.reverse() };
  const copy = parseDraft(JSON.stringify(source));
  assert.notEqual(copy.id, source.id);
  assert.equal(copy.chapters.find((c) => c.id === choice.target)?.title, "幕 270");
  choice.target = "missing";
  assert.throws(() => parseDraft(JSON.stringify(source)));
  assert.throws(() => fromSource("无标记正文", chapters));
});
test("studio: mixed-case JSON imports retain private blocks, images and map data", () => {
  const source = draft(true);
  source.chapters[0].blocks[1].text = "主持秘密";
  source.library[0].image = "data:image/png;base64,YWJj";
  const raw = "\uFEFF \r\n" + JSON.stringify(source);
  for (const name of ["Book.agency-studio.JSON", "Backup.JsOn"]) {
    const restored = importStudioFile(name, raw);
    assert.notEqual(restored.id, source.id);
    assert.deepEqual(restored, { ...JSON.parse(raw.trimStart()), id: restored.id });
    const preview = JSON.stringify(playerChapters(restored.chapters, restored.library));
    assert.doesNotMatch(preview, /主持秘密|data:image|铁门后的脚步/);
  }
  assert.throws(() => importStudioFile("Bad.JSON", raw.slice(0, -1)));
});
test("studio: a renamed project or backup must never become public Markdown", () => {
  const project = draft(true);
  for (const content of [
    JSON.stringify(project),
    JSON.stringify({ format: "agencyos.map.v1", scenes: [], book: { secretNotes: "主持秘密" } }),
    JSON.stringify({ version: "v1", contents: JSON.stringify(project) }, null, 2),
    JSON.stringify([project]),
    JSON.stringify(project).slice(0, -1),
  ]) {
    const text = "\uFEFF \r\n\t" + content;
    assert.throws(() => importMarkdown(text), /不能导入为公开正文/);
    for (const name of ["Book.md", "Archive.TXT", "Unknown.bak"])
      assert.throws(() => importStudioFile(name, text));
  }
  const prose = importStudioFile("街角.MD", "\uFEFF# 街角\n公开正文\n# 码头\n第二幕");
  assert.equal(prose.title, "街角");
  assert.deepEqual(
    prose.chapters.map((c) => c.blocks[0].text),
    ["公开正文", "第二幕"],
  );
  const link = "[线索](https://example.invalid/)";
  assert.equal(importStudioFile("链接.Txt", link).chapters[0].blocks[0].text, link);
});
test("studio: local resource archive rejects external image URLs and malformed references", () => {
  const source = draft(true);
  source.library[0].image = "https://example.invalid/remote";
  assert.throws(() => parseDraft(JSON.stringify(source)));
  source.library[0].image = "data:image/png;base64,YWJj";
  assert.equal(parseDraft(JSON.stringify(source)).library[0].image, source.library[0].image);
  source.chapters[0].resources.push("missing");
  assert.throws(() => parseDraft(JSON.stringify(source)));
});
test("GitHub: sealed credentials require the local passphrase and original repository", async () => {
  const pass = "only-a-fixture";
  const vault = await seal("sample/demo", "private-credential", pass);
  assert(!JSON.stringify(vault).includes("private-credential"));
  assert.equal(await unlock(vault, pass), "private-credential");
  await assert.rejects(unlock({ ...vault, repo: "sample/other" }, pass));
  await assert.rejects(unlock(vault, "other"));
  assert.throws(() => github("sample/../other", "fixture"));
});

test("STU-01: editing the copy cannot change original notes, branches or resources", () => {
  const original = draft(true);
  const copy = copyDraft(original, "独立副本");
  assert.notEqual(copy.id, original.id);
  assert.equal(copy.chapters[0].blocks.at(-1)?.target, copy.chapters[1].id);
  copy.chapters[0].blocks[1].text = "副本笔记";
  copy.library[0].detail = "仅在副本中修改";
  original.chapters[1].title = "原稿第二章";
  assert.notEqual(original.chapters[0].blocks[1].text, "副本笔记");
  assert.notEqual(original.library[0].detail, "仅在副本中修改");
  assert.notEqual(copy.chapters[1].title, original.chapters[1].title);
});
test("STU-01: preview receives no host notes, effects, resources or private metadata", () => {
  const c = chapter("第一章", "正文", "秘密");
  c.resources.push("秘密");
  c.blocks.push(block("演出提示", "秘密"), block("人物对白", "对白"));
  Object.assign(c.blocks[0], { extra: "秘密", target: "秘密" });
  const preview = playerChapters([c]);
  assert.equal(JSON.stringify(preview).includes("秘密"), false);
  assert.deepEqual(
    preview[0].blocks.map((b) => b.text),
    ["正文", "对白"],
  );
});
