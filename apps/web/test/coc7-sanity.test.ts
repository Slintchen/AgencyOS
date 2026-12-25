import assert from "node:assert/strict";
import test from "node:test";
import {
  dayFields,
  eligibleRolls,
  episodeFields,
  hintNames,
  lossPlan,
  modeNames,
  symptoms,
  visibleSeats,
  type DayReceipt,
  type SanityView,
} from "../src/coc7/sanityRules";
import { requestFor } from "../src/coc7/formalOpposedRules";

const seat = { userId: "a", characterId: "alice", displayName: "玩家甲", characterName: "艾丽丝" };
const other = { ...seat, userId: "b", characterId: "bob" };
const table = { keeperId: "kp", participants: [seat, other] };
const card: SanityView = {
  characterId: "alice",
  version: 11,
  san: 45,
  dayStartSan: 45,
  gameDay: 1,
  dayLoss: 0,
  mode: "lucid",
  threshold: 9,
  conditions: [],
  history: [],
  sourceLosses: { ghoul: 4 },
};
const roll = {
  kind: "sanity" as const,
  value: 97,
  target: 45,
  level: "fumble",
  characterId: "alice",
  difficulty: "regular",
  bonus: 0,
  success: false,
  purpose: "目睹异象",
  units: 7,
  tens: [9],
  candidates: [97],
  characterName: "艾丽丝",
  label: "理智",
};
const msg = {
  id: "msg",
  userId: "a",
  kind: "roll",
  author: "艾丽丝",
  content: "",
  roll,
  createdAt: "2026-12-25T00:00:00Z",
};
const choices = eligibleRolls([msg], seat, "kp", "table");
function form(values: Record<string, string>) {
  const f = new FormData();
  for (const [k, v] of Object.entries(values)) f.set(k, v);
  return f;
}
const loss = { successLoss: "0", failureLoss: "1D6", rollMessageId: "msg" };

test("只有守密人及本人可选在席调查员，缺失快照不以活卡补齐", () => {
  const cards = [card, { ...card, characterId: "bob" }, { ...card, characterId: "old" }];
  assert.deepEqual(
    visibleSeats(table, "kp", cards).map((c) => c.seat.userId),
    ["a", "b"],
  );
  assert.deepEqual(
    visibleSeats(table, "b", cards).map((c) => c.seat.userId),
    ["b"],
  );
  assert.deepEqual(visibleSeats(table, "observer", cards), []);
  assert.deepEqual(visibleSeats(table, "b", [card]), []);
});

test("不同频道、卡、暗骰、撤回、受控检定及其他玩家不能混入理智原骰", () => {
  const denied = [
    { ...msg, userId: "b" },
    { ...msg, characterId: "bob" },
    { ...msg, retractedAt: "now" },
    { ...msg, visibility: "keeper" as const },
    { ...msg, faction: "红" },
    { ...msg, scene: { id: "room", name: "房间" } },
    ...[
      { combatId: "fight" },
      { opposedId: "versus" },
      { bonus: 1 },
      { target: 100 },
      { value: 0 },
      { pushed: true },
      { characterId: "bob" },
    ].map((fields) => ({ ...msg, roll: { ...roll, ...fields } })),
  ];
  assert.deepEqual(eligibleRolls(denied, seat, "kp", "table"), []);
  assert.equal(eligibleRolls(denied, seat, "kp", "@红").length, 1);
  assert.equal(eligibleRolls(denied, seat, "kp", "#room").length, 1);
});

test("私聊必须在本人和本桌 KP 之间，双方均可掷且不可回填公开频道", () => {
  const privateRoll = { ...msg, senderId: "a", recipientId: "kp" };
  const kpRoll = { ...msg, senderId: "kp", recipientId: "a", userId: "kp" };
  assert.equal(eligibleRolls([privateRoll, kpRoll], seat, "kp", "whisper").length, 2);
  assert.deepEqual(eligibleRolls([privateRoll, kpRoll], seat, "kp", "table"), []);
  assert.deepEqual(
    eligibleRolls([msg, { ...privateRoll, recipientId: "b" }], seat, "kp", "whisper"),
    [],
  );
});

test("S01 大失败按最大值预览；原值、同源减免与指定损失可区分", () => {
  const plan = lossPlan(form(loss), card, choices);
  assert.match(plan.forecast, /大失败取最大值.*原始损失 6.*SAN 45 → 39/);
  assert.equal(plan.fields.overrideLoss, undefined);
  assert.equal(plan.fields.version, 11);
  const capped = { ...loss, failureLoss: "1D6+2", sourceKey: "ghoul", sourceCap: "6" };
  assert.match(
    lossPlan(form(capped), card, choices).forecast,
    /原始损失 8.*剩余额度 2.*SAN 45 → 43/,
  );
  assert.match(
    lossPlan(form({ ...capped, overrideLoss: "0" }), card, choices).forecast,
    /指定扣除 0 点/,
  );
  assert.match(
    lossPlan(form({ ...capped, overrideLoss: "99" }), card, choices).forecast,
    /SAN 45 → 0$/,
  );
});

test("预览不代掷，拒绝无效骰式、过期原骰与未绑定上限", () => {
  assert.match(
    lossPlan(form({ successLoss: "1", failureLoss: "10d100+99" }), card, []).forecast,
    /KP 代掷.*原始损失 1–1099.*SAN 45 → 0–44/,
  );
  for (const failureLoss of ["0D6", "11D10", "1D101", "1D1", "1D6+100", "1D6+DB", "1D6-1", "1000"])
    assert.throws(() => lossPlan(form({ ...loss, failureLoss }), card, choices), /骰式/);
  assert.throws(() => lossPlan(form(loss), card, []), /重新选择/);
  assert.throws(() => lossPlan(form({ ...loss, sourceCap: "0" }), card, choices), /恐怖源/);
  assert.throws(() => lossPlan(form({ ...loss, sourceKey: "toString" }), card, choices), /恐怖源/);
});

test("S01 实时发作可私聊改写，INT 与六态建议不替 KP 裁定", () => {
  const f = episodeFields(
    form({
      mode: "temporary_active",
      boutKind: "realtime",
      totalHours: "6",
      duration: "6",
      audience: "whisper",
      text: "  你怀疑医生。 ",
    }),
    card,
  );
  assert.equal(f.totalHours, 6);
  assert.equal(f.duration, 6);
  assert.equal(f.text, "你怀疑医生。");
  assert.equal(f.audience, "whisper");
  assert.equal(Object.keys(modeNames).length, 6);
  assert.match(symptoms[3], /极度偏执/);
  assert.match(hintNames.temporary, /建议进入临时疯狂/);
  assert.match(hintNames.suppressed, /未因此进入/);
});

test("S02 潜伏后复发沿用总时钟，临时总结不另掷小时，切场及实时发作分开", () => {
  const latent = {
    ...card,
    mode: "temporary_latent" as const,
    episode: { totalHours: 6, elapsedHours: 2 },
  };
  const fields = {
    mode: "temporary_active",
    boutKind: "summary",
    totalHoursRoll: "on",
    durationRoll: "on",
    elapsedHours: "0",
  };
  const summary = episodeFields(form(fields), latent);
  assert.equal(summary.totalHours, undefined);
  assert.equal(summary.duration, undefined);
  assert.equal(summary.elapsedHours, 0);
  assert.equal(summary.audience, "keeper");
  assert.equal(episodeFields(form({ ...fields, boutKind: "realtime" }), latent).duration, "roll");
  assert.equal(
    episodeFields(form({ ...fields, mode: "indefinite_active" }), latent).duration,
    "roll",
  );
  assert.equal(episodeFields(form({ ...fields, mode: "lucid" }), latent).boutKind, undefined);
});

test("新日只带卡号及版本；断线恢复不复办已成功项，核对冲突后只发最新版本", () => {
  const data = { gameDay: 2, cards: [card, { ...card, characterId: "bob", version: 15 }] };
  const resume: DayReceipt = {
    operationId: "batch",
    complete: false,
    day: 3,
    cards: [
      { characterId: "alice", status: "done" },
      { characterId: "bob", status: "conflict" },
    ],
  };
  assert.deepEqual(dayFields(data), {
    gameDay: 2,
    cards: [
      { characterId: "alice", version: 11 },
      { characterId: "bob", version: 15 },
    ],
  });
  assert.deepEqual(dayFields(data, resume), { resumeOf: "batch", cards: [] });
  assert.deepEqual(dayFields(data, resume, true), {
    resumeOf: "batch",
    cards: [{ characterId: "bob", version: 15 }],
  });
  assert.throws(() => dayFields({ ...data, cards: [card] }, resume, true), /不在当前名单/);
});

test("私聊重试按提交时路径、版本和 UUID 重发，不重读变化的卡片或表单", () => {
  const { fields } = lossPlan(form(loss), card, choices);
  const request = requestFor("/whispers/a/sanity/settle", fields);
  fields.failureLoss = "2D10";
  fields.version++;
  const body = JSON.parse(request.body);
  assert.equal(body.version, 11);
  assert.equal(body.failureLoss, "1D6");
  assert.match(body.operationId, /^[\da-f-]{36}$/);
  assert.equal(request.path, "/whispers/a/sanity/settle");
  assert.equal(body.scene, undefined);
});
