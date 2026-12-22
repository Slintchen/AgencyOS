import type { Point, Scene } from "../../model";
import type { Project, Room } from "../../scenes";
import type { Book, Ref, Script, Step, Trace, Value } from "../types";

export type Command =
  | { type: "move"; id: string; to: Point }
  | { type: "cross" | "portal"; id: string }
  | { type: "interact"; id: string; eventId?: string }
  | { type: "manual" | "preview"; eventId: string }
  | { type: "round"; round?: number }
  | { type: "scene"; scene: string }
  | { type: "free"; free: boolean }
  | { type: "roster"; scene: Scene }
  | { type: "set"; ref: Ref; value: Value }
  | { type: "advance" | "skip" | "tick" | "pause" | "resume" };

type Job = { eventId: string; visible: boolean; reason: string };
type Running = Job & {
  pending: Step[];
  step?: Step;
  paused: boolean;
  skip: boolean;
  waitUntil?: number;
  remainingMs?: number;
};
export type Simulation = {
  project: Project;
  book: Book;
  player: boolean;
  round: number;
  values: Record<string, Value>;
  active?: Running;
  locked: boolean;
  queue: Job[];
  trace: Trace[];
  log: (Partial<Trace> & { message: string })[];
  fired: Set<string>;
  groups: Set<string>;
  chain: Set<string>;
  steps: number;
  animation: number;
};

// Only the reducer's private working copy is mutable. Never clone undo stacks or the
// arrays of a large map for a clock tick; board actions replace affected run layers.
export function fork(s: Simulation): Simulation {
  return {
    ...s,
    active: s.active && { ...s.active, pending: s.active.pending.slice() },
    values: { ...s.values },
    queue: s.queue.slice(),
    log: s.log.slice(),
    trace: s.trace.slice(),
    fired: new Set(s.fired),
    groups: new Set(s.groups),
    chain: new Set(s.chain),
  };
}

export function room(s: Simulation, id = s.project.active): Room & { run: Scene } {
  const r = s.project.rooms.find((r) => r.id === id);
  if (!r?.run) throw Error("找不到试跑场景：" + id);
  return { ...r, run: r.run };
}

export function script(s: Simulation, id: string) {
  const event = s.book.events.find((e) => e.id === id);
  if (!event) throw Error("找不到事件：" + id);
  return event;
}

export function record(s: Simulation, message: string, entry: Partial<Trace> = {}) {
  s.log.push({ message, ...entry });
  if (s.log.length > 500) s.log.shift();
  const { eventId, stepId, status } = entry;
  if (!eventId || !status) return;
  const i = s.trace.findIndex((t) => t.eventId === eventId && t.stepId === stepId);
  if (i !== -1) s.trace.splice(i, 1);
  s.trace.push({ eventId, stepId, status });
  if (s.trace.length > 1024) s.trace.shift();
}

export function available(s: Simulation, e: Script) {
  return (
    !s.fired.has(e.id) && !s.chain.has(e.id) && !(e.branchGroup && s.groups.has(e.branchGroup))
  );
}
