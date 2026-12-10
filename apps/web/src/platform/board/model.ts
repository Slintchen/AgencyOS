// The clue board's objects and the pure rules the drawer uses: merging changes, the world's
// bounds, hit boxes, and stroke points. No React and no network here, so tests can run it.

export const WORLD = 1000;
export const LIMITS = {
  objects: 3000,
  ops: 200,
  strokePoints: 1500,
  text: 2000,
  erasePaths: 64,
  erasePoints: 2000,
} as const;

/** An eraser path over an object: its width and [dx, dy] pairs from the object's (x, y). */
export type ErasePath = { w: number; p: number[] };

type Base = {
  id: string;
  createdBy: string;
  createdAt: string;
  updatedBy: string;
  updatedAt: string;
  seq: number;
};
export type StrokeData = {
  kind: "stroke";
  x: number;
  y: number;
  /** [dx, dy, pressure] triples from (x, y). */
  points: number[];
  /** Whether the pressures came from a pen (otherwise the stroke simulates them). */
  pressure: boolean;
  color: string;
  width: number;
  erase?: ErasePath[];
};
export type RectData = {
  kind: "rect";
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
  width: number;
  fill: string | null;
  erase?: ErasePath[];
};
export type ArrowData = {
  kind: "arrow";
  x: number;
  y: number;
  dx: number;
  dy: number;
  color: string;
  width: number;
  erase?: ErasePath[];
};
export type TextData = {
  kind: "text";
  x: number;
  y: number;
  w: number;
  text: string;
  size: number;
  color: string;
  erase?: ErasePath[];
};
export type CardData = {
  kind: "card";
  x: number;
  y: number;
  w: number;
  h: number;
  title: string;
  body: string;
  color: string;
};
export type LinkData = { kind: "link"; from: string; to: string; color: string };
export type ObjectData = StrokeData | RectData | ArrowData | TextData | CardData | LinkData;
export type BoardObject = Base & ObjectData;
export type DraftObject = { id: string } & ObjectData;
export type ErasableData = StrokeData | RectData | ArrowData | TextData;
/** The kinds the eraser rubs parts out of; cards and strings are removed whole. */
export const isErasable = (o: ObjectData): o is ErasableData =>
  o.kind === "stroke" || o.kind === "rect" || o.kind === "arrow" || o.kind === "text";

/** An object as an operation sends it: without what the board adds (author, times, number). */
export function draftOf(o: BoardObject): DraftObject {
  const { createdBy: _a, createdAt: _b, updatedBy: _c, updatedAt: _d, seq: _e, ...draft } = o;
  return draft as DraftObject;
}

export type BoardChange = {
  tableId: string;
  seq: number;
  locked: boolean;
  reset: boolean;
  objects: BoardObject[];
  deleted: string[];
};
export type BoardState = { seq: number; locked: boolean; objects: Map<string, BoardObject> };

export const emptyBoard = (): BoardState => ({ seq: 0, locked: false, objects: new Map() });

/**
 * Folds a change into the board: a reset replaces everything (numbers only grow, clearing too, so
 * a reset older than the board held is a stale read and changes nothing), a change right after
 * the one held applies; an older one changes nothing, and a later one (`gap`) means changes were missed and
 * the board should be read again since `state.seq`. A read since `state.seq` (`catchUp`) carries
 * everything after it, so it applies whatever its number.
 */
export function applyChange(
  state: BoardState,
  change: BoardChange,
  catchUp = false,
): { state: BoardState; gap: boolean } {
  if (change.reset) {
    if (change.seq < state.seq) return { state, gap: false };
    return {
      state: {
        seq: change.seq,
        locked: change.locked,
        objects: new Map(change.objects.map((o) => [o.id, o])),
      },
      gap: false,
    };
  }
  if (change.seq <= state.seq) return { state, gap: false };
  if (change.seq > state.seq + 1 && !catchUp) return { state, gap: true };
  return {
    state: { seq: change.seq, locked: change.locked, objects: merged(state, change) },
    gap: false,
  };
}

/** The board's objects with a change's over them, skipping any the board holds newer already. */
function merged(state: BoardState, change: BoardChange) {
  const objects = new Map(state.objects);
  for (const o of change.objects) {
    const held = objects.get(o.id);
    if (!held || held.seq <= change.seq) objects.set(o.id, o);
  }
  for (const id of change.deleted) {
    const held = objects.get(id);
    if (held && held.seq <= change.seq) objects.delete(id);
  }
  return objects;
}

/**
 * The board with the objects of one's own change folded in although changes before it were
 * missed: its number stays, so reading since it later brings what was missed (and these again).
 */
export function foldOwn(state: BoardState, change: BoardChange): BoardState {
  if (change.reset || change.seq <= state.seq) return state;
  return { ...state, objects: merged(state, change) };
}

/** The objects in drawing order: drawings, then clue cards, then the strings over them. */
export function drawingOrder(objects: Iterable<BoardObject>) {
  const rank = (o: BoardObject) => (o.kind === "card" ? 1 : o.kind === "link" ? 2 : 0);
  return [...objects].sort(
    (a, b) =>
      rank(a) - rank(b) || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
  );
}

export const clampWorld = (v: number) => Math.max(-WORLD, Math.min(WORLD, v));
const round = (v: number, digits = 1) => {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
};

/** The box an object covers ([minX, minY, maxX, maxY]); a string's is its cards' pins. */
export function boxOf(
  o: ObjectData,
  lookup?: (id: string) => ObjectData | undefined,
): [number, number, number, number] | null {
  switch (o.kind) {
    case "stroke": {
      let minX = 0,
        minY = 0,
        maxX = 0,
        maxY = 0;
      for (let i = 0; i < o.points.length; i += 3) {
        minX = Math.min(minX, o.points[i]);
        maxX = Math.max(maxX, o.points[i]);
        minY = Math.min(minY, o.points[i + 1]);
        maxY = Math.max(maxY, o.points[i + 1]);
      }
      return [o.x + minX, o.y + minY, o.x + maxX, o.y + maxY];
    }
    case "rect":
    case "card":
      return [o.x, o.y, o.x + o.w, o.y + o.h];
    case "arrow":
      return [
        Math.min(o.x, o.x + o.dx),
        Math.min(o.y, o.y + o.dy),
        Math.max(o.x, o.x + o.dx),
        Math.max(o.y, o.y + o.dy),
      ];
    case "text":
      return [o.x, o.y, o.x + o.w, o.y + o.size];
    case "link": {
      const a = lookup?.(o.from);
      const b = lookup?.(o.to);
      if (a?.kind !== "card" || b?.kind !== "card") return null;
      const [ax, ay] = pinOf(a);
      const [bx, by] = pinOf(b);
      return [Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)];
    }
  }
}

/** Where a clue card's pin is. */
export const pinOf = (c: CardData): [number, number] => [c.x + c.w / 2, c.y + 10];

/** Whether an object lies inside the world, as the server requires. */
export function inWorld(o: ObjectData) {
  if (o.kind === "link") return true;
  const box = boxOf(o);
  return !!box && box[0] >= -WORLD && box[1] >= -WORLD && box[2] <= WORLD && box[3] <= WORLD;
}

/**
 * How far an object may move by (dx, dy) and stay inside the world: the move, shortened on each
 * axis where it would cross an edge.
 */
export function clampMove(o: ObjectData, dx: number, dy: number): [number, number] {
  const box = boxOf(o);
  if (!box) return [0, 0];
  const [minX, minY, maxX, maxY] = box;
  return [
    Math.max(-WORLD - minX, Math.min(WORLD - maxX, dx)),
    Math.max(-WORLD - minY, Math.min(WORLD - maxY, dy)),
  ];
}

/**
 * Where `v` (on the 0.1 grid) moved by `d` lands, kept where the box [lo, hi] it carries stays
 * inside the world: rounded to tenths, then stepped back inside a tenth at a time.
 */
function moveAxis(v: number, d: number, lo: number, hi: number) {
  let next = round(v + d);
  while (hi + (next - v) > WORLD + 1e-9) next = round(next - 0.1);
  while (lo + (next - v) < -WORLD - 1e-9) next = round(next + 0.1);
  return next;
}

/** The fields that place an object, moved by (dx, dy) and kept in the world: what a patch sends. */
export function movedBy(o: ObjectData, dx: number, dy: number): { x: number; y: number } | null {
  if (o.kind === "link") return null;
  const box = boxOf(o)!;
  return { x: moveAxis(o.x, dx, box[0], box[2]), y: moveAxis(o.y, dy, box[1], box[3]) };
}

/**
 * A stroke from points in world coordinates ([x, y, pressure] triples): anchored at its first
 * point, rounded, every point kept inside the world, pressure kept when it came from a pen.
 */
export function strokeFrom(
  id: string,
  world: number[],
  style: { color: string; width: number; pressure: boolean },
): DraftObject & StrokeData {
  const x = round(clampWorld(world[0]));
  const y = round(clampWorld(world[1]));
  const points: number[] = [];
  for (let i = 0; i < world.length; i += 3) {
    points.push(
      round(clampWorld(world[i]) - x),
      round(clampWorld(world[i + 1]) - y),
      style.pressure ? round(Math.max(0, Math.min(1, world[i + 2])), 2) : 0.5,
    );
  }
  return {
    id,
    kind: "stroke",
    x,
    y,
    points,
    pressure: style.pressure,
    color: style.color,
    width: style.width,
  };
}

/** A rectangle from two corners, inside the world. */
export function rectFrom(
  id: string,
  a: [number, number],
  b: [number, number],
  style: { color: string; width: number; fill: string | null },
): DraftObject & RectData {
  // Corners rounded first, so the size is what the server adds up; at least 1 wide and high,
  // and moved back inside where that minimum would pass the edge.
  const side = (p: number, q: number): [number, number] => {
    const lo = round(clampWorld(Math.min(p, q)));
    const size = Math.max(1, round(round(clampWorld(Math.max(p, q))) - lo));
    return [Math.min(lo, round(WORLD - size)), size];
  };
  const [x, w] = side(a[0], b[0]);
  const [y, h] = side(a[1], b[1]);
  return { id, kind: "rect", x, y, w, h, ...style };
}

/** An arrow from `a` to `b`, inside the world. */
export function arrowFrom(
  id: string,
  a: [number, number],
  b: [number, number],
  style: { color: string; width: number },
): DraftObject & ArrowData {
  const x = round(clampWorld(a[0]));
  const y = round(clampWorld(a[1]));
  return {
    id,
    kind: "arrow",
    x,
    y,
    dx: round(clampWorld(b[0]) - x),
    dy: round(clampWorld(b[1]) - y),
    ...style,
  };
}

/** Places a box of `w` by `h` with its top left at `at`, moved inside the world. */
export function placeBox(at: [number, number], w: number, h: number): [number, number] {
  return [
    round(Math.max(-WORLD, Math.min(WORLD - w, at[0]))),
    round(Math.max(-WORLD, Math.min(WORLD - h, at[1]))),
  ];
}

/** The SVG path of a filled outline (perfect-freehand's polygon). */
export function outlinePath(outline: number[][]) {
  if (outline.length < 4) return "";
  const avg = (a: number, b: number) => (a + b) / 2;
  let d = `M${outline[0][0].toFixed(2)},${outline[0][1].toFixed(2)} Q`;
  for (let i = 0; i < outline.length; i++) {
    const [x0, y0] = outline[i];
    const [x1, y1] = outline[(i + 1) % outline.length];
    d += `${x0.toFixed(2)},${y0.toFixed(2)} ${avg(x0, x1).toFixed(2)},${avg(y0, y1).toFixed(2)} `;
  }
  return d + "Z";
}

/** The objects a person may change: hosts all of them, others their own. */
export const mayEdit = (o: { createdBy: string }, me: string, host: boolean) =>
  host || o.createdBy === me;

// ----- The eraser -----

/** Squared distance from (px, py) to the segment from (ax, ay) to (bx, by). */
function segmentDistance2(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
  const ex = ax + t * dx - px;
  const ey = ay + t * dy - py;
  return ex * ex + ey * ey;
}

/** Whether (x, y) lies within `r` of the path `p` ([x, y] pairs). */
export function nearPath(x: number, y: number, p: readonly number[], r: number) {
  const r2 = r * r;
  if (p.length === 2) return (p[0] - x) ** 2 + (p[1] - y) ** 2 <= r2;
  for (let i = 0; i + 3 < p.length; i += 2)
    if (segmentDistance2(x, y, p[i], p[i + 1], p[i + 2], p[i + 3]) <= r2) return true;
  return false;
}

type Box = [number, number, number, number];

/**
 * The parts of an eraser's trail (world [x, y] pairs) that pass over `box`, as eraser paths
 * relative to `origin`: each stretch over the box (grown by the eraser's half width) on its own,
 * rounded to tenths and thinned to points at least an eighth of the width apart.
 */
export function clipTrail(
  trail: readonly number[],
  width: number,
  box: Box,
  origin: readonly [number, number],
): ErasePath[] {
  const r = width / 2;
  const [minX, minY, maxX, maxY] = [box[0] - r, box[1] - r, box[2] + r, box[3] + r];
  const over = (x1: number, y1: number, x2: number, y2: number) =>
    Math.max(x1, x2) >= minX &&
    Math.min(x1, x2) <= maxX &&
    Math.max(y1, y2) >= minY &&
    Math.min(y1, y2) <= maxY;
  const runs: number[][] = [];
  if (trail.length === 2) {
    if (over(trail[0], trail[1], trail[0], trail[1])) runs.push([trail[0], trail[1]]);
  } else {
    let run: number[] | null = null;
    for (let i = 0; i + 3 < trail.length; i += 2) {
      if (over(trail[i], trail[i + 1], trail[i + 2], trail[i + 3])) {
        if (!run) {
          run = [trail[i], trail[i + 1]];
          runs.push(run);
        }
        run.push(trail[i + 2], trail[i + 3]);
      } else run = null;
    }
  }
  const step = Math.max(0.5, width / 8);
  return runs.map((points) => {
    const p: number[] = [];
    for (let i = 0; i < points.length; i += 2) {
      const x = round(points[i] - origin[0]);
      const y = round(points[i + 1] - origin[1]);
      const last = i + 2 >= points.length;
      if (p.length && !last && Math.hypot(x - p[p.length - 2], y - p[p.length - 1]) < step)
        continue;
      p.push(x, y);
    }
    if (p.length === 2) p.push(p[0], p[1]);
    return { w: round(width), p };
  });
}

/** Points along the segment from a to b, at most `step` apart, a and b included. */
function along(out: number[], ax: number, ay: number, bx: number, by: number, step: number) {
  const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / step));
  for (let i = 0; i <= n; i++) out.push(ax + ((bx - ax) * i) / n, ay + ((by - ay) * i) / n);
}

/**
 * Points (world [x, y] pairs) where an object puts ink, close enough together that an object
 * whose every point is rubbed out shows nothing worth keeping. Text needs its height.
 */
export function inkPoints(o: ErasableData, textHeight = 0): number[] {
  const out: number[] = [];
  switch (o.kind) {
    case "stroke": {
      const step = Math.max(1, o.width / 2);
      if (o.points.length === 3) out.push(o.x + o.points[0], o.y + o.points[1]);
      for (let i = 0; i + 5 < o.points.length; i += 3)
        along(
          out,
          o.x + o.points[i],
          o.y + o.points[i + 1],
          o.x + o.points[i + 3],
          o.y + o.points[i + 4],
          step,
        );
      return out;
    }
    case "rect": {
      const step = Math.max(2, o.width);
      const [x1, y1, x2, y2] = [o.x, o.y, o.x + o.w, o.y + o.h];
      along(out, x1, y1, x2, y1, step);
      along(out, x2, y1, x2, y2, step);
      along(out, x2, y2, x1, y2, step);
      along(out, x1, y2, x1, y1, step);
      if (o.fill) for (let y = y1; y <= y2; y += 8) along(out, x1, y, x2, y, 8);
      return out;
    }
    case "arrow":
      along(out, o.x, o.y, o.x + o.dx, o.y + o.dy, Math.max(2, o.width));
      return out;
    case "text": {
      const step = Math.max(4, o.size / 3);
      const h = Math.max(o.size, textHeight);
      for (let y = o.y; y <= o.y + h; y += step) along(out, o.x, y, o.x + o.w, y, step);
      return out;
    }
  }
}

/** Whether eraser paths (relative to the object) cover every point where it puts ink. */
export function fullyErased(o: ErasableData, paths: readonly ErasePath[], textHeight = 0) {
  if (!paths.length) return false;
  const ink = inkPoints(o, textHeight);
  for (let i = 0; i < ink.length; i += 2) {
    const x = ink[i] - o.x;
    const y = ink[i + 1] - o.y;
    if (!paths.some((e) => nearPath(x, y, e.p, e.w / 2))) return false;
  }
  return true;
}

/** The number of points in eraser paths together. */
export const erasePoints = (paths: readonly ErasePath[]) =>
  paths.reduce((n, e) => n + e.p.length / 2, 0);

/** The SVG path of an eraser path's centre line. */
export function erasePathD(p: readonly number[]) {
  if (p.length < 2) return "";
  let d = `M${p[0]},${p[1]}`;
  for (let i = 2; i + 1 < p.length; i += 2) d += `L${p[i]},${p[i + 1]}`;
  // A dot: a line too short to see, so its round ends draw a circle.
  if (p.length === 2 || (p.length === 4 && p[0] === p[2] && p[1] === p[3])) d += "l0.01,0";
  return d;
}
