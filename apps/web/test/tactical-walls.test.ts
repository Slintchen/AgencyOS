import test from "node:test";
import assert from "node:assert/strict";
import { oldInn } from "../src/platform/tactical-map/inn.ts";
import { emptyScene, paint, single } from "../src/platform/tactical-map/model.ts";
import { wallProfile, wallQuarters, stoneBrush } from "../src/platform/tactical-map/walls.ts";

test("horizontal and vertical runs share trim, while an isolated wall has four end corners", () => {
  assert.deepEqual(wallQuarters(0), [0, 0, 0, 0]);
  assert.deepEqual(wallQuarters(10), [1, 1, 1, 1]);
  assert.deepEqual(wallQuarters(5), [2, 2, 2, 2]);
  assert.deepEqual(wallQuarters(6), [0, 1, 2, 3]);
  assert.deepEqual(wallQuarters(14), [1, 1, 3, 3]);
  assert.deepEqual(wallQuarters(15), [3, 3, 3, 3]);
  assert.deepEqual(wallQuarters(255), [4, 4, 4, 4]);
});

test("each inside corner disappears only when both sides and its diagonal are present", () => {
  const variants = new Set<string>();
  for (let bits = 0; bits < 256; bits++) {
    const cells = Array(9).fill(0);
    cells[4] = 11;
    [1, 5, 7, 3, 0, 2, 8, 6].forEach((i, k) => {
      if (bits & (1 << k)) cells[i] = 11;
    });
    const mask = wallProfile(cells, 4, 3)!.mask;
    const cols = wallQuarters(mask);
    variants.add(cols.join(""));
    [
      [1, 3, 0],
      [1, 5, 2],
      [3, 7, 6],
      [5, 7, 8],
    ].forEach(([a, b, c], q) => {
      assert.equal(cols[q] === 4, Boolean(cells[a] && cells[b] && cells[c]));
    });
  }
  assert.equal(variants.size, 47);
});

test("inn fixtures continue the wall, but do not bridge gaps, rows, or unrelated tiles", () => {
  for (const fixture of [12, 13, 39, 40]) {
    for (const material of [11, 14, stoneBrush]) {
      const cells = [material, fixture, material];
      assert.deepEqual(wallProfile(cells, 1, 3), { mask: 10, material: material === 11 ? 0 : 1 });
      assert.equal(wallProfile(cells, 0, 3)?.mask, 2);
    }
  }
  assert.equal(wallProfile([14, stoneBrush, 17], 1, 3)?.mask, 10);
  assert.equal(wallProfile([0, 0, 11, 11, 0, 0], 2, 3)?.mask, 0);
  assert.equal(wallProfile([11, 4096 + 11, 11], 1, 3), undefined);
  assert.equal(wallProfile([11, 16, 16, 0], 0, 4)?.mask, 0);
  assert.equal(wallProfile([11, 16, 16, 50, 11], 1, 5)?.mask, 10);
  assert.equal(wallProfile([11, 0, 0, 14], 0, 2)?.mask, 0);
  const sample = oldInn();
  assert.equal(wallProfile(sample.objects, 1 * sample.width + 8, sample.width)?.mask, 14);
});

test("erasing a junction recloses adjacent ends in its own layer without modifying collision or the old scene", () => {
  const a = emptyScene("墙", 3, 3);
  const b = paint(a, "objects", "brush", single(11), { x: 0, y: 1 }, { x: 2, y: 1 });
  const c = paint(b, "props", "brush", single(14), { x: 1, y: 0 }, { x: 1, y: 2 });
  const d = paint(c, "objects", "erase", single(0), { x: 1, y: 1 }, { x: 1, y: 1 });
  assert.equal(wallProfile(c.objects, 4, 3)?.mask, 10);
  assert.equal(wallProfile(d.objects, 3, 3)?.mask, 0);
  assert.equal(wallProfile(d.props, 4, 3)?.mask, 5);
  assert.equal(a.blocked, d.blocked);
});
