import { canvas } from "../sprite-canvas";
import { tokenInput } from "./token-input";
import { decodeLook, initialLook, lpcLayers, lpcOrder, ramps, recipe, tint } from "../costume";
import { decodeMini, miniPresets, miniRecipe, miniSheet } from "../mini";
import {
  available,
  blank,
  checkSize,
  tokenFrameSize,
  tokenPlacement,
  frames,
  hasInk,
  slots,
  type Size,
  type Slot,
  type Frame,
} from "./pixels";

export type DocumentState = {
  size: Size;
  slot: Slot;
  look: string;
  name: string;
  author: string;
  license: string;
  tiles: Frame[];
  plain?: boolean;
  reference?: string;
};
export function fresh(size: Size, slot: Slot, key?: string): DocumentState {
  return {
    size,
    slot,
    look:
      size === 32
        ? miniRecipe(decodeMini(key) ?? miniPresets[0])
        : recipe(decodeLook(key) ?? initialLook),
    name: "",
    author: "",
    license: "",
    tiles: Array.from({ length: 15 }, () => blank(size)),
  };
}
export { canvas } from "../sprite-canvas";
export function sheet(doc: DocumentState, rows = 5, dye = "") {
  const { size, tiles, slot } = doc;
  const ctx = canvas(size * 3, size * rows);
  const pixels = ctx.createImageData(size, size);
  for (const id of frames) {
    pixels.data.set(tiles[id]);
    if (dye) tint(pixels.data, ramps[rampFor(slot)], dye);
    ctx.putImageData(pixels, (id % 3) * size, Math.floor(id / 3) * size);
  }
  return ctx.canvas;
}
export const rampFor = (slot: Slot) =>
  slot === "head" || slot === "body" ? "skin" : slot === "hair" ? "hair" : "cloth";
export async function decodePng(url: string, requested: Size | "token", allowFrame = false) {
  const prefix = "data:image/png;base64,";
  if (typeof url !== "string" || !url.startsWith(prefix) || url.length > 3_000_000)
    throw Error("请选择 PNG 图片。");
  // Check IHDR before the browser decodes a potentially oversized image.
  const header = Uint8Array.from(atob(url.slice(prefix.length, prefix.length + 32)), (ch) =>
    ch.charCodeAt(0),
  );
  if (header.length < 24 || new DataView(header.buffer).getUint32(0) !== 0x89504e47)
    throw Error("PNG 文件无效。");
  const view = new DataView(header.buffer);
  const width = view.getUint32(16),
    height = view.getUint32(20);
  const size = requested === "token" ? tokenFrameSize(width, height) : requested;
  const kind = checkSize(size, width, height, allowFrame);
  const im = new Image();
  im.src = url;
  try {
    await im.decode();
  } catch {
    throw Error("无法读取 PNG 文件。");
  }
  if (im.naturalWidth !== width || im.naturalHeight !== height) throw Error("PNG 图片尺寸不一致。");
  const ctx = canvas(width, height);
  ctx.drawImage(im, 0, 0);
  const read = (i: number) =>
    ctx.getImageData((i % 3) * size, Math.floor(i / 3) * size, size, size).data;
  if (kind === "sheet" && (hasInk(read(12)) || hasInk(read(14))))
    throw Error("第五行只放中间的倒地帧，请清空左右两格再导入。");
  return { kind, read, image: ctx.canvas, size };
}

export async function uploadTokenPng(file: File, allowSingle = false) {
  const { png, single } = await tokenInput(file, allowSingle);
  const { image, size, kind, read } = await decodePng(
    await readPng(png),
    single ? 64 : "token",
    single,
  );
  const down = tokenPlacement(size, 13);
  const out = canvas(down.target * 3, down.target * 5);
  if (kind === "single") {
    if (!hasInk(read(0))) throw Error("单帧图片完全透明，请换一张可见的棋子图片。");
    for (let i = 0; i < 12; i++) out.drawImage(image, (i % 3) * size, Math.floor(i / 3) * size);
  } else if (size === 48) {
    for (const i of frames) {
      if (kind === "walk" && i === 13) continue;
      const { x, y } = tokenPlacement(size, i);
      out.drawImage(image, (i % 3) * size, Math.floor(i / 3) * size, size, size, x, y, size, size);
    }
  } else {
    out.drawImage(image, 0, 0);
  }
  if (kind !== "sheet" || !hasInk(read(13))) {
    out.translate(down.x + size, down.y);
    out.rotate(Math.PI / 2);
    out.drawImage(image, single ? 0 : size, 0, size, size, 0, 0, size, size);
  }
  return out.canvas.toDataURL();
}
export function readPng(file: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(Error("读取图片失败"));
    reader.onload = () => resolve(reader.result as string);
    reader.readAsDataURL(file);
  });
}
export const format = "AgencyOS/part-v1";
export function serialize(doc: DocumentState) {
  const { size, slot, look, author, name, license, reference } = doc;
  return JSON.stringify({
    format,
    size,
    slot,
    look,
    author,
    name,
    license,
    reference,
    plain: doc.plain,
    png: sheet(doc).toDataURL(),
  });
}
export async function deserialize(text: string): Promise<DocumentState> {
  if (text.length > 4_000_000) throw Error("工程文件过大");
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw Error("工程文件无效");
  }
  if (
    data?.format !== format ||
    ![32, 64].includes(data.size) ||
    !available(data.size).includes(data.slot) ||
    typeof data.look !== "string" ||
    ![data.author, data.name, data.license].every((v) => typeof v === "string" && v.length <= 100)
  )
    throw Error("请选择画师工作台导出的工程文件。");
  const doc = fresh(data.size, data.slot, data.look);
  if (doc.look !== data.look) throw Error("工程内的参考角色配置无效。");
  doc.plain = data.plain === true;
  const png = await decodePng(data.png, doc.size);
  if (png.kind !== "sheet") throw Error("工程缺少倒地行");
  if (data.reference) {
    const ref = await decodePng(data.reference, doc.size);
    doc.reference = ref.image.toDataURL();
  }
  return {
    ...doc,
    author: data.author,
    name: data.name,
    license: data.license,
    tiles: doc.tiles.map((_, i) => png.read(i)),
  };
}
export type Base = { below: HTMLCanvasElement; above?: HTMLCanvasElement };
export async function mannequin(
  size: Size,
  slot: Slot,
  key: string,
  reference?: string,
  plain = false,
): Promise<Base> {
  if (reference) return { below: (await decodePng(reference, size)).image };
  if (size === 32)
    return {
      below: (await decodePng(miniSheet(decodeMini(key)!, "board", plain ? "base" : slot), 32))
        .image,
    };
  const look = decodeLook(key)!;
  if (plain) return { below: await lpcLayers(look, 0, 2) };
  const i = lpcOrder.findIndex((k) => k === slot);
  if (i < 0) return { below: await lpcLayers(look) };
  const [below, above] = await Promise.all([lpcLayers(look, 0, i), lpcLayers(look, i + 1)]);
  return { below, above };
}
export function combine(size: Size, base?: Base, layer?: HTMLCanvasElement) {
  const ctx = canvas(size * 3, size * 5);
  for (const image of [base?.below, layer, base?.above]) if (image) ctx.drawImage(image, 0, 0);
  return ctx.canvas;
}
export function download(name: string, content: HTMLCanvasElement | string) {
  const link = document.createElement("a");
  link.download = name.replace(/[\\/:*?"<>|]/g, "-");
  if (typeof content === "string") {
    const url = URL.createObjectURL(new Blob([content], { type: "text/plain;charset=utf-8" }));
    link.href = url;
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  } else link.href = content.toDataURL();
  link.click();
}
export function filename(doc: DocumentState) {
  return `${doc.name.trim() || slots[doc.slot]}-${doc.size}px-${doc.slot}`;
}
