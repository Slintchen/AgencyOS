import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  commandBody,
  type Command,
  type MonsterAction,
  type Snapshot,
  type SpellOption,
  type Turn,
  type TurnCommand,
} from "../src/platform/encounter/model";
import { TurnActions } from "../src/platform/encounter/turn";
import { Battle } from "../src/platform/encounter/Battle";
import {
  areaLabel,
  areaPreview,
  confirmationKey,
  costIssue,
  rangeIssue,
  targets,
} from "../src/platform/encounter/turn/choices";

const hero = {
  id: "a",
  name: "旅人",
  npc: false,
  faction: "友",
  initiative: 10,
  surprised: false,
  disabled: false,
  dead: false,
};
const enemy = { ...hero, id: "b", name: "守卫", npc: true, faction: "敌" };
const spell: SpellOption = {
  index: 0,
  name: "火焰",
  level: 1,
  range: 30,
  radius: 5,
  rounds: 1,
  target: "enemy",
  timing: "action",
  description: "范围伤害",
};
const turn: Turn = {
  actor: hero.id,
  cardVersion: 0,
  action: false,
  attack: true,
  bonus: true,
  reaction: false,
  weapon: { name: "长剑", range: 5 },
  targets: [
    { id: hero.id, feet: 0 },
    { id: enemy.id, feet: 5 },
  ],
  spells: [spell],
  talents: [{ id: "wind", name: "再起", available: true, description: "恢复" }],
  passives: ["额外攻击"],
  effects: ["祝福"],
};
const state: Snapshot = {
  version: 4,
  turn,
  board: true,
  boardVersion: 0,
  mode: "manual",
  round: 2,
  current: hero.id,
  reason: "",
  log: [],
  roster: [],
  fighters: [hero, enemy, { ...enemy, id: "c", name: "隐秘" }],
};
const strike = { op: "strike", target: enemy.id } as const;
function panel(
  changes: Partial<Snapshot> = {},
  selected = enemy.id,
  busy = false,
  monsters = false,
) {
  return renderToStaticMarkup(
    createElement(TurnActions, {
      snapshot: { ...state, ...changes },
      selected,
      busy,
      monsters,
      send: async () => assert.fail("仅预览时不得提交"),
    }),
  );
}

test("三种行动提交锁定回合、角色卡和可选棋盘版本，保留索引和版本零", () => {
  const commands: TurnCommand[] = [
    strike,
    { op: "cast", target: enemy.id, spell: 0, slot: 0 },
    { op: "talent", talent: "wind" },
  ];
  for (const command of commands) {
    const expected = { ...command, version: 4, actor: hero.id, cardVersion: 0 };
    assert.deepEqual(commandBody(state, command), { ...expected, boardVersion: 0 });
    assert.deepEqual(commandBody({ ...state, board: false }, command), expected);
  }
});

test("旧版、非本人、切回合、暂停及棋盘失效时不展示或提交行动", () => {
  for (const changes of [
    { turn: undefined },
    { current: "b" },
    { paused: true },
    { boardIssue: "缺失" },
    { boardVersion: undefined },
  ]) {
    assert.equal(panel(changes), "");
    assert.throws(() => commandBody({ ...state, ...changes }, strike), /回合已变化/);
  }
  assert.equal(panel({ fighters: [enemy] }), "");
  assert.equal(panel({ fighters: [{ ...hero, disabled: true }] }), "");
});

test("点击棋子只切换可见目标与距离，核对前不提供确认；非目标、忙碌中不可提交", () => {
  const html = panel();
  assert.match(html, /守卫 · 敌 · 5 尺/);
  assert.match(html, /核对攻击/);
  assert.match(html, /额外攻击/);
  assert.match(html, /祝福/);
  assert.doesNotMatch(html, /确认攻击|隐秘/);
  assert.doesNotMatch(panel({}, "c"), /核对攻击|隐秘/);
  assert.doesNotMatch(panel({}, hero.id), /核对攻击/);
  assert.doesNotMatch(panel({}, enemy.id, true), /核对攻击/);
});

test("距离按服务器可见名单，武器、阵营、自身及动作时机分别校验", () => {
  const [self, foe] = targets(state.fighters, turn);
  assert.equal(rangeIssue(hero, foe, turn), "");
  assert.match(rangeIssue(hero, { ...foe, feet: 10 }, turn), /超出射程 5 尺/);
  assert.match(rangeIssue(hero, { ...foe, hp: 0 }, turn), /倒地/);
  assert.match(rangeIssue(hero, foe, turn, { ...spell, target: "self" }), /自身/);
  assert.equal(rangeIssue(hero, self, turn, { ...spell, target: "ally" }), "");
  assert.match(rangeIssue(hero, self, turn, spell), /敌方/);
  assert.equal(costIssue(turn), "");
  assert.match(costIssue(turn, spell), /动作已用/);
  assert.equal(costIssue(turn, { ...spell, timing: "bonus" }), "");
  assert.match(costIssue(turn, { ...spell, timing: "reaction" }), /反应已用/);
  assert.equal(costIssue(turn, { ...spell, timing: "free" }), "");
});

test("相同轮询保持核对；版本、回合、选项或说明变化撤销确认", () => {
  const key = confirmationKey(state, strike, "攻击");
  assert.equal(confirmationKey(structuredClone(state), strike, "攻击"), key);
  for (const changes of [
    { version: 5 },
    { boardVersion: 1 },
    { turn: { ...turn, cardVersion: 1 } },
    { round: 3 },
    { current: "b" },
  ]) {
    assert.notEqual(confirmationKey({ ...state, ...changes }, strike, "攻击"), key);
  }
  assert.notEqual(confirmationKey(state, { ...strike, target: "c" }, "攻击"), key);
  assert.notEqual(confirmationKey(state, strike, "距离变化"), key);
});

test("手动怪物动作要求主持能力与可用投影，使用动作自己的射程和零版本", () => {
  const flame: MonsterAction = {
    id: "flame",
    name: "烈焰喷吐",
    range: 30,
    available: true,
    description: "消耗充能",
  };
  const npcTurn = { ...turn, actor: enemy.id, action: true, monsterActions: [flame] };
  const npc = { ...state, current: enemy.id, turn: npcTurn };
  assert.doesNotMatch(panel(npc), /怪物动作/);
  assert.match(panel(npc, hero.id, false, true), /怪物动作/);
  assert.doesNotMatch(panel({ ...npc, mode: "npc" }, hero.id, false, true), /怪物动作/);
  assert.doesNotMatch(
    panel({ turn: { ...turn, monsterActions: [flame] } }, enemy.id, false, true),
    /怪物动作/,
  );
  const target = { ...targets(npc.fighters, npcTurn)[0], feet: 30 };
  assert.equal(rangeIssue(enemy, target, npcTurn, undefined, flame), "");
  assert.match(rangeIssue(enemy, target, npcTurn), /超出射程/);
  const cmd = { op: "monster", target: hero.id, ability: "flame" } as const;
  assert.deepEqual(commandBody(npc, cmd), {
    ...cmd,
    version: 4,
    boardVersion: 0,
    cardVersion: 0,
    actor: enemy.id,
  });
  assert.throws(() => commandBody(npc, { ...cmd, ability: "multiattack" }), /怪物动作/);
  assert.throws(
    () =>
      commandBody(
        { ...npc, turn: { ...npcTurn, monsterActions: [{ ...flame, available: false }] } },
        cmd,
      ),
    /怪物动作/,
  );
});

test("范围预览只索引可见目标，中心以服务端为准，伤害法术提示自身误伤，不发送命中名单", () => {
  const reordered = { ...turn, targets: [...turn.targets].reverse() };
  const options = targets(state.fighters, reordered);
  const area = {
    damaging: true,
    previews: [{ target: enemy.id, affected: [0, 1], friendly: [1] }],
  };
  const cone: SpellOption = { ...spell, shape: "cone", target: "any", area };
  assert.match(areaLabel(cone), /锥形/);
  assert.match(areaLabel({ ...cone, shape: "cube" }), /边长/);
  assert.match(areaLabel({ ...cone, shape: "line" }), /宽 5 尺/);
  assert.match(areaLabel(spell), /半径/);
  assert.match(rangeIssue(hero, options[0], reordered, cone), /不可选/);
  assert.equal(rangeIssue(hero, options[1], reordered, cone), "");
  const result = areaPreview(cone, enemy.id, reordered, options);
  assert.ok(result);
  assert.match(result.affected, /守卫.*旅人/);
  assert.doesNotMatch(result.affected, /隐秘/);
  assert.match(result.warning, /误伤.*自身/);
  assert.doesNotMatch(result.warning, /守卫/);
  assert.equal(
    areaPreview({ ...cone, area: { ...area, damaging: false } }, enemy.id, reordered, options)
      ?.warning,
    "",
  );
  assert.equal(areaPreview(cone, enemy.id, reordered, options.slice(1)), undefined);
  assert.equal(areaPreview(cone, hero.id, reordered, options), undefined);
  const cast = { op: "cast", target: enemy.id, spell: 0, slot: 0 } as const;
  assert.deepEqual(commandBody({ ...state, turn: { ...reordered, spells: [cone] } }, cast), {
    ...cast,
    version: 4,
    actor: hero.id,
    boardVersion: 0,
    cardVersion: 0,
  });
});

test("主持命令绑定沙盘与原始角色版本，棋子异常仍可退场；待补写只允许保持暂停并复核", () => {
  const paused = { ...state, paused: true, boardIssue: "棋子移除", turn: undefined };
  const commands: Command[] = [
    { op: "withdraw", target: enemy.id, cardVersion: 7, reason: "已逃离" },
    {
      op: "rule",
      target: hero.id,
      cardVersion: 0,
      change: { kind: "hp", value: 0 },
      reason: "重伤",
    },
    { op: "strategy", target: enemy.id, cardVersion: 2, strategy: "nearest" },
    {
      op: "legendary",
      target: hero.id,
      cardVersion: 0,
      source: enemy.id,
      sourceVersion: 3,
      ability: "bolt",
    },
  ];
  for (const cmd of commands) {
    assert.deepEqual(commandBody(paused, cmd), { ...cmd, version: 4, boardVersion: 0 });
    assert.throws(() => commandBody({ ...paused, boardVersion: undefined }, cmd), /沙盘版本/);
  }
  const settle = {
    op: "settleXp",
    estimateKey: "abc",
    outcome: "victory",
    totalXp: 0,
    note: "",
    confirm: true,
  } as const;
  assert.deepEqual(commandBody({ ...paused, current: "", board: false }, settle), {
    ...settle,
    version: 4,
    boardVersion: 0,
  });
  const pending = { ...paused, rulingPending: true };
  assert.throws(() => commandBody(pending, commands[0]), /裁定/);
  assert.deepEqual(commandBody(pending, { op: "pause", paused: true }), {
    op: "pause",
    paused: true,
    version: 4,
  });
});

test("退场后预选的接替者和下轮增援不提供当前行动", () => {
  const changes = { pendingTurn: "next" as const, fighters: [{ ...hero, firstRound: 3 }, enemy] };
  assert.equal(panel({ pendingTurn: "round" }), "");
  assert.equal(panel({ fighters: changes.fighters }), "");
  const html = renderToStaticMarkup(
    createElement(Battle, {
      snapshot: { ...state, ...changes, paused: true },
      edition: "2014",
      host: true,
      busy: false,
      send: async () => false,
    }),
  );
  assert.match(html, /预选/);
  assert.match(html, /等待第 3 轮/);
});
