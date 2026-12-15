import { unzipSync, zipSync, strToU8 } from "fflate";
import {
  checkEntry,
  checkPng,
  expandedLimit,
  packLimit,
  readLayers,
  readManifest,
  sheetSize,
  type Manifest,
} from "../../../../../packages/character-pack-format/character-pack-format.js";
import { bounds, embed, extract, indexedPng } from "./png";
import { canvas } from "../tactical-map/sprite-canvas";

export type Outfit = {
  group: string;
  picked: Record<string, number>;
  colors: string[];
  tinted?: boolean[];
};
export type Pack = { manifest: Manifest; files: Map<string, File>; outfit?: Outfit };
type Crop = { x: number; y: number; w: number; h: number; webp?: boolean };
const json = (data: unknown) => strToU8(JSON.stringify(data));
const blob = (bytes: Uint8Array, type: string) => new Blob([new Uint8Array(bytes)], { type });
async function encode(el: HTMLCanvasElement, type = "image/png") {
  const file = await new Promise<Blob | null>((resolve) => el.toBlob(resolve, type, 0.9));
  if (!file) throw Error("图片编码失败。");
  return file;
}
function zipFiles(bytes: Uint8Array) {
  if (bytes.length > packLimit || bytes.length < 22 || bytes[0] !== 80 || bytes[1] !== 75)
    throw Error("请选择有效 ZIP 或 .charpack，最大 8 MiB。");
  let total = 0;
  const names = new Set<string>();
  return unzipSync(bytes, {
    filter(e) {
      const dir = e.name.endsWith("/");
      const path = dir ? e.name.slice(0, -1) : e.name;
      checkEntry(path, e.originalSize);
      if (
        names.has(path) ||
        names.size >= 512 ||
        (total += e.originalSize) > expandedLimit ||
        (e.compression === 0 && e.size !== e.originalSize)
      )
        throw Error("存在重复部件，或超过 512 项 / 展开 24 MiB 限制。");
      names.add(path);
      return !dir;
    },
  });
}
export function unpack(bytes: Uint8Array) {
  const files = zipFiles(bytes);
  const manifest = readManifest(files["manifest.json"]);
  delete files["manifest.json"];
  const [width, height] = sheetSize(manifest);
  const layout = files["layout.json"];
  delete files["layout.json"];
  const paths = Object.keys(files).map((path) => (layout ? path.replace(/\.webp$/, ".png") : path));
  const layers = readLayers(manifest, paths);
  const crops = new Map<string, Crop>();
  let outfit: Outfit | undefined;
  if (layout) {
    const data = JSON.parse(new TextDecoder().decode(layout));
    if (data?.version !== 1 || !Array.isArray(data.crops) || data.crops.length !== layers.length)
      throw Error("分享包版本或部件数量错误。");
    for (const item of data.crops) {
      const { path, x, y, w, h, webp } = item;
      if (
        ![x, y, w, h].every(Number.isInteger) ||
        x < 0 ||
        y < 0 ||
        w < 1 ||
        h < 1 ||
        x + w > width ||
        y + h > height ||
        crops.has(path) ||
        typeof webp !== "boolean"
      )
        throw Error("裁切信息无效。");
      crops.set(path, { x, y, w, h, webp });
    }
    const { group, picked, colors, tinted } = data.outfit ?? {};
    if (
      !layers.some((l) => l.group === group) ||
      !Array.isArray(colors) ||
      (colors.length !== 4 && colors.length !== 6) ||
      colors.some((c) => typeof c !== "string" || !/^#[0-9a-f]{6}$/i.test(c)) ||
      (tinted !== undefined &&
        (!Array.isArray(tinted) ||
          tinted.length !== colors.length ||
          tinted.some((flag) => typeof flag !== "boolean"))) ||
      !picked ||
      typeof picked !== "object" ||
      Object.entries(picked).some(
        ([k, n]) =>
          !/^[A-Z][a-zA-Z0-9]{0,24}$/.test(k) ||
          typeof n !== "number" ||
          !Number.isInteger(n) ||
          n < 0 ||
          n > 9999,
      )
    )
      throw Error("角色搭配数据有误。");
    outfit = tinted ? { group, picked, colors, tinted } : { group, picked, colors };
  }
  const parts = layers.map((layer) => {
    const crop = layout ? crops.get(layer.path) : { x: 0, y: 0, w: width, h: height, webp: false };
    if (!crop) throw Error("缺少图层定位。");
    const bytes = files[crop.webp ? layer.path.replace(/\.png$/, ".webp") : layer.path];
    if (!bytes) throw Error("缺少部件。");
    if (crop.webp) {
      // Only a single lossy VP8 frame, optionally with an alpha plane. Check canvas size before decode.
      checkWebp(bytes, crop.w, crop.h);
    } else checkPng(bytes, crop.w, crop.h);
    return { ...layer, crop, bytes };
  });
  return { manifest, parts, outfit };
}
function checkWebp(bytes: Uint8Array, w: number, h: number) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const bad = () => Error("WebP 部件尺寸或格式不匹配。");
  if (
    bytes.length < 30 ||
    view.getUint32(0) !== 0x52494646 ||
    view.getUint32(8) !== 0x57454250 ||
    view.getUint32(4, true) + 8 !== bytes.length
  )
    throw bad();
  let frames = 0;
  for (let i = 12; i + 8 <= bytes.length;) {
    const id = view.getUint32(i),
      n = view.getUint32(i + 4, true);
    i += 8;
    if (i + n > bytes.length) throw bad();
    if (id === 0x56503858) {
      if (
        i !== 20 ||
        n !== 10 ||
        (view.getUint32(i + 4, true) & 0xffffff) !== w - 1 ||
        view.getUint32(i + 6, true) >>> 8 !== h - 1
      )
        throw bad();
    } else if (id === 0x56503820) {
      if (n < 10 || view.getUint16(i + 6, true) !== w || view.getUint16(i + 8, true) !== h)
        throw bad();
      frames++;
    } else if (id !== 0x414c5048 && id !== 0x49434350) throw bad(); // ALPH or browser ICCP profile
    i += n + (n & 1);
  }
  if (frames !== 1) throw bad();
}
export async function openPack(bytes: Uint8Array): Promise<Pack> {
  const { manifest, parts, outfit } = unpack(bytes);
  const [width, height] = sheetSize(manifest);
  const files = new Map<string, File>();
  for (const { path, crop, bytes, type, mask } of parts) {
    const input = blob(bytes, crop.webp ? "image/webp" : "image/png");
    const image = await createImageBitmap(input);
    const ctx = canvas(width, height);
    try {
      if (image.width !== crop.w || image.height !== crop.h) throw Error("部件图像尺寸无效。");
      ctx.drawImage(image, crop.x, crop.y);
    } finally {
      image.close();
    }
    if (!mask) {
      const pixels = ctx.getImageData(0, 0, width, height).data;
      if (
        type === "Body" &&
        !pixels.subarray(0, width * 4 * (width / 3) * 4).some((n, i) => i % 4 === 3 && n)
      )
        throw Error("素体行走帧不能全透明。");
      if (
        height === 320 &&
        pixels
          .subarray(width * 256 * 4)
          .some((n, i) => i % 4 === 3 && n && Math.floor(((i / 4) % width) / 64) !== 1)
      )
        throw Error("倒地行只能画中间一帧。");
    }
    const full = outfit ? await encode(ctx.canvas) : input;
    files.set(path, new File([full], path, { type: "image/png" }));
  }
  return { manifest, files, outfit };
}
export async function readFile(file: File) {
  if (file.size > packLimit + 2 * 1024 * 1024) throw Error("文件超过大小限制。");
  const bytes = new Uint8Array(await file.arrayBuffer());
  return bytes[0] === 137 || /\.png$/i.test(file.name) ? extract(bytes) : bytes;
}
export async function compressPack(pack: Pack, outfit: Outfit) {
  const files: Record<string, Uint8Array> = { "manifest.json": json(pack.manifest) };
  const crops = [];
  for (const [path, file] of pack.files) {
    const image = await createImageBitmap(file);
    const ctx = canvas(image.width, image.height);
    ctx.drawImage(image, 0, 0);
    image.close();
    const { width, height } = ctx.canvas;
    const rect = bounds(ctx.getImageData(0, 0, width, height).data, width, height);
    const { x, y, w, h } = rect;
    const patch = ctx.getImageData(x, y, w, h);
    const tile = canvas(w, h);
    tile.putImageData(patch, 0, 0);
    const indexed = indexedPng(patch.data, w, h);
    let bytes = indexed ?? new Uint8Array(await (await encode(tile.canvas)).arrayBuffer());
    let webp = false;
    if (pack.manifest.art === "painted" && !path.endsWith("_c.png")) {
      const candidate = await encode(tile.canvas, "image/webp");
      if (candidate.type === "image/webp" && candidate.size < bytes.length) {
        const compressed = new Uint8Array(await candidate.arrayBuffer());
        try {
          checkWebp(compressed, w, h);
          bytes = compressed;
          webp = true;
        } catch {
          /* retain lossless PNG */
        }
      }
    }
    files[webp ? path.replace(/\.png$/, ".webp") : path] = bytes;
    crops.push({ path, ...rect, webp });
  }
  files["layout.json"] = json({ version: 1, crops, outfit });
  const archive = zipSync(files, { level: 6 });
  unpack(archive);
  return archive;
}
export async function shareCard(
  manifest: Manifest,
  sprite: string,
  name: string,
  archive: Uint8Array,
) {
  const c = canvas(800, 1040),
    im = new Image();
  im.src = sprite;
  await im.decode();
  c.fillStyle = "#102237";
  c.fillRect(0, 0, 800, 1040);
  c.strokeStyle = "#b8d9ce";
  c.lineWidth = 2;
  c.strokeRect(34, 34, 732, 972);
  c.fillStyle = "#c7f8df";
  c.font = "bold 25px monospace";
  c.fillText("AGENCY OS    /    CHARACTER  CARD", 72, 98);
  c.textAlign = "right";
  c.fillText(manifest.format === "AgencyOS" ? "64 PX" : "48 PX", 728, 98);
  c.fillStyle = "#203950";
  c.fillRect(72, 142, 656, 580);
  c.strokeStyle = "#2b485c";
  for (let i = 0; i < 14; i++) {
    c.beginPath();
    c.moveTo(72 + i * 48, 142);
    c.lineTo(72 + i * 48, 722);
    if (i < 12) {
      c.moveTo(72, 142 + i * 48);
      c.lineTo(728, 142 + i * 48);
    }
    c.stroke();
  }
  c.fillStyle = "#112439";
  c.beginPath();
  c.ellipse(400, 665, 156, 21, 0, 0, Math.PI * 2);
  c.fill();
  const portrait = canvas(64);
  portrait.drawImage(im, 64, 0, 64, 64, 0, 0, 64, 64);
  const rect = bounds(portrait.getImageData(0, 0, 64, 64).data, 64, 64);
  const zoom = Math.floor(Math.min(540 / rect.w, 478 / rect.h));
  c.drawImage(
    portrait.canvas,
    rect.x,
    rect.y,
    rect.w,
    rect.h,
    Math.round(400 - (rect.w * zoom) / 2),
    668 - rect.h * zoom,
    rect.w * zoom,
    rect.h * zoom,
  );
  c.textAlign = "left";
  c.fillStyle = "#fcf6e9";
  c.font = "bold 54px sans-serif";
  c.fillText(name, 72, 811, 650);
  c.fillStyle = "#b6e9d9";
  c.font = "30px sans-serif";
  c.fillText(manifest.name, 72, 886, 650);
  c.font = "24px sans-serif";
  c.fillText(`作者  /  ${manifest.author}`, 72, 950, 500);
  c.textAlign = "right";
  c.fillText("3 × 4  /  WALK", 728, 950, 155);
  return embed(new Uint8Array(await (await encode(c.canvas)).arrayBuffer()), archive);
}
