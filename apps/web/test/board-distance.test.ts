import test from "node:test";
import assert from "node:assert/strict";
import {
  boardPoint,
  dndCellFeet,
  dndDistanceFeet,
} from "../src/platform/tactical-map/boardDistance.ts";
import { distance, type Scene } from "../src/platform/tactical-map/model.ts";

test("D&D tactical ruler uses five-foot Chebyshev squares", () => {
  assert.equal(dndCellFeet, 5);
  assert.equal(dndDistanceFeet({ x: 0, y: 0 }, { x: 0, y: 0 }), 0);
  assert.equal(dndDistanceFeet({ x: 0, y: 0 }, { x: 0, y: 1 }), 5);
  assert.equal(dndDistanceFeet({ x: 255, y: 1 }, { x: 0, y: 1 }), 1275);
  assert.equal(dndDistanceFeet({ x: 1, y: 4 }, { x: 5, y: 2 }), 20);
  assert.equal(dndDistanceFeet({ x: 2, y: 2 }, { x: 5, y: 5 }), 15);
  assert.equal(dndDistanceFeet({ x: 5, y: 5 }, { x: 2, y: 2 }), 15);
  assert.equal(distance({ x: 2, y: 2 }, { x: 5, y: 5 }), 6, "existing grid stays orthogonal");
});

const map: Scene = {
  name: "战场",
  width: 8,
  height: 4,
  pawns: [],
  ground: [],
  rugs: [],
  objects: [],
  props: [],
  blocked: [],
};

test("board drops use the camera origin, zoom and half-open bounds without clamping", () => {
  const camera = { x: 24, y: 35, cell: 10 };
  const drop = (x: number, y: number) => boardPoint(map, camera, { x, y }, false);
  assert.deepEqual(drop(24, 35), { x: 0, y: 0 });
  assert.deepEqual(drop(103.9, 74.9), { x: 7, y: 3 });
  assert.deepEqual(drop(54, 55), { x: 3, y: 2 });
  assert.equal(drop(23.9, 35), null);
  assert.equal(drop(24, 34.9), null);
  assert.equal(drop(104, 35), null);
  assert.equal(drop(24, 75), null);
  assert.equal(drop(NaN, 35), null);
  assert.equal(drop(24, Infinity), null);
});

test("free positioning follows the pointer but deployment still targets its containing cell", () => {
  const camera = { x: -32, y: -16, cell: 16 };
  const pointer = { x: 2, y: 16 };
  assert.deepEqual(boardPoint(map, camera, pointer, false), { x: 2, y: 2 });
  assert.deepEqual(boardPoint(map, camera, pointer, true), { x: 1.625, y: 1.5 });
});
