import {
  pawnLook,
  recipePrefix,
} from "../../../../../packages/character-pack-format/character-pack-format.js";
import { decodeMini, miniPrefix, miniSheet } from "./mini";

/** The generator's styles by how their recipes start. */
const styles = { [miniPrefix]: "Q 版像素", "lpc1:": "LPC", [recipePrefix]: "AgencyOS-64px" };
/** The style a pawn was made in, if the generator made it. */
export const styleOf = (key?: string) =>
  Object.entries(styles).find(([prefix]) => key?.startsWith(prefix))?.[1];
export function isCustomSprite(key?: string): key is string {
  return !!styleOf(key);
}

const parts = import.meta.glob<string>("./art/parts/*.png", {
  eager: true,
  query: "?url&no-inline",
  import: "default",
});
export const palette = [
  "#353449",
  "#754a40",
  "#b0543d",
  "#dfa449",
  "#ddd7bf",
  "#39779b",
  "#318174",
  "#b14866",
  "#735499",
];
export const skin = ["#ffe1be", "#f9c092", "#d99668", "#ab6848", "#78483a"];
export const options = {
  body: { male: "体型 A", female: "体型 B" },
  hair: {
    bob: "短直发",
    buzzcut: "寸头",
    bangs_bun: "发髻",
    curly_short: "短卷发",
    curly_long: "长卷发",
    afro: "蓬松卷发",
    bob_side_part: "侧分",
    none: "无",
  },
  top: { shirt: "短袖", polo: "翻领衫", cardigan: "开衫", overalls: "背带裤" },
  leg: { pants: "长裤", trousers: "西裤" },
  feet: { shoes: "便鞋", boots: "靴子" },
};
export const initialLook = {
  body: "male",
  hair: "curly_short",
  top: "polo",
  leg: "pants",
  feet: "boots",
  skin: 1,
  hairColor: 1,
  shirtColor: 6,
  pantsColor: 0,
};
export type Look = typeof initialLook;
export const partNames = Object.keys(options) as (keyof typeof options)[];
export const dyes = { skin: "肤色", hairColor: "发色", shirtColor: "衣色", pantsColor: "裤色" };
export const colorNames = Object.keys(dyes) as (keyof typeof dyes)[];
export function recipe(look: Look) {
  return "lpc1:" + Object.values(look).join(":");
}
export function decodeLook(key?: string) {
  if (!key?.startsWith("lpc1:")) return;
  const fields = key.slice(5).split(":");
  const look = { ...initialLook };
  for (const name of partNames) {
    const part = fields.shift();
    if (!part || !Object.hasOwn(options[name], part)) return;
    look[name] = part;
  }
  for (const name of colorNames) {
    const color = Number(fields.shift());
    if (!Number.isInteger(color) || !(name === "skin" ? skin : palette)[color]) return;
    look[name] = color;
  }
  if (!fields.length) return look;
}

// Only replace the known LPC color ramps. Outlines, eyes and transparency are preserved.
export const ramps = {
  skin: [0x99423c, 0xcc8665, 0xe4a47c, 0xf9d5ba, 0xfaece7],
  hair: [0x6a1108, 0xa42600, 0xbf4000, 0xe55600, 0xff8a00],
  cloth: [0x4d4a5d, 0x958080, 0xc4b59f, 0xe5e6c7, 0xffffff],
};
const cache = new Map<string, Promise<string>>();
export function compose(key: string) {
  const cached = cache.get(key);
  if (cached) return cached;
  const result = render(key).catch((err) => {
    cache.delete(key);
    throw err;
  });
  if (cache.size >= 80) cache.delete(cache.keys().next().value!);
  cache.set(key, result);
  return result;
}
async function render(key: string) {
  const mini = decodeMini(key);
  if (mini) return miniSheet(mini, "board");
  const packed = pawnLook(key);
  if (packed) {
    const { pawnSheet } = await import("../character-packs/official");
    return pawnSheet(packed);
  }
  const look = decodeLook(key);
  if (!look) throw Error("角色配置无效");
  return (await lpcLayers(look)).toDataURL("image/png");
}

export const lpcOrder = ["body", "head", "leg", "feet", "top", "hair"] as const;
export async function lpcLayers(look: Look, from = 0, until: number = lpcOrder.length) {
  const { body, hair, top, leg, feet } = look;
  const layers: [string, number[], string][] = [];
  for (const slot of lpcOrder.slice(from, until)) {
    if (slot === "body" || slot === "head")
      layers.push([`${body}-${slot}`, ramps.skin, skin[look.skin]]);
    if (slot === "leg") layers.push([`${body}-${leg}`, ramps.cloth, palette[look.pantsColor]]);
    if (slot === "feet") layers.push([`${body}-${feet}`, ramps.cloth, palette[1]]);
    if (slot === "top") {
      if (top === "overalls") layers.push([`${body}-shirt`, ramps.cloth, palette[4]]);
      layers.push([`${body}-${top}`, ramps.cloth, palette[look.shirtColor]]);
    }
    if (slot === "hair" && hair !== "none")
      layers.push([hair, ramps.hair, palette[look.hairColor]]);
  }
  const images = await Promise.all(
    layers.map(async ([id]) => {
      const url = parts[`./art/parts/${id}.png`];
      if (!url) throw Error("缺少部件 " + id);
      const image = new Image();
      image.src = url;
      await image.decode();
      return image;
    }),
  );
  const buffer = () => {
    const el = document.createElement("canvas");
    el.width = 192;
    el.height = 320;
    return el.getContext("2d", { willReadFrequently: true })!;
  };
  const output = buffer(),
    part = buffer();
  for (const [j, image] of images.entries()) {
    const [id, ramp, color] = layers[j];
    part.clearRect(0, 0, 192, 320);
    part.drawImage(image, 0, 0);
    const pixels = part.getImageData(0, 0, 192, 320);
    tint(pixels.data, ramp, color, id === `${body}-trousers`);
    part.putImageData(pixels, 0, 0);
    output.drawImage(part.canvas, 0, 0);
  }
  return output.canvas;
}

export function tint(data: Uint8ClampedArray, ramp: number[], color: string, trousers = false) {
  const base = parseInt(color.slice(1), 16);
  const colors = ramp.map((_, i) =>
    [16, 8, 0].map((shift) => {
      const v = (base >> shift) & 255;
      return i <= 2
        ? Math.round(v * (0.39 + 0.24 * i))
        : Math.round(v + (255 - v) * (i === 3 ? 0.14 : 0.46));
    }),
  );
  for (let i = 0; i < data.length; i += 4) {
    if (!data[i + 3]) continue;
    const rgb = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
    const n = ramp.indexOf(rgb);
    if (n >= 0) data.set(colors[n], i);
    else if (trousers && [0x182611, 0x203416, 0x314f22].includes(rgb))
      data.set(colors[rgb === 0x182611 ? 0 : rgb === 0x203416 ? 1 : 2], i);
  }
}
