import test from "node:test";
import assert from "node:assert/strict";
import {
  chapter,
  draft,
  visible,
  toSource,
  fromSource,
  importMarkdown,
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
