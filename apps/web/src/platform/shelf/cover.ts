export async function prepareCover(file: File) {
  if (!file.size) return null;
  if (!["image/png", "image/webp", "image/jpeg"].includes(file.type))
    throw Error("请选择 PNG、JPEG 或 WebP 图片。");
  const bitmap = await createImageBitmap(file).catch(() => {
    throw Error("无法读取封面，请选择有效的 PNG、JPEG 或 WebP 图片。");
  });
  const scale = Math.min(1, 900 / bitmap.width, 1200 / bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const png = canvas.toDataURL("image/png").split(",")[1];
  if (png.length > 2796204) throw Error("处理后封面仍超过 2 MiB，请换一张较小的图片。");
  return png;
}
