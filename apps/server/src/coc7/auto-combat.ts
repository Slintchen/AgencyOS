import { canFightBack, currentActor, type CombatActor, type CombatState } from "./combat-rules.js";
import { manualResponse } from "./combat-advanced.js";

// CoC7 product automation, not book rules or a default for another rules module.
export const eligible = (actor: CombatActor) => actor.hp > 0 && actor.condition === "normal";
export const lowHealth = (actor: CombatActor) => actor.hp < actor.hpMax / 3;

export function endReason(s: CombatState) {
  if (s.status !== "active" || s.pending || s.mode === "narrative") return;
  const active = s.actors.filter(eligible);
  if (
    s.mode === "auto" &&
    s.actors.some((a) => a.kind === "investigator") &&
    !active.some((a) => a.kind === "investigator")
  )
    return "investigators";
  if (new Set(active.map((a) => a.side)).size < 2) return "sides";
}

/** Cycle opposing sides in deployment order, then choose within that side. Never rank
 * investigators against unrelated factions by raw HP. A KP-declared opening takes priority. */
export function enemyOf(s: CombatState, actor: CombatActor) {
  const opponents = s.actors.filter((a) => a.side !== actor.side && eligible(a));
  if (s.opening && !s.openingDone) return opponents.find((a) => a.key === s.opening!.target);
  if (!opponents.length) return;
  const sides = [...new Set(s.actors.map((a) => a.side))];
  const origin = sides.indexOf(actor.side);
  const hostile = [...sides.slice(origin + 1), ...sides.slice(0, origin)].filter((side) =>
    opponents.some((a) => a.side === side),
  );
  const side = hostile[(s.round - 1 + actor.used) % hostile.length];
  return opponents.filter((a) => a.side === side).sort((a, b) => a.hp - b.hp || a.tie - b.tie)[0];
}

export type CocAction =
  | { action: "settle" | "skip" | "finish" | "heal" | "pass" | "manual" }
  | { action: "reload"; slot: number }
  | { action: "attack"; slot: number; target: string };

export function decideCocTurn(s: CombatState): CocAction | null {
  if (endReason(s)) return { action: "finish" };
  const p = s.pending;
  if (p)
    return !manualResponse(p) &&
      p.phase === "luck" &&
      [p.attacker, p.target].every((k) => p.confirmed.includes(k))
      ? { action: "settle" }
      : null;
  const a = currentActor(s);
  if (!a) return null;
  if (!eligible(a)) return { action: "skip" };
  if (a.kind !== "npc") return null;
  const target = enemyOf(s, a);
  if (!target) return { action: "skip" };
  if (lowHealth(a) && a.aid > 0 && a.aidWound !== a.wound) return { action: "heal" };
  if (a.skipAttack) return { action: "skip" };
  let w = a.weapons.find((w) => w.slot === a.weapon);
  if (!w || w.manualOnly || w.volleyOnly || w.segments || w.projectile || w.capacities?.length)
    return { action: "manual" };
  if (w.firearm && (w.rounds < 1 || w.jammed)) {
    if (w.reserve > 0 && !w.jammed) return { action: "reload", slot: w.slot };
    w = a.weapons.find(canFightBack);
    if (!w) return { action: "pass" };
  }
  return { action: "attack", target: target.key, slot: w.slot };
}
