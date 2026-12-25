import type { Weapon } from "./CombatPanel";

export const intents = {
  knockdown: "击倒",
  restrain: "擒抱",
  disarm: "缴械",
  advantage: "制造破绽",
  custom: "自定义",
};
export const fireModes = { rapid: "快速连射", burst: "短点射", full_auto: "全自动" };
export const tactics = {
  aim: "已瞄准",
  quick_reload: "急装",
  cover: "目标有掩体",
  prone: "目标倒地",
  build: "体格修正",
  melee: "射入混战",
};
export type FireMode = keyof typeof fireModes;
export type Intent = keyof typeof intents;
export type Tactic = keyof typeof tactics;
export type CombatControls = {
  busy: boolean;
  command: (action: string, extra?: Record<string, unknown>) => Promise<void>;
};
export type Ammo = { slot: number; rounds: number | ""; reserve: number; capacity?: number };

export function initialAmmo(w: Weapon, advanced: boolean): Ammo {
  const ammo = { slot: w.slot, rounds: w.rounds, reserve: w.reserve };
  if (!advanced || !w.capacities || w.capacities.length < 2) return ammo;
  // Keep a saved magazine, but never infer one or fill a new magazine on deployment.
  return w.capacities.includes(w.capacity)
    ? { ...ammo, capacity: w.capacity }
    : { ...ammo, rounds: "" };
}

// A blank magazine is a manual-only backup, not an empty magazine (zero rounds).
// The active slot and every selected magazine require an explicit count in the form.
export function deploymentAmmo(ammo: Ammo[], advanced: boolean) {
  return ammo
    .filter((m) => m.rounds !== "")
    .map(({ slot, rounds, reserve, capacity }) => ({
      slot,
      rounds,
      reserve,
      ...(advanced && capacity !== undefined && { capacity }),
    }));
}

export function buildAdvice(attacker?: number, target?: number) {
  if (attacker === undefined || target === undefined)
    return { text: "体格未知或不可见，不能预判体格惩罚。", eligible: undefined };
  const delta = target - attacker;
  const advice =
    delta >= 3
      ? "常规战技通常不可行，请手裁。"
      : delta > 0
        ? `自动加 ${delta} 枚惩罚骰，勿重复扣减。`
        : "无体格惩罚。";
  return { text: `体格差 ${target} − (${attacker}) = ${delta} · ${advice}`, eligible: delta < 3 };
}

export function rangeSegment(range: string, segments?: string[]) {
  if (!segments?.length) return undefined;
  const index = range === "extreme" ? 2 : range === "long" ? 1 : 0;
  return segments[index] ? index : undefined;
}

export function suggestedGroup(mode: FireMode, skill: number) {
  return mode === "rapid" ? 1 : mode === "burst" ? 3 : Math.max(3, Math.floor(skill / 10));
}

export function groupPlan(shots: number, size: number, rounds: number) {
  if (
    !Number.isInteger(shots) ||
    shots < 1 ||
    shots > Math.min(100, rounds) ||
    !Number.isInteger(size) ||
    size < 1 ||
    size > 100 ||
    Math.ceil(shots / size) > 20
  )
    return [];
  return Array.from({ length: Math.ceil(shots / size) }, (_, i) =>
    Math.min(shots - i * size, size),
  );
}

export function validVolley(limit: number, fired: number, hits: number, impales: number) {
  return (
    limit > 0 &&
    [fired, hits, impales].every(Number.isInteger) &&
    0 <= impales &&
    impales <= hits &&
    hits <= fired &&
    fired <= limit
  );
}
