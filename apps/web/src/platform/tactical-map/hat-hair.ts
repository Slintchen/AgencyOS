// Hat-compatible hair resolution (Scheme 2):
// 1. Prefer an explicit artist-provided `*_hat.png` hair variant (with optional `*_hat_c.png` mask) when a Hat is worn.
// 2. Otherwise fall back to clipping hair pixels protruding above the Hat's silhouette per cell.

export function hatVariantName(fileName: string) {
  return fileName.replace(/\.png$/i, "_hat.png");
}

export function resolveHairFile<T extends { name: string }>(
  files: Map<string, T>,
  type: string,
  baseFile: T,
  wearingHat: boolean,
): { file: T; usesHatVariant: boolean } {
  if (wearingHat && type.includes("Hair")) {
    const variant = files.get(hatVariantName(baseFile.name));
    if (variant) return { file: variant, usesHatVariant: true };
  }
  return { file: baseFile, usesHatVariant: false };
}

/**
 * In-place clips hair RGBA pixels that protrude above a worn Hat's silhouette so tall hair
 * (ahoge, high buns, spiky crowns) never pokes out above the hat crown when no `_hat.png`
 * variant is provided. Bangs, sideburns, braids and ponytails below/outside the brim remain intact.
 *
 * Rows 0–3 are upright (clips `y < hatBottom[x]` for columns covered by the hat).
 * Row 4 (AgencyOS 64px downed pose) lies horizontally with head on the left (clips `x < hatRight[y]`).
 */
export function clipHairAboveHat(
  hairData: Uint8ClampedArray,
  hatData: Uint8ClampedArray,
  width: number,
  size: number,
  rows: number,
) {
  const minSpan = Math.max(6, Math.floor(size / 8));
  for (let row = 0; row < rows; row++) {
    const cols = row === 4 ? [1] : [0, 1, 2];
    for (const col of cols) {
      const x0 = col * size;
      const y0 = row * size;
      if (row < 4) {
        const hatBottom = new Int16Array(size).fill(-1);
        let coveredCols = 0;
        for (let x = 0; x < size; x++) {
          let maxY = -1;
          for (let y = size - 1; y >= 0; y--) {
            if (hatData[((y0 + y) * width + (x0 + x)) * 4 + 3] > 0) {
              maxY = y;
              break;
            }
          }
          if (maxY >= 0) {
            hatBottom[x] = maxY;
            coveredCols++;
          }
        }
        if (coveredCols < minSpan) continue;
        for (let x = 0; x < size; x++) {
          const cutY = hatBottom[x];
          if (cutY <= 0) continue;
          for (let y = 0; y < cutY; y++) {
            const idx = ((y0 + y) * width + (x0 + x)) * 4;
            if (hairData[idx + 3] !== 0) {
              hairData[idx] = 0;
              hairData[idx + 1] = 0;
              hairData[idx + 2] = 0;
              hairData[idx + 3] = 0;
            }
          }
        }
      } else {
        // Row 4 downed pose: character lies horizontally with head on the left.
        const hatRight = new Int16Array(size).fill(-1);
        let coveredRows = 0;
        for (let y = 0; y < size; y++) {
          let maxX = -1;
          for (let x = size - 1; x >= 0; x--) {
            if (hatData[((y0 + y) * width + (x0 + x)) * 4 + 3] > 0) {
              maxX = x;
              break;
            }
          }
          if (maxX >= 0) {
            hatRight[y] = maxX;
            coveredRows++;
          }
        }
        if (coveredRows < minSpan) continue;
        for (let y = 0; y < size; y++) {
          const cutX = hatRight[y];
          if (cutX <= 0) continue;
          for (let x = 0; x < cutX; x++) {
            const idx = ((y0 + y) * width + (x0 + x)) * 4;
            if (hairData[idx + 3] !== 0) {
              hairData[idx] = 0;
              hairData[idx + 1] = 0;
              hairData[idx + 2] = 0;
              hairData[idx + 3] = 0;
            }
          }
        }
      }
    }
  }
}
