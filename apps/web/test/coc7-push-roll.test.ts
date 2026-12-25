import assert from "node:assert/strict";
import test from "node:test";
import { catchUpMessages, mergeRoomMessages } from "../src/coc7/messages";
import {
  blocksPushLuck,
  pushAction,
  pushAttempt,
  pushPath,
  pushScope,
  type PushChoice,
} from "../src/coc7/pushRollRules";
import type { Message } from "../src/coc7/types";

const player = { userId: "player", keeper: false, active: true };
const keeper = { userId: "kp", keeper: true, active: true };
const cards = [{ id: "card", ownerId: player.userId }];
const skill = {
  kind: "skill" as const,
  characterId: "card",
  characterName: "艾达",
  label: "锁匠",
  difficulty: "regular",
  value: 62,
  target: 40,
  level: "failure",
  success: false,
  purpose: "撬锁",
  bonus: 1,
  units: 2,
  tens: [6, 8],
  candidates: [62, 82],
};
const original = {
  id: "original",
  userId: player.userId,
  author: "艾达",
  authorRole: "player" as const,
  kind: "roll",
  content: "",
  createdAt: "2026-12-25T00:00:00Z",
  roll: skill,
};
const state = (status: "pending" | "approved" | "rolled" | "rejected"): Message => ({
  ...original,
  roll: { ...skill, pushRequest: { status } },
});
const playerPeer = { userId: player.userId, role: "player" as const };
const keeperPeer = { userId: keeper.userId, role: "gm" as const };

test("本人技能、属性未满足所需难度即可申请，含大失败与成功但未达标", () => {
  assert.equal(pushAction(original, player, cards), "request");
  for (const roll of [
    { ...skill, level: "fumble", value: 99 },
    { ...skill, kind: "attribute" as const, difficulty: "hard", value: 32, level: "regular" },
  ])
    assert.equal(pushAction({ ...original, roll }, player, cards), "request");
  assert.equal(pushAction(original, keeper, cards), null);
  assert.equal(pushAction(original, { ...player, userId: "other" }, cards), null);
  assert.equal(pushAction(original, player, []), null);
  assert.equal(pushAction(original, player, [{ id: "card", ownerId: "other" }]), null);
  assert.equal(pushAction({ ...original, characterId: "old-card" }, player, cards), null);
});

test("已燃运、战斗、标准对抗、特殊骰、异常骰面和撤回记录不走普通孤注", () => {
  const excluded: Message["roll"][] = [
    undefined,
    { ...skill, luck: { operationId: "luck", amount: 1, originalValue: 63 } },
    { ...skill, combatId: "combat" },
    { ...skill, attackId: "attack" },
    { ...skill, opposedId: "opposed" },
    { ...skill, success: true },
    { ...skill, kind: "weapon" },
    { ...skill, kind: "sanity" },
    { ...skill, kind: "luck" },
    { ...skill, kind: undefined },
    { ...skill, characterId: undefined },
    { ...skill, value: 101 },
    { ...skill, bonus: -3 },
    { ...skill, target: -1 },
    { kind: "custom", expression: "1D100", sides: 100, total: 72, count: 1, results: [72] },
    {
      kind: "damage",
      expression: "1D6",
      total: 4,
      details: [],
      characterName: "艾达",
      label: "伤害",
      purpose: "",
    },
  ];
  for (const roll of excluded) assert.equal(pushAction({ ...original, roll }, player, cards), null);
  for (const extra of [
    { npcId: "npc" },
    { retractedAt: "now" },
    { visibility: "keeper" as const },
    { kind: "system" },
  ])
    assert.equal(pushAction({ ...original, ...extra }, player, cards), null);
});

test("申请后仅 KP 裁定，批准后本人可开骰、KP 可终止；封存后均只读", () => {
  for (const [status, owner, gm] of [
    ["pending", null, "review"],
    ["approved", "roll", "terminate"],
    ["rolled", null, null],
    ["rejected", null, null],
  ] as const) {
    assert.equal(pushAction(state(status), player, cards), owner);
    assert.equal(pushAction(state(status), keeper, cards), gm);
    for (const viewer of [player, keeper])
      assert.equal(pushAction(state(status), { ...viewer, active: false }, cards), null);
    assert.equal(pushAction(state(status), { ...player, userId: "other" }, cards), null);
  }
});

test("驳回只释放燃运，不重开申请；孤注子骰禁止再孤注和燃运", () => {
  assert.equal(blocksPushLuck(original), false);
  assert.equal(blocksPushLuck(state("rejected")), false);
  for (const status of ["pending", "approved", "rolled"] as const)
    assert.ok(blocksPushLuck(state(status)));
  for (const mark of [
    { pushed: true },
    { pushOf: "original" },
    { pushOf: "original", pushed: true },
  ]) {
    const child = { ...original, id: "child", roll: { ...skill, ...mark } };
    assert.ok(blocksPushLuck(child));
    assert.equal(pushAction(child, player, cards), null);
  }
});

test("私聊申请只对本桌 KP，批准操作必须在原玩家所在对话中", () => {
  const other = { userId: "other", role: "player" as const };
  assert.equal(pushAction(original, { ...player, peer: other }, cards), null);
  assert.equal(pushAction(original, { ...player, peer: keeperPeer }, cards), "request");
  assert.equal(pushAction(state("pending"), { ...keeper, peer: playerPeer }, cards), "review");
  assert.equal(pushAction(state("pending"), { ...keeper, peer: other }, cards), null);
  assert.equal(pushAction(state("approved"), { ...player, peer: other }, cards), null);
  assert.equal(pushAction(state("approved"), { ...player, peer: keeperPeer }, cards), "roll");
});

test("四动作严格分支，仅批准并代掷附 rollNow；空备注省略", () => {
  const body = (choice: PushChoice, note = "  发卡断裂  ") => {
    const { operationId, ...rest } = pushAttempt("path", choice, note, -2, null).body;
    assert.match(operationId, /^[\da-f-]{36}$/);
    return rest;
  };
  assert.deepEqual(body("request", " 用发卡 "), { action: "request", justification: "用发卡" });
  assert.deepEqual(body("request", "  "), { action: "request" });
  assert.deepEqual(body("approve"), { action: "approve", consequence: "发卡断裂", bonus: -2 });
  assert.deepEqual(body("delegate"), {
    action: "approve",
    consequence: "发卡断裂",
    bonus: -2,
    rollNow: true,
  });
  assert.deepEqual(body("reject", " 不合场景 "), { action: "reject", rejectionNote: "不合场景" });
  assert.deepEqual(body("roll"), { action: "roll" });
});

test("同一私聊代掷重试保留原路径、操作号和正文，不复用到其他会话、账号、桌、消息或动作", () => {
  const path = pushPath("table", "m", playerPeer);
  assert.equal(path, "/coc7/scenarios/table/whispers/player/rolls/m/push");
  assert.equal(pushPath("table", "m"), "/coc7/scenarios/table/rolls/m/push");
  const scope = pushScope(1, "kp", path, "review");
  const scopes = [
    pushScope(2, "kp", path, "review"),
    pushScope(1, "other", path, "review"),
    pushScope(1, "kp", path, "terminate"),
    ...[
      pushPath("table", "m"),
      pushPath("other", "m", playerPeer),
      pushPath("table", "m2", playerPeer),
      pushPath("table", "m", keeperPeer),
    ].map((p) => pushScope(1, "kp", p, "review")),
  ];
  assert.ok(!scopes.includes(scope));
  const first = pushAttempt(path, "delegate", "发卡断裂", 1, null);
  assert.equal(pushAttempt(path, "approve", "", 0, first), first);
  assert.notEqual(
    pushAttempt(path, "delegate", "发卡断裂", 1, null).body.operationId,
    first.body.operationId,
  );
});

test("原消息 ID 不变也能同步待批与批准，迟到的申请回执不覆盖新状态", async () => {
  const pending = { ...state("pending"), updatedAt: "2026-12-25T00:00:01Z" };
  const approved = { ...state("approved"), updatedAt: "2026-12-25T00:00:02Z" };
  const page = await catchUpMessages(async () => ({ items: [approved], hasMore: true }), [pending]);
  const rows = mergeRoomMessages([original, pending, ...page.items, pending]);
  assert.equal(rows.length, 1);
  assert.equal(pushAction(rows[0], player, cards), "roll");
  assert.ok(blocksPushLuck(rows[0]));
});
