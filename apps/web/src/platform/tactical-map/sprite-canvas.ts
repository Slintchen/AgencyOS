export function canvas(w: number, h = w) {
  const el = document.createElement("canvas");
  el.width = w;
  el.height = h;
  const ctx = el.getContext("2d", { willReadFrequently: true })!;
  ctx.imageSmoothingEnabled = false;
  return ctx;
}
