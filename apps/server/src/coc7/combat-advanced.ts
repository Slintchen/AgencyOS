import { ApiError } from "../sdk/index.js";
import type { CombatActor, CombatCommand, CombatPending, CombatWeapon } from "./combat-rules.js";

export function combatError(message: string, code = "COC_COMBAT_RULE", status = 409): never {
  throw new ApiError(status, code, message);
}

export function parseBuild(text: unknown) {
  const raw = String(text ?? "")
    .normalize("NFKC")
    .trim();
  const value = Number(raw);
  if (/^[+-]?\d+$/.test(raw) && value >= -99 && value <= 999) return value;
}

export function buildPenalty(actor: CombatActor, opponent: CombatActor) {
  if (actor.build === undefined || opponent.build === undefined)
    combatError("有一方体格未知，请由守密人手动裁定战技。", "COC_MANEUVER_BUILD");
  const delta = opponent.build - actor.build;
  if (delta >= 3)
    combatError("对方体格高出至少 3，常规战技不可用，请由守密人手动裁定。", "COC_MANEUVER_BUILD");
  return Math.max(0, delta);
}

export const intentions = {
  knockdown: "击倒",
  restrain: "擒抱",
  disarm: "缴械",
  advantage: "制造破绽",
  custom: "自定战技",
};

const tactics = {
  aim: "瞄准",
  quick_reload: "急装",
  cover: "掩体",
  prone: "倒地",
  build: "体格",
  melee: "射入混战",
};
export function tacticalNote(items: CombatCommand["tactics"]) {
  if (!items?.length) return "";
  return `战术提醒：${[...new Set(items)].map((k) => tactics[k]).join("、")}；修正与冲突由守密人裁定。`;
}

export const fireModes = { rapid: "快速连射", burst: "短点射", full_auto: "全自动" };
export type AttackDeclaration = Omit<CombatCommand, "operationId" | "combatId" | "version">;
export function firePlan(w: CombatWeapon, b: AttackDeclaration) {
  if (!b.fireMode) {
    if (w.volleyOnly) combatError("该武器不能按单发结算，请选择连射方式或由守密人手动裁定。");
    if (b.shots !== undefined || b.groupSize !== undefined || b.progressive !== undefined)
      combatError("请先选择连射方式。");
    return;
  }
  if (b.action !== "attack" || !w.firearm) combatError("只有火器攻击可以登记连射。");
  if (!b.shots || b.shots > w.rounds) combatError("请填写计划发数，不可超过当前弹药余量。");
  const defaults = { rapid: 1, burst: 3, full_auto: Math.max(3, Math.floor(w.skill / 10)) };
  const groupSize = b.groupSize ?? defaults[b.fireMode];
  if (Math.ceil(b.shots / groupSize) > 20) combatError("单次连射不能超过 20 组。");
  return {
    fireMode: b.fireMode,
    progressive: !!b.progressive,
    shots: b.shots,
    groupSize,
    groupIndex: 0,
    fired: 0,
  };
}

/** A shortened group ends this action: it cannot be used to split a plan into extra rolls. */
export function volleyResult(p: CombatPending, w: CombatWeapon, b: CombatCommand) {
  if (
    !p.fireMode ||
    p.phase !== "luck" ||
    !p.attackRoll ||
    !p.shots ||
    !p.groupSize ||
    p.fired === undefined ||
    p.groupIndex === undefined ||
    p.groupIndex >= 20
  )
    combatError("当前没有等待守密人确认的连射组。");
  const planned = Math.min(p.groupSize, p.shots - p.fired);
  const { fired, hits, impales = 0 } = b;
  if (
    fired === undefined ||
    hits === undefined ||
    fired > planned ||
    fired > w.rounds ||
    hits > fired ||
    impales > hits
  )
    combatError("请确认本组数量：穿刺 ≤ 命中 ≤ 实射 ≤ 本组计划，且不能超出余弹。");
  const jam = !!(p.attackRoll.malfunction || b.jam);
  const total = p.fired + fired;
  return {
    fired,
    hits,
    impales,
    jam,
    total,
    index: p.groupIndex + 1,
    stop: jam || b.stop || fired < planned || total >= p.shots || p.groupIndex >= 19,
  };
}

/** Never treat an unset/invalid segment as the first expression. */
export function damageExpression(w: CombatWeapon, segment?: number) {
  if (w.segments) {
    if (segment === undefined || !w.segments[segment]) combatError("请选择有效的伤害分段。");
    return w.segments[segment];
  }
  if (segment !== undefined) combatError("该武器不使用分段伤害。");
  return w.damage;
}

export function manualResponse(p: CombatPending) {
  return !!(
    p.intent ||
    p.defense === "maneuver" ||
    p.fireMode ||
    p.segment !== undefined ||
    p.tactics?.length
  );
}
