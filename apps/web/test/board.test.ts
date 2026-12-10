import test from "node:test";
import assert from "node:assert/strict";
import {
  applyChange,
  arrowFrom,
  boxOf,
  clampMove,
  drawingOrder,
  emptyBoard,
  inWorld,
  mayEdit,
  movedBy,
  outlinePath,
  pinOf,
  placeBox,
  rectFrom,
  strokeFrom,
  type BoardChange,
  type BoardObject,
  type CardData,
} from "../src/platform/board/model.ts";

const meta = (id: string, at = "2026-12-10T00:00:00.000Z") => ({
  id,
  createdBy: "u1",
  createdAt: at,
  updatedBy: "u1",
  updatedAt: at,
  seq: 1,
});
const card = (id: string, x = 0, y = 0, at?: string): BoardObject => ({
  ...meta(id, at),
  kind: "card",
  x,
  y,
  w: 200,
  h: 120,
  title: id,
  body: "",
  color: "#fef3c7",
});
const change = (seq: number, rest: Partial<BoardChange> = {}): BoardChange => ({
  tableId: "t",
  seq,
  locked: false,
  reset: false,
  objects: [],
  deleted: [],
  ...rest,
});

test("Board: changes apply in order; a gap asks for a catch-up, which applies whatever its number", () => {
  let state = applyChange(emptyBoard(), change(3, { reset: true, objects: [card("a")] })).state;
  assert.equal(state.seq, 3);
  assert.deepEqual([...state.objects.keys()], ["a"]);

  // The next one applies; an old one changes nothing.
  const next = applyChange(state, change(4, { objects: [card("b")], locked: true }));
  assert.equal(next.gap, false);
  state = next.state;
  assert.deepEqual([...state.objects.keys()], ["a", "b"]);
  assert.equal(state.locked, true);
  assert.equal(applyChange(state, change(4, { deleted: ["a"] })).state, state);

  // One missed: the push is held back until the board is read again.
  const skipped = applyChange(state, change(6, { deleted: ["a"] }));
  assert.equal(skipped.gap, true);
  assert.equal(skipped.state, state);
  const caught = applyChange(state, change(6, { deleted: ["a"] }), true);
  assert.equal(caught.gap, false);
  assert.deepEqual([...caught.state.objects.keys()], ["b"]);
  assert.equal(caught.state.seq, 6);

  // A reset (the board was cleared) replaces everything; an older one is a stale read.
  assert.equal(applyChange(caught.state, change(5, { reset: true })).state, caught.state);
  const cleared = applyChange(caught.state, change(7, { reset: true })).state;
  assert.equal(cleared.seq, 7);
  assert.equal(cleared.objects.size, 0);
});

test("Board: drawings under clue cards, strings on top, each by age", () => {
  const link: BoardObject = {
    ...meta("l", "2026-12-10T00:00:00.000Z"),
    kind: "link",
    from: "a",
    to: "b",
    color: "#c81e1e",
  };
  const stroke = {
    ...strokeFrom("s", [0, 0, 0.5, 10, 10, 0.5], { color: "#000000", width: 2, pressure: false }),
    ...meta("s", "2026-12-10T00:00:09.000Z"),
  } as BoardObject;
  const order = drawingOrder([
    link,
    card("b", 0, 0, "2026-12-10T00:00:02.000Z"),
    stroke,
    card("a", 0, 0, "2026-12-10T00:00:01.000Z"),
  ]).map((o) => o.id);
  assert.deepEqual(order, ["s", "a", "b", "l"]);
});

test("Board: shapes are anchored, rounded and kept inside -1000..1000", () => {
  const s = strokeFrom("s", [10.04, 20, 0.333, 15, 1200, 0.9, -1500, 18, 2], {
    color: "#111111",
    width: 4,
    pressure: true,
  });
  assert.equal(s.x, 10);
  assert.equal(s.y, 20);
  assert.deepEqual(s.points, [0, 0, 0.33, 5, 980, 0.9, -1010, -2, 1]);
  assert.ok(inWorld(s));
  // Without a pen, pressures are not kept.
  const m = strokeFrom("m", [0, 0, 0.2, 1, 1, 0.9], {
    color: "#111111",
    width: 4,
    pressure: false,
  });
  assert.deepEqual(m.points, [0, 0, 0.5, 1, 1, 0.5]);

  const r = rectFrom("r", [50, 40], [-1200, 10], { color: "#111111", width: 2, fill: null });
  assert.deepEqual([r.x, r.y, r.w, r.h], [-1000, 10, 1050, 30]);
  const a = arrowFrom("a", [990, 0], [1500, -20], { color: "#111111", width: 2 });
  assert.deepEqual([a.x, a.y, a.dx, a.dy], [990, 0, 10, -20]);
  assert.deepEqual(placeBox([900, -1100], 220, 150), [780, -1000]);
});

test("Board: moves stop at the edge; strings follow their cards' pins", () => {
  const c = card("a", 700, -900) as BoardObject & CardData;
  assert.deepEqual(boxOf(c), [700, -900, 900, -780]);
  assert.deepEqual(clampMove(c, 500, -500), [100, -100]);
  assert.deepEqual(movedBy(c, 10.04, 0), { x: 710, y: -900 });
  assert.deepEqual(pinOf(c), [800, -890]);

  const b = card("b", -100, 0) as BoardObject & CardData;
  const link = { kind: "link" as const, from: "a", to: "b", color: "#c81e1e" };
  const cards = new Map([
    ["a", c],
    ["b", b],
  ]);
  assert.deepEqual(
    boxOf(link, (id) => cards.get(id)),
    [0, -890, 800, 10],
  );
  assert.equal(
    boxOf(link, () => undefined),
    null,
  );
  assert.equal(movedBy(link, 5, 5), null);
});

test("Board: hosts change everything, others only their own", () => {
  assert.equal(mayEdit({ createdBy: "u1" }, "u1", false), true);
  assert.equal(mayEdit({ createdBy: "u2" }, "u1", false), false);
  assert.equal(mayEdit({ createdBy: "u2" }, "u1", true), true);
});

test("Board: an outline becomes a closed SVG path", () => {
  assert.equal(outlinePath([[0, 0]]), "");
  const d = outlinePath([
    [0, 0],
    [10, 0],
    [10, 10],
    [0, 10],
  ]);
  assert.match(d, /^M0\.00,0\.00 Q/);
  assert.match(d, /Z$/);
});
