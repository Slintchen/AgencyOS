import type { MythosEntry, MythosProgress, MythosResult } from "./mythos";

export type Resources = { mp: number; hp: number; san: number; pow?: number };
export type Costs = { mpSpend: number; hpCost: number; powCost: number; sanCost: string };
export type Confirmations = {
  confirmOverflow?: boolean;
  confirmZero?: boolean;
  confirmPow?: boolean;
};

export function knownCosts(entry?: MythosEntry): Costs {
  return {
    mpSpend: entry?.mpSpend ?? 0,
    hpCost: entry?.hpCost ?? 0,
    powCost: entry?.powCost ?? 0,
    sanCost: entry?.sanCost ?? "0",
  };
}

const valid = (n: number, max: number) => Number.isInteger(n) && n >= 0 && n <= max;

// Estimate only: neither viewing nor changing a formula should roll the cost dice.
export function sanPreview(san: number, formula: string, max = san) {
  const value = formula.trim();
  const dice = /^([1-9]|10)d([2-9]|[1-9]\d|100)(?:\+(\d{1,2}))?$/i.exec(value);
  if (!dice && !/^\d{1,3}$/.test(value)) return;
  const extra = Number(dice?.[3] ?? 0);
  const min = dice ? Number(dice[1]) + extra : Number(value);
  const high = dice ? Number(dice[1]) * Number(dice[2]) + extra : min;
  const after = (loss: number) => Math.min(max, Math.max(0, san - loss));
  const low = after(high),
    best = after(min);
  return `SAN ${san} → ${low === best ? low : `${low}–${best}`}（代价 ${value}）`;
}

export function castPreview(current: Resources, cost: Costs) {
  const { mpSpend, hpCost, powCost, sanCost } = cost;
  const san = sanPreview(current.san, sanCost);
  if (!valid(mpSpend, 999) || !valid(hpCost, 999) || !valid(powCost, 99) || !san) return;
  const overflow = Math.max(0, mpSpend - current.mp);
  const hpDue = overflow + hpCost;
  const hp = current.hp - hpDue;
  const pow = (current.pow ?? 0) - powCost;
  const mpMax = Math.floor(pow / 5);
  const mp = Math.max(0, current.mp - mpSpend);
  return {
    san,
    mp: powCost ? Math.min(mpMax, mp) : mp,
    overflow,
    hp,
    pow,
    mpMax,
    needsZero: hp === 0 && hpDue > 0,
    overHp: hp < 0,
    insufficientPow: powCost > 0 && pow < 1,
    needsPow: powCost > 0,
  };
}

export function confirmed(plan: ReturnType<typeof castPreview>, checks: Confirmations) {
  return (
    !!plan &&
    !plan.overHp &&
    !plan.insufficientPow &&
    (!plan.overflow || !!checks.confirmOverflow) &&
    (!plan.needsZero || !!checks.confirmZero) &&
    (!plan.needsPow || !!checks.confirmPow)
  );
}

export function studyPreview(
  current: { mythos: number; san: number },
  gain: number,
  formula: string,
) {
  if (!valid(gain, 99)) return;
  const mythos = current.mythos + gain;
  if (mythos > 99) return;
  const sanMax = 99 - mythos;
  const san = sanPreview(current.san, formula, sanMax);
  return san ? { mythos, sanMax, san } : undefined;
}

export function canPush(progress: MythosProgress) {
  return !progress.mastered && progress.last?.action === "cast" && progress.last.passed === false;
}

export function resultSummary(result: MythosResult) {
  const {
    action,
    roll,
    passed,
    effective,
    severe,
    mpPaid,
    hpPaid,
    powPaid,
    sanLoss,
    capLoss,
    gain,
  } = result;
  if (action === "initial_read" || action === "full_study") {
    return `${action === "initial_read" ? "初读" : "通读"}：神话 +${gain}，SAN 实损 ${sanLoss}，上限调整另减 ${capLoss}。`;
  }
  const test =
    passed === undefined
      ? "免检"
      : `${roll === undefined ? "未掷骰，裁定" : `骰面 ${roll}`} ${passed ? "成功" : "失败"}`;
  return `${action === "push" ? "施法孤注" : "施法"}：${test}，法术${effective ? "生效" : "未生效"}。${severe ? "严重后果待 KP 裁定。" : ""}已付 MP ${mpPaid}、HP ${hpPaid}、永久 POW ${powPaid}、SAN ${sanLoss}。`;
}
