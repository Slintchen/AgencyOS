import test from "node:test";
import assert from "node:assert/strict";
import { gridFor, limitsFor, imageRect } from "../src/platform/tactical-map/background.ts";
import {
  emptyScene,
  maxSide,
  hitPawn,
  movePawn,
  openPosition,
  pawnPosition,
  route,
} from "../src/platform/tactical-map/model.ts";
import {
  activeRoom,
  makeRoom,
  restoreProject,
  serializeProject,
} from "../src/platform/tactical-map/scenes.ts";
import { pawn } from "../src/platform/tactical-map/inn.ts";

test("image grid fits portraits, panoramas and partial edge tiles without stretching", () => {
  for (const [width, height] of [
    [1001, 573],
    [8192, 100],
    [14, 2800],
    [1, 1],
    [1536, 1536],
  ]) {
    const { min, max, suggested } = limitsFor(width, height);
    for (const pitch of [min, max, suggested]) {
      const { cols, rows } = gridFor(width, height, pitch);
      assert.ok(cols <= maxSide && rows <= maxSide && cols >= 1 && rows >= 1);
      const rect = imageRect({ id: "demo", width, height, pitch, zoom: 1 }, 48);
      assert.ok(Math.abs(rect.width / rect.height - width / height) < 1e-10);
      assert.ok(rect.x >= 0 && rect.x < 24 && rect.y >= 0 && rect.y < 24);
      assert.equal(Math.round(rect.width + 2 * rect.x), cols * 48);
    }
  }
  assert.throws(() => gridFor(1024, 768, 0));
  assert.deepEqual(gridFor(4096, 4096, 16), { cols: 256, rows: 256 });
  assert.throws(() => gridFor(4097, 128, 16));
  assert.throws(() => gridFor(128, 4097, 16));
});

test("free positions survive switching, saving and cloning, with no pathfinding or cell occupancy", () => {
  const base = emptyScene("图", 4, 3);
  base.background = { id: "photo", width: 192, height: 144, pitch: 48, zoom: 1.5 };
  base.blocked.fill(1);
  base.pawns = [pawn("a", "A", 0, 0, 0), pawn("b", "B", 1, 1, 1)];
  const target = { x: 1.24, y: 0.71 };
  assert.ok(openPosition(base, true));
  assert.equal(openPosition(base, false), undefined);
  assert.equal(movePawn(base, "b", target, "player", true), base);
  const moved = movePawn(base, "a", target, "player", true);
  assert.deepEqual(pawnPosition(moved.pawns[0], true), target);
  assert.deepEqual(pawnPosition(moved.pawns[0], false), { x: 1, y: 1 });
  assert.equal(hitPawn(moved, target, true, "")?.id, "a");
  assert.equal(hitPawn(moved, { x: 1, y: 1 }, true, "")?.id, "b");
  assert.equal(route(moved, "a", { x: 2, y: 1 }, "host", false), null);
  assert.equal(movePawn(moved, "a", { x: -0.51, y: 0.2 }, "player", true), moved);
  assert.equal(movePawn(moved, "a", { x: 3.5, y: 0.2 }, "player", true), moved);
  const room = { ...makeRoom(moved, "image"), free: true };
  const restored = activeRoom(
    restoreProject(
      JSON.parse(JSON.stringify(serializeProject({ active: "image", rooms: [room] }))),
    ),
  );
  assert.ok(restored.free);
  assert.deepEqual(restored.history.scene.background, base.background);
  assert.deepEqual(pawnPosition(restored.history.scene.pawns[0], true), target);
});
