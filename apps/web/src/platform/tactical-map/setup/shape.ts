import { pawnLook } from "../../../../../../packages/character-pack-format/character-pack-format.js";
import { walkSteps } from "../events/tree";
import { parseBook } from "../events/validation";
import { integer } from "../events/validation/board";
import { validId } from "../events/validation/tree";
import { validValue } from "../events/variables/model";
import { maxSide, portalKinds, surfaces } from "../model";
import type { TacticalSetup } from "./types";

function plain(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === null || proto === Object.prototype;
}

function record(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return plain(value) && Object.keys(value).every((key) => keys.includes(key));
}

const int = (v: unknown, min: number, max: number) => typeof v === "number" && integer(v, min, max);
const key = (v: unknown) => typeof v === "string" && validId(v, 96);
const label = (v: unknown, max: number) => typeof v === "string" && !!v.trim() && v.length <= max;
const flag = (v: unknown) => typeof v === "boolean";
const point = (v: Record<string, unknown>) => int(v.x, 0, maxSide - 1) && int(v.y, 0, maxSide - 1);
const choice = (v: unknown, options: string[]) => typeof v === "string" && options.includes(v);

function list(v: unknown, max: number, check: (item: unknown) => boolean): v is unknown[] {
  if (!Array.isArray(v) || v.length > max) return false;
  for (const item of v) if (!check(item)) return false;
  return true;
}

function slot(v: unknown) {
  return (
    record(v, ["id", "name", "scene", "x", "y"]) &&
    key(v.id) &&
    key(v.scene) &&
    label(v.name, 40) &&
    point(v)
  );
}

function sprite(value: unknown) {
  if (value === undefined || value === "") return true;
  return (
    typeof value === "string" &&
    value.length <= 160 &&
    (value === "elf.png" ||
      value === "skeleton.png" ||
      /^(?:lpc1|mini1):[a-z0-9_:]{1,150}$/.test(value) ||
      !!pawnLook(value))
  );
}

function decoration(v: unknown) {
  return (
    record(v, ["id", "name", "x", "y", "portrait", "hidden", "down", "sprite"]) &&
    key(v.id) &&
    label(v.name, 40) &&
    point(v) &&
    int(v.portrait, 0, 3) &&
    flag(v.hidden) &&
    (v.down === undefined || flag(v.down)) &&
    sprite(v.sprite)
  );
}

function portal(v: unknown) {
  return (
    record(v, ["x", "y", "kind", "target", "to", "name"]) &&
    point(v) &&
    key(v.target) &&
    record(v.to, ["x", "y"]) &&
    point(v.to) &&
    label(v.name, 50) &&
    choice(v.kind, Object.keys(portalKinds))
  );
}

function light(v: unknown) {
  return (
    record(v, ["x", "y", "range", "angle", "facing", "on"]) &&
    point(v) &&
    int(v.range, 0, 64) &&
    typeof v.angle === "number" &&
    v.angle >= 1 &&
    v.angle <= 360 &&
    int(v.facing, 0, 3) &&
    flag(v.on)
  );
}

function spawn(v: unknown) {
  return record(v, ["x", "y", "group"]) && point(v) && label(v.group, 30);
}

function picture(value: unknown) {
  if (
    typeof value !== "string" ||
    value.length > 65_000 ||
    !/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(value)
  )
    return false;
  const header = new DataView(
    Uint8Array.from(atob(value.slice(22, 54)), (c) => c.charCodeAt(0)).buffer,
  );
  return (
    header.byteLength >= 24 &&
    header.getUint32(0) === 0x89504e47 &&
    header.getUint32(4) === 0x0d0a1a0a &&
    integer(header.getUint32(16), 1, 96) &&
    header.getUint32(20) === header.getUint32(16)
  );
}

const sceneKeys = [
  "id",
  "name",
  "width",
  "height",
  ...surfaces,
  "blocked",
  "opaque",
  "secrets",
  "underlay",
  "pictures",
  "spawns",
  "lights",
  "portals",
  "pawns",
  "weather",
  "effect",
];

function checkScene(scene: unknown, index: number) {
  if (
    !record(scene, sceneKeys) ||
    !key(scene.id) ||
    !label(scene.name, 70) ||
    !int(scene.width, 1, maxSide) ||
    !int(scene.height, 1, maxSide)
  )
    throw Error(`第 ${index + 1} 个场景字段、编号、名称或尺寸无效`);
  const title = `「${scene.name}」`;
  const count = Number(scene.width) * Number(scene.height);
  for (const key of [...surfaces, "blocked", "opaque", "underlay"]) {
    const cells = scene[key];
    if (cells === undefined && (key === "opaque" || key === "underlay")) continue;
    const max = key === "blocked" || key === "opaque" ? 1 : 799_999_999;
    if (!list(cells, count, (n) => int(n, 0, max)) || cells.length !== count)
      throw Error(`${title}图层 ${key} 尺寸或格子数据不正确`);
  }
  if (
    scene.secrets !== undefined &&
    !list(scene.secrets, maxSide * maxSide, (n) => int(n, 0, count - 1))
  )
    throw Error(`${title}隐藏格无效`);
  if (scene.pawns !== undefined && !list(scene.pawns, 64, decoration))
    throw Error(`${title}棋子过多或字段无效。最多 64 枚，名称最多 40 字，仅支持内置外观`);
  if (scene.lights !== undefined && !list(scene.lights, 64, light))
    throw Error(`${title}光源无效或超过 64 个`);
  if (scene.spawns !== undefined && !list(scene.spawns, 128, spawn))
    throw Error(`${title}集结点无效或超过 128 个`);
  if (scene.portals !== undefined && !list(scene.portals, 256, portal))
    throw Error(`${title}传送点无效或超过 256 个`);
  if (
    scene.weather !== undefined &&
    !choice(scene.weather, ["clear", "rain", "snow", "fog", "storm", "dust", "leaves"])
  )
    throw Error(`${title}天气无效`);
  if (
    scene.effect !== undefined &&
    !choice(scene.effect, ["none", "flash", "thunder", "shake", "door", "steps", "glass", "fade"])
  )
    throw Error(`${title}演出效果无效`);
  if (
    scene.pictures !== undefined &&
    (!plain(scene.pictures) ||
      !Object.entries(scene.pictures).every(([id, png]) => /^\d{1,8}$/.test(id) && picture(png)))
  )
    throw Error(`${title}图片必须是最大 96 × 96 的方形 PNG 切片`);
}

// Reuse the editor parser's recursive allowlists and depth/step budgets. Supply a
// synthetic home only after excluding all editor-specific keys from the wire input.
export function setupBook(value: unknown) {
  if (
    !record(value, ["scenes", "slots", "events", "variables", "utcOffsetMinutes"]) ||
    !Array.isArray(value.scenes) ||
    !integer(value.scenes.length, 1, 32)
  )
    throw Error("地图模板字段不正确，须含 1–32 个场景");
  for (const [i, scene] of value.scenes.entries()) checkScene(scene, i);
  if (!list(value.slots, 128, slot))
    throw Error("玩家占位编号、名称或坐标错误，最多 128 个，名称最多 40 字");
  if (!Array.isArray(value.events) || value.events.length > 128)
    throw Error("地图事件格式错误或超过 128 个");
  const home = value.scenes[0].id;
  const events = value.events.map((e) => {
    if (
      !record(e, [
        "id",
        "title",
        "secretNotes",
        "branchGroup",
        "lockMovement",
        "audience",
        "triggers",
        "steps",
      ])
    )
      throw Error("事件中含有未支持的字段或本机编辑数据");
    return { ...e, home };
  });
  const book = parseBook({
    events,
    variables: value.variables,
    utcOffsetMinutes: value.utcOffsetMinutes,
  });
  for (const v of book.variables)
    if (!validValue(v.type, v.initialValue)) throw Error(`变量「${v.name}」的初始值与类型不符`);
  for (const event of book.events) {
    for (const t of event.triggers) {
      if (t.type !== "enter_scene" || !t.ids) continue;
      if (!t.ids.length || new Set(t.ids).size !== t.ids.length || !t.ids.every(key))
        throw Error(`事件「${event.title}」的到场条件须含 1–128 个不重复的玩家占位编号`);
    }
    for (const step of walkSteps(event.steps)) {
      const at = `事件「${event.title}」步骤 ${step.id}`;
      if (step.kind === "action") throw Error(`${at}：实桌模板暂不支持通用模块动作`);
      if (step.kind !== "tactical_action") continue;
      const a = step.action;
      if (a.op === "manage" && a.controller !== undefined)
        throw Error(`${at}：不能预设本桌控制者，请改用玩家占位`);
      if (a.op === "cell" && (a.kind === "private" || a.user !== undefined))
        throw Error(`${at}：不能为固定玩家指定私有格`);
    }
  }
  return book;
}

export function isTacticalSetup(value: unknown): value is TacticalSetup {
  try {
    setupBook(value);
    return true;
  } catch {
    return false;
  }
}
