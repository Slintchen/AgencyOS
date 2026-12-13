import type { Sheet } from "./sheets";
import manifest from "./art/actors/manifest.json";
import { sample } from "./sheets";
import { terrainSlot, terrainNames } from "./terrain";
import { investigation } from "./investigation";

// Saved tile ids use sheet slots. Never insert bundled sheets into the user's array.
export const library = new Map<number, Sheet & { group: string }>();
const files = import.meta.glob<string>(["./art/*.png", "./art/yanan/*.png"], {
  eager: true,
  query: "?url&no-inline",
  import: "default",
});
function add(
  id: number,
  group: string,
  name: string,
  file: string,
  size: number,
  columns: number,
  rows: number,
) {
  library.set(id, { group, name, url: files[`./art/${file}.png`], size, columns, rows });
}
library.set(terrainSlot, {
  ...sample,
  name: "自动拼接",
  group: "地形笔刷",
  columns: 1,
  rows: terrainNames.length,
});
for (const sheet of investigation.sheets) {
  library.set(sheet.slot, {
    group: `${investigation.author} · 原创`,
    name: sheet.name,
    url: files[`./art/yanan/${sheet.file}`],
    size: investigation.tileSize,
    columns: investigation.columns,
    rows: investigation.rows,
  });
}
add(10001, "LPC · 室内", "办公室", "office", 32, 8, 18);
add(10002, "LPC · 室内", "住宅与厨房", "interior", 32, 16, 16);
add(10003, "LPC · 旧城", "街道陈设", "victorian-streets", 32, 16, 96);
add(10004, "LPC · 旧城", "公寓与商铺", "victorian-tenement", 32, 32, 96);
add(10005, "LPC · 旧城", "宅邸", "victorian-mansion", 32, 32, 64);
add(10006, "Kenney", "现代城市", "tilemap_packed", 16, 37, 28);
add(10007, "Ninja Adventure", "和风建筑", "TilesetHouse", 16, 33, 23);
add(10008, "Ninja Adventure", "自然", "TilesetNature", 16, 24, 21);
add(10009, "Ninja Adventure", "水域", "TilesetWater", 16, 28, 17);
add(10010, "LPC · 木家具", "深木色", "dark-wood_4", 32, 16, 32);
add(10011, "LPC · 木家具", "浅木色", "blonde-wood_3", 32, 16, 32);
add(10012, "LPC · 木家具", "绿漆", "green-wood", 32, 16, 32);
add(10013, "LPC · 木家具", "白漆", "white-wood", 32, 16, 32);
export const groups = [...new Set([...library.values()].map((sheet) => sheet.group))];
export function getSheet(custom: Sheet[], id: number) {
  return library.get(id) ?? custom[id];
}

const actorFiles = import.meta.glob<string>("./art/actors/*.png", {
  eager: true,
  query: "?url&no-inline",
  import: "default",
});
export const actors = manifest.sheets.map(({ file }) => ({
  file,
  url: actorFiles[`./art/actors/${file}`],
  name: ({ "elf.png": "暗精灵", "skeleton.png": "骷髅" } as Record<string, string>)[file] ?? file,
}));
export const actorOf = (file?: string) => actors.find((a) => a.file === file);
export const layout = manifest;

export async function readNotices() {
  const sources = import.meta.glob<string>("./art/**/*.txt", { query: "?raw", import: "default" });
  return (
    await Promise.all(
      Object.entries(sources).map(
        async ([name, load]) => `${name.slice(6)}\n\n${(await load()).trim()}`,
      ),
    )
  ).join("\n\n──────────\n\n");
}
