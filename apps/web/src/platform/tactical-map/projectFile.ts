import { backgroundBlob, decodeImage, storeBackground, removeBackground } from "./background";
import { brokenLanding } from "./editor";
import { decodeLook } from "./costume";
import { decodeMini } from "./mini";
import { actorOf, getSheet } from "./library";
import { inside, portalKinds, sheetStride, surfaces, type Point, type Scene } from "./model";
import { orientation, rawTile } from "./transform";
import { activeRoom, restoreProject, serializeProject, type Project } from "./scenes";
import { importPng, sample, saveDraft, type Sheet } from "./sheets";
import { pawnLook } from "../../../../../packages/character-pack-format/character-pack-format.js";
import { assertMapSource, type MapSource } from "../../../../../packages/studio-core/mapSource.js";

const format = "agencyos.map.v1";
const limit = 96 * 1024 * 1024;
function dataUrl(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(Error("无法读取底图"));
    r.readAsDataURL(blob);
  });
}
function fileFrom(url: string) {
  const match = typeof url === "string" && /^data:(image\/(?:png|jpeg|webp));base64,/.exec(url);
  if (!match) throw Error("工程只接受内嵌 PNG、JPEG 和 WebP 图片");
  const raw = atob(url.slice(match[0].length));
  // Uint8Array.from(string) materializes an array of single-character strings first.
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return new File([bytes], "map", { type: match[1] });
}
type ReadBlob = (id: string) => Promise<Blob>;
async function snapshot(project: Project, sheets: Sheet[], readBlob: ReadBlob) {
  const saved = serializeProject(project);
  const images: Record<string, string> = {};
  let total = 0;
  for (const { scene } of saved.scenes) {
    const id = scene.background?.id;
    if (id && !images[id]) {
      const blob = await readBlob(id);
      total += blob.size;
      if (total > limit * 0.75) throw Error("工程超过 96 MB，请先精简底图");
      images[id] = await dataUrl(blob);
    }
  }
  return { format, ...saved, sheets: sheets.slice(1), images };
}
export async function exportMap(
  project: Project,
  sheets: Sheet[],
  readBlob: ReadBlob = backgroundBlob,
) {
  const file = new Blob([JSON.stringify(await snapshot(project, sheets, readBlob))], {
    type: "application/json",
  });
  if (file.size > limit) throw Error("工程超过 96 MB，请先精简底图");
  return file;
}
// Detach the wire snapshot from live editor objects, including optional undefined fields.
export async function packMapSource(
  project: Project,
  sheets: Sheet[],
  readBlob: ReadBlob,
): Promise<MapSource> {
  const data = await snapshot(project, sheets, readBlob);
  const source: unknown = JSON.parse(JSON.stringify(data));
  assertMapSource(source, false);
  return source;
}

export async function downloadMap(project: Project, sheets: Sheet[], readBlob: ReadBlob) {
  const file = await exportMap(project, sheets, readBlob);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(file);
  a.download = activeRoom(project).history.scene.name + ".agency-map.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
function check(ok: unknown, message = "工程内容不完整或格式错误"): asserts ok {
  if (!ok) throw Error(message);
}
const text = (v: unknown, max = 120) =>
  typeof v === "string" && v.trim().length > 0 && v.length <= max;
const coords = (p: Point) =>
  p && [p.x, p.y].every((n) => Number.isSafeInteger(n) && Math.abs(n) < 1e7);
function validate(m: Scene, sheets: Sheet[], rooms: Set<string>) {
  check(text(m.name));
  const count = m.width * m.height;
  for (const layer of [...surfaces, "blocked"] as const) {
    check(Array.isArray(m[layer]) && m[layer].length === count, "图层尺寸不正确");
    for (const value of m[layer]) {
      if (value === 0) continue;
      if (layer === "blocked") {
        check(value === 1);
        continue;
      }
      const tile = rawTile(value),
        sheet = getSheet(sheets, Math.floor((tile - 1) / sheetStride));
      check(
        Number.isInteger(value) &&
          value > 0 &&
          orientation(value) <= 7 &&
          tile > 0 &&
          sheet &&
          !sheet.removed &&
          (tile - 1) % sheetStride < sheet.rows * sheet.columns,
        "图块引用无效",
      );
    }
  }
  check(!m.origin || coords(m.origin));
  if (m.opaque !== undefined)
    check(
      Array.isArray(m.opaque) &&
        m.opaque.length === count &&
        m.opaque.every((v) => v === 0 || v === 1),
      "视线图层错误",
    );
  if (m.secrets !== undefined)
    check(
      Array.isArray(m.secrets) &&
        m.secrets.every((i) => Number.isInteger(i) && i >= 0 && i < count),
      "隐藏格错误",
    );
  if (m.spawns !== undefined)
    check(
      Array.isArray(m.spawns) &&
        m.spawns.length <= 128 &&
        m.spawns.every((p) => inside(m, p) && text(p.group, 30)),
      "集结点错误",
    );
  if (m.lights !== undefined)
    check(
      Array.isArray(m.lights) &&
        m.lights.length <= 64 &&
        m.lights.every(
          (p) =>
            inside(m, p) &&
            Number.isInteger(p.range) &&
            p.range >= 1 &&
            p.range <= 64 &&
            Number.isFinite(p.angle) &&
            p.angle >= 1 &&
            p.angle <= 360 &&
            [0, 1, 2, 3].includes(p.facing) &&
            typeof p.on === "boolean",
        ),
      "光源错误",
    );
  delete m.pictures;
  delete m.underlay;
  delete m.marks;
  delete m.fog;
  delete m.effectId;
  if (m.effect !== undefined)
    check(
      ["none", "flash", "thunder", "shake", "door", "glass", "steps", "fade"].includes(m.effect),
    );
  if (m.weather !== undefined)
    check(["clear", "rain", "snow", "fog", "storm", "dust", "leaves"].includes(m.weather));
  check(Array.isArray(m.pawns) && m.pawns.length <= 4096);
  check(new Set(m.pawns.map((p) => p.id)).size === m.pawns.length, "棋子编号重复");
  for (const p of m.pawns) {
    check(
      inside(m, p) &&
        text(p.id) &&
        typeof p.name === "string" &&
        p.name.length <= 120 &&
        Number.isInteger(p.portrait) &&
        p.portrait >= 0 &&
        p.portrait < 4,
      "棋子数据无效",
    );
    check([p.player, p.hidden, p.locked, p.down ?? false].every((v) => typeof v === "boolean"));
    if (p.offset)
      check([p.offset.x, p.offset.y].every((n) => Number.isFinite(n) && n >= -0.5 && n < 0.5));
    if (p.facing !== undefined) check([0, 1, 2, 3].includes(p.facing));
    if (p.sprite)
      check(
        text(p.sprite, 400) &&
          (actorOf(p.sprite) || decodeMini(p.sprite) || decodeLook(p.sprite) || pawnLook(p.sprite)),
        "角色外观无效",
      );
  }
  if (m.portals !== undefined) {
    check(Array.isArray(m.portals) && m.portals.length <= count);
    const keys = new Set<string>();
    for (const p of m.portals) {
      const key = p.x + "," + p.y;
      check(
        inside(m, p) &&
          !keys.has(key) &&
          rooms.has(p.target) &&
          coords(p.to) &&
          Object.hasOwn(portalKinds, p.kind) &&
          text(p.name),
        "传送点位置或目标无效",
      );
      keys.add(key);
    }
  }
}
async function readFile(file: File): Promise<unknown> {
  check(file.size <= limit, "工程文件最大 96 MB");
  try {
    return JSON.parse(await file.text());
  } catch {
    throw Error("工程不是有效的 JSON 文件");
  }
}

export async function parseMap(file: File) {
  return decodeMap(await readFile(file), false);
}

/** Standalone imports tolerate legacy fields. Studio sources must round-trip without repair. */
export async function openMapSource(source: MapSource) {
  assertMapSource(source, false);
  return decodeMap(structuredClone(source), true);
}

export async function readMapSource(file: File): Promise<MapSource> {
  const source = await readFile(file);
  assertMapSource(source, false);
  // restoreScene makes a shallow copy; remapping replaces, never mutates, its background.
  await decodeMap(source, true);
  return source;
}

export async function parseStudioMap(file: File) {
  const source = await readFile(file);
  assertMapSource(source, false);
  return decodeMap(source, true);
}

async function decodeMap(value: unknown, strict: boolean) {
  const data = value as {
    format: string;
    sheets: Sheet[];
    images: Record<string, string>;
  } & Parameters<typeof restoreProject>[0];
  check(
    data?.format === format &&
      Array.isArray(data.scenes) &&
      data.scenes.length > 0 &&
      Array.isArray(data.sheets) &&
      data.sheets.length < 10000,
    "请选择地图编辑器导出的工程文件",
  );
  const sheets: Sheet[] = [sample];
  for (const s of data.sheets) {
    if (s.removed === true) {
      sheets.push(strict ? s : removedSheet);
      continue;
    }
    check(
      [16, 24, 32, 48, 64].includes(s.size) &&
        text(s.name, 300) &&
        (!s.category || text(s.category, 30)),
    );
    const image = await importPng(fileFrom(s.url), s.size, strict);
    if (strict) check(image.columns === s.columns && image.rows === s.rows, "图集尺寸不符");
    sheets.push(strict ? s : { ...image, category: s.category || undefined, name: s.name });
  }
  check(
    data.scenes.every(
      (r: { scene: Scene }) =>
        r?.scene && [...surfaces, "blocked", "pawns"].every((k) => Object.hasOwn(r.scene, k)),
    ),
    "工程缺少图层",
  );
  const project = restoreProject(data);
  const ids = new Set(project.rooms.map((r) => r.id));

  const images = new Map<string, { id: string; blob: File; width: number; height: number }>();
  for (const r of project.rooms) {
    check(
      text(r.id) &&
        typeof r.locked === "object" &&
        Object.values(r.locked).every((v) => typeof v === "boolean"),
    );
    const m = r.history.scene;
    validate(m, sheets, ids);

    const bg = m.background;
    if (!bg) continue;
    check(typeof bg.id === "string" && /^[a-f0-9-]{36}$/.test(bg.id));
    if (!images.has(bg.id)) {
      const blob = fileFrom(data.images[bg.id]);
      const img = await decodeImage(blob);
      images.set(bg.id, {
        id: crypto.randomUUID(),
        blob,
        width: img.naturalWidth,
        height: img.naturalHeight,
      });
    }
    const entry = images.get(bg.id)!;
    check(entry.width === bg.width && entry.height === bg.height, "底图尺寸不符");
    m.background = { ...bg, id: entry.id };
  }
  check(!brokenLanding(project), "传送点落在目标场景外");
  // Imported scenes refer to their fresh local IDs, including when publishing directly to a table.
  return {
    project,
    sheets,
    images: new Map([...images.values()].map((entry) => [entry.id, entry])),
  };
}
export const removedSheet: Sheet = {
  removed: true,
  name: "已移除",
  url: "",
  size: 16,
  columns: 0,
  rows: 0,
};
export async function installMap(data: Awaited<ReturnType<typeof parseMap>>) {
  const stored: string[] = [];
  try {
    for (const { id, blob } of data.images.values()) {
      await storeBackground(id, blob);
      stored.push(id);
    }
    if (!saveDraft(data.project, data.sheets)) throw Error("本机存储空间不足，原工程已保留");
  } catch (error) {
    await Promise.allSettled(stored.map(removeBackground));
    throw error;
  }
}
