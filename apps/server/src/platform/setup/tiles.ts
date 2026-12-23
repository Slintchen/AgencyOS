import { layers, requireRule as check, type Scene } from "../tactical-model.js";

// Catalog only, not the editor or its assets. The setup tests compare this to bundledSheets.
export const bundledTileCounts: ReadonlyMap<number, number> = new Map([
  [0, 50],
  [10001, 144],
  [10002, 256],
  [10003, 1536],
  [10004, 3072],
  [10005, 2048],
  [10006, 1036],
  [10007, 759],
  [10008, 504],
  [10009, 476],
  [10010, 512],
  [10011, 512],
  [10012, 512],
  [10013, 512],
  [10014, 16],
  [10015, 256],
  [10016, 256],
  [10017, 256],
  [10018, 256],
]);

const sheetStride = 4096;
export function hasTile(room: Scene, tile: number) {
  if (tile === 0) return true;
  const id = tile % 100_000_000; // Rotation and reflection do not change the referenced image.
  const sheet = Math.floor((id - 1) / sheetStride);
  if (sheet > 0 && sheet < 10_000) return !!room.pictures?.[id];
  return id > 0 && (id - 1) % sheetStride < (bundledTileCounts.get(sheet) ?? 0);
}

export function validateSceneTiles(room: Scene) {
  for (const layer of layers) {
    if (layer === "blocked") continue;
    const missing = room[layer].find((tile) => !hasTile(room, tile));
    check(missing === undefined, `「${room.name}」的 ${layer} 图块 ${missing} 不存在，请检查图集`);
  }
  check(!room.underlay?.some((id) => id && !room.pictures?.[id]), `「${room.name}」缺少底图切片`);
}
