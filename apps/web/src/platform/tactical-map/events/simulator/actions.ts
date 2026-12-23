import { destination } from "../../editor";
import {
  at,
  direction,
  inside,
  onBoard,
  pawnPosition,
  route,
  same,
  walkedPath,
  wallMask,
  type Pawn,
  type Point,
  type Scene,
} from "../../model";
import { updateRoom } from "../../scenes";
import { cellTitles, effectTitles, emotionTitles, facingTitles, weatherTitles } from "../tree";
import type { Action } from "../types";
import { isPlayer } from "./navigation";
import { room, type Simulation } from "./state";
import { signal } from "./triggers";

const animationId = (s: Simulation) => `rehearsal-${++s.animation}`;
type Actor = { scene: string; pawn: Pawn };
type RunPawn = Pawn & { originalDown?: boolean; exhausted?: boolean };

// This flag travels with the pawn through transfers. An ordinary remaining = 0
// does not by itself prevent a pawn from using a portal.
export const isExhausted = (pawn: RunPawn) => pawn.exhausted === true;

export function refreshMovement(s: Simulation) {
  s.project = {
    ...s.project,
    rooms: s.project.rooms.map((r) => {
      const run = r.run!;
      if (!run.pawns.some(isExhausted)) return r;
      const pawns = run.pawns.map((pawn: RunPawn) => {
        if (!isExhausted(pawn)) return pawn;
        const next = { ...pawn };
        delete next.exhausted;
        // Authored pawns have no module stats: restore unlimited rehearsal movement.
        if (pawn.move === undefined) delete next.remaining;
        else next.remaining = pawn.move;
        return next;
      });
      return { ...r, run: { ...run, pawns } };
    }),
  };
}

function findActor(s: Simulation, id: string, home: string): Actor {
  const matches: Actor[] = [];
  for (const r of s.project.rooms) {
    const pawn = r.run!.pawns.find((p) => p.id === id);
    if (!pawn) continue;
    if (r.id === home) return { scene: home, pawn };
    matches.push({ scene: r.id, pawn });
  }
  if (matches.length !== 1) throw Error(`找不到唯一的棋子：${id}`);
  return matches[0];
}

function patch(s: Simulation, scene: string, changes: Partial<Scene>) {
  s.project = updateRoom(s.project, scene, (r) => ({ ...r, run: { ...r.run!, ...changes } }));
}

function replace(s: Simulation, actor: Actor, pawn?: Pawn) {
  const { run } = room(s, actor.scene);
  patch(s, actor.scene, {
    pawns: pawn
      ? run.pawns.map((p) => (p === actor.pawn ? pawn : p))
      : run.pawns.filter((p) => p !== actor.pawn),
  });
}

const cell = (p: Point) => ({ x: Math.round(p.x), y: Math.round(p.y) });

function move(s: Simulation, a: Extract<Action, { op: "move" }>, scripted: boolean, skip: boolean) {
  const { run, free } = room(s, a.scene);
  const pawn = run.pawns.find((p) => p.id === a.id);
  if (!pawn || !onBoard(run, a, true)) throw Error("棋子或目标不在当前场景");
  if (!scripted && s.player && isExhausted(pawn)) throw Error("本回合移动额度已耗尽");
  const to = free ? { x: a.x, y: a.y } : cell(a);
  // Scripted actions have host privileges, even on a locked pawn. Player movement
  // must still use the board's normal lock, fog and path checks.
  const path = scripted
    ? free
      ? [pawnPosition(pawn, true), to]
      : walkedPath(run, pawn.id, to)
    : route(run, pawn.id, to, s.player ? "player" : "host", free);
  if (!path) throw Error("棋子不可移动或目标无法到达");
  if (path.length < 2 || same(path[0], to)) return { message: `${pawn.name} 已在目标格` };
  const pos = cell(to);
  const speed = a.speed ?? 1;
  if (!(speed >= 0.25 && speed <= 4)) throw Error("移动速度需为 0.25 至 4 倍");
  replace(
    s,
    { pawn, scene: a.scene },
    {
      ...pawn,
      ...pos,
      facing: direction(path[path.length - 2], to),
      offset: free ? { x: to.x - pos.x, y: to.y - pos.y } : undefined,
      from: free || skip ? undefined : path[0],
      moveSpeed: !free && !skip && speed !== 1 ? speed : undefined,
    },
  );
  signal(s, { type: "walk", id: pawn.id, scene: a.scene, path, free });
  const edges = free ? Math.ceil(Math.hypot(to.x - path[0].x, to.y - path[0].y)) : path.length - 1;
  // Keep the next scripted step behind motion.walkAt, including EVT-01's sync buffer.
  const delay = scripted && !skip ? Math.round(Math.min(180 * edges, 1800) / speed) + 250 : 0;
  return { message: `${pawn.name} 移动到 (${to.x}, ${to.y}) · ${speed} 倍速`, delay };
}

// Reserve all destinations before changing any scene. Stable spawn order makes
// rehearsal repeatable without emulating the table's random slot selection.
function relocate(
  s: Simulation,
  actors: Actor[],
  target: string,
  points: Point[],
  follow: boolean,
) {
  const { run, free } = room(s, target);
  // Pawn IDs are unique only within a room. A silent rename here would make
  // later steps target the resident instead of the pawn they just transferred.
  const moving = new Map(actors.map(({ scene, pawn }) => [pawn.id, scene]));
  if (moving.size !== actors.length || !moving.size) throw Error("请选择不重复的传送棋子");
  const occupants = run.pawns.filter((p) => moving.get(p.id) !== target);
  const conflict = occupants.find((p) => moving.has(p.id));
  if (conflict)
    throw Error(
      `目标场景「${run.name}」已有同 ID 棋子「${conflict.name}」（${conflict.id}），请解决编号冲突。全部棋子保持原位`,
    );
  const occupied = new Set(occupants.filter((p) => !p.hidden).map((p) => at(run, p)));
  const slots = new Map<number, Point>();
  for (const pos of points) {
    const i = at(run, pos);
    if (inside(run, pos) && (free || (!run.blocked[i] && !occupied.has(i)))) slots.set(i, pos);
  }
  if (slots.size < actors.length) throw Error("可用落点不足，传送棋子全部保持原位");
  const positions = [...slots.values()];
  const moved: Point[] = [];
  const entered = new Set<string>();
  const arrivals = actors.map(({ scene, pawn }, i) => {
    const { x, y } = positions[i];
    if (scene !== target || !same(pawnPosition(pawn, free), positions[i])) moved.push({ x, y });
    if (scene !== target && isPlayer(pawn)) entered.add(pawn.id);
    return { ...pawn, x, y, offset: undefined, from: undefined, moveSpeed: undefined };
  });
  const destinationPawns = [...occupants, ...arrivals];
  s.project = {
    ...s.project,
    active: follow || entered.size ? target : s.project.active,
    rooms: s.project.rooms.map((r) => {
      const scene = r.run!;
      if (r.id === target) return { ...r, run: { ...scene, pawns: destinationPawns } };
      const pawns = scene.pawns.filter((p) => moving.get(p.id) !== r.id);
      return pawns.length === scene.pawns.length ? r : { ...r, run: { ...scene, pawns } };
    }),
  };
  if (moved.length) {
    const present = new Set(destinationPawns.filter(isPlayer).map((p) => p.id));
    signal(s, { type: "teleport", scene: target, points: moved, entered, present });
  }
  return { message: `${actors.map(({ pawn }) => pawn.name).join("、")} 传送到 ${run.name}` };
}

function editCell(s: Simulation, a: Extract<Action, { op: "cell" }>, skip: boolean) {
  const { run } = room(s, a.scene);
  if (!inside(run, a)) throw Error("格子超出场景范围");
  const i = at(run, a),
    { x, y } = a;
  switch (a.kind) {
    case "wall":
    case "passage": {
      const opaque = run.opaque?.slice() ?? wallMask(run);
      opaque[i] = Number(a.kind === "wall");
      patch(s, a.scene, { opaque });
      break;
    }
    case "prop": {
      const props = run.props.slice();
      props[i] = a.tile ?? 0;
      patch(s, a.scene, { props });
      break;
    }
    case "light":
    case "removeLight": {
      const lights = (run.lights ?? []).filter((p) => !same(p, a));
      if (a.kind === "light") {
        if (lights.length >= 64) throw Error("光源数量超过场景上限");
        lights.push({ x, y, range: a.range ?? 5, angle: 360, facing: 0, on: true });
      }
      patch(s, a.scene, { lights });
      break;
    }
    case "spawn":
    case "removeSpawn": {
      const spawns = (run.spawns ?? []).filter((p) => !same(p, a));
      if (a.kind === "spawn") {
        if (spawns.length >= 128) throw Error("集结点数量超过场景上限");
        spawns.push({ x, y, group: a.group ?? "入口" });
      }
      patch(s, a.scene, { spawns });
      break;
    }
    default: {
      const secrets = (run.secrets ?? []).filter((n) => n !== i);
      if (a.kind !== "reveal") secrets.push(i);
      const fx = !skip && a.kind === "reveal" && run.effect && run.effect !== "none";
      patch(s, a.scene, { secrets, ...(fx ? { effectId: animationId(s) } : {}) });
    }
  }
  const note = a.kind === "private" ? "（本机无真实账号，按隐藏处理）" : "";
  return { message: `${cellTitles[a.kind]}${note} · (${x}, ${y})` };
}

export function applyAction(
  s: Simulation,
  a: Action,
  home?: string,
  skip = false,
): { message: string; delay?: number } {
  if (a.op === "move") return move(s, a, home !== undefined, skip);
  if (a.op === "cell") return editCell(s, a, skip);
  if (a.op === "weather") {
    const { run } = room(s, a.scene);
    const fx = a.effect !== "none";
    patch(s, a.scene, {
      weather: a.weather,
      effect: a.effect,
      effectDurationMs: fx ? a.durationMs : undefined,
      effectId: fx && !skip ? animationId(s) : undefined,
    });
    return {
      message: `${run.name} · 天气 ${weatherTitles[a.weather]} · 特效 ${effectTitles[a.effect]}`,
    };
  }
  if (a.op === "transfer") {
    const actors = a.ids.map((id) => findActor(s, id, home ?? s.project.active));
    const spawns = room(s, a.scene).run.spawns?.filter((p) => p.group === a.group) ?? [];
    return relocate(s, actors, a.scene, spawns, false);
  }
  const actor = findActor(s, a.id, home ?? s.project.active);
  const { pawn, scene } = actor;
  if ((a.op === "portal" || a.op === "face") && !home && s.player && isExhausted(pawn))
    throw Error("本回合移动额度已耗尽");
  if (a.op === "portal") {
    if (!home && (scene !== s.project.active || pawn.locked || (s.player && !isPlayer(pawn))))
      throw Error("请选择可移动的棋子");
    const portal = room(s, scene).run.portals?.find((p) => same(p, pawn));
    if (!portal) throw Error("棋子未站在入口上");
    const to = destination(room(s, portal.target).run, portal.to);
    return relocate(s, [actor], portal.target, [to], !home);
  }
  if (a.op === "face") {
    replace(s, actor, { ...pawn, facing: a.facing });
    return { message: `${pawn.name} ${facingTitles[a.facing]}` };
  }
  if (a.op === "emotion") {
    replace(s, actor, {
      ...pawn,
      icon: a.icon,
      ...(a.jump && !skip ? { jumpId: animationId(s) } : {}),
    });
    return { message: `${pawn.name} · ${emotionTitles[a.icon]}${a.jump ? " · 跳跃" : ""}` };
  }
  if (a.remove) {
    if (a.exhaust) throw Error("移出棋子与耗尽移动额度不能在同一步执行");
    replace(s, actor);
    return { message: `移除 ${pawn.name}` };
  }
  const next: RunPawn = { ...pawn };
  if (a.hidden !== undefined) next.hidden = a.hidden;
  if (a.locked !== undefined) next.locked = a.locked;
  if (a.controller !== undefined) next.controller = a.controller ?? undefined;
  if (a.faction !== undefined) next.faction = a.faction;
  if (a.override !== undefined) {
    if (pawn.override === undefined) next.originalDown = pawn.down;
    next.override = a.override ?? undefined;
    next.down = a.override ?? next.originalDown;
  }
  if (a.exhaust) {
    next.exhausted = true;
    next.remaining = 0;
  }
  replace(s, actor, next);
  return { message: `更新 ${pawn.name} 的状态${a.exhaust ? " · 本回合移动额度归零" : ""}` };
}
