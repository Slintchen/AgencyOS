import assert from "node:assert/strict";
import test from "node:test";
import {
  anchor,
  available,
  blank,
  checkSize,
  tokenFrameSize,
  tokenPlacement,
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
test("token uploads accept three sizes without changing the artist's selected frame size", () => {
  for (const size of [32, 48, 64] as const) {
    for (const rows of [4, 5]) {
      const w = size * 3,
        h = size * rows;
      const frame = tokenFrameSize(w, h);
      assert.equal(frame, size);
      assert.equal(checkSize(frame, w, h, false), rows === 4 ? "walk" : "sheet");
    }
  }
  assert.throws(() => tokenFrameSize(128, 192), /32、48 或 64/);
  assert.throws(() => checkSize(48, 144, 239, false), /144×192.*144×240/);
  assert.throws(() => checkSize(64, 144, 240, true));
});

test("48px frames align to the 64px foot line without crossing cells, including the down pose", () => {
  for (const i of frames) {
    const { x, y, target } = tokenPlacement(48, i);
    assert.equal(target, 64);
    assert.equal(x + 24, (i % 3) * 64 + anchor(64).x);
    assert.equal(y + 48, Math.floor(i / 3) * 64 + anchor(64).y);
  }
  assert.deepEqual(tokenPlacement(48, 13), { x: 72, y: 270, target: 64 });
  assert.deepEqual(tokenPlacement(32, 13), { x: 32, y: 128, target: 32 });
  assert.deepEqual(tokenPlacement(64, 13), { x: 64, y: 256, target: 64 });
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
