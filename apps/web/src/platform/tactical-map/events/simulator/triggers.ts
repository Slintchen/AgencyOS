import type { Point } from "../../model";
import {
  variableKey,
  type Compare,
  type Condition,
  type Operation,
  type Ref,
  type Script,
  type Trigger,
  type Value,
} from "../types";
import { validValue, variableType } from "../variables/model";
import { isPlayer, visible } from "./navigation";
import { available, record, room, type Simulation } from "./state";

// Reserve exclusivity and the audience when enqueuing, before another event can
// teleport a pawn, hide it or change its faction. Each causal chain is finite even
// when a pair of repeatable listeners writes back to one another across waits.
export function enqueue(
  s: Simulation,
  e: Script,
  reason: string,
  position?: Point & { id: string },
) {
  if (!available(s, e)) {
    if (s.chain.has(e.id) && e.once === false) record(s, `${e.title} · 已阻止本次连锁重复触发`);
    return false;
  }
  if (s.chain.size >= 128) throw Error("连锁事件超过 128 个，已停止");
  if (e.once !== false) s.fired.add(e.id);
  if (e.branchGroup) s.groups.add(e.branchGroup);
  s.chain.add(e.id);
  s.queue.push({ eventId: e.id, reason, visible: visible(s, e.audience, position) });
  return true;
}

type Walk = { type: "walk"; id: string; scene: string; path: Point[]; free: boolean };
type Source =
  | { type: "round"; round: number }
  | { type: "enter_scene"; scene: string }
  | { type: "teleport"; scene: string; points: Point[]; entered: Set<string>; present: Set<string> }
  | Walk;

function arrived(source: Source, ids?: string[]) {
  // Legacy opening triggers also run at rehearsal start, but a group needs an actual crossing.
  if (source.type === "enter_scene") return !ids;
  if (source.type !== "teleport" || !source.entered.size) return false;
  return (
    !ids || (ids.some((id) => source.entered.has(id)) && ids.every((id) => source.present.has(id)))
  );
}

function crossing(source: Walk, zone: Extract<Trigger, { type: "enter_zone" }>) {
  const { path, free } = source;
  const distance2 = (p: Point) => (p.x - zone.x) ** 2 + (p.y - zone.y) ** 2;
  const r2 = zone.radius ** 2;
  if (!free) {
    // Use the actual routed cells, not a straight line from the start to the end.
    for (let i = 1; i < path.length; i++) if (distance2(path[i]) <= r2) return i;
    return Infinity;
  }
  // Free movement is a continuous segment: solve its first contact with the circle.
  const [a, b] = path;
  const dx = b.x - a.x,
    dy = b.y - a.y,
    length = Math.hypot(dx, dy);
  if (!length) return Infinity;
  const x = zone.x - a.x,
    y = zone.y - a.y;
  const along = (x * dx + y * dy) / length;
  const perpendicular = Math.abs(x * dy - y * dx) / length;
  if (perpendicular > zone.radius + 1e-10) return Infinity;
  const span = Math.sqrt(Math.max(0, r2 - perpendicular ** 2));
  if (along + span <= 0 || along - span > length + 1e-10) return Infinity;
  return Math.min(1, Math.max(0, (along - span) / length));
}

// The board has already advanced to the destination. Evaluate witnesses at the
// crossed cell instead, including walks that continue out of sight of the event.
function positionAt({ id, path, free }: Walk, at: number) {
  if (!free) return { id, x: path[at].x, y: path[at].y };
  const [a, b] = path;
  return { id, x: Math.round(a.x + at * (b.x - a.x)), y: Math.round(a.y + at * (b.y - a.y)) };
}

export function signal(s: Simulation, source: Source) {
  const hits: { event: Script; at: number; reason: string }[] = [];
  for (const event of s.book.events) {
    let at = Infinity,
      reason = "";
    for (const trigger of event.triggers) {
      if (trigger.type === "manual") continue;
      if (trigger.type === "round") {
        if (source.type === "round" && source.round >= trigger.round) {
          at = 0;
          reason = `第 ${source.round} 回合`;
        }
      } else if (trigger.type === "teleport") {
        if (source.type === "teleport") {
          at = 0;
          reason = "传送";
        }
      } else if (source.type !== "round" && source.scene === trigger.scene) {
        if (trigger.type === "enter_scene") {
          if (arrived(source, trigger.ids)) {
            at = 0;
            reason = trigger.ids ? "指定玩家到齐" : "进入场景";
          }
        } else {
          const hit =
            source.type === "walk"
              ? crossing(source, trigger)
              : source.type === "teleport" &&
                  source.points.some(
                    (p) => Math.hypot(p.x - trigger.x, p.y - trigger.y) <= trigger.radius,
                  )
                ? 0
                : Infinity;
          if (hit < at) {
            at = hit;
            reason = `进入区域 (${trigger.x}, ${trigger.y})`;
          }
        }
      }
      if (!at) break;
    }
    if (reason) hits.push({ event, at, reason });
  }
  for (const hit of hits.sort((a, b) => a.at - b.at)) {
    const position =
      source.type === "walk" && source.scene === s.project.active
        ? positionAt(source, hit.at)
        : undefined;
    enqueue(s, hit.event, hit.reason, position);
  }
}

function normalized(s: Simulation, ref: Ref, value: Value) {
  const type = variableType(s.book, ref);
  if (!type) throw Error("未找到唯一的变量：" + ref.variable);
  if (!validValue(type, value)) throw Error(`${ref.variable} 类型不符或数值越界（${type}）`);
  return type === "float" && typeof value === "number" ? Math.fround(value) : value;
}

function compare(s: Simulation, c: Compare, left: Value) {
  const right = normalized(s, c, c.value);
  if (c.comparator === "eq") return left === right;
  if (c.comparator === "ne") return left !== right;
  if (typeof left === "boolean" || typeof left !== typeof right) return false;
  if (c.comparator === "lt") return left < right;
  if (c.comparator === "lte") return left <= right;
  if (c.comparator === "gt") return left > right;
  return left >= right;
}

export function matches(s: Simulation, c: Condition, depth = 0): boolean {
  if (depth > 8) throw Error("条件嵌套过深");
  switch (c.op) {
    case "players_in_scene":
      return room(s, c.scene).run.pawns.some(isPlayer);
    case "compare":
      return compare(s, c, s.values[variableKey(c)]);
    case "not":
      return !matches(s, c.condition, depth + 1);
    case "any":
      return c.conditions.some((child) => matches(s, child, depth + 1));
    case "all":
      return c.conditions.every((child) => matches(s, child, depth + 1));
  }
}

export function assign(s: Simulation, ref: Ref, value: Value) {
  const key = variableKey(ref),
    old = s.values[key],
    next = normalized(s, ref, value);
  if (old === next) return;
  s.values[key] = next;
  for (const e of s.book.events) {
    if (e.binding?.kind !== "watch") continue;
    const c = e.binding.condition;
    if (variableKey(c) === key && (old === undefined || !compare(s, c, old)) && compare(s, c, next))
      enqueue(s, e, old === undefined ? "初始值满足条件" : "变量满足条件");
  }
}

export function operate(s: Simulation, ref: Ref, op: Operation) {
  if (ref.variable === "round" || ref.variable === "current_time") throw Error("内置变量只读");
  const old = s.values[variableKey(ref)];
  if (op.type === "set") assign(s, ref, op.value);
  else if (op.type === "toggle" && typeof old === "boolean") assign(s, ref, !old);
  else if ((op.type === "add" || op.type === "subtract") && typeof old === "number") {
    if (variableType(s.book, ref) === "int" && !Number.isSafeInteger(op.amount))
      throw Error("增减量必须是安全整数");
    assign(s, ref, old + (op.type === "add" ? op.amount : -op.amount));
  } else throw Error("变量类型不支持此操作");
  const variable = s.book.variables.find((v) => v.id === ref.variable && v.scene === ref.scene);
  return `${variable?.name ?? ref.variable}：${old} → ${s.values[variableKey(ref)]}`;
}
