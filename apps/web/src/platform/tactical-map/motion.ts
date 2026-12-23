import { useSyncExternalStore } from "react";
import { direction, same, walkedPath, type Pawn, type Point, type Scene } from "./model";

const preference =
  typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : undefined;
const systemReduced = () => !!preference?.matches;
function watchPreference(change: () => void) {
  preference?.addEventListener("change", change);
  return () => preference?.removeEventListener("change", change);
}
export function useReducedMotion(local = false) {
  const system = useSyncExternalStore(watchPreference, systemReduced, systemReduced);
  return system || local;
}

export type Step = Point & { row: number; column: number };

/**
 * A pawn's walk. `start` is unset while a move made on this board waits for the map to show
 * it, which in a table room is when the server confirms; `queued` is when it was asked for.
 */
export type Walk = { path: Point[]; start?: number; queued: number; speed?: number };
export type Hop = { id: string; start: number };

/** A restored snapshot or a switch to reduced motion also cancels motion already in flight. */
export function updateMotion(
  walks: Map<string, Walk>,
  hops: Map<string, Hop>,
  before: Scene,
  after: Scene,
  now: number,
  { still, free }: { still: boolean; free: boolean },
) {
  if (still) {
    walks.clear();
    hops.clear();
    return;
  }
  if (before === after) return;
  arrive(walks, before, after, now, (pawn) => !free && !!pawn.sprite && !pawn.down);
  for (const pawn of after.pawns) {
    if (!pawn.jumpId) continue;
    const was = before.pawns.find((p) => p.id === pawn.id);
    if (was && was.jumpId !== pawn.jumpId) hops.set(pawn.id, { id: pawn.jumpId, start: now });
  }
}

/**
 * Starts walks for a map that replaced `before`. A pawn that changed cells and `walker` accepts
 * walks from `now`: along the path of a move made here, if one is waiting for exactly this
 * move, or else, when the table says the pawn walked from where it was shown (`from`), along
 * the likeliest path on the map before. Anything else is a jump: a door, a transfer, a placing.
 */
export function arrive(
  walks: Map<string, Walk>,
  before: Scene,
  after: Scene,
  now: number,
  walker: (pawn: Pawn) => boolean,
) {
  for (const pawn of after.pawns) {
    const was = before.pawns.find((p) => p.id === pawn.id);
    if (!was || same(was, pawn)) continue;
    const asked = walks.get(pawn.id);
    walks.delete(pawn.id);
    if (!walker(pawn)) continue;
    const path =
      asked &&
      asked.start === undefined &&
      now - asked.queued < 5000 &&
      same(asked.path[0], was) &&
      same(asked.path[asked.path.length - 1], pawn)
        ? asked.path
        : pawn.from && same(pawn.from, was)
          ? walkedPath(before, pawn.id, pawn)
          : null;
    if (path && path.length > 1)
      walks.set(pawn.id, { path, start: now, queued: now, speed: pawn.moveSpeed });
  }
}

/** Where each started walk is at `now`, by pawn id. Finished walks are dropped. */
export function stepsAt(walks: Map<string, Walk>, now: number) {
  const steps = new Map<string, Step>();
  for (const [id, walk] of walks) {
    if (walk.start === undefined) continue;
    const step = walkAt(walk.path, now - walk.start, walk.speed);
    if (step) steps.set(id, step);
    else walks.delete(id);
  }
  return steps;
}

// One step per grid edge; this is visual interpolation, never game state.
export function walkAt(path: Point[], elapsed: number, speed = 1): Step | undefined {
  const edges = path.length - 1;
  const rate = speed > 0 ? speed : 1;
  const phase = Math.max(0, elapsed) / (Math.min(180, 1800 / edges) / rate);
  const index = Math.floor(phase);
  if (index >= edges) return;
  const a = path[index],
    b = path[index + 1];
  const t = phase - index;
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    row: direction(a, b),
    column: t < 0.18 || t > 0.82 ? 1 : index % 2 === 0 ? 0 : 2,
  };
}

/** Vertical hop offset (in cell heights, positive = upward) for RPG shock/emote jumps. */
export function hopAt(elapsed: number): number | undefined {
  if (elapsed < 0 || elapsed >= 440) return undefined;
  if (elapsed < 280) return Math.sin((elapsed / 280) * Math.PI) * 0.42;
  return Math.sin(((elapsed - 280) / 160) * Math.PI) * 0.16;
}

export function hopsAt(hops: Map<string, Hop>, now: number) {
  const offsets = new Map<string, number>();
  for (const [id, hop] of hops) {
    const offset = hopAt(now - hop.start);
    if (offset !== undefined) offsets.set(id, offset);
    else hops.delete(id);
  }
  return offsets;
}

// Snap to physical pixels, not CSS pixels. Oversized frames surround the same 64px core.
export function spriteBox(foot: Point, cell: number, ratio: number, frame = 64, pivot = 56) {
  const scale = Math.max(1, Math.round((cell * ratio) / 48));
  return {
    left: (Math.round(foot.x * ratio) - (frame / 2) * scale) / ratio,
    top: (Math.round(foot.y * ratio) - ((frame - 64) / 2 + pivot) * scale) / ratio,
    size: (frame * scale) / ratio,
  };
}
