import { bundledTileCounts } from "../bundledSheets";
import { walkSteps } from "../events/tree";
import { validateBook } from "../events/validation";
import type { Action, Book } from "../events/types";
import { sheetStride, surfaces, type Point } from "../model";
import { makeRoom } from "../scenes";
import { rawTile } from "../transform";
import { setupBook } from "./shape";
import type { SetupScene, TacticalSetup } from "./types";

function hasTile(scene: SetupScene, tile: number) {
  if (!tile) return true;
  const id = rawTile(tile);
  const sheet = Math.floor((id - 1) / sheetStride);
  if (sheet > 0 && sheet < 10_000) return !!scene.pictures?.[id];
  return (id - 1) % sheetStride < (bundledTileCounts.get(sheet) ?? 0) && id > 0;
}

function checkSetup(setup: TacticalSetup, book: Book) {
  const issues = new Set<string>();
  const error = (text: string) => issues.add(text);
  const byteSize = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).byteLength;
  if (byteSize(setup) > 12 * 1024 * 1024) error("地图模板超过 12 MiB，请减少场景或降低底图分辨率");
  if (byteSize({ events: setup.events, variables: setup.variables }) > 1.5 * 1024 * 1024)
    error("事件与变量合计超过 1.5 MiB，请精简文本或步骤");
  const scenes = new Map(setup.scenes.map((s) => [s.id, s]));
  if (scenes.size !== setup.scenes.length) error("场景编号重复");
  const ids = new Set<string>();
  function identify(id: string) {
    if (ids.has(id)) error(`棋子与玩家占位的编号须跨场景唯一：${id}`);
    ids.add(id);
  }
  const inside = (scene: SetupScene, p: Point) => p.x < scene.width && p.y < scene.height;
  const groups = new Map<string, Set<number>>();
  const key = (id: string, group: string) => `${id}/${group}`;
  function spawn(scene: SetupScene, p: Point & { group?: string }) {
    const i = p.y * scene.width + p.x;
    if (scene.blocked[i]) return;
    const name = key(scene.id, p.group ?? "入口");
    if (!groups.has(name)) groups.set(name, new Set());
    groups.get(name)!.add(i);
  }
  let pictures = 0;
  for (const s of setup.scenes) {
    const title = `「${s.name}」`;
    for (const png of Object.values(s.pictures ?? {})) pictures += png.length;
    for (const layer of surfaces) {
      const bad = s[layer].find((tile) => !hasTile(s, tile));
      if (bad) error(`${title}的 ${layer} 图块 ${bad} 不存在，请检查图集`);
    }
    if (s.underlay?.some((tile) => tile && !s.pictures?.[tile])) error(`${title}缺少底图切片`);
    for (const p of s.pawns ?? []) {
      identify(p.id);
      if (!inside(s, p)) error(`${title}棋子「${p.name}」越界`);
    }
    for (const p of s.lights ?? []) if (!inside(s, p)) error(`${title}光源越界`);
    for (const p of s.spawns ?? []) {
      if (!inside(s, p)) error(`${title}集结点「${p.group}」越界`);
      else spawn(s, p);
    }
    for (const p of s.portals ?? []) {
      const target = scenes.get(p.target);
      if (!target || !inside(s, p) || !inside(target, p.to))
        error(`${title}传送点「${p.name}」越界或缺少目标场景`);
    }
  }
  if (pictures > 10_000_000) error("地图图片合计超过 10 MB，请减少场景或降低底图分辨率");
  const occupied = new Set<string>();
  for (const p of setup.slots) {
    identify(p.id);
    const s = scenes.get(p.scene);
    const cell = `${p.scene}/${p.x}/${p.y}`;
    const at = `玩家占位「${p.name}」`;
    if (!s || !inside(s, p)) error(`${at}越界或缺少场景`);
    else if (s.blocked[p.y * s.width + p.x]) error(`${at}在阻挡格上`);
    else if (occupied.has(cell) || s.pawns?.some((q) => !q.hidden && q.x === p.x && q.y === p.y))
      error(`${at}所在格已被其他棋子占用`);
    occupied.add(cell);
  }

  // Share ID, reference, variable and branch validation with the editor. Real
  // card identities aren't needed: each player slot stands in for one pawn.
  const rooms = setup.scenes.map((s) => {
    const pawns = (s.pawns ?? []).map((p) => ({ ...p, player: false, locked: false }));
    for (const p of setup.slots)
      if (p.scene === s.id)
        pawns.push({ ...p, player: true, portrait: 0, hidden: false, locked: false });
    return makeRoom({ ...s, pawns }, s.id);
  });
  for (const issue of validateBook(book, { active: rooms[0].id, rooms })) {
    const title = book.events.find((e) => e.id === issue.eventId)?.title;
    error(`${title ? `事件「${title}」` : ""}${issue.path}：${issue.message}`);
  }

  // A branch may create more rally points. Count distinct possible destinations;
  // exact order, occupancy and module capabilities are decided on the server.
  const transfers: Extract<Action, { op: "transfer" }>[] = [];
  for (const event of setup.events) {
    for (const step of walkSteps(event.steps)) {
      if (step.kind !== "tactical_action") continue;
      const a = step.action;
      if (a.op === "transfer") transfers.push(a);
      if (a.op !== "cell") continue;
      const s = scenes.get(a.scene);
      if (!s) continue;
      if (a.kind === "spawn") spawn(s, a);
      if (a.kind === "prop" && a.tile && !hasTile(s, a.tile))
        error(`事件「${event.title}」的摆件图块 ${a.tile} 在「${s.name}」不存在`);
    }
  }
  for (const { scene, group, ids } of transfers) {
    const count = groups.get(key(scene, group))?.size ?? 0;
    if (count < ids.length)
      error(`集结点「${group}」落点不足：需 ${ids.length} 格，只有 ${count} 格`);
  }
  return [...issues];
}

export function setupIssues(setup: TacticalSetup): string[] {
  try {
    return checkSetup(setup, setupBook(setup));
  } catch (e) {
    return [e instanceof Error ? e.message : "地图模板格式错误"];
  }
}
