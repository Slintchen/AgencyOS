import { investigation } from "./investigation";
import { names as innNames } from "./inn";
import { terrainNames, terrainSlot } from "./terrain";

// Tile identities and dimensions must also be available when validating a portable
// setup, where Vite's glob loader and the editor's own local storage are absent.
export const bundledSheets = [
  [10001, "LPC · 室内", "办公室", "office", 32, 8, 18],
  [10002, "LPC · 室内", "住宅与厨房", "interior", 32, 16, 16],
  [10003, "LPC · 旧城", "街道陈设", "victorian-streets", 32, 16, 96],
  [10004, "LPC · 旧城", "公寓与商铺", "victorian-tenement", 32, 32, 96],
  [10005, "LPC · 旧城", "宅邸", "victorian-mansion", 32, 32, 64],
  [10006, "Kenney", "现代城市", "tilemap_packed", 16, 37, 28],
  [10007, "Ninja Adventure", "和风建筑", "TilesetHouse", 16, 33, 23],
  [10008, "Ninja Adventure", "自然", "TilesetNature", 16, 24, 21],
  [10009, "Ninja Adventure", "水域", "TilesetWater", 16, 28, 17],
  [10010, "LPC · 木家具", "深木色", "dark-wood_4", 32, 16, 32],
  [10011, "LPC · 木家具", "浅木色", "blonde-wood_3", 32, 16, 32],
  [10012, "LPC · 木家具", "绿漆", "green-wood", 32, 16, 32],
  [10013, "LPC · 木家具", "白漆", "white-wood", 32, 16, 32],
] as const;

export const bundledTileCounts = new Map<number, number>([
  [0, innNames.length],
  [terrainSlot, terrainNames.length],
  ...investigation.sheets.map(
    ({ slot }) => [slot, investigation.columns * investigation.rows] as const,
  ),
  ...bundledSheets.map(([slot, , , , , columns, rows]) => [slot, columns * rows] as const),
]);
