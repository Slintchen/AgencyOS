import type { Stamp } from "./model";
// One of the eight symmetries of a square. Mirror X before rotating clockwise.
// IDs below the stride keep their legacy value, including all built-in slots.
const stride = 100_000_000;
export const rawTile = (id: number) => id % stride;
export const orientation = (id: number) => Math.floor(id / stride);
export const oriented = (id: number, op: number) => (id ? rawTile(id) + op * stride : 0);
export function turn(op: number, kind: "rotate" | "flipX" | "flipY") {
  const r = op % 4,
    flipped = op >= 4;
  if (kind === "rotate") return ((r + 1) % 4) + (flipped ? 4 : 0);
  return (((kind === "flipX" ? 4 : 6) - r) % 4) + (flipped ? 0 : 4);
}
export function footprint(s: Stamp) {
  return (s.op ?? 0) % 2
    ? { width: s.height, height: s.width }
    : { width: s.width, height: s.height };
}
export function piece(s: Stamp, x: number, y: number) {
  const op = s.op ?? 0;
  const { width, height } = footprint(s);
  x %= width;
  y %= height;
  for (let i = 0; i < op % 4; i++) [x, y] = [y, (i % 2 ? height : width) - 1 - x];
  if (op >= 4) x = s.width - 1 - x;
  return oriented(s.tile + y * s.columns + x, op);
}
