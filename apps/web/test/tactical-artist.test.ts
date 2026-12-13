import assert from "node:assert/strict";
import test from "node:test";
import {
  anchor,
  available,
  blank,
  checkSize,
  fill,
  frames,
  hasInk,
  mirror,
  nudge,
  paint,
} from "../src/platform/tactical-map/artist/pixels.ts";

test("the artist's frame IDs and pivots match both compact sheets", () => {
  assert.deepEqual(frames, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 13]);
  assert.deepEqual(anchor(64), { x: 32, y: 62 });
  assert.deepEqual(anchor(32), { x: 16, y: 31 });
  for (const size of [32, 64] as const) {
    assert.equal(checkSize(size, size, size, true), "single");
    assert.equal(checkSize(size, 3 * size, 4 * size, false), "walk");
    assert.equal(checkSize(size, 3 * size, 5 * size, false), "sheet");
    assert.throws(() => checkSize(size, size, size, false));
    assert.throws(() => checkSize(size, 3 * size + 1, 5 * size, true));
    assert.ok(available(size).includes("whole"));
  }
});
test("fast pen strokes stay connected, erasers clip at the edge and mirror is lossless", () => {
  const tile = blank(32);
  assert.equal(hasInk(tile), false);
  paint(tile, 32, { x: 0, y: 0 }, { x: 31, y: 31 }, "#ff3300", 1);
  for (let i = 0; i < 32; i++) assert.equal(tile[4 * (i * 33) + 3], 255);
  assert.deepEqual(mirror(mirror(tile, 32), 32), tile);
  assert.equal(mirror(tile, 32)[31 * 4], 255);
  assert.equal(nudge(tile, 32, -1, 0), undefined);
  paint(tile, 32, { x: 0, y: 0 }, { x: -1, y: 0 }, "", 3);
  assert.equal(nudge(tile, 32, -1, -1)?.at(-1), 0);
  assert.equal(tile[3], 0);
  assert.equal(tile.at(-1), 255);
});
test("fill stops at boundaries without wrapping between rows", () => {
  const tile = blank(64);
  paint(tile, 64, { x: 3, y: 0 }, { x: 3, y: 63 }, "#ffffff", 1);
  fill(tile, 64, { x: 0, y: 0 }, "#030405");
  fill(tile, 64, { x: 0, y: 0 }, "#030405");
  assert.deepEqual([...tile.slice(0, 4)], [3, 4, 5, 255]);
  assert.equal(tile[63 * 64 * 4], 3);
  assert.equal(tile[3 * 4], 255);
  assert.equal(tile.at(-1), 0);
});

test("pinch zoom keeps the midpoint and never starts at zero distance", async () => {
  const { pinch } = await import("../src/platform/tactical-map/artist/viewport.ts");
  const a = { x: 1, y: 2 },
    b = { x: 7, y: 10 };
  assert.deepEqual(pinch(a, b), { x: 4, y: 6, span: 10 });
  assert.deepEqual(pinch(b, a), pinch(a, b));
  assert.equal(pinch(a, a).span, 1);
});
