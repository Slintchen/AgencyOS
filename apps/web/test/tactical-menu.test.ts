import test from "node:test";
import assert from "node:assert/strict";
import { emptyScene } from "../src/platform/tactical-map/model.ts";
import {
  cellMenu,
  place,
  step,
  type MenuEntry,
  type MenuItem,
} from "../src/platform/tactical-map/menu.ts";
import type { LiveScene } from "../src/platform/tactical-map/live.ts";

const view = { width: 1000, height: 800 };
const cursor = (x: number, y: number) => ({ left: x, right: x, top: y, bottom: y });

test("a menu opens at the pointer and turns back from the window's edges", () => {
  const size = { width: 200, height: 300 };
  assert.deepEqual(place(cursor(100, 100), size, view), { left: 100, top: 100 });
  assert.deepEqual(place(cursor(900, 700), size, view), { left: 700, top: 400 });
  // A submenu goes beside its line, on the left when the right has no room.
  const line = { left: 600, right: 800, top: 120, bottom: 150 };
  assert.deepEqual(place(line, size, view), { left: 400, top: 120 });
  assert.deepEqual(place({ ...line, left: 100, right: 300 }, size, view), { left: 300, top: 120 });
  // Taller than the window: it starts at the top margin and scrolls.
  assert.deepEqual(place(cursor(50, 700), { width: 200, height: 900 }, view), {
    left: 50,
    top: 4,
  });
});

test("arrow keys skip separators and disabled lines and wrap around", () => {
  const items: MenuItem[] = [{ label: "a" }, "-", { label: "b", disabled: true }, { label: "c" }];
  assert.equal(step(items, -1, 1), 0);
  assert.equal(step(items, 0, 1), 3);
  assert.equal(step(items, 3, 1), 0);
  assert.equal(step(items, 0, -1), 3);
  assert.equal(step(items, items.length, -1), 3);
  assert.equal(step(["-", { label: "x", disabled: true }], -1, 1), -1);
});

function scene(): LiveScene {
  const m = { ...emptyScene("大厅", 4, 3), id: "hall" };
  m.spawns = [
    { x: 0, y: 0, group: "后门" },
    { x: 1, y: 0, group: "入口" },
    { x: 2, y: 0, group: "入口" },
  ];
  return m;
}
const entry = (items: MenuItem[], label: string) =>
  items.find((i): i is MenuEntry => i !== "-" && i.label === label)!;
const labels = (items: MenuItem[] = []) => items.map((i) => (i === "-" ? "-" : i.label));
const players = [
  { id: "p1", displayName: "阿青" },
  { id: "p2", displayName: "白露" },
];

test("the cell menu offers what the cell does not have yet and sends cell actions", () => {
  const sent: unknown[][] = [],
    asked: unknown[] = [],
    remembered: string[] = [];
  const menu = (m: LiveScene, point = { x: 3, y: 2 }, who = players) =>
    cellMenu({
      scene: m,
      point,
      players: who,
      colors: new Map([
        ["入口", "#87c7ff"],
        ["后门", "#ffb35c"],
      ]),
      current: "楼梯",
      cell: (kind, patch) => sent.push(patch ? [kind, patch] : [kind]),
      remember: (g) => remembered.push(g),
      more: (field) => asked.push(field),
    });
  const plain = menu(scene());
  assert.deepEqual(labels(plain), [
    "隐藏物件和摆件",
    "仅向某位玩家揭示",
    "遮挡视线",
    "-",
    "临时摆放",
    "光源",
    "-",
    "集结点",
    "-",
    "场景格设置…",
  ]);
  entry(plain, "隐藏物件和摆件").run!();
  entry(plain, "遮挡视线").run!();
  entry(entry(plain, "临时摆放").items!, "移除摆件").run!();
  entry(entry(plain, "光源").items!, "半径 6 格").run!();
  assert.deepEqual(sent, [["hide"], ["wall"], ["prop", { tile: 0 }], ["light", { range: 6 }]]);
  assert.equal(entry(plain, "光源").hint, undefined);
  assert(!labels(entry(plain, "光源").items).includes("移除光源"));
  // Rally groups in the map's colour order, then the one the host used last, still empty.
  const rally = entry(plain, "集结点").items!;
  assert.deepEqual(labels(rally), ["入口", "后门", "楼梯", "新分组…"]);
  assert.deepEqual(
    rally.slice(0, 3).map((g) => g !== "-" && [g.swatch, g.hint]),
    [
      ["#87c7ff", "2 个"],
      ["#ffb35c", "1 个"],
      [undefined, "新"],
    ],
  );
  sent.length = 0;
  entry(rally, "楼梯").run!();
  entry(rally, "新分组…").run!();
  entry(plain, "场景格设置…").run!();
  assert.deepEqual(sent, [["spawn", { group: "楼梯" }]]);
  assert.deepEqual(remembered, ["楼梯"]);
  assert.deepEqual(asked, ["group", undefined]);
  assert(entry(menu(scene(), { x: 3, y: 2 }, []), "仅向某位玩家揭示").disabled);
});

test("the cell menu shows what the cell has and undoes it", () => {
  const sent: unknown[][] = [],
    asked: unknown[] = [];
  const m = scene();
  const i = m.width + 1;
  m.secrets = [i];
  m.opaque = Array(m.width * m.height).fill(0);
  m.opaque[i] = 1;
  m.lights = [{ x: 1, y: 1, range: 6, angle: 360, facing: 0, on: true }];
  m.spawns!.push({ x: 1, y: 1, group: "后门" });
  m.privateItems = [{ i, users: ["p1"] }];
  const items = cellMenu({
    scene: m,
    point: { x: 1, y: 1 },
    players,
    current: "入口",
    cell: (kind, patch) => sent.push(patch ? [kind, patch] : [kind]),
    remember: () => {},
    more: (field) => asked.push(field),
  });
  assert.deepEqual(labels(items).slice(0, 3), [
    "向全员揭示物件",
    "仅向某位玩家揭示",
    "允许视线穿过",
  ]);
  const shown = entry(items, "仅向某位玩家揭示").items!;
  assert.deepEqual(
    shown.map((u) => u !== "-" && [u.label, u.checked, !!u.disabled]),
    [
      ["阿青", true, true],
      ["白露", false, false],
    ],
  );
  const light = entry(items, "光源");
  assert.equal(light.hint, "6 格");
  assert(entry(light.items!, "半径 6 格").checked && entry(light.items!, "半径 6 格").disabled);
  const rally = entry(items, "集结点");
  assert.equal(rally.hint, "后门");
  assert(entry(rally.items!, "后门").checked);
  entry(items, "向全员揭示物件").run!();
  entry(items, "允许视线穿过").run!();
  entry(shown, "白露").run!();
  entry(light.items!, "其他半径…").run!();
  entry(light.items!, "移除光源").run!();
  entry(rally.items!, "移除集结点").run!();
  assert.deepEqual(sent, [
    ["reveal"],
    ["passage"],
    ["private", { user: "p2" }],
    ["removeLight"],
    ["removeSpawn"],
  ]);
  assert.deepEqual(asked, ["light"]);
});
