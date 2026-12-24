import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import png from "pngjs";
import { anchor, checkSize, frames, hasInk } from "../src/platform/tactical-map/artist/pixels.ts";

for (const name of ["slime", "wolf", "pixie", "skeleton"]) {
  test(`${name} has 13 distinct, foot-aligned poses in the token sheet`, () => {
    const url = new URL(`../src/platform/tactical-map/pieces/presets/${name}.png`, import.meta.url);
    const { width, height, data } = png.PNG.sync.read(readFileSync(url));
    const size = 64;
    assert.equal(checkSize(size, width, height, false), "sheet");
    const poses = new Set<string>();
    for (let id = 0; id < 15; id++) {
      const tile = Buffer.alloc(size * size * 4);
      const origin = Math.floor(id / 3) * size * width + (id % 3) * size;
      for (let y = 0; y < size; y++) {
        const row = 4 * (origin + y * width);
        data.copy(tile, y * size * 4, row, row + size * 4);
      }
      const pixels = new Uint8ClampedArray(tile);
      assert.equal(hasInk(pixels), frames.includes(id), `pose ${id} occupancy`);
      if (!frames.includes(id)) continue;
      const foot = 4 * size * anchor(size).y;
      assert.ok(hasInk(pixels.subarray(foot - size * 4, foot)), `pose ${id} floats`);
      assert.ok(!hasInk(pixels.subarray(foot)), `pose ${id} extends below the foot line`);
      poses.add(tile.toString("base64"));
    }
    assert.equal(poses.size, frames.length);
  });
}
