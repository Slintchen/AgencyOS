// A printed grid repeats long thin strokes. Measure their two projections independently:
// no server, OCR, or dependence on the colour of the paper. Work on a bounded raster.
type Fit = { pitch: number; origin: number };
function fit(lines: Float64Array): Fit | undefined {
  const n = lines.length;
  const signal = lines.slice();
  let sum = 0;
  for (let i = 1; i < n - 1; i++) {
    signal[i] = (lines[i - 1] + lines[i] * 2 + lines[i + 1]) / 4;
    sum += signal[i];
  }
  const mean = sum / n;
  const deviation = Math.sqrt(signal.reduce((s, x) => s + (x - mean) ** 2, 0) / n);
  if (deviation < 0.01) return;
  const peaks: number[] = [];
  for (let i = 1; i < n - 1; i++) {
    if (signal[i] > mean + deviation && signal[i] > signal[i - 1] && signal[i] >= signal[i + 1])
      peaks.push(i);
  }
  if (peaks.length < 5) return;
  const anchors = peaks.sort((a, b) => signal[b] - signal[a]).slice(0, 10);
  const z = signal.map((x) => Math.min(5, (x - mean) / deviation));
  let best = 0,
    pitch = 0,
    origin = 0;
  // The step limits drift across the entire image to one pixel.
  // Normalise by sqrt(count): penalise both missing lines and every-other-line aliases.
  for (let p = Math.max(6, n / 255); p <= n / 4; p += (2 * p) / n) {
    for (const anchor of anchors) {
      let total = 0,
        count = 0,
        hits = 0;
      for (let x = anchor % p; x < n - 0.5; x += p) {
        const strength = z[Math.round(x)];
        total += strength;
        count++;
        if (strength > 1) hits++;
      }
      const score = total / Math.sqrt(count);
      if (score > best && hits >= 5 && hits >= count * 0.45) {
        best = score;
        pitch = p;
        origin = anchor % p;
      }
    }
  }
  if (best < 6) return;
  // Refit subpixel centres instead of accumulating rounded pixel distances.
  let s = 0,
    sx = 0,
    sy = 0,
    sxx = 0,
    sxy = 0;
  for (let k = 0; origin + k * pitch < n; k++) {
    const at = Math.round(origin + k * pitch);
    let pos = at;
    for (let i = at - 2; i <= at + 2; i++) if (z[i] > (z[pos] ?? 0)) pos = i;
    if (!(z[pos] > 1) || pos < 1 || pos >= n - 1) continue;
    const a = signal[pos - 1],
      b = signal[pos],
      c = signal[pos + 1];
    const centre =
      pos +
      (b > (a + c) / 2 ? Math.max(-0.5, Math.min(0.5, (c - a) / (2 * (2 * b - a - c)))) : 0) +
      0.5;
    const w = z[pos];
    s += w;
    sx += w * k;
    sy += w * centre;
    sxx += w * k * k;
    sxy += w * k * centre;
  }
  pitch = (s * sxy - sx * sy) / (s * sxx - sx * sx);
  if (!(pitch >= 5)) return;
  origin = ((((sy - pitch * sx) / s) % pitch) + pitch) % pitch;
  return { pitch, origin };
}

// Keep ridges, not broad steps such as a room boundary. Clip high contrast labels.
function score(centre: number, a: number, b: number) {
  return Math.min(
    32,
    Math.max(0, Math.min(a - centre, b - centre), Math.min(centre - a, centre - b)),
  );
}

export function measureGrid(gray: Uint8Array, width: number, height: number) {
  const cols = new Float64Array(width),
    rows = new Float64Array(height);
  for (let y = 3; y < height - 3; y++)
    for (let x = 3; x < width - 3; x++) {
      const i = y * width + x,
        centre = gray[i];
      cols[x] += score(centre, gray[i - 3], gray[i + 3]) / height;
      rows[y] += score(centre, gray[i - 3 * width], gray[i + 3 * width]) / width;
    }
  const x = fit(cols),
    y = fit(rows);
  if (!x || !y) return;
  return { pitchX: x.pitch, pitchY: y.pitch, originX: x.origin, originY: y.origin };
}

export function detectGrid(image: HTMLImageElement) {
  const w = image.naturalWidth,
    h = image.naturalHeight;
  const scale = Math.min(1, 1800 / Math.max(w, h));
  const canvas = document.createElement("canvas");
  const width = (canvas.width = Math.max(1, Math.round(w * scale))),
    height = (canvas.height = Math.max(1, Math.round(h * scale)));
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, 0, 0, width, height);
  const pixels = ctx.getImageData(0, 0, width, height).data;
  const gray = new Uint8Array(width * height);
  for (let i = 0; i < gray.length; i++)
    gray[i] = (pixels[4 * i] + 2 * pixels[4 * i + 1] + pixels[4 * i + 2]) >> 2;
  const result = measureGrid(gray, width, height);
  if (!result) return;
  return {
    pitchX: (result.pitchX * w) / width,
    pitchY: (result.pitchY * h) / height,
    originX: (result.originX * w) / width,
    originY: (result.originY * h) / height,
  };
}
