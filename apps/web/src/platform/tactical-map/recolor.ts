const rgbKey = (r: number, g: number, b: number) => `${r},${g},${b}`;

function parseHex(color: string): [number, number, number] {
  const value = color.slice(1);
  return [
    parseInt(value.slice(0, 2), 16),
    parseInt(value.slice(2, 4), 16),
    parseInt(value.slice(4, 6), 16),
  ];
}

export function shade(color: string, luminance: number): [number, number, number] {
  const [r, g, b] = parseHex(color);
  const factor = 0.34 + luminance * 0.78;
  return [Math.round(r * factor), Math.round(g * factor), Math.round(b * factor)];
}

/**
 * Region-normalized pixel-art shading for full-color hand-painted AgencyOS layers.
 * Keeps deep shadows rich, matches the picked target color at midtones (t = 0.65),
 * and lifts highlights gently toward white so even dark target colors retain readable detail.
 */
export function adaptiveShade(color: string, t: number): [number, number, number] {
  const clamped = Math.max(0, Math.min(1, t));
  const [tr, tg, tb] = parseHex(color);
  if (clamped <= 0.65) {
    const factor = 0.42 + (clamped / 0.65) * 0.58;
    return [Math.round(tr * factor), Math.round(tg * factor), Math.round(tb * factor)];
  }
  const lift = 0.22 * ((clamped - 0.65) / 0.35);
  return [
    Math.round(tr + (255 - tr) * lift),
    Math.round(tg + (255 - tg) * lift),
    Math.round(tb + (255 - tb) * lift),
  ];
}

function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

/**
 * Recolor opaque pixels of `pixels` in place according to opaque non-white regions in `mask`.
 * Regions are ordered by pixel count descending and mapped to `targets`. Passing `undefined`
 * for a target slot preserves the original hand-painted pixels of that region untouched.
 */
export function recolorLayer(
  pixels: Uint8ClampedArray,
  mask: Uint8ClampedArray,
  targets: readonly (string | undefined)[],
  adaptive: boolean,
): void {
  if (!targets.length) return;
  const counts = new Map<string, number>();
  for (let i = 0; i < mask.length; i += 4) {
    if (mask[i + 3] !== 255) continue;
    const k = rgbKey(mask[i], mask[i + 1], mask[i + 2]);
    if (k !== "255,255,255") counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const regions = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([rgb]) => rgb);
  const replacement = new Map<string, string>();
  regions.forEach((rgb, index) => {
    const target = targets[Math.min(index, targets.length - 1)];
    if (target) replacement.set(rgb, target);
  });
  if (!replacement.size) return;

  if (!adaptive) {
    for (let i = 0; i < mask.length; i += 4) {
      if (mask[i + 3] !== 255 || pixels[i + 3] === 0) continue;
      const color = replacement.get(rgbKey(mask[i], mask[i + 1], mask[i + 2]));
      if (!color) continue;
      const light = (pixels[i] * 0.2126 + pixels[i + 1] * 0.7152 + pixels[i + 2] * 0.0722) / 255;
      const [r, g, b] = shade(color, light);
      pixels[i] = r;
      pixels[i + 1] = g;
      pixels[i + 2] = b;
    }
    return;
  }

  const samples = new Map<string, number[]>();
  for (let i = 0; i < mask.length; i += 4) {
    if (mask[i + 3] !== 255 || pixels[i + 3] === 0) continue;
    const k = rgbKey(mask[i], mask[i + 1], mask[i + 2]);
    if (!replacement.has(k)) continue;
    const light = (pixels[i] * 0.2126 + pixels[i + 1] * 0.7152 + pixels[i + 2] * 0.0722) / 255;
    let bucket = samples.get(k);
    if (!bucket) samples.set(k, (bucket = []));
    bucket.push(light);
  }

  const ranges = new Map<string, { lo: number; span: number }>();
  for (const [k, list] of samples) {
    list.sort((a, b) => a - b);
    const lo = percentile(list, 0.08);
    const hi = percentile(list, 0.94);
    ranges.set(k, { lo, span: Math.max(0.18, hi - lo) });
  }

  for (let i = 0; i < mask.length; i += 4) {
    if (mask[i + 3] !== 255 || pixels[i + 3] === 0) continue;
    const k = rgbKey(mask[i], mask[i + 1], mask[i + 2]);
    const color = replacement.get(k);
    const range = ranges.get(k);
    if (!color || !range) continue;
    const light = (pixels[i] * 0.2126 + pixels[i + 1] * 0.7152 + pixels[i + 2] * 0.0722) / 255;
    const t = (light - range.lo) / range.span;
    const [r, g, b] = adaptiveShade(color, t);
    pixels[i] = r;
    pixels[i + 1] = g;
    pixels[i + 2] = b;
  }
}
