import test from "node:test";
import assert from "node:assert/strict";
import { neighborsMask, terrainSlot } from "../src/platform/tactical-map/terrain.ts";
import { recommendedLayer, restoreScene } from "../src/platform/tactical-map/model.ts";

test("a laptop and desk stack over a legacy floor, independently erasable", () => {
  const base = emptyScene("test", 2, 2);
  base.ground[0] = 1;
  const before = JSON.parse(JSON.stringify(base));
  delete before.rugs;
  delete before.props;
  const restored = restoreScene(before);
  const desk = 10001 * sheetStride + 1,
    computer = desk + 48;
  const withDesk = paint(restored, recommendedLayer(desk)!, "brush", single(desk), origin, origin);
  const full = paint(
    withDesk,
    recommendedLayer(computer)!,
    "brush",
    single(computer),
    origin,
    origin,
  );
  assert.deepEqual([full.ground[0], full.objects[0], full.props[0]], [1, desk, computer]);
  assert.deepEqual(paint(full, "props", "erase", single(0), origin, origin), withDesk);
});
test("terrain joins on all sides, excludes gaps and does not wrap across rows", () => {
  const a = terrainSlot * sheetStride + 1;
  const grid = Array(9).fill(a);
  assert.equal(neighborsMask(grid, 4, 3), 255);
  grid[0] = a + 1;
  assert.equal(neighborsMask(grid, 4, 3), 239);
  grid[1] = 0;
  assert.equal(neighborsMask(grid, 4, 3), 206);
  assert.equal(neighborsMask(grid, 5, 3) & 2, 0);
  assert.equal(neighborsMask(grid, 3, 3) & 8, 0);
});
import {
  arrive,
  hopAt,
  spriteBox,
  stepsAt,
  walkAt,
  type Walk,
} from "../src/platform/tactical-map/motion.ts";
import { oldInn, pawn } from "../src/platform/tactical-map/inn.ts";
import {
  at,
  change,
  emptyScene,
  movePawn,
  paint,
  route,
  sheetStride,
  single,
  startHistory,
  visibleScene,
  walkedPath,
  type Point,
} from "../src/platform/tactical-map/model.ts";

const origin = { x: 0, y: 0 };
const goal = { x: 2, y: 0 };

test("pixel grid: normal and oversized art share the same pivot", () => {
  assert.deepEqual(spriteBox({ x: 24, y: 48 }, 48, 1), { left: -8, top: -8, size: 64 });
  for (const ratio of [1, 1.25, 1.5, 2]) {
    const center = { x: 82.2, y: 65.8 };
    const normal = spriteBox(center, 48, ratio, 64, 62),
      large = spriteBox(center, 48, ratio, 192, 62);
    assert.equal((normal.size * ratio) % 64, 0);
    assert.equal(
      Math.round((normal.top + normal.size / 2) * ratio),
      Math.round((large.top + large.size / 2) * ratio),
    );
    assert.equal(
      Math.round((normal.top + (normal.size * 62) / 64) * ratio),
      Math.round(center.y * ratio),
    );
  }
});

test("a walk follows corners and stays facing the last step", () => {
  const map = emptyScene("test", 3, 2);
  map.pawns = [{ ...pawn("a", "test", 0, 0, 0), sprite: "elf.png" }];
  map.blocked[1] = 1;
  const steps = route(map, "a", goal, "player", false)!;
  assert.deepEqual(walkAt(steps, 90), { x: 0, y: 0.5, row: 0, column: 0 });
  assert.deepEqual(walkAt(steps, 270), { x: 0.5, y: 1, row: 2, column: 2 });
  assert.equal(walkAt(steps, 720), undefined);
  // 2x speed finishes the same path in half the time.
  assert.deepEqual(walkAt(steps, 45, 2), { x: 0, y: 0.5, row: 0, column: 0 });
  assert.equal(walkAt(steps, 360, 2), undefined);
  // Shock hop rises above 0 and settles back down after 440ms.
  assert.ok((hopAt(140) ?? 0) > 0.35);
  assert.equal(hopAt(440), undefined);
  assert.equal(movePawn(map, "a", goal, "player", false).pawns[0].facing, 3);
});

test("a table move walks once the table shows it, and only a walk walks", () => {
  const before = emptyScene("test", 3, 2);
  before.pawns = [{ ...pawn("a", "test", 0, 0, 0), sprite: "elf.png" }];
  before.blocked[1] = 1;
  const path = route(before, "a", goal, "player", false)!;
  const walks = new Map<string, Walk>();
  // A move made here waits for the table, then walks the route that was asked for.
  walks.set("a", { path, queued: 0 });
  assert.equal(stepsAt(walks, 50).size, 0);
  arrive(walks, before, movePawn(before, "a", goal, "player", false), 100, () => true);
  assert.deepEqual(stepsAt(walks, 190).get("a"), walkAt(path, 90));
  assert.equal(stepsAt(walks, 820).size, 0);
  assert.equal(walks.size, 0);
  // A move made elsewhere walks only when the table says it set out from where it was shown.
  const there = (from?: Point) => ({
    ...before,
    pawns: [{ ...before.pawns[0], ...goal, from }],
  });
  arrive(walks, before, there(), 0, () => true);
  arrive(walks, before, there({ x: 0, y: 1 }), 0, () => true);
  assert.equal(walks.size, 0);
  arrive(walks, before, there(origin), 0, () => true);
  assert.deepEqual(walks.get("a")?.path, path);
  // A move asked for long ago, or one the table finished elsewhere, does not walk its route.
  walks.set("a", { path, queued: 0 });
  arrive(walks, before, movePawn(before, "a", goal, "player", false), 6000, () => true);
  assert.equal(walks.size, 0);
  walks.set("a", { path: path.slice(0, 2), queued: 0 });
  arrive(walks, before, there(origin), 100, () => true);
  assert.deepEqual(walks.get("a")?.path, path);
  walks.set("a", { path, queued: 0 });
  arrive(walks, before, there(origin), 100, () => false);
  assert.equal(walks.size, 0);
  // Someone else's pawn may walk where this viewer may not lead it.
  const fogged = {
    ...before,
    fog: [2, 2, 2, 2, 0, 2],
    pawns: [{ ...before.pawns[0], locked: true }],
  };
  assert.equal(route(fogged, "a", goal, "player", false), null);
  assert.deepEqual(walkedPath(fogged, "a", goal), path);
  assert.equal(walkedPath(fogged, "a", { x: 3, y: 0 }), null);
});

test("a drag is one history entry, preserves other layers and clips a stamp at the border", () => {
  const base = emptyScene("桌面", 3, 2);
  const line = paint(base, "blocked", "brush", single(7), origin, goal);
  assert.deepEqual(line.blocked, [1, 1, 1, 0, 0, 0]);
  assert.equal(line.ground, base.ground);
  const stamp = { tile: sheetStride + 1, columns: 16, width: 2, height: 2 };
  const edge = paint(line, "objects", "brush", stamp, goal, goal);
  assert.deepEqual(edge.objects, [0, 0, 4097, 0, 0, 4113]);
  assert.equal(edge.blocked, line.blocked);
  assert.deepEqual(paint(edge, "blocked", "erase", stamp, origin, goal).blocked, base.blocked);
  const undo = change(change(startHistory(base), line), "undo");
  assert.equal(undo.scene, base);
  assert.equal(change(undo, "redo").scene, line);
  assert.equal(change(undo, edge).future.length, 0);
});

test("rectangle repeats the stamp, flood fill cannot wrap between rows", () => {
  const map = emptyScene("走廊", 3, 2);
  const stamp = { tile: 1, columns: 5, width: 2, height: 2 };
  const tiled = paint(map, "ground", "rect", stamp, { x: 2, y: 1 }, origin);
  assert.deepEqual(tiled.ground, [1, 2, 1, 6, 7, 6]);
  const divided = paint(map, "ground", "rect", single(2), { x: 1, y: 0 }, { x: 1, y: 1 });
  assert.deepEqual(
    paint(divided, "ground", "fill", single(9), origin, origin).ground,
    [9, 2, 0, 9, 2, 0],
  );
  assert.equal(paint(divided, "ground", "fill", single(0), origin, origin), divided);
});

test("grid respects occupancy; free movement permits overlap but keeps bounds and control", () => {
  const map = emptyScene("试跑", 3, 2);
  map.pawns = [pawn("a", "访客", 0, 0, 0), pawn("b", "老板", 2, 1, 0)];
  assert.equal(route(map, "a", goal, "player", false)?.length, 5);
  map.blocked[4] = 1;
  assert.equal(route(map, "a", goal, "player", false), null);
  assert.equal(movePawn(map, "a", { x: 3, y: 0 }, "player", true), map);
  assert.equal(movePawn(map, "a", { x: 1, y: 0 }, "host", false), map);
  assert.equal(movePawn(map, "a", { x: 1, y: 0 }, "host", true).pawns[0].x, 1);
  assert.equal(movePawn(map, "b", goal, "player", true), map);
  assert.equal(movePawn(map, "a", goal, "player", true).pawns[0].x, 2);
  assert.equal(map.pawns[0].x, 0);
  map.pawns[0].locked = true;
  assert.equal(movePawn(map, "a", goal, "host", true), map);
  assert.equal(movePawn(map, "a", goal, "player", true), map);
});

test("hidden pawns neither appear nor influence player routing", () => {
  const map = emptyScene("试跑", 3, 1);
  map.pawns = [pawn("a", "访客", 0, 0, 0), { ...pawn("b", "隐", 0, 1, 0), hidden: true }];
  const player = visibleScene(map, "player");
  assert.deepEqual(
    player.pawns.map((p) => p.id),
    ["a"],
  );
  assert.equal(route(map, "b", goal, "player", true), null);
  assert.deepEqual(
    route(map, "a", goal, "player", false),
    route(player, "a", goal, "player", false),
  );
  assert.equal(route(player, "a", goal, "player", false)?.length, 3);
  assert.equal(map.pawns.length, 2);
});

test("inn has independent copies and walkable routes to both rooms and outside", () => {
  const inn = oldInn();
  for (const p of inn.pawns) assert.equal(inn.blocked[at(inn, p)], 0);
  for (const dest of [
    { x: 6, y: 3 },
    { x: 17, y: 4 },
    { x: 12, y: 13 },
  ])
    assert.ok(route(inn, "1", dest, "player", false));
  inn.ground[0] = 0;
  assert.notEqual(oldInn().ground[0], 0);
});
