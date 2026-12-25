import assert from "node:assert/strict";
import test from "node:test";
import type { Message } from "../src/coc7/types";
import {
  canLinkRoll,
  linkAdvice,
  linkAttempt,
  linkCheck,
  linkChoices,
  linkRoll,
} from "../src/coc7/opposedLinkRules";

const base = {
  kind: "roll",
  id: "first",
  userId: "u",
  createdAt: "2026-12-24T00:00:00Z",
  author: "甲",
  content: "",
};
const skill = {
  kind: "skill" as const,
  characterName: "甲",
  label: "侦查",
  difficulty: "regular",
  value: 40,
  target: 60,
  level: "regular",
  success: true,
  purpose: "",
  bonus: 0,
  units: 0,
  tens: [4],
  candidates: [40],
};
const first = { ...base, roll: skill };
const bare = {
  kind: "custom" as const,
  expression: "1D100",
  count: 1,
  sides: 100,
  results: [35],
  total: 35,
};
const term = { sign: 1 as const, count: 1, sides: 100, faces: [35], kept: [true], keep: null };
const platform = { ...bare, diceRollId: "record", modifier: 0, expression: "1d100", terms: [term] };
const second = { ...base, id: "second", author: "乙", roll: bare };

test("仅公开且未撤回的非战斗技能或属性检定可关联，保留燃运后的点数", () => {
  assert.ok(canLinkRoll(first));
  assert.ok(canLinkRoll({ ...base, visibility: "table", roll: { ...skill, kind: "attribute" } }));
  assert.equal(
    linkRoll({
      ...base,
      roll: { ...skill, value: 35, luck: { amount: 5, originalValue: 40, operationId: "luck" } },
    })?.value,
    35,
  );
  const excluded: Message[] = [
    base,
    { ...first, kind: "system" },
    { ...first, visibility: "keeper" },
    { ...second, visibility: "keeper" },
    { ...first, retractedAt: base.createdAt },
    { ...base, roll: { ...skill, combatId: "combat" } },
    { ...base, roll: { ...skill, attackId: "attack" } },
    {
      ...base,
      roll: {
        kind: "damage",
        characterName: "甲",
        label: "伤害",
        purpose: "",
        expression: "1D100",
        total: 40,
        details: [],
      },
    },
  ];
  for (const m of excluded) assert.equal(canLinkRoll(m), false);
  for (const kind of ["luck", "sanity", "weapon", undefined] as const)
    assert.equal(canLinkRoll({ ...base, roll: { ...skill, kind } }), false);
  for (const value of [0, 101, 1.1])
    assert.equal(canLinkRoll({ ...base, roll: { ...skill, value } }), false);
});

test("只接受模块或平台的纯 1D100，排除加减抵消、keep、多骰和不一致骰面", () => {
  assert.ok(canLinkRoll(second));
  assert.ok(canLinkRoll({ ...base, roll: platform }));
  const combatRoll = { ...bare, combatId: "combat" };
  assert.equal(canLinkRoll({ ...base, roll: combatRoll }), false);
  const bad: Message["roll"][] = [
    { ...bare, count: 2 },
    { ...bare, sides: 20 },
    { ...bare, results: [20, 15] },
    { ...bare, total: 36 },
    { ...bare, total: 101, results: [101] },
    { ...platform, expression: "1d100+1-1" },
    { ...platform, modifier: 1 },
    { ...platform, terms: undefined },
    { ...platform, terms: [term, term] },
    { ...platform, terms: [] },
    { ...platform, terms: [{ ...term, keep: { mode: "highest", count: 1 } }] },
    { ...platform, terms: [{ ...term, sign: -1 }] },
    { ...platform, terms: [{ ...term, kept: [false] }] },
    { ...platform, terms: [{ ...term, faces: [12] }] },
  ];
  for (const roll of bad) assert.equal(canLinkRoll({ ...base, roll }), false);
});

test("同一频道按场景 ID 或阵营区分，不混用同名场景、全桌、暗骰或自己", () => {
  const scene = { id: "a", name: "大厅" };
  const a = { ...first, scene };
  const b = { ...second, scene: { ...scene, name: "旧大厅" } };
  const faction = { ...second, id: "team", faction: "a" };
  const rows: Message[] = [
    a,
    b,
    faction,
    { ...second, id: "table" },
    { ...second, id: "other", scene: { ...scene, id: "b" } },
    { ...b, id: "hidden", visibility: "keeper" },
  ];
  assert.deepEqual(
    linkChoices(a, rows, null).choices.map((r) => r.messageId),
    [b.id],
  );
  assert.deepEqual(linkChoices(faction, rows, null).choices, []);
  assert.equal(canLinkRoll({ ...b, faction: "a" }), false);
  assert.equal(canLinkRoll({ ...b, scene: { id: "", name: "大厅" } }), false);
});

test("打开时甲方快照和选中时乙方快照都不得静默采纳燃运、撤回或消失", () => {
  const b = { ...second, roll: skill };
  const selected = linkRoll(b)!;
  const changed = { ...skill, value: 39 };
  assert.ok(linkChoices(first, [first, b], selected).second);
  assert.equal(linkChoices(first, [{ ...first, roll: changed }, b], selected).first, null);
  assert.equal(linkChoices(first, [b], selected).first, null);
  assert.equal(linkChoices(first, [first, { ...b, roll: changed }], selected).second, undefined);
  assert.equal(
    linkChoices(first, [first, { ...b, retractedAt: base.createdAt }], selected).second,
    undefined,
  );
});

test("裸骰补值只作通常难度参考，支持零和超人属性；无值或非法值不估算", () => {
  const r = linkRoll(second)!;
  for (const target of ["", " ", "-1", "1.2", "1e2", "9007199254740992"])
    assert.equal(linkCheck(r, target), null);
  const rank = (value: number, target: number) => linkCheck({ ...r, value }, String(target))?.level;
  assert.equal(rank(1, 0), "critical");
  assert.equal(rank(96, 49), "fumble");
  assert.equal(rank(96, 50), "failure");
  assert.equal(rank(100, 120), "fumble");
  assert.equal(rank(24, 120), "extreme");
  assert.equal(rank(25, 120), "hard");
  assert.equal(rank(30, 59), "regular");
});

test("原达标优先于等级，双败或缺值不定胜负；同级比目标，仍平仅建议自愿加赛", () => {
  const a = linkCheck(linkRoll(first)!, "5")!;
  assert.equal(a.target, 60);
  const missed = { ...a, difficulty: "extreme", level: "hard", success: false };
  assert.match(linkAdvice(missed, a), /乙方胜/);
  assert.match(linkAdvice(missed, { ...missed, level: "fumble" }), /不判胜负/);
  assert.match(linkAdvice(null, a), /不判胜负/);
  assert.match(linkAdvice(a, { ...a, target: 55, level: "hard" }), /乙方胜/);
  assert.match(linkAdvice(a, linkCheck(linkRoll(second)!, "55")), /甲方胜/);
  assert.match(linkAdvice(a, linkCheck(linkRoll(second)!, "60")), /自愿加赛/);
});

test("夺枪：力量 51/50 对裸骰 87，留空未知，补 60 后双败，允许 KP 判双方受挫", () => {
  const player = linkRoll({
    ...first,
    roll: {
      ...skill,
      kind: "attribute",
      label: "力量",
      value: 51,
      target: 50,
      level: "failure",
      success: false,
      units: 1,
      tens: [5],
      candidates: [51],
    },
  })!;
  const guard = linkRoll({ ...second, roll: { ...bare, results: [87], total: 87 } })!;
  const check = linkCheck(player, "");
  assert.match(linkAdvice(check, linkCheck(guard, "")), /目标值不明，不判胜负/);
  assert.match(linkAdvice(check, linkCheck(guard, "60")), /双方均未达标，不判胜负/);
  const { body } = linkAttempt(player, guard, "setback", "枪掉地上了，你俩过先攻吧。");
  assert.equal(body.outcome, "setback");
  assert.deepEqual(body.second, { messageId: second.id, value: 87 });
});

test("发布只取原消息 ID 和当前点数，不附本地目标；相同重试复用操作号，改裁定则换号", () => {
  const a = linkRoll(first)!;
  const b = linkRoll(second)!;
  const attempt = linkAttempt(a, b, "custom", "   ");
  assert.deepEqual(attempt.body, {
    operationId: attempt.operationId,
    first: { messageId: first.id, value: 40 },
    second: { messageId: second.id, value: 35 },
    outcome: "custom",
  });
  assert.deepEqual(linkAttempt(a, b, "custom", "", attempt), attempt);
  assert.notEqual(linkAttempt(a, b, "unchanged", "", attempt).operationId, attempt.operationId);
  const edited = linkAttempt(a, b, "custom", "  枪落在地上  ", attempt);
  assert.equal(edited.body.note, "枪落在地上");
  assert.notEqual(edited.operationId, attempt.operationId);
});
