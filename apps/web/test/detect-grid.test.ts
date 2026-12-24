import test from "node:test";
import assert from "node:assert/strict";
import { measureGrid } from "../src/platform/tactical-map/detectGrid";

function sheet(dx: number, dy: number, light = false) {
  const width = 960,
    height = 690;
  const pixels = new Uint8Array(width * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const a = x + 0.5 - 11,
        b = y + 0.5 - 16;
      const distance = Math.min(
        Math.abs(a - Math.round(a / dx) * dx),
        Math.abs(b - Math.round(b / dy) * dy),
      );
      const grid = x > 45 && y > 72 && (x < 700 || y > 320) && distance < 1;
      pixels[y * width + x] = 128 + ((x * y) % 17) + (grid ? (light ? 46 : -46) : 0);
    }
  return measureGrid(pixels, width, height);
}

test("printed grids: retain fractional pitch, margins, mixed scales and partial coverage", () => {
  for (const [dx, dy] of [
    [31.5, 31.5],
    [67.2, 51.3],
    [24, 28],
  ])
    for (const light of [false, true]) {
      const grid = sheet(dx, dy, light);
      assert.ok(grid);
      assert.ok(
        Math.abs(grid.pitchX - dx) < 0.12 && Math.abs(grid.pitchY - dy) < 0.12,
        JSON.stringify(grid),
      );
      assert.ok(
        Math.abs(grid.originX - 11) < 1 && Math.abs(grid.originY - 16) < 1,
        JSON.stringify(grid),
      );
    }
});

test("do not propose a grid on a blank page or one axis alone", () => {
  assert.equal(measureGrid(new Uint8Array(512 * 512).fill(64), 512, 512), undefined);
  assert.equal(
    measureGrid(
      Uint8Array.from({ length: 512 * 512 }, (_, i) => (i % 32 === 0 ? 0 : 255)),
      512,
      512,
    ),
    undefined,
  );
});
