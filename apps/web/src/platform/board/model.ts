// The clue board's objects and the pure rules the drawer uses: merging changes, the world's
// bounds, hit boxes, and stroke points. No React and no network here, so tests can run it.

export const WORLD = 1000;
export const LIMITS = { objects: 3000, ops: 200, strokePoints: 1500, text: 2000 } as const;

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
};
export type ArrowData = {
  kind: "arrow";
  x: number;
  y: number;
  dx: number;
  dy: number;
  color: string;
  width: number;
};
export type TextData = {
  kind: "text";
  x: number;
  y: number;
  w: number;
  text: string;
  size: number;
  color: string;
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
  const objects = new Map(state.objects);
  for (const o of change.objects) objects.set(o.id, o);
  for (const id of change.deleted) objects.delete(id);
  return { state: { seq: change.seq, locked: change.locked, objects }, gap: false };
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

/** The fields that place an object, moved by (dx, dy): what a patch sends. */
export function movedBy(o: ObjectData, dx: number, dy: number): { x: number; y: number } | null {
  if (o.kind === "link") return null;
  return { x: round(o.x + dx), y: round(o.y + dy) };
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
  const x1 = clampWorld(Math.min(a[0], b[0]));
  const y1 = clampWorld(Math.min(a[1], b[1]));
  const x2 = clampWorld(Math.max(a[0], b[0]));
  const y2 = clampWorld(Math.max(a[1], b[1]));
  return {
    id,
    kind: "rect",
    x: round(x1),
    y: round(y1),
    w: Math.max(1, round(x2 - x1)),
    h: Math.max(1, round(y2 - y1)),
    ...style,
  };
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
