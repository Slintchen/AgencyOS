import test from "node:test";
import assert from "node:assert/strict";
import {
  applyChange,
  arrowFrom,
  boxOf,
  clampMove,
  clipTrail,
  draftOf,
  drawingOrder,
  emptyBoard,
  erasePathD,
  foldOwn,
  fullyErased,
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
import { requests } from "../src/platform/board/batch.ts";
import { wrapText } from "../src/platform/board/text.ts";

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

test("Board: rectangles, moves and corners at the edge stay inside the world", () => {
  const style = { color: "#111111", width: 2, fill: null };
  for (const [a, b] of [
    [
      [999.6, 0],
      [999.8, 10],
    ],
    [
      [10.05, 0],
      [1000, 10],
    ],
    [
      [-999.97, -999.99],
      [-999.95, -999.9],
    ],
  ] as [number, number][][]) {
    const r = rectFrom("r", a as [number, number], b as [number, number], style);
    assert.ok(r.w >= 1 && r.h >= 1);
    assert.ok(r.x >= -1000 && r.x + r.w <= 1000 + 1e-9, JSON.stringify(r));
    assert.ok(r.y >= -1000 && r.y + r.h <= 1000 + 1e-9, JSON.stringify(r));
  }
  const wide = { kind: "rect" as const, x: 10.05, y: 0, w: 99.94, h: 10, ...style };
  const [dx] = clampMove(wide, 5000, 0);
  const moved = movedBy(wide, dx, 0)!;
  assert.ok(moved.x + wide.w <= 1000 + 1e-9, JSON.stringify(moved));
  const left = movedBy(wide, clampMove(wide, -5000, 0)[0], 0)!;
  assert.ok(left.x >= -1000, JSON.stringify(left));
});

test("Board: one's own change shows although earlier ones were missed; newer objects stay", () => {
  const state = applyChange(emptyBoard(), change(3, { reset: true, objects: [card("a")] })).state;
  // Seq 5 answers one's own batch, but 4 was missed: its objects show, the number stays.
  const own = { ...card("b"), seq: 5 };
  const folded = foldOwn(state, change(5, { objects: [own], deleted: ["a"] }));
  assert.equal(folded.seq, 3);
  assert.deepEqual([...folded.objects.keys()], ["b"]);
  // The missed change, applied after, does not take "b" back to an older version.
  const older = { ...card("b", 50, 50), seq: 4 };
  const next = applyChange(folded, change(4, { objects: [older] })).state;
  assert.equal(next.seq, 4);
  assert.equal((next.objects.get("b") as CardData).x, 0);
  // Stale or whole changes are not folded.
  assert.equal(foldOwn(state, change(2, { objects: [own] })), state);
  assert.deepEqual(Object.keys(draftOf(own)).sort(), [
    "body",
    "color",
    "h",
    "id",
    "kind",
    "title",
    "w",
    "x",
    "y",
  ]);
});

test("Board: the eraser keeps the part of its path over an object, relative to it", () => {
  const box: [number, number, number, number] = [100, 100, 200, 120];
  // A swipe across the box and on past it, then back over it: two pieces.
  const trail = [0, 110, 150, 110, 400, 110, 400, 300, 150, 115, 150, 116];
  const paths = clipTrail(trail, 10, box, [100, 100]);
  assert.equal(paths.length, 2);
  assert.deepEqual(paths[0], { w: 10, p: [-100, 10, 50, 10, 300, 10] });
  assert.equal(paths[1].p[0], 300);
  // Nowhere near: nothing; a tap on it: a dot.
  assert.deepEqual(clipTrail([500, 500, 600, 600], 10, box, [100, 100]), []);
  assert.deepEqual(clipTrail([150, 110], 10, box, [100, 100]), [{ w: 10, p: [50, 10, 50, 10] }]);
  assert.equal(erasePathD([50, 10, 50, 10]), "M50,10L50,10l0.01,0");
  assert.equal(erasePathD([0, 0, 5, 5, 9, 1]), "M0,0L5,5L9,1");
});

test("Board: an object counts as rubbed out once every part of its ink is", () => {
  const stroke = strokeFrom("s", [0, 0, 0.5, 40, 0, 0.5], {
    color: "#111111",
    width: 2,
    pressure: false,
  });
  const half = [{ w: 10, p: [0, 0, 20, 0] }];
  assert.equal(fullyErased(stroke, half), false);
  assert.equal(fullyErased(stroke, [...half, { w: 10, p: [20, 0, 40, 0] }]), true);
  assert.equal(fullyErased(stroke, []), false);
  const rect = rectFrom("r", [0, 0], [30, 20], { color: "#111111", width: 2, fill: null });
  // Rubbing out the inside of a frame leaves its edges.
  assert.equal(fullyErased(rect, [{ w: 14, p: [15, 10, 15, 10] }]), false);
  assert.equal(fullyErased(rect, [{ w: 80, p: [15, 10, 15, 10] }]), true);
});

test("Board: operations go out in requests the server takes, tokens with the last one", () => {
  const ops = Array.from({ length: 450 }, (_, i) => ({ op: "delete" as const, id: "o" + i }));
  const out = requests(
    ops,
    new Map([
      ["o0", 1],
      ["o449", 2],
    ]),
  );
  assert.deepEqual(
    out.map((q) => q.ops.length),
    [200, 200, 50],
  );
  assert.deepEqual([...out[0].tokens], [["o0", 1]]);
  assert.deepEqual([...out[2].tokens], [["o449", 2]]);
  // Large operations (long strokes) split by size as well.
  const points = Array.from({ length: 1500 * 3 }, (_, i) => (i % 3 === 2 ? 0.5 : i % 997));
  const big = Array.from({ length: 120 }, (_, i) => ({
    op: "put" as const,
    object: { ...strokeFrom("s" + i, points, { color: "#111111", width: 2, pressure: true }) },
  }));
  const sized = requests(big, new Map());
  assert.ok(sized.length > 1);
  for (const q of sized) assert.ok(q.bytes <= 1_500_000);
});

test("Board: a word longer than a line is broken wherever it falls", () => {
  const lines = wrapText("hi supercalifragilisticexpialidocious1234567890", 80, "10px serif");
  assert.equal(lines[0], "hi");
  // Without a canvas a character is 6 wide here: at most 13 to a line of 80.
  for (const line of lines) assert.ok(line.length * 6 <= 80, line);
  assert.equal(lines.join(""), "hisupercalifragilisticexpialidocious1234567890");
});
