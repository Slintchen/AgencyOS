import {
  at,
  controllable,
  distance,
  inside,
  openPosition,
  point,
  wallMask,
  type Pawn,
  type Point,
  type Scene,
} from "../../model";
import { updateRoom } from "../../scenes";
import type { Audience, Script } from "../types";
import { available, room, type Simulation } from "./state";

export const isPlayer = (pawn: Pawn) => pawn.player && !pawn.hidden;

export function addStandIn(s: Simulation) {
  const { id, run } = room(s);
  if (run.pawns.some((p) => isPlayer(p) && !p.locked)) return;
  // Do not populate empty rooms when the host browses scenes: that would change
  // players_in_scene and all of its branches. Only the starting map can need a walker.
  if (
    !s.book.events.some(
      (e) =>
        (e.home === id && e.binding?.kind === "interact") ||
        e.triggers.some((t) => t.type === "enter_zone" && t.scene === id),
    )
  )
    return;
  const pos = openPosition(run, false);
  if (!pos) return;
  const ids = new Set(s.project.rooms.flatMap((r) => r.run!.pawns.map((p) => p.id)));
  let key = "rehearsal";
  for (let i = 1; ids.has(key); i++) key = `rehearsal-${i}`;
  const pawn: Pawn = {
    ...pos,
    id: key,
    name: "试跑棋子",
    player: true,
    portrait: 0,
    hidden: false,
    locked: false,
  };
  s.project = updateRoom(s.project, id, (r) => ({
    ...r,
    run: { ...run, pawns: [...run.pawns, pawn] },
  }));
}

// Player preview is a single local party, never a guess at a table user's identity.
// A witness needs line of sight when triggered, not when its dialogue reaches the UI.
export function visible(s: Simulation, audience: Audience, crossing?: Point & { id: string }) {
  if (audience.kind === "table") return true;
  if (audience.kind === "host" || audience.scene !== s.project.active) return false;
  const { run } = room(s);
  const party = run.pawns.filter(isPlayer);
  if (audience.kind === "scene") return party.length > 0;
  if (audience.kind === "faction") return party.some((p) => p.faction === audience.faction);
  const target = { x: Math.round(audience.x), y: Math.round(audience.y) };
  if (!inside(run, target) || !party.some((p) => !p.down)) return false;
  const mask = run.opaque ?? wallMask(run);
  function lit(p: Point, range: number, angle = 360, facing = 0) {
    if (!inside(run, p)) return false;
    const dx = target.x - p.x,
      dy = target.y - p.y,
      d = Math.hypot(dx, dy);
    if (d > range || [dy, -dx, dx, -dy][facing] < d * Math.cos((angle * Math.PI) / 360) - 1e-8)
      return false;
    // Trace the ray through crossed cell boundaries, including closed diagonal corners.
    let x = p.x,
      y = p.y;
    const sx = Math.sign(dx),
      sy = Math.sign(dy);
    const solid = (x: number, y: number) => mask[y * run.width + x];
    while (x !== target.x || y !== target.y) {
      const side =
        (2 * Math.abs(x - p.x) + 1) * Math.abs(dy) - (2 * Math.abs(y - p.y) + 1) * Math.abs(dx);
      if (!side && solid(x + sx, y) && solid(x, y + sy)) return false;
      if (side <= 0) x += sx;
      if (side >= 0) y += sy;
      if ((x !== target.x || y !== target.y) && solid(x, y)) return false;
    }
    return true;
  }
  return (
    party.some((p) => !p.down && lit(crossing?.id === p.id ? crossing : p, p.vision ?? 6)) ||
    run.lights?.some((l) => l.on && lit(l, l.range, l.angle, l.facing)) === true
  );
}

function targets(s: Simulation, run: Scene) {
  const result: { event: Script; at: Point; range: number }[] = [];
  for (const event of s.book.events) {
    const b = event.binding;
    if (b?.kind !== "interact" || event.home !== s.project.active || !available(s, event)) continue;
    const location = b.pawnId ? run.pawns.find((p) => p.id === b.pawnId && !p.hidden) : b.point;
    if (location) result.push({ event, at: location, range: b.range });
  }
  return result;
}

export function interactions(s: Simulation, id: string): Script[] {
  const { run } = room(s);
  const pawn = run.pawns.find(
    (p) => p.id === id && !p.hidden && controllable(p, s.player ? "player" : "host"),
  );
  if (s.locked || !pawn) return [];
  return targets(s, run)
    .filter((t) => distance(pawn, t.at) <= t.range)
    .sort((a, b) => distance(pawn, a.at) - distance(pawn, b.at))
    .map((t) => t.event);
}

export function nearby(s: Simulation, id: string) {
  return interactions(s, id).filter((e) => !s.player || visible(s, e.audience));
}

// One flood rather than one full path search per candidate destination on a 256² map.
function nearest(s: Simulation, id: string, accepts: (p: Point) => boolean) {
  const { run, free } = room(s);
  const pawn = run.pawns.find((p) => p.id === id && !p.locked);
  if (!pawn) return;
  const visited = new Uint8Array(run.width * run.height);
  if (!free) for (const p of run.pawns) if (!p.hidden) visited[at(run, p)] = 1;
  const queue = [at(run, pawn)];
  visited[queue[0]] = 1;
  for (let i = 0; i < queue.length; i++) {
    const p = point(run, queue[i]);
    if (accepts(p)) return p;
    for (const next of [queue[i] - 1, queue[i] + 1, queue[i] - run.width, queue[i] + run.width]) {
      if (next < 0 || next >= visited.length || visited[next] || (!free && run.blocked[next]))
        continue;
      if (distance(p, point(run, next)) !== 1) continue;
      visited[next] = 1;
      queue.push(next);
    }
  }
}

export function approach(s: Simulation, id: string): Point | undefined {
  if (s.player || s.locked) return;
  const choices = targets(s, room(s).run);
  if (choices.length)
    return nearest(s, id, (p) => choices.some((t) => distance(p, t.at) <= t.range));
}

export function across(s: Simulation, id: string) {
  const { run } = room(s);
  const actor = run.pawns.find((p) => p.id === id);
  if (!actor) throw Error("请选择要移动的棋子");
  const margin = run.width < 6 ? 0 : 2;
  const column = actor.x < run.width / 2 ? run.width - 1 - margin : margin;
  const to = nearest(s, id, (p) => p.x === column);
  if (!to) throw Error("找不到横穿路线，请检查阻挡图层");
  return to;
}
