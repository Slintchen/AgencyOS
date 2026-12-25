import assert from "node:assert/strict";
import test from "node:test";
import { readProject } from "../../../packages/studio-core/project.js";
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
