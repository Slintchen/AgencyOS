import { rawTile, orientation, footprint, piece } from "./transform";
import { terrainSlot, terrainLayer } from "./terrain";
import { investigation, investigationSheets, itemAt } from "./investigation";
// Pure grid operations. A tile is a 1-based index into one sheet, zero means transparent.
export const sheetStride = 4096;
export const maxSide = 256;
// Coarsen only the guides, never snapping or pointer coordinates.
export const gridStep = (cell: number) => (cell < 2 ? 8 : cell < 4 ? 4 : cell < 6 ? 2 : 1);
export const surfaces = ["ground", "rugs", "objects", "props"] as const;
export type Surface = (typeof surfaces)[number];
export type Layer = Surface | "blocked";
export type LayerFlags = Partial<Record<Surface, boolean>>;
export function recommendedLayer(tile: number): Surface | undefined {
  const slot = Math.floor((tile - 1) / sheetStride),
    offset = (tile - 1) % sheetStride;
  if (slot === terrainSlot) return terrainLayer(offset);
  if (investigationSheets.has(slot)) return "objects";
  if (slot === 10001) return (offset >= 48 && offset < 80) || offset >= 128 ? "props" : "objects";
  if ([10003, 10004, 10005, 10007, 10010, 10011, 10012, 10013].includes(slot)) return "objects";
  if (slot === 0)
    return tile === 9 || tile === 10 || (tile >= 41 && tile <= 49)
      ? "rugs"
      : tile <= 8
        ? "ground"
        : "objects";
}
export type Point = { x: number; y: number };
export type TacticalBar = {
  name: string;
  current: number;
  max: number;
  color: string;
  see: string;
  field?: string;
  resource?: boolean;
};
export type Pawn = Point & {
  icon?: string;
  bars?: TacticalBar[];
  remaining?: number;
  move?: number;
  vision?: number;
  range?: number[];
  controls?: boolean;
  controller?: string;
  owner?: string;
  faction?: string;
  held?: boolean;
  override?: boolean;
  portal?: boolean;
  canSwitch?: boolean;
  on?: boolean;

  // Displacement from a cell's center, used only in free mode. Pathfinding stays integer.
  offset?: Point;
  id: string;
  name: string;
  portrait: number;
  sprite?: string;
  facing?: number;
  /** At a table: the cell a walk set out from, while that walk is the pawn's last change of place. */
  from?: Point;
  /** Optional walk speed multiplier for the recorded grid walk (default 1). */
  moveSpeed?: number;
  /** Transient animation id updated when the pawn performs an emote hop. */
  jumpId?: string;
  down?: boolean;
  player: boolean;
  hidden: boolean;
  locked: boolean;
};
export const portalKinds = { door: "门", stairs: "楼梯", gate: "传送点" };
export type Portal = Point & {
  kind: keyof typeof portalKinds;
  name: string;
  target: string;
  to: Point;
};
export type Scene = Record<Layer, number[]> & {
  origin?: Point;
  underlay?: number[];
  pictures?: Record<string, string>;
  opaque?: number[];
  secrets?: number[];
  fog?: number[];
  lights?: (Point & { range: number; angle: number; facing: number; on: boolean })[];
  spawns?: (Point & { group: string })[];
  marks?: (Point & { id: string; author: string; text: string; kind: string; to?: Point })[];
  weather?: string;
  effect?: string;
  effectId?: string;
  effectDurationMs?: number;
  portals?: Portal[];
  background?: {
    id: string;
    width: number;
    height: number;
    pitch: number;
    zoom: number;
    // Source pixels per cell and signed image shifts; absent in centred legacy maps.
    pitchY?: number;
    offsetX?: number;
    offsetY?: number;
  };
  name: string;
  width: number;
  height: number;
  pawns: Pawn[];
};
export type Stamp = {
  tile: number;
  width: number;
  height: number;
  columns: number;
  whole?: boolean;
  op?: number;
};
export type Brush = "brush" | "erase" | "rect" | "fill";
export type Mode = "edit" | "host" | "player";
export const single = (tile: number): Stamp => ({ tile, width: 1, height: 1, columns: 1 });
export function objectStamp(tile: number): Stamp {
  const op = orientation(tile);
  if (op) return { ...objectStamp(rawTile(tile)), op };
  const slot = Math.floor((tile - 1) / sheetStride);
  const item = itemAt(slot, (tile - 1) % sheetStride);
  if (!item) return single(tile);
  const { columns } = investigation;
  return {
    tile: slot * sheetStride + item.y * columns + item.x + 1,
    width: item.width,
    height: item.height,
    columns,
    whole: true,
  };
}
export const at = (map: Scene, p: Point) => p.y * map.width + p.x;
export const point = (map: Scene, i: number) => ({
  x: i % map.width,
  y: Math.floor(i / map.width),
});
export const inside = (map: Scene, p: Point) =>
  Number.isInteger(p.x) &&
  Number.isInteger(p.y) &&
  p.x >= 0 &&
  p.y >= 0 &&
  p.x < map.width &&
  p.y < map.height;
export const same = (a: Point, b: Point) => a.x === b.x && a.y === b.y;
export const distance = (a: Point, b: Point) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
export function emptyScene(name: string, width: number, height: number): Scene {
  if (![width, height].every((n) => Number.isInteger(n) && n > 0 && n <= maxSide))
    throw new Error(`地图每边必须是 1 至 ${maxSide} 的整数`);
  const cells = () => Array<number>(width * height).fill(0);
  return {
    name,
    width,
    height,
    ground: cells(),
    rugs: cells(),
    objects: cells(),
    props: cells(),
    blocked: cells(),
    pawns: [],
  };
}

export function restoreScene(scene: Scene): Scene {
  const base = emptyScene(scene.name, scene.width, scene.height);
  return { ...base, ...scene };
}

function neighbors(map: Scene, i: number) {
  const { width: w, height: h } = map;
  const near: number[] = [];
  if (i % w > 0) near.push(i - 1);
  if (i % w < w - 1) near.push(i + 1);
  if (i >= w) near.push(i - w);
  if (i < (h - 1) * w) near.push(i + w);
  return near;
}

// Clear a previous object only when all its pieces still match the original
// placement. Never erase adjacent unrelated tiles or a hand-edited fragment.
function clearItem(cells: number[], index: number, width: number) {
  const tile = cells[index];
  if (!tile) return;
  const item = objectStamp(tile);
  if (!item.whole) {
    cells[index] = 0;
    return;
  }
  const { width: w, height: h } = footprint(item);
  let offset = 0;
  while (offset < w * h && piece(item, offset % w, Math.floor(offset / w)) !== tile) offset++;
  const x = (index % width) - (offset % w),
    y = Math.floor(index / width) - Math.floor(offset / w);
  const positions: number[] = [];
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const k = (y + j) * width + x + i;
      if (x + i < 0 || x + i >= width || cells[k] !== piece(item, i, j)) {
        cells[index] = 0;
        return;
      }
      positions.push(k);
    }
  for (const k of positions) cells[k] = 0;
}

// A pointer can skip cells when drawing quickly or zoomed out.
export function paint(
  map: Scene,
  layer: Layer,
  brush: Brush,
  stamp: Stamp,
  from: Point,
  to: Point,
): Scene {
  if (!inside(map, from) || !inside(map, to)) return map;
  const tile = brush === "erase" ? single(0) : layer === "blocked" ? single(1) : stamp;
  const { width, height } = footprint(tile);
  const cells = map[layer].slice();
  const put = (x: number, y: number, dx: number, dy: number) => {
    if (x < map.width && y < map.height) cells[y * map.width + x] = piece(tile, dx, dy);
  };
  if (stamp.whole && layer !== "blocked" && brush === "brush") {
    if (to.x + width > map.width || to.y + height > map.height) return map;
    for (let j = 0; j < height; j++)
      for (let i = 0; i < width; i++) {
        const index = (to.y + j) * map.width + to.x + i;
        if (cells[index]) clearItem(cells, index, map.width);
      }
    for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) put(to.x + i, to.y + j, i, j);
  } else if (brush === "fill") {
    const start = at(map, from);
    const old = cells[start];
    if (old === piece(tile, 0, 0)) return map;
    const queue = [start];
    cells[start] = piece(tile, 0, 0);
    for (let n = 0; n < queue.length; n++) {
      for (const next of neighbors(map, queue[n])) {
        if (cells[next] !== old) continue;
        cells[next] = piece(tile, 0, 0);
        queue.push(next);
      }
    }
  } else if (brush === "rect") {
    const left = Math.min(from.x, to.x),
      top = Math.min(from.y, to.y);
    for (let y = top; y <= Math.max(from.y, to.y); y++)
      for (let x = left; x <= Math.max(from.x, to.x); x++) put(x, y, x - left, y - top);
  } else {
    const dx = to.x - from.x,
      dy = to.y - from.y;
    const steps = Math.max(Math.abs(dx), Math.abs(dy), 1);
    for (let n = 0; n <= steps; n++) {
      const x = from.x + Math.round((dx * n) / steps),
        y = from.y + Math.round((dy * n) / steps);
      if (stamp.whole && layer !== "blocked" && brush === "erase") {
        clearItem(cells, y * map.width + x, map.width);
        continue;
      }
      for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) put(x + i, y + j, i, j);
    }
  }
  return cells.some((v, i) => map[layer][i] !== v) ? { ...map, [layer]: cells } : map;
}

export function visibleScene(map: Scene, mode: Mode): Scene {
  if (mode !== "player") return map;
  const result = { ...map, portals: undefined, pawns: map.pawns.filter((p) => !p.hidden) };
  if (map.secrets?.length) {
    result.objects = map.objects.slice();
    result.props = map.props.slice();
    for (const i of map.secrets) {
      result.objects[i] = 0;
      result.props[i] = 0;
    }
  }
  delete result.secrets;
  delete result.spawns;
  delete result.opaque;
  return result;
}
export function wallMask(map: Scene) {
  return map.objects.map((id) =>
    Number(
      [11, 12, 13, 14, 17, 39, 40].includes(rawTile(id)) ||
        [6, 8, 9, 10].includes(rawTile(id) - terrainSlot * sheetStride),
    ),
  );
}
export function controllable(p: Pawn, mode: Mode) {
  return mode === "edit" || (!p.locked && (mode === "host" || (p.player && !p.hidden)));
}

export function pawnPosition(p: Pawn, free: boolean): Point {
  return free && p.offset ? { x: p.x + p.offset.x, y: p.y + p.offset.y } : { x: p.x, y: p.y };
}

export function onBoard(map: Scene, p: Point, free: boolean) {
  return free
    ? p.x >= -0.5 && p.x < map.width - 0.5 && p.y >= -0.5 && p.y < map.height - 0.5
    : inside(map, p);
}

export function hitPawn(map: Scene, p: Point, free: boolean, selected: string) {
  if (!free) return map.pawns.find((v) => same(v, p));
  let closest: Pawn | undefined;
  let radius = 0.49;
  for (const pawn of map.pawns) {
    const pos = pawnPosition(pawn, true);
    const d = Math.hypot(p.x - pos.x, p.y - pos.y);
    if (d < radius || (d === radius && pawn.id === selected)) {
      closest = pawn;
      radius = d;
    }
  }
  return closest;
}

export function openPosition(map: Scene, free: boolean): Point | undefined {
  const used = new Set(map.pawns.map((p) => at(map, p)));
  // A linear scan keeps center-first placement without sorting up to 65,536 cells.
  const cx = (map.width - 1) / 2,
    cy = (map.height - 1) / 2;
  let nearest = -1,
    best = Infinity;
  for (let i = 0; i < map.blocked.length; i++) {
    if (used.has(i) || (!free && map.blocked[i])) continue;
    if (!free && !map.background) return point(map, i);
    const distance = ((i % map.width) - cx) ** 2 + (Math.floor(i / map.width) - cy) ** 2;
    if (distance < best) {
      nearest = i;
      best = distance;
    }
  }
  if (nearest !== -1) return point(map, nearest);
  if (free) return { x: Math.floor(cx), y: Math.floor(cy) };
}

/** Four-way path on the public grid. Unrevealed markers never change a player's route. */
export function route(
  map: Scene,
  id: string,
  to: Point,
  mode: Mode,
  free: boolean,
): Point[] | null {
  const pawn = map.pawns.find((p) => p.id === id);
  if (!pawn || !controllable(pawn, mode) || !onBoard(map, to, free)) return null;
  if (free) {
    const from = pawnPosition(pawn, true);
    return same(from, to) ? [from] : [from, to];
  }
  return gridPath(map, pawn, to, mode);
}

/**
 * The way a pawn most likely walked to a cell, for showing a move someone else made.
 * Unlike route it does not ask who may move the pawn or what the viewer can see.
 */
export function walkedPath(map: Scene, id: string, to: Point): Point[] | null {
  const pawn = map.pawns.find((p) => p.id === id);
  return pawn && inside(map, to) ? gridPath(map, pawn, to, "host") : null;
}

function gridPath(map: Scene, pawn: Pawn, to: Point, mode: Mode): Point[] | null {
  const occupied = new Set(
    map.pawns.filter((p) => p.id !== pawn.id && !p.hidden).map((p) => at(map, p)),
  );
  const start = at(map, pawn),
    end = at(map, to);
  if (start === end) return [point(map, start)];
  if (occupied.has(end)) return null;
  if (mode === "edit") return [point(map, start), to];
  const parent = new Int32Array(map.width * map.height).fill(-1);
  parent[start] = start;
  const queue = [start];
  for (let n = 0; n < queue.length && parent[end] === -1; n++) {
    for (const next of neighbors(map, queue[n])) {
      if (parent[next] !== -1 || map.blocked[next] || occupied.has(next)) continue;
      if (
        mode === "player" &&
        map.fog &&
        map.fog[next] !== 2 &&
        !(pawn.vision === 0 && n === 0 && next === end)
      )
        continue;
      parent[next] = queue[n];
      queue.push(next);
    }
  }
  if (parent[end] === -1) return null;
  const path = [point(map, end)];
  for (let i = end; i !== start; i = parent[i]) path.push(point(map, parent[i]));
  return path.reverse();
}

export function direction(a: Point, b: Point) {
  if (Math.abs(b.x - a.x) > Math.abs(b.y - a.y)) return b.x < a.x ? 1 : 2;
  return b.y < a.y ? 3 : 0;
}

export function movePawn(map: Scene, id: string, to: Point, mode: Mode, free: boolean): Scene {
  const path = route(map, id, to, mode, free);
  if (!path || path.length < 2) return map;
  const facing = direction(path[path.length - 2], to);
  const x = Math.floor(to.x + 0.5),
    y = Math.floor(to.y + 0.5);
  const offset = free ? { x: to.x - x, y: to.y - y } : undefined;
  return {
    ...map,
    pawns: map.pawns.map((p) =>
      p.id === id ? { ...p, x, y, offset, ...(p.sprite ? { facing } : {}) } : p,
    ),
  };
}

export type Timeline = { past: Scene[]; scene: Scene; future: Scene[] };
export const startHistory = (scene: Scene): Timeline => ({ scene, past: [], future: [] });
export function change(history: Timeline, next: Scene | "undo" | "redo"): Timeline {
  const { past, scene, future } = history;
  if (next === "undo")
    return past.length
      ? { past: past.slice(0, -1), scene: past.at(-1)!, future: [scene, ...future] }
      : history;
  if (next === "redo")
    return future.length
      ? { past: [...past, scene], scene: future[0], future: future.slice(1) }
      : history;
  return next === scene ? history : { past: [...past.slice(-59), scene], scene: next, future: [] };
}
