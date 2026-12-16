// Shared, dependency-free validation for the browser's local imports and the GM upload API.
export const packLimit = 8 * 1024 * 1024;
export const expandedLimit = 24 * 1024 * 1024;
export const officialId = "agencyos-64px";
export const validId = /^[a-z0-9][a-z0-9-]{0,47}$/;
export function readManifest(raw) {
  if (!raw || raw.length > 16384)
    throw Error("压缩包根目录需要 manifest.json（最多 16 KiB），请勿多套一层文件夹。");
  let value;
  try {
    value = JSON.parse(new globalThis.TextDecoder("utf-8", { fatal: true }).decode(raw));
  } catch {
    throw Error("manifest.json 必须为 UTF-8 JSON。");
  }
  const {
    format,
    id,
    name,
    author,
    license = "",
    redistributable = false,
    art = "pixel",
  } = value ?? {};
  if (format !== "AgencyOS" && format !== "RPG Maker")
    throw Error("format 请填写 AgencyOS 或 RPG Maker。");
  if (typeof id !== "string" || !validId.test(id) || (id === officialId && format !== "AgencyOS"))
    throw Error("请使用小写字母、数字与短横线组成的包 ID；agencyos-64px 仅用于 AgencyOS。");
  if (
    [name, author, license].some((v) => typeof v !== "string" || /[\p{Cc}]/u.test(v)) ||
    !name.trim() ||
    !author.trim() ||
    name.length > 48 ||
    author.length > 48 ||
    license.length > 500 ||
    typeof redistributable !== "boolean" ||
    (redistributable && !license.trim()) ||
    !["pixel", "painted"].includes(art)
  )
    throw Error("请检查包名、作者、许可及分享声明。允许分享时需注明授权。");
  return {
    format,
    id,
    name: name.trim(),
    author: author.trim(),
    license: license.trim(),
    redistributable,
    art,
  };
}
export const nativeSlots = {
  body: "Body",
  head: "Head",
  face: "FacialMark",
  leg: "Leg",
  feet: "Feet",
  top: "Clothing1",
  hair: "FrontHair1",
  hat: "Hat",
  accessory: "AccA",
  glasses: "Glasses",
  cloak: "Cloak1",
  tail: "Tail1",
  wing: "Wing1",
  rearHair: "RearHair1",
};
const hairTypes = new Set(["FrontHair1", "FrontHair2", "RearHair1", "RearHair2"]);
const tv =
  /^TV\/(Female|Male|Kid)\/TV_(Body|RearHair[12]|FrontHair[12]|Clothing[12]|Beard[12]|Glasses|Ears|BeastEars|Acc[AB]|Cloak[12]|Wing[12]|Tail[12]|FacialMark)_p(\d{2,4})(_hat)?(_c)?\.png$/;
const native = /^parts\/([\p{L}\p{N}_-]{1,32})\/([a-zA-Z]+)_p(\d{2,4})(_hat)?(_c)?\.png$/u;
export function readLayers(manifest, paths) {
  const groups = new Set(),
    bodies = new Set(),
    keys = new Set();
  const layers = paths.map((path) => {
    const mv = manifest.format === "RPG Maker";
    const match = (mv ? tv : native).exec(path);
    if (!match || !+match[3] || (!mv && !Object.hasOwn(nativeSlots, match[2])))
      throw Error(`部件路径不符合 ${manifest.format} 规格：${path.slice(0, 100)}`);
    const [, group, slot, num, hat, mask] = match;
    const type = mv ? slot : nativeSlots[slot];
    if (hat && !hairTypes.has(type)) throw Error("只有发型图层支持 _hat 戴帽变体。");
    const file = `TV_${type}_p${Number(num)}${hat ?? ""}${mask ?? ""}.png`;
    const key = `${group}/${file}`;
    if (keys.has(key)) throw Error("存在重复部件编号。");
    keys.add(key);
    groups.add(group);
    if (!mask && !hat && type === "Body") bodies.add(group);
    return { path, group, type, file, mask: !!mask, hat: !!hat };
  });
  if (!groups.size || groups.size !== bodies.size)
    throw Error("每种体型都需要一张素体图（body 或 TV_Body）。");
  for (const layer of layers) {
    if (layer.mask && !keys.has(`${layer.group}/${layer.file.replace("_c.png", ".png")}`))
      throw Error("调色蒙版缺少对应部件。");
    if (
      layer.hat &&
      !layer.mask &&
      !keys.has(`${layer.group}/${layer.file.replace("_hat.png", ".png")}`)
    )
      throw Error("戴帽发型变体缺少对应基础发型。");
  }
  return layers;
}
export function sheetSize(m) {
  return m.format === "AgencyOS" ? [192, 320] : [144, 192];
}
export function checkPng(data, w, h) {
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (
    data.length < 45 ||
    data.length > 1000000 ||
    v.getUint32(0) !== 0x89504e47 ||
    v.getUint32(4) !== 0x0d0a1a0a ||
    v.getUint32(8) !== 13 ||
    v.getUint32(12) !== 0x49484452 ||
    v.getUint32(16) !== w ||
    v.getUint32(20) !== h
  )
    throw Error(`需要 ${w}×${h} PNG，每个文件最多 1 MB。`);
}
export function checkEntry(name, size) {
  if (
    !Number.isSafeInteger(size) ||
    size < 0 ||
    size > 1000000 ||
    name.length > 128 ||
    name.split("/").some((p) => !p || p.startsWith(".") || p === "__proto__") ||
    /[\\:\p{Cc}]/u.test(name)
  )
    throw Error("素材路径或文件大小不符合要求。");
}

// A map pawn's look as text, drawn from the pack by every viewer:
//   pack1:<pack id>:<group>:<parts>[:<colours>]
//   pack1:agencyos-64px:标准:body1.top3.hair1.hat1:.78513c.39779b...
// A part is a slot and its number as in the pack's file names (`hair_p03.png` is `hair3`); a slot
// that is not named stays empty. The colours are skin, hair, clothes, trim, cloak and accessory in
// hex. An empty one keeps the artist's colour, and without the field all six do.
// The text is saved in maps, so it never changes its meaning: another notation gets another prefix.
export const recipePrefix = "pack1:";
export const recipeLimit = 160;
const recipe =
  /^pack1:([a-z0-9][a-z0-9-]{0,47}):([\p{L}\p{N}_-]{1,32}):([a-zA-Z0-9.]+)(?::([0-9a-f.]+))?$/u;
const part = /^([a-zA-Z]+)([1-9]\d{0,3})$/;
const hex = /^[0-9a-f]{6}$/;
export function readRecipe(value) {
  if (typeof value !== "string" || value.length > recipeLimit) return;
  const [, pack, group, list, dyes = "....."] = recipe.exec(value) ?? [];
  if (!pack) return;
  const parts = {};
  for (const item of list.split(".")) {
    const [, slot, number] = part.exec(item) ?? [];
    if (!Object.hasOwn(nativeSlots, slot) || Object.hasOwn(parts, slot)) return;
    parts[slot] = Number(number);
  }
  const colors = dyes.split(".");
  if (!parts.body || colors.length !== 6 || colors.some((c) => c && !hex.test(c))) return;
  return { pack, group, parts, colors: colors.map((c) => (c ? "#" + c : undefined)) };
}
// Slots go in a fixed order, so the same look is always the same text. A look that does not fit
// has no recipe.
export function writeRecipe({ pack, group, parts, colors }) {
  const list = Object.keys(nativeSlots)
    .filter((slot) => parts[slot])
    .map((slot) => slot + parts[slot])
    .join(".");
  const dyes = colors.map((c) => c?.slice(1).toLowerCase() ?? "").join(".");
  const value = `${recipePrefix}${pack}:${group}:${list}${dyes === "....." ? "" : ":" + dyes}`;
  if (readRecipe(value)) return value;
}
// What a pawn may wear: only the built-in pack can neither be removed nor replaced, so only its
// parts are there for everyone who opens the map.
export function pawnLook(value) {
  const look = readRecipe(value);
  if (look?.pack === officialId) return look;
}
