// Frame ids are the cells in the 3 x 5 PNG, including the two unused corners.
export type Size = 32 | 64;
export type Point = { x: number; y: number };
export type Frame = Uint8ClampedArray;
export const directions = ["正面", "向左", "向右", "背面", "倒地"];
export const steps = ["迈步 A", "站立", "迈步 B"];
export const frames = Array.from({ length: 13 }, (_, i) => (i === 12 ? 13 : i));
export function label(frame: number) {
  return frame === 13 ? "倒地" : `${directions[Math.floor(frame / 3)]} · ${steps[frame % 3]}`;
}
export const anchor = (size: Size) => ({ x: size / 2, y: (size * 31) / 32 });
export const blank = (size: Size) => new Uint8ClampedArray(size * size * 4);
export const hasInk = (frame: Frame) => frame.some((a, i) => i % 4 === 3 && a > 0);
// Refuse to push ink out of the frame. An alignment nudge should never crop artwork.
export function nudge(frame: Frame, size: Size, dx: number, dy: number) {
  const moved = blank(size);
  for (let i = 0; i < size * size; i++) {
    if (!frame[i * 4 + 3]) continue;
    const x = (i % size) + dx,
      y = Math.floor(i / size) + dy;
    if (x < 0 || x >= size || y < 0 || y >= size) return;
    moved.set(frame.subarray(i * 4, i * 4 + 4), (x + y * size) * 4);
  }
  return moved;
}
export function mirror(frame: Frame, size: Size) {
  const result = blank(size);
  for (let i = 0; i < size * size; i++) {
    result.set(frame.subarray(i * 4, i * 4 + 4), (i + size - 1 - 2 * (i % size)) * 4);
  }
  return result;
}
function rgba(color: string) {
  return color
    ? [
        ...color
          .slice(1)
          .match(/../g)!
          .map((x) => parseInt(x, 16)),
        255,
      ]
    : [0, 0, 0, 0];
}
export function paint(frame: Frame, size: Size, a: Point, b: Point, color: string, width: number) {
  const pixel = rgba(color);
  const count = Math.max(1, Math.abs(a.x - b.x), Math.abs(a.y - b.y));
  const offset = Math.floor(width / 2);
  for (let i = 0; i <= count; i++) {
    const x = Math.round(a.x + ((b.x - a.x) * i) / count) - offset;
    const y = Math.round(a.y + ((b.y - a.y) * i) / count) - offset;
    for (let j = y; j < y + width; j++)
      for (let k = x; k < x + width; k++) {
        if (k >= 0 && k < size && j >= 0 && j < size) frame.set(pixel, 4 * (j * size + k));
      }
  }
}
export function fill(frame: Frame, size: Size, { x, y }: Point, color: string) {
  const origin = y * size + x;
  const target = frame.slice(origin * 4, origin * 4 + 4);
  const pixel = rgba(color);
  if (target.every((v, i) => v === pixel[i])) return;
  const stack = [origin];
  while (stack.length) {
    const i = stack.pop()!;
    if (!target.every((v, j) => frame[i * 4 + j] === v)) continue;
    frame.set(pixel, 4 * i);
    if (i % size > 0) stack.push(i - 1);
    if (i % size < size - 1) stack.push(i + 1);
    if (i >= size) stack.push(i - size);
    if (i < size * (size - 1)) stack.push(i + size);
  }
}
export const slots = {
  hat: "头饰",
  hair: "发型",
  top: "上装",
  leg: "下装",
  feet: "鞋履",
  body: "身体",
  head: "头部",
  face: "五官",
  accessory: "配饰",
  whole: "整个人物",
};
export type Slot = keyof typeof slots;
export function available(size: Size) {
  return (Object.keys(slots) as Slot[]).filter((k) =>
    size === 64 ? k !== "face" : !["leg", "feet", "head", "body"].includes(k),
  );
}
// A whole token can use 48px frames even though the editable layer sets are 32px and 64px.
export type TokenFrame = Size | 48;
export function tokenFrameSize(width: number, height: number): TokenFrame {
  const size = width / 3;
  if (size === 32 || size === 48 || size === 64) return size;
  throw Error(
    `图片是 ${width}×${height}，请使用三列、四行或五行的 PNG，每帧为 32、48 或 64 像素的正方形。`,
  );
}

// Keep the server and older clients on their existing 3 × 5 layouts. Copy each 48px
// frame at native scale, centered horizontally with its bottom edge on the foot line.
export function tokenPlacement(size: TokenFrame, index: number) {
  const target = size === 48 ? 64 : size;
  return {
    x: (index % 3) * target + (target - size) / 2,
    y: Math.floor(index / 3) * target + (size === 48 ? anchor(target).y - size : 0),
    target,
  };
}
export function checkSize(size: TokenFrame, w: number, h: number, allowFrame: boolean) {
  if (allowFrame && w === size && h === size) return "single";
  if (w === size * 3 && (h === size * 4 || h === size * 5))
    return h === size * 5 ? "sheet" : "walk";
  throw Error(
    `图片是 ${w}×${h}，请使用 ${allowFrame ? `${size}×${size} 单帧或 ` : ""}${size * 3}×${size * 4} 四行图集或 ${size * 3}×${size * 5} 五行图集。`,
  );
}
