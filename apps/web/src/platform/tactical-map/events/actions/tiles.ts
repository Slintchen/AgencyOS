import { sheetStride } from "../../model";
import type { Sheet } from "../../sheets";
import { orientation, rawTile } from "../../transform";

// Project slots and bundled slots share the same encoding. The editor passes
// getSheet to resolve bundled artwork without importing Vite's image loader here.
export function validPropTile(
  tile: number,
  sheets: Sheet[],
  resolve?: (sheets: Sheet[], slot: number) => Sheet | undefined,
): boolean {
  if (tile === 0) return true;
  const index = rawTile(tile) - 1;
  if (!Number.isInteger(tile) || tile < 0 || index < 0 || orientation(tile) > 7) return false;
  const slot = Math.floor(index / sheetStride);
  const sheet = resolve ? resolve(sheets, slot) : sheets[slot];
  return !!sheet && !sheet.removed && index % sheetStride < sheet.columns * sheet.rows;
}
