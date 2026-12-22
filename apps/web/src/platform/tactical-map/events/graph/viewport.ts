import type { Point } from "../../model";
import { width, type Box, type Card } from "./layout";

export type Size = Pick<Box, "width" | "height">;
export type View = Point & { scale: number };
const footer = 25;

export function fit(bounds: Box, size: Size): View {
  const h = size.height - footer;
  // Never make long chains illegible just to squeeze everything onto a phone.
  const scale = Math.max(
    size.width < 540 ? 0.83 : 0.56,
    Math.min((size.width - 56) / bounds.width, (h - 28) / bounds.height, 1.12),
  );
  return {
    scale,
    x: Math.round(Math.max(26, (size.width - bounds.width * scale) / 2) - bounds.x * scale),
    y: Math.round(Math.max(12, (h - bounds.height * scale) / 2) - bounds.y * scale + 3),
  };
}

export function world(view: View, point: Point): Point {
  return { x: (point.x - view.x) / view.scale, y: (point.y - view.y) / view.scale };
}

export function zoom(view: View, scale: number, anchor: Point): View {
  const center = world(view, anchor);
  scale = Math.max(0.28, Math.min(scale, 2.25));
  return { x: anchor.x - center.x * scale, y: anchor.y - center.y * scale, scale };
}

// Auto-follow only scrolls an obscured axis. Keep neighbouring cards in the frame
// near either end of long chains; manual panning is deliberately unrestricted.
export function reveal(view: View, size: Size, card: Card, bounds: Box): View {
  const { scale } = view;
  function offset(axis: "x" | "y", extent: number, length: number, margin: number) {
    const start = card[axis] * scale;
    const span = length * scale;
    const screen = start + view[axis];
    if (screen >= margin && screen + span <= extent - margin) return view[axis];
    if (span >= extent - 2 * margin) return margin - start;
    const origin = bounds[axis] * scale;
    const total = (axis === "x" ? bounds.width : bounds.height) * scale;
    if (total <= extent - 2 * margin) return (extent - total) / 2 - origin;
    const centered = (extent - span) / 2 - start;
    return Math.min(margin - origin, Math.max(centered, extent - margin - origin - total));
  }
  const x = offset("x", size.width, width, 14);
  const y = offset("y", size.height - (size.width <= 520 ? 38 : 34), card.height, 10);
  return x === view.x && y === view.y ? view : { x, y, scale };
}

export function curve(start: Point, end: Point) {
  const { x, y } = start;
  const dx = Math.max(28, Math.min(180, Math.abs(end.x - x) * 0.55));
  if (x < end.x - 5) return `M${x},${y} C${x + dx},${y} ${end.x - dx},${end.y} ${end.x},${end.y}`;
  // A manually positioned destination can be behind its source: route around the cards.
  const mid = Math.abs(y - end.y) > 90 ? (y + end.y) / 2 : Math.min(y, end.y) - 60;
  return `M${x},${y} C${x + 48},${y} ${x + 48},${mid} ${(x + end.x) / 2},${mid} S${end.x - 48},${end.y} ${end.x},${end.y}`;
}
