import assert from "node:assert/strict";
import test from "node:test";
import {
  continuationLabel,
  eligible,
  growthRequest,
  growthTargets,
  markRequest,
  previewCards,
  resultText,
  resumeGrowth,
  retryExperience,
  skillName,
  unfinishedGrowth,
  type ExperienceCard,
  type ExperienceSkill,
  type GrowthBatch,
} from "../src/coc7/experienceRules";

const source = { kind: "roll", status: "confirmed", markedAt: "2026-12-24T00:00:00Z" } as const;
const spot: ExperienceSkill = {
  name: "侦查",
  skillId: "left-30",
  specialty: "",
  value: 55,
  marked: true,
  settled: false,
  sources: [
    { ...source, sourceId: "roll:A" },
    { ...source, sourceId: "whisper:B" },
    { ...source, sourceId: "manual:C", kind: "manual" },
  ],
};
const photo = { ...spot, name: "技艺①", skillId: "craft", specialty: "摄影", value: 88 };
const card: ExperienceCard = {
  name: "甲",
  cardId: "A",
  cycle: 1,
  version: 7,
  skills: [spot, photo],
};
const batch: GrowthBatch = {
  action: "growth",
  operationId: "parent",
  complete: false,
  cards: [
    { characterId: "A", status: "done" },
    { characterId: "B", status: "done" },
    { characterId: "C", status: "conflict", skillIds: ["craft"] },
    { characterId: "D", status: "pending" },
  ],
};

test("成长候选、已结算、信用评级与神话不进入成长预览", () => {
  const candidate = {
    ...spot,
    marked: false,
    sources: [{ ...source, sourceId: "roll:A", status: "candidate" as const }],
  };
  const skills = [
    candidate,
    { ...photo, settled: true },
    ...["left-25", "left-26"].map((skillId) => ({ ...spot, skillId })),
  ];
  assert.deepEqual(skills.filter(eligible), [candidate]);
  assert.deepEqual(previewCards([{ ...card, skills }]), []);
  assert.equal(skillName(photo), "技艺①（摄影）");
  assert.equal(skillName(spot), "侦查");
});

test("同技能三来源结算一次，勾选按卡和技能隔离，不上传来源明细", () => {
  const preview = previewCards([card, { ...card, cardId: "B" }, { ...card, cardId: "C" }]);
  const selection = new FormData();
  selection.append("A", spot.skillId);
  selection.append("A", spot.skillId);
  selection.append("B", photo.skillId);
  selection.append("C", "other");
  const cards = growthTargets(preview, selection);
  assert.deepEqual(cards, [
    { characterId: "A", version: 7, skillIds: [spot.skillId] },
    { characterId: "B", version: 7, skillIds: [photo.skillId] },
  ]);
  assert.deepEqual(growthTargets(preview, new FormData()), []);
});

test("确认、撤单来源和忽略候选均原样提交不透明来源号，不带标签或私聊信息", () => {
  for (const action of ["confirm", "revoke"] as const) {
    const target = { action, skillId: spot.skillId, sourceId: "whisper:B" };
    const request = markRequest("desk", card, target);
    assert.equal(request.path, "/coc7/characters/A/experience-marks");
    assert.equal(request.method, "PATCH");
    const { operationId, ...fields } = JSON.parse(request.body);
    assert.match(operationId, /^[0-9a-f-]{36}$/);
    assert.deepEqual(fields, { scenarioId: "desk", version: 7, ...target });
  }
});

test("手动补标、全撤和下一周期使用独立操作，下一周期不夹带技能", () => {
  const requests = [
    markRequest("desk", card, { action: "add", skillId: photo.skillId }),
    markRequest("desk", card, { action: "revokeAll", skillId: photo.skillId }),
    markRequest("desk", card, { action: "nextCycle" }),
  ].map((r) => JSON.parse(r.body));
  assert.equal(new Set(requests.map((r) => r.operationId)).size, 3);
  assert.equal(
    requests.some((r) => "sourceId" in r),
    false,
  );
  assert.equal("skillId" in requests[2], false);
});

test("成长预览固定版本，网络错误可原号原文重发，版本冲突不走原号重试", () => {
  const live = { ...card };
  const preview = previewCards([live]);
  live.version++;
  const chosen = new FormData();
  chosen.append("A", photo.skillId);
  const cards = growthTargets(preview, chosen);
  const request = growthRequest("desk", { cards });
  assert.equal(request.method, "POST");
  assert.equal(request.path, "/coc7/scenarios/desk/intermission/growth");
  cards[0].version++;
  assert.deepEqual(JSON.parse(request.body).cards, [
    { characterId: "A", version: 7, skillIds: ["craft"] },
  ]);
  assert.ok([0, 408, 429, 503].every(retryExperience));
  assert.equal([400, 401, 403, 404, 409].some(retryExperience), false);
});

test("重开只恢复未结束的成长批次，不触碰新日或已办卡", () => {
  assert.deepEqual(unfinishedGrowth(null), []);
  assert.deepEqual(
    unfinishedGrowth({ items: [{ action: "new-day" }, { ...batch, complete: true }, batch] }),
    [batch],
  );
  assert.deepEqual(resumeGrowth(batch), { resumeOf: "parent", cards: [] });
});

test("最后一张卡完成、父批次中断时仍能收口，不把单纯版本冲突当成待续", () => {
  assert.equal(continuationLabel(batch), "继续未完成项");
  assert.equal(continuationLabel({ ...batch, cards: batch.cards.slice(0, 3) }), "");
  assert.equal(continuationLabel({ ...batch, cards: batch.cards.slice(0, 2) }), "完成批次收口");
  assert.equal(continuationLabel({ ...batch, complete: true }), "");
});

test("确认冲突卡才传最新版本；跳过显式标记，不修改原批次技能", () => {
  const latest = { ...card, cardId: "C", version: 12 };
  for (const skip of [false, true]) {
    const body = JSON.parse(growthRequest("desk", resumeGrowth(batch, latest, skip)).body);
    assert.notEqual(body.operationId, batch.operationId);
    assert.equal(body.resumeOf, batch.operationId);
    assert.deepEqual(body.cards, [
      { characterId: "C", version: 12, ...(skip ? { skip: true } : {}) },
    ]);
  }
});

test("成长 +0 仍有骰点回执；首次跨 90 的 SAN 为恢复后值而非额外加值", () => {
  const result = {
    skillId: "craft",
    check: 96,
    gain: 4,
    before: 88,
    after: 92,
    sanDice: [6, 4],
    san: 64,
  };
  assert.equal(
    resultText(result),
    "D100：96 · 88% → 92%（+4） · 首次达到 90% · 2D6：6 + 4 · 恢复后 SAN 64",
  );
  assert.equal(
    resultText({ ...result, check: 2, gain: 0, after: 88, sanDice: [] }),
    "D100：2 · 88% → 88%（+0）",
  );
});
