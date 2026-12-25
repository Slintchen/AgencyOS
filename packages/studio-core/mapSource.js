// Shared by the offline manuscript reader and the shelf. Check the original object,
// before a browser loader can fill in missing layers, remap ids or drop live fields.
import { pawnLook } from "../character-pack-format/character-pack-format.js";
import { parseBook } from "./mapBook.js";

const MiB = 1024 * 1024;
const layers = ["ground", "rugs", "objects", "props"];
const point = ["x", "y"];
const bool = (v) => typeof v === "boolean";
const bit = (v) => v === 0 || v === 1;
const between = (v, min, max) => Number.isFinite(v) && v >= min && v <= max;
const int = (v, min, max) => Number.isInteger(v) && between(v, min, max);
const name = (v, max = 120) => typeof v === "string" && v.length <= max && !!v.trim();
const record = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const only = (v, keys) => record(v) && Object.keys(v).every((key) => keys.includes(key));
const inside = (p, m) => int(p.x, 0, m.width - 1) && int(p.y, 0, m.height - 1);
const optional = (v, check) => v === undefined || check(v);
function check(ok, message) {
  if (!ok) throw Error(message);
}
function list(v, max, valid) {
  if (!Array.isArray(v) || v.length > max) return false;
  for (const item of v) if (!valid(item)) return false;
  return true;
}

// Signatures and PNG geometry can be verified without decoding large images. Web
// checks the actual pixels and dimensions before accepting an imported manuscript.
function image(url, width, height, sheet) {
  const match = typeof url === "string" && /^data:image\/(png|jpeg|webp);base64,/.exec(url);
  check(match && (!sheet || match[1] === "png"), "图片必须内嵌，图集仅支持 PNG");
  const data = url.slice(match[0].length);
  check(
    data.length >= 16 &&
      data.length <= ((sheet ? 3 : 24) * MiB * 4) / 3 &&
      data.length % 4 === 0 &&
      /^[a-zA-Z0-9+/]+={0,2}$/.test(data),
    "图片编码或大小无效",
  );
  const header = globalThis.atob(data.slice(0, 32));
  if (match[1] === "png") {
    const view = new DataView(Uint8Array.from(header, (c) => c.charCodeAt(0)).buffer);
    check(
      view.byteLength >= 24 &&
        view.getUint32(0) === 0x89504e47 &&
        view.getUint32(4) === 0x0d0a1a0a &&
        view.getUint32(16) === width &&
        view.getUint32(20) === height,
      "PNG 格式或尺寸不符",
    );
  } else if (match[1] === "jpeg") check(header.startsWith("\xff\xd8"), "JPEG 格式不符");
  else check(header.startsWith("RIFF") && header.slice(8, 12) === "WEBP", "WebP 格式不符");
}

// v1 fixed slots 10001…10018, independent of the editor's asset URLs. Tests
// compare these bounds with the editor's bundledTileCounts, including slot 0.
const builtIn = [
  144, 256, 1536, 3072, 2048, 1036, 759, 504, 476, 512, 512, 512, 512, 16, 256, 256, 256, 256,
];
function tileValidator(sheets) {
  check(Array.isArray(sheets) && sheets.length < 10000, "图集列表无效");
  const counts = [50];
  for (const s of sheets) {
    check(
      only(s, ["removed", "name", "category", "size", "columns", "rows", "url"]) &&
        optional(s.removed, bool) &&
        name(s.name, 300) &&
        (s.category === undefined || s.category === "" || name(s.category, 30)) &&
        [16, 24, 32, 48, 64].includes(s.size),
      "图集字段无效",
    );
    if (s.removed) {
      check(s.url === "" && s.columns === 0 && s.rows === 0, "已删除的槽位不能包含素材");
      counts.push(0);
      continue;
    }
    check(
      [s.columns, s.rows].every((n) => int(n, 1, 4096 / s.size)) && s.columns * s.rows <= 4096,
      "图集尺寸无效",
    );
    image(s.url, s.columns * s.size, s.rows * s.size, true);
    counts.push(s.columns * s.rows);
  }
  return (code) => {
    if (code === 0) return true;
    if (!int(code, 1, 799_999_999)) return false;
    const offset = (code % 100_000_000) - 1;
    const slot = Math.floor(offset / 4096);
    const count = slot >= 10001 ? builtIn[slot - 10001] : counts[slot];
    return offset >= 0 && offset % 4096 < count;
  };
}

function axis(length, pitch, offset) {
  if (!int(length, 1, 8192) || !between(pitch, 1, 8192) || !between(offset, -8192, 8192))
    return false;
  const shift = offset / pitch;
  return Math.ceil(length / pitch + Math.max(0, shift - Math.floor(shift + 1e-10)) - 1e-10) <= 256;
}
function checkBackground(bg, images, seen) {
  check(
    only(bg, ["id", "width", "height", "pitch", "pitchY", "offsetX", "offsetY", "zoom"]) &&
      typeof bg.id === "string" &&
      /^[a-f0-9-]{36}$/.test(bg.id) &&
      Object.hasOwn(images, bg.id) &&
      Number.isFinite(bg.zoom) &&
      bg.zoom > 0 &&
      bg.zoom <= 10 &&
      axis(bg.width, bg.pitch, bg.offsetX === undefined ? 0 : bg.offsetX) &&
      axis(
        bg.height,
        bg.pitchY === undefined ? bg.pitch : bg.pitchY,
        bg.offsetY === undefined ? 0 : bg.offsetY,
      ) &&
      bg.width * bg.height <= 33554432,
    "底图缺失或校准参数无效",
  );
  const other = seen.get(bg.id);
  if (other) check(other.width === bg.width && other.height === bg.height, "共用底图尺寸不一致");
  else {
    image(images[bg.id], bg.width, bg.height, false);
    seen.set(bg.id, bg);
  }
}
function pawn(p, m) {
  return (
    only(p, [
      ...point,
      "id",
      "name",
      "portrait",
      "sprite",
      "facing",
      "player",
      "hidden",
      "locked",
      "down",
      "offset",
    ]) &&
    inside(p, m) &&
    name(p.id) &&
    typeof p.name === "string" &&
    p.name.length <= 120 &&
    int(p.portrait, 0, 3) &&
    [p.player, p.hidden, p.locked].every(bool) &&
    optional(p.down, bool) &&
    optional(p.facing, (v) => int(v, 0, 3)) &&
    optional(
      p.offset,
      (v) =>
        only(v, point) && point.every((k) => Number.isFinite(v[k]) && v[k] >= -0.5 && v[k] < 0.5),
    ) &&
    optional(
      p.sprite,
      (s) =>
        typeof s === "string" &&
        s.length <= 400 &&
        (!s ||
          /^(?:elf\.png|skeleton\.png|(?:mini1|lpc1):[a-zA-Z0-9_:-]+)$/.test(s) ||
          !!pawnLook(s)),
    )
  );
}

const sceneKeys = [
  "name",
  "width",
  "height",
  ...layers,
  "blocked",
  "opaque",
  "secrets",
  "origin",
  "lights",
  "spawns",
  "weather",
  "effect",
  "pawns",
  "portals",
  "background",
];
function checkScene(m, rooms, tile) {
  check(
    only(m, sceneKeys) && name(m.name) && int(m.width, 1, 256) && int(m.height, 1, 256),
    "场景字段或尺寸无效",
  );
  const size = m.width * m.height;
  const layer = (values, valid) => list(values, size, valid) && values.length === size;
  check(
    layers.every((key) => layer(m[key], tile)) &&
      layer(m.blocked, bit) &&
      optional(m.opaque, (v) => layer(v, bit)) &&
      optional(m.secrets, (v) => list(v, size, (i) => int(i, 0, size - 1))),
    "图层尺寸、图块引用或隐藏格无效，请检查图集和工作室版本",
  );
  check(
    optional(m.origin, (v) => only(v, point) && point.every((k) => int(v[k], -9999999, 9999999))) &&
      optional(m.weather, (v) =>
        ["clear", "rain", "snow", "fog", "storm", "dust", "leaves"].includes(v),
      ) &&
      optional(m.effect, (v) =>
        ["none", "flash", "thunder", "shake", "door", "glass", "steps", "fade"].includes(v),
      ),
    "画布原点、天气或效果无效",
  );
  check(
    list(m.pawns, 4096, (p) => pawn(p, m)) &&
      new Set(m.pawns.map((p) => p.id)).size === m.pawns.length,
    "棋子字段或编号无效",
  );
  check(
    optional(m.spawns, (v) =>
      list(v, 128, (p) => only(p, [...point, "group"]) && inside(p, m) && name(p.group, 30)),
    ) &&
      optional(m.lights, (v) =>
        list(
          v,
          64,
          (p) =>
            only(p, [...point, "range", "angle", "facing", "on"]) &&
            inside(p, m) &&
            int(p.range, 1, 64) &&
            between(p.angle, 1, 360) &&
            int(p.facing, 0, 3) &&
            bool(p.on),
        ),
      ),
    "集结点或光源无效",
  );
  if (m.portals !== undefined) {
    check(
      list(
        m.portals,
        size,
        (p) =>
          only(p, [...point, "kind", "name", "target", "to"]) &&
          inside(p, m) &&
          name(p.name) &&
          ["door", "gate", "stairs"].includes(p.kind) &&
          rooms.has(p.target) &&
          only(p.to, point) &&
          point.every((k) => int(p.to[k], -9999999, 9999999)) &&
          // Landing coordinates refer to the original canvas, not the expanded grid.
          inside(
            {
              x: p.to.x + (rooms.get(p.target).origin?.x ?? 0),
              y: p.to.y + (rooms.get(p.target).origin?.y ?? 0),
            },
            rooms.get(p.target),
          ),
      ) && new Set(m.portals.map((p) => p.x + p.y * m.width)).size === m.portals.length,
      "传送点或落点无效",
    );
  }
}

export function assertMapSource(value, portable = false) {
  check(
    only(value, ["format", "active", "scenes", "sheets", "images", "book"]) &&
      value.format === "agencyos.map.v1" &&
      Array.isArray(value.scenes) &&
      value.scenes.length &&
      record(value.images),
    "请选择完整的地图编辑器工程",
  );
  const rooms = new Map();
  for (const r of value.scenes) {
    check(
      only(r, ["id", "scene", "locked", "free"]) &&
        name(r.id) &&
        !rooms.has(r.id) &&
        record(r.scene) &&
        optional(r.free, bool) &&
        optional(r.locked, (v) => only(v, layers) && Object.values(v).every(bool)),
      "场景编号、图层锁或自由摆放设置无效",
    );
    rooms.set(r.id, r.scene);
  }
  check(rooms.has(value.active), "当前场景不存在");
  const tile = tileValidator(value.sheets);
  const seen = new Map();
  for (const m of rooms.values()) {
    checkScene(m, rooms, tile);
    if (m.background !== undefined) checkBackground(m.background, value.images, seen);
  }
  check(seen.size === Object.keys(value.images).length, "底图库含未引用的内容");
  if (value.book !== undefined) {
    const book = parseBook(value.book, portable);
    check(
      book.events.every((e) => rooms.has(e.home)),
      "事件所属场景不存在",
    );
  }
  // Each embedded map must still be exchangeable as a standalone .agency-map.json.
  check(
    new globalThis.TextEncoder().encode(JSON.stringify(value)).length <= 96 * MiB,
    "单个地图工程超过 96 MiB",
  );
}
