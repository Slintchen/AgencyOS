import type { Sheet } from "./sheets";
import manifest from "./art/actors/manifest.json";
import { sample } from "./sheets";
import { terrainSlot, terrainNames } from "./terrain";
import { investigation } from "./investigation";
import { bundledSheets } from "./bundledSheets";

// Saved tile ids use sheet slots. Never insert bundled sheets into the user's array.
export const library = new Map<number, Sheet & { group: string }>();
const files = import.meta.glob<string>(["./art/*.png", "./art/yanan/*.png"], {
  eager: true,
  query: "?url&no-inline",
  import: "default",
});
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
for (const [id, group, name, file, size, columns, rows] of bundledSheets)
  library.set(id, { group, name, url: files[`./art/${file}.png`], size, columns, rows });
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
