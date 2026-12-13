import { sheetStride } from "./model";
import { neighborsMask, terrainSlot } from "./terrain";

// Original inn tile IDs. Fixtures share a wall profile but keep their own artwork.
const fixtures = new Map([
  [12, 0],
  [13, 1],
  [40, 2],
  [39, 3],
  [17, 4],
]);
// The original automatic terrain palette also exposes the inn's masonry.
export const stoneBrush = terrainSlot * sheetStride + 6;
export function innWall(id: number) {
  return (
    id === terrainSlot * sheetStride + 8 ||
    id === 11 ||
    id === 14 ||
    id === stoneBrush ||
    fixtures.has(id)
  );
}
const stone = (id: number) => id === 14 || id === 17 || id === stoneBrush;
const furnishing = (id: number) => id === 16 || id === 50;

// inn-walls.png rows 0 and 1 are timber and masonry. Each quarter selects
// an outside corner, horizontal trim, vertical trim, inside corner or field.
const corners = [
  [8, 1, 16],
  [2, 1, 32],
  [8, 4, 128],
  [2, 4, 64],
] as const;
export function wallQuarters(mask: number) {
  return corners.map(([side, end, diagonal]) => {
    if (!(mask & end)) return mask & side ? 1 : 0;
    if (!(mask & side)) return 2;
    return mask & diagonal ? 4 : 3;
  });
}

export function wallProfile(cells: number[], index: number, width: number) {
  const id = cells[index];
  if (!innWall(id) && !furnishing(id)) return;
  // Only built-in shelves/pictures between wall sections are part of the wall.
  // A loose cabinet touching a wall must not open the wall's outer trim.
  const connects = (i: number) => {
    if (!furnishing(cells[i])) return innWall(cells[i]);
    const start = i - (i % width);
    let left = i - 1,
      right = i + 1;
    while (left >= start && furnishing(cells[left])) left--;
    while (right < start + width && furnishing(cells[right])) right++;
    return left >= start && right < start + width && innWall(cells[left]) && innWall(cells[right]);
  };
  if (!connects(index)) return;
  const mask = neighborsMask(cells, index, width, connects);
  const masonry =
    stone(id) ||
    (id !== 11 &&
      !!(
        (mask & 1 && stone(cells[index - width])) ||
        (mask & 2 && stone(cells[index + 1])) ||
        (mask & 4 && stone(cells[index + width])) ||
        (mask & 8 && stone(cells[index - 1]))
      ));
  return { mask, material: masonry ? 1 : 0 };
}

const cache = new Map<number, HTMLCanvasElement>();
export function innWallImage(
  atlas: HTMLImageElement,
  original: HTMLImageElement,
  cells: number[],
  index: number,
  width: number,
) {
  const id = cells[index];
  const profile = wallProfile(cells, index, width);
  if (!profile) return;
  const { mask, material } = profile;
  const key = ((id === stoneBrush ? 14 : id) * 2 + material) * 256 + mask;
  const saved = cache.get(key);
  if (saved) return saved;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 32;
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingEnabled = false;
  wallQuarters(mask).forEach((col, quarter) => {
    const x = (quarter % 2) * 16,
      y = Math.floor(quarter / 2) * 16;
    ctx.drawImage(atlas, col * 32 + x, material * 32 + y, 16, 16, x, y, 16, 16);
  });
  const fixture = fixtures.get(id);
  if (fixture !== undefined) ctx.drawImage(atlas, fixture * 32, 64, 32, 32, 0, 0, 32, 32);
  if (furnishing(id)) {
    const x = ((id - 1) % 5) * 32,
      y = Math.floor((id - 1) / 5) * 32;
    ctx.drawImage(original, x, y, 32, 32, 1, 5, 30, 23);
  }
  cache.set(key, canvas);
  return canvas;
}
