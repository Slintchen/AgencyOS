import { pawn } from "../../inn";
import { at, emptyScene, objectStamp, sheetStride, type Scene } from "../../model";

function row(m: Scene, x: number, y: number, ...tiles: number[]) {
  tiles.forEach((tile, dx) => {
    const i = at(m, { x: x + dx, y });
    m.objects[i] = tile;
    m.blocked[i] = Number(tile !== 0 && tile !== 39);
  });
}

function carpet(m: Scene, left: number, top: number, right: number, bottom: number) {
  for (let y = top; y <= bottom; y++) {
    for (let x = left; x <= right; x++) {
      const col = x === left ? 0 : x === right ? 2 : 1;
      const band = y === top ? 0 : y === bottom ? 2 : 1;
      m.rugs[at(m, { x, y })] = 41 + band * 3 + col;
    }
  }
}

function furnishedRoom(name: string, width: number, height: number, floor: number, wall: number) {
  const m = emptyScene(name, width, height);
  m.ground.fill(floor);
  row(m, 0, 0, ...Array(width).fill(14));
  row(m, 0, height - 1, ...Array(width).fill(wall));
  for (let y = 1; y < height - 1; y++) {
    row(m, 0, y, wall);
    row(m, width - 1, y, wall);
  }
  return m;
}

// Stamp a complete item from the built-in investigation / period interiors atlases.
function furniture(m: Scene, x: number, y: number, slot: number, col: number) {
  const stamp = objectStamp(slot * sheetStride + col + 1);
  for (let dy = 0; dy < stamp.height; dy++) {
    row(
      m,
      x,
      y + dy,
      ...Array.from({ length: stamp.width }, (_, dx) => stamp.tile + dy * stamp.columns + dx),
    );
  }
}

export function corridor() {
  const m = emptyScene("旧旅馆 · 西侧长廊", 25, 9);
  m.ground.fill(2);
  row(m, 0, 0, ...Array(25).fill(14));
  row(
    m,
    0,
    1,
    11,
    16,
    16,
    40,
    11,
    12,
    13,
    12,
    11,
    40,
    16,
    16,
    17,
    16,
    16,
    40,
    11,
    12,
    13,
    12,
    11,
    40,
    16,
    16,
    11,
  );
  for (let y = 2; y <= 6; y++) {
    m.ground.fill(1, y * 25, (y + 1) * 25);
    row(m, 0, y, 11);
    if (y !== 4) row(m, 24, y, 11);
  }
  row(
    m,
    0,
    7,
    11,
    11,
    11,
    40,
    11,
    12,
    11,
    12,
    11,
    40,
    11,
    11,
    11,
    11,
    11,
    40,
    11,
    12,
    11,
    12,
    11,
    40,
    11,
    11,
    11,
  );
  row(m, 0, 8, ...Array(25).fill(14));
  carpet(m, 1, 3, 23, 5);
  for (const x of [1, 8, 16, 23]) row(m, x, 2, 21);
  for (const x of [3, 21]) {
    row(m, x, 2, 25);
    m.props[at(m, { x, y: 2 })] = 24;
  }
  row(m, 1, 6, 19, 38, 0, 21);
  row(m, 7, 6, 26, 27, 28);
  row(m, 15, 6, 26, 27, 28);
  row(m, 20, 6, 21, 0, 19, 19);
  // The map action can remove a prop, not edit the collision layer.
  m.props[at(m, { x: 24, y: 4 })] = 39;
  m.pawns = [
    {
      ...pawn("hero", "调查员", 0, 3, 4),
      sprite: "pack1:agencyos-64px:标准:body1.top2.hair1.hat1:.5a3a22....",
    },
    pawn("watcher", "守夜人", 2, 6, 3),
  ];
  return m;
}

export function cell() {
  const m = furnishedRoom("地下牢房 · 醒来", 15, 9, 3, 14);
  for (let y = 1; y < 7; y += 2) furniture(m, 6, y, 10016, 7);
  row(m, 6, 7, 14);
  row(m, 1, 1, 22, 25, 0, 12, 0);
  row(m, 1, 2, 23);
  row(m, 1, 7, 19, 38);
  row(m, 7, 1, 40, 11, 16, 16, 11, 40, 11);
  row(m, 8, 2, 26, 27, 28);
  row(m, 9, 3, 30);
  row(m, 13, 6, 38);
  row(m, 14, 4, 39);
  m.lights = [{ x: 7, y: 2, range: 5, angle: 360, facing: 0, on: true }];
  m.spawns = [{ x: 4, y: 4, group: "牢房内" }];
  m.pawns = [
    {
      ...pawn("guard", "看守", 2, 11, 6),
      hidden: true,
      sprite: "pack1:agencyos-64px:标准:body1.top3.hair4.hat1:.2c5aa8.b04a5a...",
    },
  ];
  return m;
}

// Keep both versions of the room spatially identical. There is only one pair of
// NPCs; the timeout moves them instead of pre-populating a duplicate body.
export function study(after: boolean) {
  const m = furnishedRoom(after ? "案发后的现场" : "维多利亚书房 · 案发现场", 16, 12, 2, 11);
  carpet(m, 4, 4, 11, 8);
  for (const x of [1, 2, 12, 13, 14]) furniture(m, x, 1, 10017, 0);
  furniture(m, 4, 1, 10017, 11);
  furniture(m, 7, 1, 10017, 3);
  furniture(m, 10, 1, 10017, 7);
  furniture(m, 1, 5, 10017, 1);
  furniture(m, 2, 8, 10017, 6);
  furniture(m, 13, 8, 10017, 5);
  row(m, 7, 11, 39);
  row(m, 15, 6, 39);
  m.spawns = [{ x: 7, y: 9, group: "书房入口" }];
  if (after) {
    m.spawns.push({ x: 9, y: 6, group: "倒地位置" });
  } else {
    m.portals = [
      { x: 15, y: 6, name: "书房侧门", kind: "door", target: "escape", to: { x: 2, y: 4 } },
    ];
    m.pawns = [
      {
        ...pawn("suspect", "嫌疑人", 2, 5, 4),
        facing: 2,
        sprite: "pack1:agencyos-64px:标准:body1.top5.hair2.cloak1:.1c1e26...1b1e26.",
      },
      {
        ...pawn("victim", "受害者", 1, 9, 6),
        facing: 1,
        sprite: "pack1:agencyos-64px:标准:body1.top3.hair4.glasses1:.6e4730....",
      },
    ];
  }
  return m;
}

export function escapeHall() {
  const m = furnishedRoom("书房侧门 · 逃离通道", 12, 7, 3, 14);
  row(m, 0, 4, 39);
  row(m, 1, 1, 40, 14, 12, 14, 14, 40, 14, 12, 14, 14);
  row(m, 8, 5, 19, 38, 19);
  row(m, 10, 2, 15);
  m.spawns = [{ x: 2, y: 4, group: "侧门外" }];
  return m;
}
