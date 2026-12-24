import assert from "node:assert/strict";
import test from "node:test";
import type { RulesModule } from "../src/platform/types";
import type { LiveScene, View } from "../src/platform/tactical-map/live";
import { emptyScene } from "../src/platform/tactical-map/model";
import type { TacticalTable } from "../src/platform/tactical-map/presentation";
import {
  encounterGrid,
  pieceDrag,
  pieceEdition,
  pieceRows,
  placement,
} from "../src/platform/tactical-map/pieces/placement";

const module = {
  id: "dnd5e",
  state: "running",
  capabilities: ["dnd5e.board-encounter-v1"],
  tables: { generic: true, features: { tacticalMap: true, autoCombat: false } },
  sheets: {
    format: 1,
    kinds: ["2014", "2024"].map((ruleSet) => ({
      id: `adventurer${ruleSet}`,
      hostSeat: true,
      ruleSet,
    })),
  },
} as RulesModule;
const table: TacticalTable = {
  id: "table",
  module: "dnd5e",
  title: "沙盘",
  status: "recruiting",
  version: 1,
  ruleSet: "2024",
  access: { host: true },
  players: [],
};
const enabled = () => true;

test("非战斗桌两版均可摆棋；玩家和只读回顾能测距但没有棋子盒", () => {
  for (const ruleSet of ["2014", "2024"]) {
    for (const status of ["recruiting", "active"] as const) {
      const room = { ...table, ruleSet, status };
      assert.equal(pieceEdition(room, module, enabled), ruleSet);
      const player = { ...room, access: { host: false } };
      assert.ok(encounterGrid(player, module));
      assert.equal(pieceEdition(player, module, enabled), undefined);
    }
  }
  const ended = { ...table, status: "ended" as const };
  assert.ok(encounterGrid(ended, module));
  assert.equal(pieceEdition(ended, module, enabled), undefined);
});

test("拒绝旧能力、异模块、无主持卡种、未知版和协议不完整的棋子盒", () => {
  for (const rules of [
    undefined,
    { ...module, capabilities: [] },
    { ...module, state: "failed" as const },
    { ...module, id: "another" },
    { ...module, tables: { ...module.tables, features: undefined } },
  ]) {
    assert.ok(!encounterGrid(table, rules));
    assert.equal(pieceEdition(table, rules, enabled), undefined);
  }
  const sheets = module.sheets!;
  for (const bad of [null, { ...sheets, format: 2 }, { ...sheets, kinds: [sheets.kinds[0]] }])
    assert.equal(pieceEdition(table, { ...module, sheets: bad }, enabled), undefined);
  for (const ruleSet of [undefined, "", "future"])
    assert.equal(pieceEdition({ ...table, ruleSet }, module, enabled), undefined);
  for (const missing of [
    "tables.tactical-v1",
    "tables.rule-sets-v1",
    "sheets.creation-v1",
    "sheets.npc-seats-v1",
  ])
    assert.equal(
      pieceEdition(table, module, (feature) => feature !== missing),
      undefined,
    );
});

test("拖动仅传一次性句柄；不能跨棋盘、跨版本、重放或以真实卡号代替", () => {
  const drag = pieceDrag();
  const id = "hidden-owl";
  const scope = "room:host:session:2024:scene:2";
  const key = drag.begin(scope, id);
  assert.ok(key.length <= 128 && !key.includes(id) && !key.includes(scope));
  assert.equal(pieceDrag().take(scope, key), undefined);
  assert.equal(drag.take(scope, key), id);
  assert.equal(drag.take(scope, key), undefined);
  assert.equal(drag.take("room:host:session:2024:scene:3", drag.begin(scope, id)), undefined);
  const other = drag.begin(scope, id);
  assert.equal(drag.take(scope, id), undefined);
  assert.equal(drag.take(scope, other), undefined);
  const cancelled = drag.begin(scope, id);
  drag.end();
  assert.equal(drag.take(scope, cancelled), undefined);
});

const scene: LiveScene = { ...emptyScene("入口", 8, 6), id: "gate" };
scene.pawns.push({
  id: "owl",
  name: "灰鸮",
  x: 3,
  y: 5,
  player: false,
  portrait: 0,
  hidden: true,
  locked: false,
});
const view = {
  settings: { enabled: true },
  cards: [
    { id: "pc", name: "游侠", owner: "owner" },
    { id: "owl", name: "灰鸮" },
    { id: "second", name: "灰鸮" },
  ],
  scenes: [scene],
} as View;

test("点选和拖放只部署当前已入桌卡，忽略额外字段、不接受越界或过时落点", () => {
  const point = { x: 0, y: 5, id: "fake", op: "overwrite", scene: "wrong" };
  for (const id of ["pc", "owl", "second"])
    assert.deepEqual(placement(view, scene, id, point), {
      op: "deploy",
      id,
      scene: "gate",
      x: 0,
      y: 5,
    });
  assert.equal(placement(view, scene, "fake", point), undefined);
  assert.equal(placement({ ...view, cards: [] }, scene, "owl", point), undefined);
  assert.equal(placement(view, { ...scene }, "owl", point), undefined);
  const off = { ...view, settings: { ...view.settings, enabled: false } };
  assert.equal(placement(off, scene, "owl", point), undefined);
  for (const x of [NaN, Infinity, -1, 0.4, 8])
    assert.equal(placement(view, scene, "owl", { x, y: 3 }), undefined);
});

test("同名棋子按原卡序辨识，置顶新卡，区分隐藏和待部署，不展示未入座棋子", () => {
  const rows = pieceRows(view, "second", "灰鸮");
  assert.deepEqual(
    rows.map((row) => [row.id, row.number, row.where]),
    [
      ["second", 3, "待部署"],
      ["owl", 2, "隐藏 · 入口 (3, 5)"],
    ],
  );
  assert.deepEqual(
    pieceRows(view, "", " NPC ").map((row) => row.id),
    ["owl", "second"],
  );
  assert.deepEqual(
    pieceRows(view, "", "玩家").map((row) => row.id),
    ["pc"],
  );
  assert.deepEqual(pieceRows({ ...view, cards: [] }, "owl", ""), []);
});
