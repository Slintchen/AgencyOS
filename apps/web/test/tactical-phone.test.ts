import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { limitCell, pinch, zoomTo, type View } from "../src/platform/tactical-map/view";
import { onPhone, takeScreen } from "../src/platform/tactical-map/screen";

type Point = { x: number; y: number };
/** The place on the map, in cells from its middle, that the view shows at a point. */
const under = ({ cell, pan }: View, at: Point) => [(at.x - pan.x) / cell, (at.y - pan.y) / cell];
const near = (a: number[], b: number[]) =>
  a.forEach((n, i) => assert.ok(Math.abs(n - b[i]) < 1e-9, `${a} is not ${b}`));

test("zooming keeps the place under the pointer", () => {
  const view = { cell: 20, pan: { x: 13, y: -40 } },
    at = { x: 155, y: -72 };
  for (const cell of [7, 20, 64]) near(under(zoomTo(view, cell, at), at), under(view, at));
});

test("cells stay between half and five times the size that fits", () => {
  assert.deepEqual(
    [1, 14, 60, 999].map((cell) => limitCell(cell, 20)),
    [10, 14, 60, 100],
  );
  // A huge map, whose cells are specks when all of it fits.
  assert.deepEqual([limitCell(0, 1), limitCell(999, 1)], [1, 48]);
});

test("two fingers zoom and move the map at once, and what they hold stays between them", () => {
  const view = { cell: 20, pan: { x: 30, y: 10 } };
  const from = [
      { x: -40, y: 0 },
      { x: 40, y: 20 },
    ] as const,
    to = [
      { x: -60, y: -30 },
      { x: 100, y: 10 },
    ] as const;
  const next = pinch(view, 20, from, to);
  assert.equal(next.cell, 40);
  near(under(next, { x: 20, y: -10 }), under(view, { x: 0, y: 10 }));
});

test("two fingers side by side only move the map", () => {
  const view = { cell: 20, pan: { x: 0, y: 0 } },
    a = { x: 10, y: 10 },
    b = { x: 90, y: 10 };
  const by = (p: Point) => ({ x: p.x + 15, y: p.y - 5 });
  assert.deepEqual(pinch(view, 20, [a, b], [by(a), by(b)]), { cell: 20, pan: { x: 15, y: -5 } });
  // Both on one spot have no distance to compare.
  assert.ok(Number.isFinite(pinch(view, 20, [a, a], [a, b]).cell));
});

// ---- The screen of a phone
const before = new Map(
  ["document", "screen", "matchMedia"].map((name) => [
    name,
    Object.getOwnPropertyDescriptor(globalThis, name),
  ]),
);
let said: string[], whole: unknown, coarse: boolean, answer: () => Promise<void>;
beforeEach(() => {
  said = [];
  whole = null;
  coarse = true;
  answer = async () => {};
  const page = {
    async requestFullscreen() {
      said.push("full");
      await answer();
      whole = page;
    },
  };
  const define = (name: string, value: unknown) =>
    Object.defineProperty(globalThis, name, { configurable: true, value });
  define("document", {
    documentElement: page,
    get fullscreenElement() {
      return whole;
    },
    async exitFullscreen() {
      said.push("leave");
      whole = null;
    },
  });
  define("screen", {
    width: 390,
    height: 844,
    orientation: { lock: async (to: string) => void said.push(to) },
  });
  define("matchMedia", () => ({ matches: coarse }));
});
afterEach(() => {
  for (const [name, was] of before)
    if (was) Object.defineProperty(globalThis, name, was);
    else delete (globalThis as Record<string, unknown>)[name];
});

test("a phone is a small touch screen, whichever way it is held", () => {
  const { screen: held } = globalThis;
  assert.equal(onPhone(), true);
  Object.assign(held, { width: 844, height: 390 });
  assert.equal(onPhone(), true);
  Object.assign(held, { width: 820, height: 1180 });
  assert.equal(onPhone(), false);
  Object.assign(held, { width: 390, height: 844 });
  coarse = false;
  assert.equal(onPhone(), false);
});

test("the map takes the screen and turns it, then gives it back", async () => {
  await takeScreen(true);
  assert.deepEqual(said, ["full", "landscape"]);
  await takeScreen(false);
  assert.deepEqual(said, ["full", "landscape", "leave"]);
  await takeScreen(false);
  assert.equal(said.length, 3);
});

test("a map closed before the browser answered does not keep the screen", async () => {
  let go = () => {};
  answer = () => new Promise((done) => (go = done));
  const taking = takeScreen(true);
  await takeScreen(false);
  go();
  await taking;
  assert.deepEqual(said, ["full", "leave"]);
  assert.equal(whole, null);
});

test("a browser that gives no full screen still opens the map", async () => {
  answer = () => Promise.reject(new TypeError("not here"));
  await takeScreen(true);
  (document.documentElement as { requestFullscreen?: unknown }).requestFullscreen = undefined;
  await takeScreen(true);
  await takeScreen(false);
  assert.deepEqual(said, ["full"]);
});
