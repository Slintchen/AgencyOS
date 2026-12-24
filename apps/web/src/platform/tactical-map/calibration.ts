import { gridLayout, limitsFor, type Background } from "./background";
import { maxSide, type Point } from "./model";

export type Alignment = Required<Pick<Background, "pitch" | "pitchY" | "offsetX" | "offsetY">>;
export type Size = { width: number; height: number };
export type Layout = ReturnType<typeof gridLayout>;
export const roundPixel = (n: number) => Math.round(n * 10000) / 10000;
export function defaultAlignment({ width, height }: Size): Alignment {
  const { suggested } = limitsFor(width, height);
  return { pitch: suggested, pitchY: suggested, offsetX: 0, offsetY: 0 };
}

// Measure intervals, not the number of lines. The first point fixes both phases,
// even if it is near the far corner or the second point lies above/left of it.
export function calibrate(size: Size, a: Point, b: Point, spans: Point): Alignment {
  if (![spans.x, spans.y].every((n) => Number.isInteger(n) && n > 0 && n <= maxSide))
    throw Error(`横纵跨格数都须为 1 至 ${maxSide} 的整数`);
  if (![a, b].every(({ x, y }) => x >= 0 && y >= 0 && x <= size.width && y <= size.height))
    throw Error("请在图内选取交点");
  const pitch = roundPixel(Math.abs(b.x - a.x) / spans.x);
  const pitchY = roundPixel(Math.abs(b.y - a.y) / spans.y);
  if (pitch < 1 || pitchY < 1) throw Error("请选斜对角的两个交点，每格至少 1 px");
  const result = {
    pitch,
    pitchY,
    offsetX: roundPixel(Math.round(a.x / pitch) * pitch - a.x),
    offsetY: roundPixel(Math.round(a.y / pitchY) * pitchY - a.y),
  };
  gridLayout({ ...size, ...result });
  return result;
}

// Camera zoom and pan are preview-only. Coordinates here are CSS pixels, not
// canvas backing pixels, so pointer input works at any device pixel ratio.
export function previewFrame(grid: Layout, bounds: Size, zoom: number, pan: Point) {
  const cell = Math.min(bounds.width / grid.cols, bounds.height / grid.rows) * zoom;
  return {
    cell,
    x: (bounds.width - grid.cols * cell) / 2 + pan.x,
    y: (bounds.height - grid.rows * cell) / 2 + pan.y,
  };
}
export function sourcePoint(
  grid: Layout,
  frame: ReturnType<typeof previewFrame>,
  size: Size,
  p: Point,
) {
  return {
    x: (((p.x - frame.x) / frame.cell - grid.x) * size.width) / grid.width,
    y: (((p.y - frame.y) / frame.cell - grid.y) * size.height) / grid.height,
  };
}
