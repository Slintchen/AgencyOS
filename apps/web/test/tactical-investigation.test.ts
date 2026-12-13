import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { investigation, itemAt } from "../src/platform/tactical-map/investigation.ts";
import {
  emptyScene,
  objectStamp,
  paint,
  recommendedLayer,
  sheetStride,
  single,
} from "../src/platform/tactical-map/model.ts";
import { investigationRelease } from "../src/investigationRelease.ts";

test("investigation pack maps 61 whole objects without overlaps and uses the external release", () => {
  const dir = new URL("../src/platform/tactical-map/art/yanan/", import.meta.url);
  const credits = readFileSync(new URL("CREDITS.txt", dir), "utf8");
  assert.equal(investigation.author, "亚楠观光团团长");
  assert.equal(investigation.license, "CC BY-SA 4.0");
  assert.ok(credits.includes(investigation.author) && credits.includes(investigation.licenseUrl));
  assert.match(
    investigationRelease,
    /^https:\/\/github\.com\/Slintchen\/AgencyOS\/releases\/tag\/assets-investigation-/,
  );
  assert.deepEqual(
    investigation.sheets.map((sheet) => sheet.items.length),
    [18, 18, 9, 16],
  );
  for (const sheet of investigation.sheets) {
    const png = readFileSync(new URL(sheet.file, dir));
    assert.equal(png.readUInt32BE(16), investigation.tileSize * investigation.columns);
    assert.equal(png.readUInt32BE(20), investigation.tileSize * investigation.rows);
    assert.ok(credits.includes(sheet.file));
    for (const item of sheet.items) {
      const { x, y, width, height } = item;
      assert.ok(x >= 0 && y >= 0 && width > 0 && height > 0 && x + width <= 16 && y + height <= 16);
      const tile = sheet.slot * sheetStride + 1 + 16 * y + x;
      for (let j = 0; j < height; j++)
        for (let i = 0; i < width; i++) {
          const sub = tile + j * 16 + i;
          assert.equal(itemAt(sheet.slot, (sub - 1) % sheetStride), item);
          assert.equal(recommendedLayer(sub), "objects");
          assert.deepEqual(objectStamp(sub), { tile, width, height, columns: 16, whole: true });
        }
    }
  }
});

test("whole object stamps preserve the floor and never clip or erase unrelated pieces", () => {
  const base = emptyScene("展厅", 6, 4);
  base.ground.fill(3);
  const car = objectStamp(10018 * sheetStride + 1);
  const origin = { x: 0, y: 0 },
    end = { x: 2, y: 1 },
    edge = { x: 5, y: 3 };
  const placed = paint(base, "objects", "brush", car, origin, end);
  assert.equal(placed.ground, base.ground);
  assert.equal(placed.objects.filter(Boolean).length, 6);
  assert.equal(paint(placed, "objects", "brush", car, edge, edge), placed);
  const corner = { x: 3, y: 3 };
  assert.deepEqual(paint(placed, "objects", "erase", car, corner, corner), base);
  const patched = paint(placed, "objects", "brush", single(16), end, end);
  const edited = paint(patched, "objects", "erase", car, corner, corner);
  assert.equal(edited.objects.filter(Boolean).length, 5);
  assert.equal(edited.objects[8], 16);
  assert.equal(edited.objects[21], 0);
  const replaced = paint(
    placed,
    "objects",
    "brush",
    objectStamp(10015 * sheetStride + 1),
    end,
    end,
  );
  assert.equal(replaced.objects.filter(Boolean).length, 2);
  assert.equal(replaced.ground, base.ground);
});
