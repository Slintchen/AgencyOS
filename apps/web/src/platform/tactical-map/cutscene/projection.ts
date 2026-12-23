import { actionTitles, stepTitles } from "../events/tree";
import { validId } from "../events/validation/tree";

type Line = { id: string; text: string };
export type Cue = {
  id: string;
  paused: boolean;
  line?: Line;
  host?: { title: string; step: string; skipping: boolean; action: boolean };
};
export type Manual = { id: string; title: string; triggerId: string };
export type Playback = {
  revision: number;
  cues: Cue[];
  host?: { manual: Manual[]; total: number; completed: number };
};
export type Command =
  | { id: string; triggerId: string }
  | { id: string; action: "pause" | "resume" | "advance" | "skip" };

function check(ok: unknown): asserts ok {
  if (!ok) throw Error("演出状态不匹配，请重新同步。");
}

function record(value: unknown): Record<string, unknown> {
  check(value && typeof value === "object" && !Array.isArray(value));
  return value as Record<string, unknown>;
}

function list(value: unknown, limit: number) {
  check(Array.isArray(value) && value.length <= limit);
  return value.map(record);
}

function id(value: unknown) {
  check(typeof value === "string" && validId(value));
  return value;
}

function text(value: unknown, max: number) {
  check(typeof value === "string" && value.trim() && value.length <= max);
  return value;
}

function line(value: unknown): Line {
  const item = record(value);
  return { id: id(item.id), text: text(item.text, 4000) };
}

// A host receives the executed plan, not a player currentStep. Resolve only the
// server's cursor, including inside a chosen branch. Never evaluate conditions here.
function current(steps: unknown, target: string, depth = 0): Record<string, unknown> | undefined {
  check(depth <= 8);
  for (const step of list(steps, 64)) {
    if (step.id === target) return step;
    if (step.kind !== "condition") continue;
    const branches = list(step.branches, 16);
    if (step.else) branches.push(record(step.else));
    for (const branch of branches) {
      const found = current(branch.steps, target, depth + 1);
      if (found) return found;
    }
  }
}

function stepName(step: Record<string, unknown>): string {
  switch (step.kind) {
    case "presentation":
    case "wait":
    case "condition":
    case "variable":
      return stepTitles[step.kind];
    case "action":
      return "模块动作";
    case "tactical_action": {
      const op = record(step.action).op;
      check(typeof op === "string" && Object.hasOwn(actionTitles, op));
      return actionTitles[op as keyof typeof actionTitles];
    }
    default:
      return "等待同步";
  }
}

// Keep only what can be displayed now. No history, notes, future dialogue, action
// payloads or variables enter React state, even for hosts. Reject stale role views.
export function playback(value: unknown, host: boolean): Playback {
  const { revision, definitions, runs } = record(value);
  check(typeof revision === "number" && Number.isSafeInteger(revision) && revision >= 0);
  const active = list(runs, 128);
  for (const run of active)
    check(run.status === "running" || run.status === "paused" || run.status === "completed");
  const cues: Cue[] = [];
  if (!host) {
    check(definitions === undefined);
    for (const run of active) {
      if (run.status === "completed" || !run.currentStep || run.skipPresentation || run.waitUntil)
        continue;
      cues.push({ id: id(run.id), paused: run.status === "paused", line: line(run.currentStep) });
    }
    return { revision, cues };
  }

  const events = list(definitions, 128);
  const started = new Map(active.map((run) => [id(run.eventId), run]));
  const taken = new Set(events.filter((e) => started.has(id(e.id))).map((e) => e.branchGroup));
  const manual: Manual[] = [];
  for (const event of events) {
    const eventId = id(event.id);
    const title = text(event.title, 120);
    const run = started.get(eventId);
    if (!run) {
      if (event.branchGroup && taken.has(event.branchGroup)) continue;
      // Every trigger starts the same one-shot event; offer one button per event.
      const trigger = list(event.triggers, 32).find((t) => t.type === "manual");
      if (trigger) manual.push({ id: eventId, title, triggerId: id(trigger.id) });
      continue;
    }
    if (run.status === "completed") continue;
    const { cursor, plan } = run;
    check(typeof cursor === "number" && Number.isInteger(cursor) && Array.isArray(plan));
    const step = current(event.steps, id(plan[cursor]));
    check(step);
    const skipping = !!run.skipPresentation;
    const ready = !skipping && !run.waitUntil && step.kind === "presentation";
    cues.push({
      id: eventId,
      paused: run.status === "paused",
      line: ready ? line(step) : undefined,
      host: {
        title,
        step: run.waitUntil ? "等待中" : stepName(step),
        action: !run.waitUntil && (step.kind === "action" || step.kind === "tactical_action"),
        skipping,
      },
    });
  }
  const completed = active.filter((r) => r.status === "completed").length;
  return { revision, cues, host: { manual, total: events.length, completed } };
}
