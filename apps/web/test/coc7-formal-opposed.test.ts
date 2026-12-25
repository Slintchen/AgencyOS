import assert from "node:assert/strict";
import test from "node:test";
import { noChannels } from "../src/platform/scene-chat/channels";
import {
  actorsFor,
  createFields,
  visibleMatches,
  luckLimit,
  commandState,
  requestFor,
  retryOriginal,
  type Match,
  type SideView,
} from "../src/coc7/formalOpposedRules";

const scenario = {
  keeperId: "kp",
  participants: ["alice", "bob", "carol"].map((userId) => ({
    userId,
    characterId: `${userId}-card`,
    displayName: userId,
    characterName: `${userId}探员`,
  })),
};
const catalog = {
  statKeys: ["STR", "DEX"],
  statNames: { STR: "力量", DEX: "敏捷" },
  skills: [{ id: "s", name: "驾驶", specialty: true, base: 20 }],
};
const cards = scenario.participants.map((p) => ({
  id: p.characterId,
  stats: { STR: 65, DEX: 70 },
  skills: [
    {
      id: "s",
      name: "驾驶",
      specialty: "私密专长",
      occupation: 40,
      personal: 0,
      growth: 0,
      value: 60,
    },
  ],
}));
const npcs = [
  {
    id: "npc",
    name: "陌生旅客",
    stats: { DEX: 55 },
    skills: [{ id: "watch", name: "监视", value: 75 }],
  },
];
const player = actorsFor(scenario, "alice", cards, catalog, npcs);
const keeper = actorsFor(scenario, "kp", cards, catalog, npcs);

function draft() {
  const data = new FormData();
  for (const [key, value] of Object.entries({
    title: " 争夺车钥匙 ",
    first: "alice-card",
    second: "bob-card",
    firstCheck: "attribute:STR",
    secondCheck: "skill:s",
    firstDifficulty: "hard",
    secondDifficulty: "regular",
    firstBonus: "-2",
    secondBonus: "1",
    firstHidden: "on",
    firstTarget: "500",
    firstName: "不可提交的预设值",
  }))
    data.set(key, value);
  return data;
}

const openSide: SideView = {
  hidden: false,
  canRoll: true,
  canConfirm: false,
  canLuck: false,
  name: "探员",
};
const secret: SideView = {
  hidden: true,
  canRoll: true,
  canConfirm: true,
  canLuck: true,
  name: "保密角色",
  target: 99,
  level: "regular",
  bonus: 2,
  value: 77,
  messageId: "secret-id",
  label: "秘密专长",
  tieValue: 23,
};
const match: Match = {
  id: "check",
  scenarioId: "one",
  title: "不应展示的标题",
  version: 3,
  round: 2,
  status: "pending_rolls",
  revealed: false,
  first: openSide,
  second: secret,
};

test("玩家只能选调查员；本人可看卡值与专长，对手仅从公开目录选择", () => {
  assert.equal(player.length, 3);
  assert.match(JSON.stringify(player[0]), /私密专长/);
  assert.deepEqual(
    player[1].checks.map((c) => c.label),
    ["力量", "敏捷", "驾驶"],
  );
  assert.deepEqual(
    keeper[3].checks.map((c) => c.label),
    ["敏捷 · 55", "监视 · 75"],
  );
});

test("只提交检定键与指定修正；不携带本地卡值、名称或玩家暗骰设置", () => {
  const input = createFields(draft(), player, false);
  assert.equal(input.title, "争夺车钥匙");
  assert.deepEqual(input.first, {
    type: "investigator",
    characterId: "alice-card",
    kind: "attribute",
    key: "STR",
    difficulty: "hard",
    bonus: -2,
    hidden: false,
  });
  assert.deepEqual(input.second, {
    type: "investigator",
    characterId: "bob-card",
    kind: "skill",
    key: "s",
    difficulty: "regular",
    bonus: 1,
    hidden: false,
  });
});

test("重复选人、未包含本人的玩家请求和失效技能不发起", () => {
  const form = draft();
  form.set("first", "bob-card");
  assert.throws(() => createFields(form, player, false), /不同/);
  form.set("first", "carol-card");
  assert.throws(() => createFields(form, player, false), /本人/);
  form.set("first", "alice-card");
  form.set("secondCheck", "skill:missing");
  assert.throws(() => createFields(form, player, false), /乙方/);
});

test("KP 可选 NPC 暗骰和环境；环境不得沿用卡面键或把空白当作零", () => {
  const form = draft();
  form.set("first", "npc");
  form.set("firstCheck", "skill:watch");
  form.set("second", "environment");
  form.set("secondName", " 风暴 ");
  for (const n of ["", "-1", "1.5", "1000"]) {
    form.set("secondTarget", n);
    assert.throws(() => createFields(form, keeper, true), /环境/);
  }
  form.set("secondTarget", "0");
  const input = createFields(form, keeper, true);
  assert.deepEqual(input.first, {
    type: "npc",
    npcId: "npc",
    kind: "skill",
    key: "watch",
    difficulty: "hard",
    bonus: -2,
    hidden: true,
  });
  assert.deepEqual(input.second, {
    type: "environment",
    name: "风暴",
    target: 0,
    difficulty: "regular",
    bonus: 1,
    hidden: false,
  });
});

test("异桌、已离开的场景及阵营不可见，KP 也不混桌", () => {
  const rows = [
    match,
    { ...match, scenarioId: "two" },
    { ...match, scene: "harbor" },
    { ...match, faction: "blue" },
  ];
  assert.equal(visibleMatches(rows, "one", false, noChannels).length, 1);
  assert.equal(visibleMatches(rows, "one", true, noChannels).length, 3);
  assert.equal(
    visibleMatches(rows, "one", false, {
      ...noChannels,
      scenes: [{ id: "harbor", name: "码头", players: null }],
    }).length,
    2,
  );
});

test("暗骰在玩家侧不显示身份、内码、加赛、进度或自动胜负；双暗不出现", () => {
  const [safe] = visibleMatches(
    [
      { ...match, first: { ...openSide, tieValue: 90 }, outcome: "second", status: "resolved" },
      { ...match, first: secret },
    ],
    "one",
    false,
    noChannels,
  );
  assert.equal(visibleMatches([{ ...match, first: secret }], "one", false, noChannels).length, 0);
  assert.equal(safe.title, "暗骰对抗");
  assert.equal(safe.round, 1);
  assert.equal(safe.first.tieValue, undefined);
  assert.equal(safe.outcome, undefined);
  assert.equal(commandState(safe, false).status, "暗骰未揭示");
  assert.deepEqual(safe.second, {
    hidden: true,
    canRoll: false,
    canConfirm: false,
    canLuck: false,
  });
  assert.equal(visibleMatches([match], "one", true, noChannels)[0].second, secret);
});

test("单暗可显示 KP 安全裁定，揭示后按最新授权摘要显示", () => {
  const [manual, revealed] = visibleMatches(
    [
      { ...match, status: "resolved", outcome: "setback", note: "" },
      { ...match, revealed: true, second: { ...secret, hidden: false } },
    ],
    "one",
    false,
    noChannels,
  );
  assert.equal(manual.outcome, "setback");
  assert.equal(manual.second.value, undefined);
  assert.equal(revealed.second.value, 77);
  assert.equal(revealed.title, match.title);
});

test("加赛、揭示和手裁只面向 KP，自动结算允许改判，手裁或取消后不重复", () => {
  assert.equal(commandState(match, true).canReveal, false);
  const tie: Match = { ...match, status: "tie_pending_kp", first: { ...openSide, value: 77 } };
  for (const key of ["canBreakTie", "canRule", "canReveal", "canCancel"] as const) {
    assert.equal(commandState(tie, true)[key], true);
    assert.equal(commandState(tie, false)[key], false);
    assert.equal(commandState({ ...tie, status: "cancelled" }, true)[key], false);
  }
  const resolved: Match = { ...tie, status: "resolved", outcome: "first" };
  assert.equal(commandState(resolved, true).canRule, true);
  assert.equal(commandState({ ...resolved, note: "" }, true).canRule, false);
  assert.equal(commandState(resolved, true).canCancel, false);
});

test("燃运受本人权限、剩余幸运、原骰、确认和一次性限制", () => {
  const allowed = { ...openSide, value: 20, messageId: "public", canLuck: true };
  assert.equal(luckLimit(allowed, 12), 12);
  assert.equal(luckLimit(allowed, 30), 18);
  for (const change of [
    { hidden: true },
    { confirmed: true },
    { canLuck: false },
    { luckSpent: 1 },
    { messageId: undefined },
    { value: 2 },
    { level: "fumble" },
  ]) {
    assert.equal(luckLimit({ ...allowed, ...change }, 30), 0);
  }
});

test("丢回执、在途与超时重试复用原路径和正文；过期版本必须重新核对", () => {
  const cmd = { action: "roll", side: "first", version: 4 };
  const pending = requestFor("/opposed/original/commands", cmd);
  cmd.version = 5;
  assert.equal(JSON.parse(pending.body).version, 4);
  assert.equal(pending.path, "/opposed/original/commands");
  assert.notEqual(
    JSON.parse(pending.body).operationId,
    JSON.parse(requestFor(pending.path, cmd).body).operationId,
  );
  for (const status of [0, 408, 502]) assert.equal(retryOriginal(status), true);
  assert.equal(retryOriginal(409, "COC_LUCK_PENDING"), true);
  assert.equal(retryOriginal(409, "COC_OPPOSED_STALE"), false);
  assert.equal(retryOriginal(403), false);
});
