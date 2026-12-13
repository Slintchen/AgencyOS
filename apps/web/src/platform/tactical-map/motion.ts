import { direction, type Point } from "./model";

export type Step = Point & { row: number; column: number };

// One step per grid edge; this is visual interpolation, never game state.
export function walkAt(path: Point[], elapsed: number): Step | undefined {
  const edges = path.length - 1;
  const phase = Math.max(0, elapsed) / Math.min(180, 1800 / edges);
  const index = Math.floor(phase);
  if (index >= edges) return;
  const a = path[index],
    b = path[index + 1];
  const t = phase - index;
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    row: direction(a, b),
    column: t < 0.18 || t > 0.82 ? 1 : index % 2 === 0 ? 0 : 2,
  };
}

// Snap to physical pixels, not CSS pixels. Oversized frames surround the same 64px core.
export function spriteBox(foot: Point, cell: number, ratio: number, frame = 64, pivot = 56) {
  const scale = Math.max(1, Math.round((cell * ratio) / 48));
  return {
    left: (Math.round(foot.x * ratio) - (frame / 2) * scale) / ratio,
    top: (Math.round(foot.y * ratio) - ((frame - 64) / 2 + pivot) * scale) / ratio,
    size: (frame * scale) / ratio,
  };
}
