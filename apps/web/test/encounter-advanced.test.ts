import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { commandBody, type Snapshot } from "../src/platform/encounter/model";
import { AdvancedPanel } from "../src/platform/encounter/advanced";
import { Review } from "../src/platform/encounter/advanced/Controls";
import {
  confirmationKey,
  legendaryPreview,
  releasePreview,
  rewardPreview,
  strategyPreview,
  summonPreview,
  type Difficulty,
  type Legendary,
  type Preview,
  type Strategy,
  type Summons,
} from "../src/platform/encounter/advanced/model";

const hero = {
  id: "a",
  name: "游侠",
  npc: false,
  faction: "友",
  x: 0,
  y: 0,
  initiative: 4,
  surprised: false,
  dead: false,
  disabled: false,
};
const foe = { ...hero, id: "b", name: "飞龙", npc: true, faction: "敌", x: 3 };
const spare = { id: "c", name: "鹰", npc: true, cardVersion: 0 };
const summons: Summons = { active: [], summoners: [hero.id], candidates: [spare.id] };
const strategy: Strategy = {
  npcs: [{ id: foe.id, cardVersion: 0, strategy: "nearest" }],
  options: [
    { id: "nearest", name: "就近", description: "最近者" },
    { id: "weakest", name: "追击", description: "低生命值" },
  ],
};
const bolt: Legendary = {
  source: foe.id,
  sourceVersion: 0,
  ability: "bolt",
  name: "雷击",
  description: "豁免 DC 13",
  range: 30,
  remaining: 2,
  maximum: 2,
  available: true,
  reason: "",
  targets: [{ id: hero.id, feet: 15, cardVersion: 3 }],
};
const difficulty: Difficulty = {
  edition: "2014",
  estimateKey: "estimate-v1",
  partySize: 2,
  enemies: 3,
  baseXp: 25,
  adjustedXp: 37.5,
  multiplier: 1.5,
  thresholds: [{ label: "简单", xp: 50 }],
  rating: "轻松",
  warnings: ["未知 CR"],
  canSettle: true,
  settled: false,
  ledger: [],
};
const state: Snapshot = {
  version: 8,
  mode: "manual",
  round: 2,
  current: hero.id,
  paused: true,
  reason: "",
  log: [],
  roster: [hero, { ...foe, cardVersion: 4 }, spare],
  fighters: [hero, foe],
  advanced: { summons, strategy, legendary: [bolt], difficulty },
};
const draft = {
  target: spare.id,
  summoner: hero.id,
  x: "0",
  y: "255",
  initiative: "-999",
  rounds: "100",
  reason: "  增援  ",
};
const running = { ...state, paused: false };
const ended = { ...state, current: "", boardVersion: 0 };
const send = async () => assert.fail("预览不得发送动作");
function panel(snapshot: Snapshot, busy = false) {
  return renderToStaticMarkup(
    createElement(AdvancedPanel, {
      snapshot,
      send,
      busy,
      moduleId: "dnd5e",
      tableId: "demo",
      edition: snapshot.advanced?.difficulty?.edition ?? "2024",
      refresh: async () => {},
    }),
  );
}
function ready(p: Preview) {
  if (typeof p === "string") assert.fail(p);
  return p;
}

test("旧投影无入口，按子字段显示；断线、未结裁定或缺棋盘版本时锁定提交", () => {
  assert.equal(panel({ ...state, advanced: undefined }), "");
  assert.equal(panel({ ...state, advanced: {} }), "");
  const html = panel({ ...state, advanced: { strategy } });
  assert.match(html, /NPC 策略/);
  assert.doesNotMatch(html, /传奇与巢穴|难度与奖励|召唤与退场/);
  assert.match(panel(state, true), /fieldset[^>]*disabled/);
  assert.match(panel({ ...state, board: true }), /缺少沙盘版本/);
  assert.match(panel({ ...state, rulingPending: true }), /裁定写入待核对/);
  assert.match(panel(state), /重读战况/);
});

test("召唤只用暂停时的获准名单与卡版本，独立坐标防重叠，轮数从下一轮算起", () => {
  const p = ready(summonPreview(state, draft));
  assert.deepEqual(commandBody(state, p.command), {
    op: "summon",
    version: 8,
    target: "c",
    summoner: "a",
    cardVersion: 0,
    rounds: 100,
    initiative: -999,
    reason: "增援",
    x: 0,
    y: 255,
  });
  assert.match(p.summary, /第 3–102 轮/);
  for (const change of [
    { x: "256" },
    { y: "0" },
    { rounds: "0" },
    { rounds: "101" },
    { rounds: "1.5" },
    { initiative: "" },
    { initiative: "1000" },
    { target: "a" },
    { summoner: "b" },
    { reason: " " },
  ]) {
    assert.equal(typeof summonPreview(state, { ...draft, ...change }), "string");
  }
  assert.equal(typeof summonPreview(running, draft), "string");
  assert.equal(
    typeof summonPreview({ ...state, roster: [{ ...spare, cardVersion: undefined }] }, draft),
    "string",
  );
});

test("沙盘召唤只传棋盘版本，拒绝隐藏、跨场景、重叠或缺失棋子", () => {
  const token = { scene: "hall", x: 2, y: 1, hidden: false };
  const board = {
    ...state,
    board: true,
    boardVersion: 0,
    roster: [
      { ...hero, token: { ...token, x: 0, y: 0 } },
      { ...spare, token },
    ],
  };
  const body = commandBody(board, ready(summonPreview(board, draft)).command);
  assert.ok("boardVersion" in body);
  assert.equal(body.boardVersion, 0);
  assert.ok(!("x" in body) && !("y" in body));
  for (const bad of [
    undefined,
    { ...token, scene: "elsewhere" },
    { ...token, hidden: true },
    { ...token, x: 3, y: 0 },
  ]) {
    assert.equal(
      typeof summonPreview(
        { ...board, roster: [board.roster[0], { ...spare, token: bad }] },
        draft,
      ),
      "string",
    );
  }
});

test("到期可选择留场或解散，但不能解除非召唤物；说明按文字显示", () => {
  const active = [
    { target: foe.id, summoner: hero.id, firstRound: 1, lastRound: 1, expired: "时限已到<script>" },
  ];
  const s = { ...state, advanced: { summons: { ...summons, active } } };
  assert.match(panel(s), /召唤待处理/);
  assert.match(panel(s), /时限已到&lt;script&gt;/);
  const issue = { ...s, boardIssue: "棋子待修复" };
  assert.equal(summonPreview(issue, draft), issue.boardIssue);
  assert.ok(ready(releasePreview(issue, foe.id, true, "到期")));
  for (const dismiss of [true, false]) {
    const p = ready(releasePreview(s, foe.id, dismiss, "到期"));
    assert.deepEqual(p.command, {
      op: "releaseSummon",
      target: foe.id,
      cardVersion: 4,
      dismiss,
      reason: "到期",
    });
    assert.match(p.summary, dismiss ? /退出本场/ : /普通 NPC/);
  }
  assert.equal(typeof releasePreview(s, spare.id, true, "到期"), "string");
  assert.equal(typeof releasePreview(s, foe.id, false, "  "), "string");
});

test("回合外动作绑定双方卡版本，只接受手动、其他人回合、可用且射程内的目标", () => {
  for (const ability of ["bolt", "rift"] as const) {
    const s = { ...running, advanced: { legendary: [{ ...bolt, ability }] } };
    const p = ready(legendaryPreview(s, `b:${ability}`, "a"));
    assert.deepEqual(p.command, {
      op: "legendary",
      source: "b",
      sourceVersion: 0,
      target: "a",
      cardVersion: 3,
      ability,
    });
    assert.match(p.summary, /豁免 DC 13/);
  }
  for (const s of [
    state,
    ended,
    { ...running, mode: "npc" as const },
    { ...running, current: foe.id },
    { ...running, boardIssue: "场景已变化" },
    { ...running, pendingTurn: "next" as const },
    { ...running, advanced: { legendary: [{ ...bolt, range: 10 }] } },
  ]) {
    assert.equal(typeof legendaryPreview(s, "b:bolt", "a"), "string");
  }
  const unavailable = { ...bolt, available: false, reason: "此回合已使用" };
  assert.equal(
    legendaryPreview({ ...running, advanced: { legendary: [unavailable] } }, "b:bolt", "a"),
    unavailable.reason,
  );
  assert.equal(typeof legendaryPreview(running, "b:bolt", "c"), "string");
});

test("策略只允许为暂停中的参战 NPC 选择服务端不同选项", () => {
  const p = ready(strategyPreview(state, "b", "weakest"));
  assert.deepEqual(p.command, { op: "strategy", target: "b", cardVersion: 0, strategy: "weakest" });
  for (const invalid of [
    strategyPreview(running, "b", "weakest"),
    strategyPreview(state, "a", "weakest"),
    strategyPreview(state, "b", "unknown"),
    strategyPreview(state, "b", "nearest"),
  ])
    assert.equal(typeof invalid, "string");
});

test("双版难度使用服务端倍率，结算默认基础经验，仅登记一次并保留结束后的棋盘版本", () => {
  for (const edition of ["2014", "2024"] as const) {
    const html = panel({ ...ended, advanced: { difficulty: { ...difficulty, edition } } });
    assert.match(html, /未知 CR/);
    assert.match(html, edition === "2014" ? /难度下限/ : /预算上限/);
    assert.match(html, /37.5 XP/);
    assert.match(html, /总经验[^>]+value="25"/);
    assert.match(html, /不自动写卡/);
    assert.doesNotMatch(html, /召唤与退场|NPC 策略|确认奖励/);
  }
  const p = ready(rewardPreview(ended, "retreat", "25", " 撤退 "));
  assert.deepEqual(commandBody(ended, p.command), {
    op: "settleXp",
    estimateKey: "estimate-v1",
    outcome: "retreat",
    totalXp: 25,
    note: "撤退",
    confirm: true,
    version: 8,
    boardVersion: 0,
  });
  assert.match(p.summary, /每人 12 XP，余 1 XP/);
  assert.ok(ready(rewardPreview(ended, "defeat", "0", "全灭")));
  for (const xp of ["", "1.5", "-1", "1e3", "100000000"])
    assert.equal(typeof rewardPreview(ended, "other", xp, "自定"), "string");
  const settled = { ...ended, advanced: { difficulty: { ...difficulty, settled: true } } };
  assert.match(panel(settled), /本场已结算/);
  assert.doesNotMatch(panel(settled), /结算说明/);
  for (const s of [
    state,
    settled,
    { ...ended, advanced: { difficulty: { ...difficulty, canSettle: false } } },
  ])
    assert.equal(typeof rewardPreview(s, "victory", "1", "结算"), "string");
});

test("二次确认锁定快照、卡片、估算及文案；相同轮询保持确认，同步中不可提交", () => {
  const p = ready(legendaryPreview(running, "b:bolt", "a"));
  const key = confirmationKey(running, p);
  assert.equal(confirmationKey(structuredClone(running), p), key);
  for (const change of [
    { version: 9 },
    { boardVersion: 0 },
    { current: "b" },
    { round: 3 },
    { paused: true },
  ])
    assert.notEqual(confirmationKey({ ...running, ...change }, p), key);
  assert.notEqual(confirmationKey(running, { ...p, summary: "已更改" }), key);
  const newer = { ...running, advanced: { legendary: [{ ...bolt, sourceVersion: 1 }] } };
  assert.notEqual(confirmationKey(newer, ready(legendaryPreview(newer, "b:bolt", "a"))), key);
  const newEstimate = {
    ...ended,
    advanced: { difficulty: { ...difficulty, estimateKey: "estimate-v2" } },
  };
  const rewardKey = (s: Snapshot) =>
    confirmationKey(s, ready(rewardPreview(s, "victory", "25", "达成")));
  assert.notEqual(rewardKey(ended), rewardKey(newEstimate));
  const html = (busy: boolean) =>
    renderToStaticMarkup(
      createElement(Review, { snapshot: running, label: "回合外动作", preview: p, send, busy }),
    );
  assert.match(html(false), /核对回合外动作/);
  assert.doesNotMatch(html(false), /确认回合外动作/);
  assert.equal(html(true), "");
});
