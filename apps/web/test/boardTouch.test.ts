import assert from "node:assert/strict";
import { test } from "node:test";
import { BoardTouches } from "../src/platform/tactical-map/boardTouch";

const view = { cell: 20, pan: { x: 0, y: 0 } };
const left = { x: -40, y: 0 };
const right = { x: 40, y: 0 };

test("a tap tolerates jitter; a displaced release or a pan returning to its start is not a tap", () => {
  const touches = new BoardTouches();
  touches.down(1, true, left, view);
  touches.move(1, { x: -37, y: 4 }, 20);
  assert.equal(touches.isTap(1), true);
  touches.move(1, { x: -35, y: 5 }, 20);
  touches.move(1, left, 20);
  assert.equal(touches.isTap(1), false);
  touches.lift(1, view);
  touches.down(2, true, left, view);
  touches.move(2, right, 20); // First position after pointerdown can come from pointerup.
  assert.equal(touches.isTap(2), false);
});

test("either finger can lift or lose capture first; the last finger can only pan", () => {
  for (const first of [1, 2]) {
    const touches = new BoardTouches();
    touches.down(1, true, left, view);
    touches.down(2, false, right, view);
    assert.equal(touches.isTap(1), false);
    const zoomed = touches.move(2, { x: 120, y: 0 }, 20)!;
    assert.deepEqual(zoomed, { cell: 40, pan: { x: 40, y: 0 } });
    touches.lift(first, zoomed);
    touches.lift(first, zoomed); // implicit lostpointercapture after up/cancel
    const last = 3 - first;
    assert.equal(touches.navigating, true);
    assert.equal(touches.isTap(last), false);
    assert.deepEqual(touches.move(last, { x: last === 1 ? -30 : 130, y: 5 }, 20), {
      cell: 40,
      pan: { x: 50, y: 5 },
    });
    touches.lift(last, zoomed);
    assert.equal(touches.active, false);
    assert.equal(touches.navigating, false);
    touches.down(3, true, left, view);
    assert.equal(touches.isTap(3), true);
  }
});

test("cancel, rotation and orphaned secondary fingers cannot resume a pending action", () => {
  const touches = new BoardTouches();
  touches.down(1, true, left, view);
  touches.lift(1, view);
  assert.equal(touches.isTap(1), false);
  touches.down(2, false, right, view);
  assert.equal(touches.navigating, true);
  assert.equal(touches.isTap(2), false);
  touches.reset();
  assert.equal(touches.move(2, left, 20), undefined);
  assert.equal(touches.has(2), false);
  touches.down(3, true, left, view);
  touches.down(4, true, right, view); // Fresh primary after a missed up.
  assert.equal(touches.has(3), false);
  assert.equal(touches.isTap(4), true);
});

test("replacing a finger mid-pinch keeps the current camera and never rearms selection", () => {
  const touches = new BoardTouches();
  touches.down(1, true, left, view);
  touches.down(2, false, right, view);
  const zoomed = touches.move(2, { x: 80, y: 10 }, 20)!;
  touches.down(3, false, { x: 0, y: 10 }, zoomed);
  touches.lift(2, zoomed);
  assert.deepEqual(touches.move(1, left, 20), zoomed);
  touches.lift(3, zoomed);
  assert.equal(touches.isTap(1), false);
});
