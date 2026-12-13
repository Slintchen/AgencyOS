// Store only terrain identity. Derive all four quarters from the same layer at draw time.
export const terrainSlot = 10014;
const variants = [
  ["水岸", 7, "#604f42", "#d4be84", "#79d7cf"],
  ["石道", 4, "#312c35", "#9d968c", "#4e4648"],
  ["土路", 8, "#573b33", "#92623e", "#d99d66"],
  ["红毯", 9, "#512036", "#f2be64", "#8e2937"],
  ["蓝毯", 10, "#13273c", "#edca81", "#275e65"],
  ["石墙", 14, "#2a2029", "#b89981", "#755352"],
  ["草岸", 5, "#1e4537", "#49804c", "#80aa50"],
  ["木墙", 11, "#372529", "#b28755", "#835734"],
  ["青砖墙", 3, "#22222e", "#91a0af", "#596877"],
  ["庭院墙", 14, "#423533", "#eee0b0", "#b59667"],
  ["橡木拼板", 1, "#4f3525", "#dcb176", "#a8754e"],
  ["胡桃木板", 2, "#352323", "#b37a54", "#704630"],
  ["石砖地板", 3, "#3d3e48", "#97959b", "#655f68"],
  ["林间小路", 8, "#343d21", "#868648", "#c59d60"],
  ["青石路", 4, "#303944", "#788e96", "#445967"],
  ["沥青路", 4, "#282932", "#b5a679", "#474653"],
] as const;
export const terrainBase = variants.map((t) => t[1] - 1);
export function terrainLayer(i: number) {
  return [5, 7, 8, 9].includes(i)
    ? ("objects" as const)
    : i >= 10 && i <= 12
      ? ("ground" as const)
      : ("rugs" as const);
}
export const terrainNames = variants.map((t) => t[0]);
export function neighborsMask(
  cells: number[],
  i: number,
  width: number,
  connects?: (index: number) => boolean,
) {
  const matches = connects ?? ((index: number) => cells[index] === cells[i]);
  const left = i % width !== 0,
    right = i % width !== width - 1;
  const n = i >= width && matches(i - width),
    e = right && matches(i + 1),
    s = i + width < cells.length && matches(i + width),
    w = left && matches(i - 1);
  return (
    (n ? 1 : 0) |
    (e ? 2 : 0) |
    (s ? 4 : 0) |
    (w ? 8 : 0) |
    (n && w && matches(i - width - 1) ? 16 : 0) |
    (n && e && matches(i - width + 1) ? 32 : 0) |
    (s && e && matches(i + width + 1) ? 64 : 0) |
    (s && w && matches(i + width - 1) ? 128 : 0)
  );
}
const cache = new Map<number, HTMLCanvasElement>();
export function terrainImage(texture: HTMLImageElement, index: number, mask: number) {
  const key = index * 256 + mask;
  const saved = cache.get(key);
  if (saved) return saved;
  const [, base, ...colors] = variants[index];
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 32;
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(
    texture,
    ((base - 1) % 5) * 32,
    Math.floor((base - 1) / 5) * 32,
    32,
    32,
    0,
    0,
    32,
    32,
  );
  if (index >= 8) {
    ctx.fillStyle = colors[2];
    ctx.globalAlpha = 0.62;
    ctx.fillRect(0, 0, 32, 32);
    ctx.globalAlpha = 1;
    if (index === 8 || index === 9) {
      ctx.fillStyle = colors[0];
      for (let y = 0; y < 32; y += 8) {
        ctx.fillRect(0, y, 32, 1);
        for (let x = y % 16 ? 8 : 0; x < 32; x += 16) ctx.fillRect(x, y, 1, 8);
      }
    }
  }
  for (let y = 0; y < 32; y++)
    for (let x = 0; x < 32; x++) {
      const l = x < 16,
        t = y < 16,
        dx = l ? x : 31 - x,
        dy = t ? y : 31 - y;
      const a = mask & (l ? 8 : 2),
        b = mask & (t ? 1 : 4),
        corner = mask & (t ? (l ? 16 : 32) : l ? 128 : 64);
      // Concave corner: both sides continue but the diagonal is empty.
      let d = a && b ? (corner ? 32 : Math.max(dx, dy)) : a ? dy : b ? dx : Math.min(dx, dy);
      if (!a && !b && dx + dy < 7) d = Math.min(d, dx + dy - 3);
      if (d < 0) {
        ctx.clearRect(x, y, 1, 1);
        continue;
      }
      if (d >= 4) continue;
      ctx.fillStyle = colors[d === 0 ? 0 : d < 3 ? 1 : 2];
      ctx.fillRect(x, y, 1, 1);
    }
  if (index === 15) {
    ctx.fillStyle = "#efc56e";
    for (const [bit, x, y, w, h] of [
      [1, 15, 1, 2, 9],
      [2, 22, 15, 9, 2],
      [4, 15, 22, 2, 9],
      [8, 1, 15, 9, 2],
    ])
      if (mask & bit) ctx.fillRect(x, y, w, h);
  }
  cache.set(key, canvas);
  return canvas;
}
