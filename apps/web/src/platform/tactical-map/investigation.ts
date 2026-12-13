import catalog from "./art/yanan/catalog.json";

export const investigation = catalog;
export const investigationSheets = new Map(catalog.sheets.map((sheet) => [sheet.slot, sheet]));

// The atlas stays intact. Any occupied cell can pick its complete object.
export function itemAt(slot: number, offset: number) {
  const x = offset % catalog.columns,
    y = Math.floor(offset / catalog.columns);
  return investigationSheets
    .get(slot)
    ?.items.find(
      (item) => x >= item.x && x < item.x + item.width && y >= item.y && y < item.y + item.height,
    );
}
