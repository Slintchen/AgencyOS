import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DmPanel } from "../src/platform/encounter/dm";
import {
  candidates,
  conditions,
  dmCommand,
  type Draft,
  type Operation,
  type RulingRecord,
  type RulingTarget,
} from "../src/platform/encounter/dm/model";
import { commandBody, type Snapshot } from "../src/platform/encounter/model";

const access = { ruling: true, roster: true };
const info: RulingTarget = {
  cardVersion: 0,
  tempHp: 4,
  hpMax: 20,
  conditions: [
    { id: "first", kind: "prone" },
    { id: "second", kind: "prone" },
  ],
};
const hero = {
  id: "hero",
  name: "旅人",
  npc: false,
  faction: "友",
  x: 0,
  y: 0,
  initiative: 8,
  surprised: false,
  disabled: false,
  dead: false,
  hp: 8,
  rulingTarget: info,
};
const guard = {
  ...hero,
  id: "guard",
  name: "守卫",
  npc: true,
  faction: "敌",
  x: 1,
  rulingTarget: { ...info, cardVersion: 5 },
};
const token = { scene: "hall", hidden: false, x: 0, y: 0 };
const ally = { id: "ally", name: "援军", npc: true, cardVersion: 0, token: { ...token, x: 2 } };
const state: Snapshot = {
  version: 19,
  round: 3,
  current: "guard",
  paused: true,
  mode: "manual",
  reason: "",
  log: [],
  fighters: [hero, guard],
  roster: [
    { id: hero.id, name: hero.name, npc: false, cardVersion: 0, token },
    { id: guard.id, name: guard.name, npc: true, cardVersion: 6, token: { ...token, x: 1 } },
    ally,
  ],
};
const draft: Draft = { value: "0", reason: "  密令  ", faction: " 友 ", x: "2", y: "0" };
const board = { ...state, board: true, boardVersion: 0 };
function build(op: Operation, target: string, s = state, patch: Partial<Draft> = {}) {
  return dmCommand(s, access, op, target, { ...draft, ...patch });
}
function body(op: Operation, target: string, s = state, patch: Partial<Draft> = {}) {
  const command = build(op, target, s, patch);
  if (typeof command === "string") assert.fail(command);
  return commandBody(s, command);
}
function panel(changes: Partial<Snapshot>, caps = access, edition = "2014") {
  return renderToStaticMarkup(
    createElement(DmPanel, {
      snapshot: { ...state, ...changes },
      ...caps,
      tableId: "test",
      moduleId: "dnd5e",
      busy: false,
      edition,
      send: async () => assert.fail("渲染不得写入"),
      refresh: async () => assert.fail("渲染不得重读"),
    }),
  );
}

test("六种裁定只传单项与目标版本，不借用当前角色或名单版本", () => {
  const cases = [
    ["hp", "0", { kind: "hp", value: 0 }],
    ["tempHp", "99999", { kind: "tempHp", value: 99999 }],
    ["initiative", "-999", { kind: "initiative", value: -999 }],
    ["faction", " 中立 ", { kind: "faction", value: "中立" }],
    ["addCondition", "stunned", { kind: "addCondition", condition: "stunned" }],
    ["removeCondition", "second", { kind: "removeCondition", rowId: "second" }],
  ] as const;
  for (const [kind, value, change] of cases) {
    const expected = {
      op: "rule",
      target: "hero",
      cardVersion: 0,
      version: 19,
      reason: "密令",
      change,
    };
    assert.deepEqual(body(kind, "hero", state, { value }), expected);
    assert.deepEqual(body(kind, "hero", board, { value }), { ...expected, boardVersion: 0 });
  }
  assert.deepEqual(body("hp", "guard"), {
    op: "rule",
    target: "guard",
    cardVersion: 5,
    version: 19,
    reason: "密令",
    change: { kind: "hp", value: 0 },
  });
  for (const value of Object.keys(conditions))
    assert.equal(typeof build("addCondition", "hero", state, { value }), "object");
});

test("拒绝空值、越界、无变化、死亡角色、伪造状态与已过期行号", () => {
  for (const [op, values] of [
    ["hp", ["", "-1", "21", "1.5", "8", "2e1"]],
    ["tempHp", ["4", "100000", "-2"]],
    ["initiative", ["8", "-1000", "1000", "0.5"]],
    ["faction", ["友", " ", "敌".repeat(17)]],
    ["addCondition", ["constructor", "__proto__", "unknown"]],
    ["removeCondition", ["prone", "old"]],
  ] as const)
    for (const value of values) assert.equal(typeof build(op, "hero", state, { value }), "string");
  for (const reason of [" ", "长".repeat(241)])
    assert.equal(typeof build("hp", "hero", state, { reason }), "string");
  assert.match(
    String(build("hp", "hero", { ...state, fighters: [{ ...hero, dead: true }, guard] })),
    /复活/,
  );
  const full = { ...info, conditions: Array(40).fill(info.conditions[0]) };
  assert.match(
    String(
      build(
        "addCondition",
        "hero",
        { ...state, fighters: [{ ...hero, rulingTarget: full }, guard] },
        { value: "prone" },
      ),
    ),
    /已满/,
  );
});

test("名单变更从 roster 取版本；独立格校验占位，沙盘不提交坐标，退场不删除棋子", () => {
  const expected = {
    op: "reinforce",
    target: "ally",
    cardVersion: 0,
    version: 19,
    reason: "密令",
    faction: "友",
    initiative: 0,
  };
  assert.deepEqual(body("reinforce", "ally"), { ...expected, x: 2, y: 0 });
  assert.deepEqual(body("reinforce", "ally", board, { x: "", y: "" }), {
    ...expected,
    boardVersion: 0,
  });
  assert.deepEqual(body("withdraw", "guard", { ...board, boardIssue: "需移除隐藏棋子" }), {
    op: "withdraw",
    target: "guard",
    version: 19,
    boardVersion: 0,
    cardVersion: 6,
    reason: "密令",
  });
  for (const patch of [{ x: "0" }, { x: "256" }, { y: "" }, { value: "1000" }, { faction: " " }])
    assert.equal(typeof build("reinforce", "ally", state, patch), "string");
  for (const change of [
    undefined,
    { ...token, hidden: true },
    { ...token, scene: "away" },
    token,
  ]) {
    const roster = [...board.roster.slice(0, 2), { ...ally, token: change }];
    assert.equal(typeof build("reinforce", "ally", { ...board, roster }), "string");
  }
  assert.match(String(build("withdraw", "hero")), /最后一名玩家/);
  assert.equal(typeof build("withdraw", "ally"), "string");
  assert.equal(typeof build("reinforce", "hero"), "string");
  assert.equal(typeof build("hp", "ally"), "string");
});

test("暂停、能力、私有投影和沙盘版本缺一不可；旧身份不能提交", () => {
  for (const op of ["hp", "reinforce", "withdraw"] as const) {
    for (const delta of [
      { current: "" },
      { paused: false },
      { rulingPending: true },
      { board: true },
      {
        fighters: [
          { ...hero, rulingTarget: undefined },
          { ...guard, rulingTarget: undefined },
        ],
        roster: [],
      },
    ])
      assert.deepEqual(candidates({ ...state, ...delta }, access, op), []);
    assert.deepEqual(candidates(state, { ruling: op !== "hp", roster: op === "hp" }, op), []);
  }
  assert.equal(panel({}, { ruling: false, roster: false }), "");
  assert.doesNotMatch(panel({ paused: false }), /裁定对象/);
  assert.doesNotMatch(panel({}, { ruling: false, roster: true }), /生命值/);
  assert.doesNotMatch(panel({}, { ruling: true, roster: false }), /增援|退场/);
});

test("补写保持暂停、不重复原裁定；两版均区分预选接替和下轮重排", () => {
  const pending = { ...state, rulingPending: true };
  assert.deepEqual(commandBody(pending, { op: "pause", paused: true }), {
    op: "pause",
    paused: true,
    version: 19,
  });
  assert.match(panel(pending), /补写并复核/);
  assert.doesNotMatch(panel(pending), /裁定对象/);
  for (const edition of ["2014", "2024"]) {
    assert.match(panel({ pendingTurn: "next" }, access, edition), /预选接替：守卫/);
    assert.match(panel({ pendingTurn: "round" }, access, edition), /第 4 轮/);
  }
});

test("退出战斗后仍按新到旧呈现私有记录，冲突不误报为回滚，用户文本转义", () => {
  const first: RulingRecord = {
    round: 3,
    version: 18,
    hostId: "dm",
    target: "guard",
    reason: "旧理由",
    summary: "守卫 · 生命",
    at: "2026-12-29T06:00:00Z",
    status: "applied",
  };
  const last: RulingRecord = {
    ...first,
    version: 19,
    status: "conflict",
    summary: "已退场，请核对专注清理冲突",
    reason: "<script>密令</script>",
  };
  const rulings = [first, last];
  const html = panel({ current: "", rulings });
  assert.match(html, /已退场，请核对专注清理冲突/);
  assert.match(html, /&lt;script&gt;密令/);
  assert.doesNotMatch(html, /<script>|裁定对象/);
  assert.ok(html.indexOf("密令") < html.indexOf("旧理由"));
  assert.equal(rulings[0], first);
});
