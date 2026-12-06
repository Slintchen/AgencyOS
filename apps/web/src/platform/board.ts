// Geometry of the pin-board hall (`board` layout): how each item is pinned, where the theme's
// notes go among the module cards, and which pins the string joins. Fixed patterns, so the
// board looks the same on every visit and in every browser.

/** Angles as shares of the theme's largest tilt: some cards crooked, some straight. */
const tilts = [-0.55, 0, 0.8, -0.25, 0, 0.45, -0.9, 0.15, 0.6, 0];
/** Where the pin sits along the top edge, in percent. */
const pinSpots = [50, 44, 57, 50, 41, 55, 47, 60, 52, 45];

export const DEFAULT_BOARD_TILT = 3;
export const MAX_BOARD_TILT = 8;

export function pinnedTilt(index: number, maxTilt = DEFAULT_BOARD_TILT) {
  const max = Math.min(Math.max(Number.isFinite(maxTilt) ? maxTilt : 0, 0), MAX_BOARD_TILT);
  return Math.round(tilts[index % tilts.length] * max * 100) / 100 || 0;
}

export const pinSpot = (index: number) => pinSpots[index % pinSpots.length];

export const DEFAULT_PINS = ["#c62828", "#d9a400", "#1f5fbf", "#2e7d32"];

export function pinColor(index: number, pins: readonly string[] | undefined) {
  const list = pins?.length ? pins : DEFAULT_PINS;
  return list[index % list.length];
}

export type BoardItem<C, N> =
  { kind: "card"; card: C; index: number } | { kind: "note"; note: N; index: number };

/**
 * Module cards in order, with a note after the first card and then after every second one;
 * notes left over go at the end. `index` counts every item, for its tilt and pin.
 */
export function boardItems<C, N>(cards: readonly C[], notes: readonly N[]): BoardItem<C, N>[] {
  const items: BoardItem<C, N>[] = [];
  let note = 0;
  const pushNote = () => items.push({ kind: "note", note: notes[note++], index: items.length });
  cards.forEach((card, position) => {
    items.push({ kind: "card", card, index: items.length });
    if (note < notes.length && position % 2 === 0) pushNote();
  });
  while (note < notes.length) pushNote();
  return items;
}

export type Point = { x: number; y: number };

/** How many items the first row holds: those whose pin is level with the first. */
export function columnsOf(points: readonly Point[], tolerance = 40) {
  if (!points.length) return 0;
  const first = points[0].y;
  let columns = 0;
  while (columns < points.length && Math.abs(points[columns].y - first) <= tolerance) columns++;
  return columns;
}

/**
 * The string between pins: each pin to the next in reading order, and every second pin down to
 * the one below it. Pairs of indices, each pair once.
 */
export function stringLinks(count: number, columns: number): [number, number][] {
  const links: [number, number][] = [];
  for (let i = 0; i + 1 < count; i++) links.push([i, i + 1]);
  if (columns > 1) for (let i = 0; i + columns < count; i += 2) links.push([i, i + columns]);
  return links;
}

/** A string pulled nearly tight: a slight sag, more over longer spans. */
export function stringPath(a: Point, b: Point) {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const sag = Math.min(26, length * 0.06);
  const r = (n: number) => Math.round(n * 10) / 10;
  return `M${r(a.x)} ${r(a.y)}Q${r((a.x + b.x) / 2)} ${r((a.y + b.y) / 2 + sag)} ${r(b.x)} ${r(b.y)}`;
}
