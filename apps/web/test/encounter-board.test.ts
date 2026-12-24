import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Battle, Setup } from "../src/platform/encounter/Battle";
import {
  commandBody,
  mergeRoster,
  participants,
  type Command,
  type Snapshot,
} from "../src/platform/encounter/model";

const token = { scene: "private-scene", x: 2, y: 4, hidden: false };
const hero = { id: "a", name: "旅人", npc: false, token };
const foe = { id: "b", name: "守卫", npc: true, token: { ...token, x: 5, y: 8 } };
const roster = [hero, foe];
const snapshot: Snapshot = {
  version: 8,
  board: true,
  boardVersion: 0,
  paused: false,
  mode: "npc",
  current: foe.id,
  round: 3,
  log: [],
  reason: "",
  roster,
  fighters: roster.map(({ token, ...seat }) => ({
    ...seat,
    x: token.x,
    y: token.y,
    faction: seat.name,
    initiative: 7,
    surprised: false,
    disabled: false,
    dead: false,
  })),
};
const controls = { busy: false, send: async () => true, edition: "2024" };
function battle(changes: Partial<Snapshot> = {}, host = true) {
  return renderToStaticMarkup(
    createElement(Battle, { ...controls, host, snapshot: { ...snapshot, ...changes } }),
  );
}

test("棋盘开战只提交席位、阵营和突袭；开战、推进、改模式与恢复锁定沙盘版本", () => {
  const rows = mergeRoster(roster, [], true);
  const fighters = participants([{ ...rows[1], surprised: true, x: "" }, rows[0]], true);
  assert.deepEqual(fighters, [
    { id: "b", faction: "敌方", surprised: true },
    { id: "a", faction: "冒险者", surprised: false },
  ]);
  assert.ok(Array.isArray(fighters));
  const locked: Command[] = [
    { op: "start", mode: "manual", fighters },
    { op: "next" },
    { op: "mode", mode: "npc" },
    { op: "pause", paused: false, mode: "manual" },
  ];
  for (const cmd of locked) {
    assert.deepEqual(commandBody(snapshot, cmd), { ...cmd, version: 8, boardVersion: 0 });
    assert.deepEqual(commandBody({ ...snapshot, board: false }, cmd), { ...cmd, version: 8 });
  }
  const free: Command[] = [
    { op: "narrate", kind: "intent", text: "交涉" },
    { op: "pause", paused: true },
    { op: "exit" },
  ];
  for (const cmd of free) assert.deepEqual(commandBody(snapshot, cmd), { ...cmd, version: 8 });
});

test("轮询更新棋子且保留 DM 选择；跨场、重叠、隐藏或移除的已选棋子阻止开战", () => {
  const rows = mergeRoster(roster, [], true);
  rows[0].surprised = true;
  for (const [next, reason] of [
    [{ ...token, scene: "other" }, /同一场景/],
    [token, /重叠/],
    [{ ...token, hidden: true }, /显示棋子/],
    [undefined, /显示棋子/],
  ] as const) {
    const seat = { id: "b", name: "守卫", npc: true, ...(next && { token: next }) };
    const updated = mergeRoster([hero, seat], rows, true);
    assert.equal(updated[0].surprised, true);
    assert.equal(updated[1].token, next);
    assert.match(String(participants(updated, true)), reason);
  }
});

test("准备战斗时不再手填沙盘坐标，未放置和隐藏的棋子默认不选中", () => {
  const seats = [
    ...roster,
    { id: "c", name: "未登场", npc: true },
    { ...foe, id: "d", token: { ...token, hidden: true } },
  ];
  const html = renderToStaticMarkup(
    createElement(Setup, { ...controls, snapshot: { ...snapshot, roster: seats } }),
  );
  assert.match(html, /参战 2\/4/);
  assert.match(html, /场景 1 · \(5, 8\)/);
  assert.match(html, /尚未落子/);
  assert.match(html, /棋子已隐藏/);
  assert.doesNotMatch(html, /inputMode|private-scene|独立于沙盘/i);
});

test("按当前角色到其他棋子的对角距离显示尺数，仅主持可见；隐藏当前角色仍可显示战况", () => {
  const html = battle();
  assert.match(html, /相距 20 尺/);
  assert.match(html, /暂停战斗/);
  assert.match(html, /不自动走棋/);
  assert.doesNotMatch(html, /调整位置|独立于沙盘/);
  const player = battle(
    { current: "hidden", fighters: [snapshot.fighters[0]], boardIssue: "私密详情" },
    false,
  );
  assert.match(player, /旅人/);
  assert.doesNotMatch(player, /相距|\(2, 4\)|button|select|私密详情|守卫/);
});

test("暂停时保留原回合并允许手动接管；异常棋盘不可继续，仍可暂停或退战", () => {
  const paused = battle({ paused: true });
  assert.match(paused, /战斗已暂停/);
  assert.match(paused, /恢复战斗/);
  assert.match(paused, /切手动并恢复/);
  assert.doesNotMatch(paused, /下一回合|select/);
  const boardIssue = "请恢复参战棋子";
  for (const paused of [false, true]) {
    const issue = battle({ boardIssue, paused });
    assert.match(issue, /请恢复参战棋子/);
    assert.match(issue, paused ? /disabled="">恢复战斗/ : /disabled="">下一回合/);
    assert.match(issue, /class="p-btn">离开战斗轮/);
    assert.doesNotMatch(issue, /相距|select/);
  }
  assert.match(battle({ paused: true, board: false }), /调整位置/);
  assert.doesNotMatch(battle({ paused: undefined, board: undefined }), /暂停战斗/);
});
