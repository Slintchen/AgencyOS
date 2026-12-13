import test from "node:test";
import assert from "node:assert/strict";
import {
  capture,
  place,
  eraseArea,
  bounds,
  editable,
  resizeScene,
  world,
  destination,
  travel,
} from "../src/platform/tactical-map/editor.ts";
import {
  emptyScene,
  maxSide,
  route,
  single,
  at,
  paint,
  sheetStride,
  objectStamp,
  visibleScene,
  startHistory,
  change,
} from "../src/platform/tactical-map/model.ts";
import {
  piece,
  footprint,
  rawTile,
  turn,
  orientation,
} from "../src/platform/tactical-map/transform.ts";
import { terrainLayer, terrainNames, neighborsMask } from "../src/platform/tactical-map/terrain.ts";
import { demo } from "../src/platform/tactical-map/demo.ts";
import { oldInn, pawn } from "../src/platform/tactical-map/inn.ts";
import {
  activeRoom,
  removeCurrent,
  serializeProject,
  restoreProject,
  editRoom,
} from "../src/platform/tactical-map/scenes.ts";

test("multi-layer overlap uses a snapshot, skips empty pixels and preserves omitted layers", () => {
  const scene = emptyScene("map", 6, 3);
  scene.objects.splice(0, 4, 11, 0, 13, 14);
  scene.blocked.splice(0, 3, 1, 0, 1);
  scene.ground.fill(4);
  const box = bounds({ x: 2, y: 0 }, { x: 0, y: 0 });
  const selected = capture(scene, box, ["objects", "blocked"]);
  const moved = place(
    eraseArea(scene, box, selected.layers),
    selected,
    { x: 1, y: 0 },
    false,
    true,
  );
  assert.deepEqual(moved.objects.slice(0, 4), [0, 11, 0, 13]);
  assert.deepEqual(moved.blocked.slice(0, 4), [0, 1, 0, 1]);
  assert.equal(moved.ground, scene.ground);
  assert.equal(place(scene, selected, { x: 1, y: 0 }, false).objects[2], 13);
  assert.equal(place(scene, selected, { x: 1, y: 0 }, true).objects[2], 0);
  assert.throws(() => place(scene, selected, { x: 4, y: 0 }, true));
  assert.equal(change(change(startHistory(scene), moved), "undo").scene, scene);
  assert.equal(editable("props", { props: true }, {}), false);
  assert.equal(editable("objects", {}, { objects: true }), false);
});
test("locked pawns stay, moved pawns keep identity, copies get new ids and occupied cells cancel a paste", () => {
  const m = oldInn();
  m.pawns[1].locked = true;
  const box = { x: 10, y: 5, width: 3, height: 4 };
  const c = capture(m, box, ["pawns"]);
  assert.equal(c.pawns.length, 1);
  const cleared = eraseArea(m, box, c.layers);
  assert.equal(cleared.pawns.length, 3);
  const p = { x: 0, y: 0 };
  assert.equal(place(cleared, c, p, false, true).pawns.at(-1)?.id, "1");
  assert.notEqual(place(m, c, p, false).pawns.at(-1)?.id, "1");
  assert.throws(() => place(m, c, box, false));
});
test("all eight transforms preserve a 3 by 2 stamp, including rotation and both flips", () => {
  const base = { tile: 1, width: 3, height: 2, columns: 10 };
  const expected = [
    [1, 2, 3, 11, 12, 13],
    [11, 1, 12, 2, 13, 3],
    [13, 12, 11, 3, 2, 1],
    [3, 13, 2, 12, 1, 11],
    [3, 2, 1, 13, 12, 11],
    [13, 3, 12, 2, 11, 1],
    [11, 12, 13, 1, 2, 3],
    [1, 11, 2, 12, 3, 13],
  ];
  expected.forEach((grid, op) => {
    const s = { ...base, op };
    const { width } = footprint(s);
    assert.deepEqual(
      grid.map((_, i) => rawTile(piece(s, i % width, Math.floor(i / width)))),
      grid,
    );
    for (const flip of ["flipX", "flipY"] as const) assert.equal(turn(turn(op, flip), flip), op);
    assert.equal(turn(turn(op, "flipX"), "flipY"), turn(turn(op, "rotate"), "rotate"));
  });
});
test("a rotated whole investigation object can be sampled and erased from any cell", () => {
  const base = emptyScene("map", 7, 7);
  const pos = { x: 2, y: 2 };
  for (let op = 0; op < 8; op++) {
    const stamp = { ...objectStamp(10018 * sheetStride + 1), op };
    const next = paint(base, "objects", "brush", stamp, pos, pos);
    assert.equal(next.objects.filter(Boolean).length, 6);
    next.objects.forEach((v, i) => {
      if (!v) return;
      assert.equal(orientation(v), op);
      const sample = objectStamp(v);
      assert.equal(sample.tile, stamp.tile);
      assert.equal(sample.op ?? 0, op);
      const p = { x: i % 7, y: Math.floor(i / 7) };
      assert.deepEqual(paint(next, "objects", "erase", sample, p, p), base);
    });
  }
});
test("nine canvas anchors carry actors, barriers, entrances, background origin and stable landing positions", () => {
  const m = activeRoom(demo()).history.scene;
  const pt = { x: 20, y: 10 };
  for (let anchor = 0; anchor < 9; anchor++) {
    const grow = resizeScene(m, m.width + 6, m.height + 4, anchor);
    const next = destination(grow, pt);
    assert.deepEqual(next, { x: 20 + 3 * (anchor % 3), y: 10 + 2 * Math.floor(anchor / 3) });
    assert.deepEqual(world(grow, next), pt);
    assert.equal(grow.objects[at(grow, next)], 15);
    assert.equal(grow.portals?.[0].x, next.x);
    const shrink = resizeScene(grow, m.width, m.height, anchor);
    assert.deepEqual(shrink, { ...m, origin: { x: 0, y: 0 } });
  }
  const crop = resizeScene(m, 4, 4, 0);
  assert.equal(crop.pawns.length, 0);
  assert.equal(crop.portals?.length, 0);
});
test("travel transfers a pawn once and never changes drafts or reveals destinations to player preview", () => {
  const p = demo(),
    inn = activeRoom(p),
    src = inn.history.scene;
  const stairs = src.portals![0];
  inn.run = { ...src, pawns: [{ ...src.pawns[0], x: 20, y: 10 }] };
  const loft = p.rooms[1];
  loft.history.scene = resizeScene(loft.history.scene, 20, 14, 8);
  const before = serializeProject(p);
  const result = travel(p, stairs, "1");
  const dest = activeRoom(result.project);
  assert.equal(dest.id, "loft");
  assert.equal(result.project.rooms[0].run?.pawns.length, 0);
  assert.equal(dest.run?.pawns.at(-1)?.x, 4);
  assert.equal(visibleScene(dest.run!, "player").portals, undefined);
  const back = travel(result.project, dest.run!.portals![0], result.id);
  assert.equal(back.project.active, "inn");
  assert.deepEqual(serializeProject(back.project), before);
  assert.equal(activeRoom(restoreProject(before)).run, null);
  loft.history.scene.blocked[4 + 11 * 20] = 1;
  assert.throws(() => travel(p, stairs, "1"));
});
test("removing a scene cleans incoming links including undo and redo snapshots", () => {
  const p = demo();
  const loft = p.rooms[1];
  const next = editRoom(p, loft.id, { ...loft.history.scene, name: "阁楼" });
  const after = removeCurrent(next);
  assert.equal(after.rooms.length, 2);
  for (const r of after.rooms)
    for (const m of [r.history.scene, ...r.history.past, ...r.history.future])
      assert.ok(!m.portals?.some((t) => t.target === "inn"));
});
test("wall, floor and road brushes join only matching cells and use their intended layer", () => {
  assert.equal(terrainNames.length, 16);
  assert.equal(terrainLayer(8), "objects");
  assert.equal(terrainLayer(10), "ground");
  assert.equal(terrainLayer(15), "rugs");
  assert.equal(neighborsMask([8, 8, 9, 8, 8, 9], 0, 3), 70);
});

test("256-square maps retain their last cell through filling, routing, resize and project reload", () => {
  assert.equal(maxSide, 256);
  const first = { x: 0, y: 0 },
    last = { x: 255, y: 255 };
  const m = emptyScene("大地图", 256, 256);
  m.pawns.push(pawn("player", "玩家", 0, 0, 0));
  assert.equal(at(m, last), 65535);
  const filled = paint(m, "ground", "fill", single(5), last, last);
  assert.equal(filled.ground.length, 65536);
  assert.ok(filled.ground.every((v) => v === 5));
  assert.equal(route(filled, "player", last, "player", false)?.length, 511);
  const edited = paint(filled, "objects", "brush", single(16), last, last);
  const project = restoreProject({ scene: edited });
  const restored = restoreProject(JSON.parse(JSON.stringify(serializeProject(project))));
  const saved = activeRoom(restored).history.scene;
  assert.equal(saved.objects[65535], 16);
  const expanded = resizeScene(resizeScene(saved, 1, 1, 8), 256, 256, 8);
  assert.equal(expanded.objects[65535], 16);
  assert.equal(expanded.objects[at(expanded, first)], 0);
  assert.throws(() => emptyScene("过宽", 257, 256));
  assert.throws(() => resizeScene(m, 256, 257, 4));
  assert.throws(() => restoreProject({ scene: { ...edited, height: 257 } }));
});

test("room moves keep secret objects, sight walls, lights and spawn groups together", () => {
  const m = emptyScene("room", 8, 5);
  m.objects[9] = 24;
  m.secrets = [9];
  m.opaque = Array(40).fill(0);
  m.opaque[9] = 1;
  m.lights = [{ x: 1, y: 1, range: 6, angle: 90, facing: 1, on: true }];
  m.spawns = [{ x: 2, y: 1, group: "east" }];
  const area = { x: 1, y: 1, width: 2, height: 2 };
  const clip = capture(m, area, ["objects", "secrets", "opaque", "lights", "spawns"]);
  const next = place(eraseArea(m, area, clip.layers), clip, { x: 4, y: 2 }, false, true);
  assert.equal(next.objects[9], 0);
  assert.equal(next.opaque?.[9], 0);
  assert.equal(next.objects[20], 24);
  assert.equal(next.opaque?.[20], 1);
  assert.deepEqual(next.secrets, [20]);
  assert.deepEqual(next.lights, [{ ...m.lights[0], x: 4, y: 2 }]);
  assert.deepEqual(next.spawns, [{ x: 5, y: 2, group: "east" }]);
  assert.deepEqual(m.secrets, [9]);
  const blank = emptyScene("blank", 8, 5);
  assert.equal(
    place(blank, capture(blank, area, ["objects", "opaque"]), { x: 0, y: 0 }, false).opaque,
    undefined,
  );
});
