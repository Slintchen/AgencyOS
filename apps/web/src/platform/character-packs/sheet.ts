import {
  nativeSlots,
  readLayers,
  type PackLook,
} from "../../../../../packages/character-pack-format/character-pack-format.js";
import { clipHairAboveHat, resolveHairFile } from "../tactical-map/hat-hair";
import { recolorLayer } from "../tactical-map/recolor";
import { canvas } from "../tactical-map/sprite-canvas";
import type { Outfit, Pack } from "./archive";

// Puts the layers of a character pack together into one 192×320 sheet. The generator's preview and
// the pawns of a map both come from here, so a pawn looks the way it was dressed.

/** A layer's PNG by its file name, `TV_<type>_p<number>.png`. */
export type LayerFile = { name: string; getFile: () => Promise<File> };
export type LayerFiles = Map<string, LayerFile>;
export type WornLayer = { type: string; file: LayerFile };
/** Skin, hair, clothes, trim, cloak and accessory; undefined keeps the artist's own colour. */
export type Dyes = readonly (string | undefined)[];
/** Where the colour pickers start. */
export const firstDyes = ["#f2c7a4", "#78513c", "#39779b", "#dfa449", "#8f2d3e", "#9b5d34"];

/** The files of a pack by body type. */
export function packLibrary(pack: Pack) {
  const groups = new Map<string, LayerFiles>();
  for (const layer of readLayers(pack.manifest, [...pack.files.keys()])) {
    const contents = pack.files.get(layer.path)!;
    const group = groups.get(layer.group) ?? new Map<string, LayerFile>();
    group.set(layer.file, { name: layer.file, getFile: async () => contents });
    groups.set(layer.group, group);
  }
  return groups;
}

/** The layers a recipe names. A part this copy of the pack does not have is left out. */
export function wornLayers(files: LayerFiles, parts: PackLook["parts"]): WornLayer[] {
  return Object.entries(parts).flatMap(([slot, number]) => {
    const type = nativeSlots[slot];
    const file = files.get(`TV_${type}_p${number}.png`);
    return file ? [{ type, file }] : [];
  });
}

/** A recipe as the generator's starting point: every part it does not name is taken off. */
export function outfitOf(look: PackLook): Outfit {
  return {
    group: look.group,
    picked: Object.fromEntries(
      Object.entries(nativeSlots).map(([slot, type]) => [type, look.parts[slot] ?? 0]),
    ),
    colors: look.colors.map((color, i) => color ?? firstDyes[i]),
    tinted: look.colors.map(Boolean),
  };
}

// From the back to the front, as seen from the front.
const order = [
  "Tail2",
  "Tail1",
  "Wing2",
  "Wing1",
  "Body",
  "Head",
  "Leg",
  "Feet",
  "RearHair2",
  "RearHair1",
  "Clothing2",
  "Cloak2",
  "Cloak1",
  "Clothing1",
  "Ears",
  "BeastEars",
  "FrontHair2",
  "FrontHair1",
  "Beard2",
  "Beard1",
  "Glasses",
  "AccA",
  "AccB",
  "FacialMark",
  "Hat",
];
// What hangs behind the character is in front of it from every other side.
const behind = ["Wing2", "Wing1", "Tail2", "Tail1", "Cloak2", "Cloak1"];
const turned = [...order.filter((type) => !behind.includes(type)), ...behind];

/** The dyes for the marked areas of a layer, the largest area first. */
export function dyesFor(type: string, [skin, hair, cloth, accent, cloak, accessory]: Dyes) {
  if (type === "Body" || type === "Head") return [skin];
  if (type.includes("Hair") || type.startsWith("Beard")) return [hair];
  if (type.startsWith("Cloak")) return [cloak, accent];
  if (type.startsWith("Acc")) return [accessory, accent];
  if (["Hat", "Leg", "Feet"].includes(type) || type.startsWith("Clothing")) return [cloth, accent];
  return [];
}

async function read(file: LayerFile, width: number, height: number) {
  const input = await file.getFile();
  if (input.size > 1_000_000) throw Error("单个 TV 图层不得超过 1 MB。");
  if (input.type && input.type !== "image/png") throw Error("RPG Maker TV 图层应为 PNG。");
  const image = await createImageBitmap(input);
  if (image.width !== width || image.height !== height) {
    image.close();
    throw Error(`${file.name} 尺寸不是 ${width}×${height}。`);
  }
  const ctx = canvas(width, height);
  ctx.drawImage(image, 0, 0);
  image.close();
  return ctx;
}

/**
 * The finished sheet as a PNG data URL: three columns, five rows of 64 px. `native` packs are
 * drawn for that grid; RPG Maker's 48 px frames are set into it. Returns nothing once `stale` says
 * that the result is not wanted any more.
 */
export async function drawSheet(
  files: LayerFiles,
  worn: readonly WornLayer[],
  dyes: Dyes,
  native: boolean,
  stale: () => boolean = () => false,
) {
  const size = native ? 64 : 48,
    rows = native ? 5 : 4,
    width = size * 3,
    height = size * rows;
  const layers = new Map<string, CanvasRenderingContext2D>();
  const wearingHat = worn.some((part) => part.type === "Hat");
  const tooTall = new Set<string>();
  for (const type of order) {
    const choice = worn.find((part) => part.type === type);
    if (stale()) return;
    if (!choice) continue;
    const { file, usesHatVariant } = resolveHairFile(files, type, choice.file, wearingHat);
    const layer = await read(file, width, height);
    if (wearingHat && type.includes("Hair") && !usesHatVariant) tooTall.add(type);
    const mask = files.get(file.name.replace(/\.png$/i, "_c.png"));
    const targets = dyesFor(type, dyes);
    if (mask && targets.some(Boolean)) {
      const pixels = layer.getImageData(0, 0, width, height);
      const map = (await read(mask, width, height)).getImageData(0, 0, width, height);
      recolorLayer(pixels.data, map.data, targets, native);
      layer.putImageData(pixels, 0, 0);
    }
    layers.set(type, layer);
  }
  const hat = layers.get("Hat");
  if (hat && tooTall.size) {
    const shape = hat.getImageData(0, 0, width, height).data;
    for (const type of tooTall) {
      const layer = layers.get(type)!;
      const hair = layer.getImageData(0, 0, width, height);
      clipHairAboveHat(hair.data, shape, width, size, rows);
      layer.putImageData(hair, 0, 0);
    }
  }
  const out = canvas(192, 320);
  const left = native ? 0 : 8,
    top = native ? 0 : 14;
  for (let row = 0; row < rows; row++)
    for (const type of row ? turned : order) {
      const layer = layers.get(type);
      if (!layer) continue;
      for (let col = 0; col < 3; col++)
        out.drawImage(
          layer.canvas,
          col * size,
          row * size,
          size,
          size,
          col * 64 + left,
          row * 64 + top,
          size,
          size,
        );
    }
  // Keep a hand-drawn down pose. Only synthesize a missing fifth row.
  if (!native || !out.getImageData(64, 256, 64, 64).data.some((n, i) => i % 4 === 3 && n)) {
    const pose = canvas(size);
    pose.drawImage(out.canvas, 64 + left, top, size, size, 0, 0, size, size);
    out.save();
    out.translate(128 - left, 256 + top);
    out.rotate(Math.PI / 2);
    out.drawImage(pose.canvas, 0, 0);
    out.restore();
  }
  return out.canvas.toDataURL("image/png");
}
