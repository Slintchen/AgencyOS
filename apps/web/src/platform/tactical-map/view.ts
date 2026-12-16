import type { Point } from "./model";

/** What the canvas shows of the map: the size of a cell, and how far the map is off the middle. */
export type View = { cell: number; pan: Point };

/** Cells from half the size that fits the canvas to five times it, or at least 48 px. */
export const limitCell = (cell: number, fit: number) =>
  Math.max(1, Math.round(fit / 2), Math.min(Math.max(48, fit * 5), cell));

/**
 * The view with cells of another size. The map stays where it is at `anchor`, a point counted from
 * the middle of the canvas.
 */
export function zoomTo({ cell, pan }: View, next: number, anchor: Point): View {
  const by = 1 - next / cell;
  return {
    cell: next,
    pan: { x: pan.x + (anchor.x - pan.x) * by, y: pan.y + (anchor.y - pan.y) * by },
  };
}

type Fingers = readonly [Point, Point];
const middle = ([a, b]: Fingers) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const apart = ([a, b]: Fingers) => Math.hypot(a.x - b.x, a.y - b.y);
/** The view after two fingers that held the map moved: what was between them still is. */
export function pinch(view: View, fit: number, from: Fingers, to: Fingers): View {
  const held = middle(from),
    now = middle(to);
  const size = Math.round((view.cell * apart(to)) / Math.max(1, apart(from)));
  const { cell, pan } = zoomTo(view, limitCell(size, fit), held);
  return { cell, pan: { x: pan.x + now.x - held.x, y: pan.y + now.y - held.y } };
}
