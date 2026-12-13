import { oldInn, pawn } from "./inn";
import { emptyScene, sheetStride, at, type Scene, type Portal } from "./model";
import { terrainSlot } from "./terrain";
import { makeRoom } from "./scenes";
import { oriented } from "./transform";
export function demo() {
  const inn = oldInn(),
    loft = emptyScene("阁楼 · 阅览室", 18, 12),
    garden = emptyScene("月桂庭院", 23, 15);
  const terrain = terrainSlot * sheetStride + 1;
  function put(m: Scene, x: number, y: number, tile: number, block = true) {
    const i = at(m, { x, y });
    m.objects[i] = tile;
    m.blocked[i] = block ? 1 : 0;
  }
  for (let x = 0; x < loft.width; x++)
    for (let y = 0; y < loft.height; y++) {
      const i = at(loft, { x, y });
      loft.ground[i] = terrain + 11;
      if (x === 0 || y === 0 || x === 17 || y === 11) put(loft, x, y, 11);
      if (x > 3 && x < 14 && y > 2 && y < 9) loft.rugs[i] = terrain + 4;
      if (y === 1 && x > 0 && x < 17) put(loft, x, y, x % 4 === 0 ? 40 : 16);
    }
  for (const x of [5, 10])
    for (const y of [4, 7]) {
      for (let i = 0; i < 3; i++) put(loft, x + i, y, 26 + i);
      put(loft, x + 1, y + 1, 30);
      put(loft, x + 1, y - 1, oriented(30, 2));
      loft.props[at(loft, { x: x + 1, y })] = 24;
    }
  for (const x of [1, 16]) for (const y of [2, 9]) put(loft, x, y, 21);
  put(loft, 2, 9, 15, false);
  loft.pawns = [pawn("reader", "读者", 1, 8, 5)];
  for (let y = 0; y < garden.height; y++)
    for (let x = 0; x < garden.width; x++) {
      const i = at(garden, { x, y });
      garden.ground[i] = (x * 5 + y * 7) % 9 === 1 ? 6 : 5;
      if (!x || !y || x === 22 || y === 14) put(garden, x, y, [33, 31, 32][(x + y * 2) % 3]);
      if ((x >= 10 && x <= 12 && y >= 2 && y <= 13) || (y >= 6 && y <= 8 && x >= 2 && x <= 20))
        garden.rugs[i] = terrain + 14;
      if (x >= 3 && x <= 7 && y >= 2 && y <= 4) {
        garden.rugs[i] = terrain;
        garden.blocked[i] = 1;
      }
      if (x >= 15 && x <= 19 && y >= 10 && y <= 12) garden.rugs[i] = terrain + 12;
    }
  for (const x of [2, 8, 14, 20]) for (const y of [5, 9]) put(garden, x, y, 35);
  for (let x = 14; x <= 20; x++) {
    put(garden, x, 2, terrain + 9);
    if (x !== 17) put(garden, x, 4, 32);
  }
  for (const x of [3, 5, 7]) {
    put(garden, x, 11, 33);
    put(garden, x, 12, 32);
  }
  put(garden, 11, 1, 39, false);
  put(garden, 17, 11, 36);
  put(garden, 17, 12, 30);
  function link(
    m: Scene,
    kind: Portal["kind"],
    name: string,
    x: number,
    y: number,
    target: string,
    a: number,
    b: number,
  ) {
    (m.portals ??= []).push({ kind, name, x, y, target, to: { x: a, y: b } });
  }
  link(inn, "stairs", "阁楼楼梯", 20, 10, "loft", 2, 9);
  link(loft, "stairs", "下楼", 2, 9, "inn", 20, 10);
  link(inn, "door", "庭院门", 12, 11, "garden", 11, 1);
  link(garden, "door", "旅馆正门", 11, 1, "inn", 12, 11);
  link(garden, "gate", "月桂小径", 17, 3, "loft", 15, 9);
  link(loft, "gate", "庭院捷径", 15, 9, "garden", 17, 3);
  inn.pawns[0].sprite = "lpc1:female:bob:cardigan:pants:boots:1:1:6:0";
  return {
    active: "inn",
    rooms: [makeRoom(inn, "inn"), makeRoom(loft, "loft"), makeRoom(garden, "garden")],
  };
}
