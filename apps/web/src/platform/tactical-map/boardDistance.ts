import { onBoard, type Point, type Scene } from "./model";

/** The tray checks the opaque, single-use key; the MIME type alone is not proof of origin. */
export const pieceDragType = "application/x-agencyos-dnd-piece";
export const dndCellFeet = 5;

/** Range between squares, not a path: diagonals cost one square, terrain is immaterial. */
export function dndDistanceFeet(a: Point, b: Point): number {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) * dndCellFeet;
}

/** Canvas-local CSS pixels to board coordinates. Drops, like taps, use the containing square. */
export function boardPoint(
  map: Scene,
  camera: Point & { cell: number },
  pointer: Point,
  continuous: boolean,
): Point | null {
  const x = (pointer.x - camera.x) / camera.cell,
    y = (pointer.y - camera.y) / camera.cell;
  const p = continuous ? { x: x - 0.5, y: y - 0.5 } : { x: Math.floor(x), y: Math.floor(y) };
  return onBoard(map, p, continuous) ? p : null;
}
