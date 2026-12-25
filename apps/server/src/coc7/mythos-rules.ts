import { project, shapeOf, type DiceBatch } from "../sdk/index.js";
import type { Card, Scenario } from "./api.js";
import { invalid, missing, stale } from "./mythos-operations.js";
import {
  mythosEntry,
  mythosResponses,
  type CastCommand,
  type MythosEntry,
  type MythosProgress,
  type MythosResult,
  type MythosSheet,
  type StudyCommand,
} from "./mythos-schema.js";
import { percentile, type CocRollContext } from "./rolls.js";
import { derived, fullSkills } from "./rules.js";
import { applyLoss, lossValue, newDay, summary } from "./sanity-rules.js";

const entryFields = shapeOf(mythosEntry);
const sheetFields = shapeOf(mythosResponses["GET /coc7/characters/{id}/mythos"].shape.data);

export function cleanMythosEntry(entry: MythosEntry): MythosEntry {
  return project(entry, entryFields) as MythosEntry;
}

// The wire schema also projects nested fields (entries, progress and last) from storage.
export function mythosSheet(card: Card, scenarioId?: string): MythosSheet {
  const mythos =
    fullSkills(card.profile, card.stats, card.growth).find((skill) => skill.id === "left-26")
      ?.value ?? 0;
  const sheet: MythosSheet = {
    characterId: card._id,
    name: card.profile.name,
    version: card.version,
    hp: card.resources.hp,
    mp: card.resources.mp,
    san: card.resources.san,
    pow: card.stats.POW,
    mythos,
    sanMax: derived(card.stats, card.profile.age, mythos).sanMax,
    entries: card.mythos ?? [],
    progress: scenarioId ? (card._mythos?.[scenarioId] ?? []) : [],
  };
  return project(sheet, sheetFields) as MythosSheet;
}

/** Investigators and temporary NPC casts must pay the entire declared price. */
export function payMythosCosts(
  hp: number,
  mp: number,
  b: Pick<CastCommand, "mpSpend" | "hpCost" | "confirmOverflow" | "confirmZero">,
) {
  const mpPaid = Math.min(mp, b.mpSpend);
  const overflow = b.mpSpend - mpPaid;
  const hpPaid = b.hpCost + overflow;
  if (hpPaid > hp) invalid("HP 不足以支付本次代价。请重新核定费用。");
  if (overflow && !b.confirmOverflow) invalid(`MP 不足，请明确确认透支 ${overflow} 点 HP。`);
  if (hpPaid && hpPaid === hp && !b.confirmZero) invalid("本次支付会使 HP 归零，请单独确认。");
  return { hp: hp - hpPaid, mp: mp - mpPaid, hpPaid, mpPaid };
}

function cast(
  sheet: MythosSheet,
  progress: MythosProgress,
  b: CastCommand,
  batch: DiceBatch,
  dice: CocRollContext,
) {
  const { last, mastered } = progress;
  if (b.push && (mastered || last?.action !== "cast" || last.passed !== false))
    stale("只有尚未掌握且上次初次施法失败的法术可以孤注一次。");
  const paid = payMythosCosts(sheet.hp, sheet.mp, b);
  if (b.powCost && b.powCost >= sheet.pow) invalid("永久献祭后必须至少保留 1 点 POW。");
  if (b.powCost && !b.confirmPow) invalid("请单独确认永久消耗 POW。");

  // Check against POW before the sacrifice. A forced effect is not a successful check.
  const check =
    !mastered && (!b.decision || b.decision === "roll")
      ? percentile(batch, dice, sheet.pow, "hard", 0, "施法 · 困难 POW").result
      : undefined;
  const passed = check?.success ?? b.decision !== "failure";
  const severe = !!b.push && !passed;
  progress.attempts++;
  progress.mastered = mastered || passed;
  delete progress.requested;
  sheet.hp = paid.hp;
  sheet.mp = paid.mp;
  sheet.pow -= b.powCost;
  return {
    mpPaid: paid.mpPaid,
    hpPaid: paid.hpPaid,
    powPaid: b.powCost,
    ...(check && { roll: check.value }),
    passed,
    effective: passed || severe,
    severe,
  };
}

/** Prepare one CAS. The API owns the receipt, version increment and dice outbox. */
export function settleMythos(
  card: Card,
  scenario: Scenario,
  b: CastCommand | StudyCommand,
  batch: DiceBatch,
  actorId: string,
): { set: Record<string, unknown>; result: MythosResult; card: MythosSheet } {
  const tableId = scenario._id;
  const day = scenario._gameDay ?? 1;
  const state = card._sanity?.[tableId] ?? newDay(undefined, day, card.resources.san);
  if (
    scenario._dayTransition ||
    state.gameDay !== day ||
    b.version !== card.version ||
    b.characterId !== card._id
  )
    stale("调查员或游戏日已变化，请刷新后重新核对。");

  // Work only on a detached projection, never on the caller's card or another table's journal.
  const sheet = mythosSheet(card, tableId);
  const entry = sheet.entries.find((e) => e.id === b.entryId) ?? missing();
  const progress = sheet.progress.find((p) => p.entryId === entry.id);
  if (!progress?.verified) stale("请先由本桌守密人核验该条目。");
  const dice: CocRollContext = { tableId, actorId, visibility: "private" };
  const set: Record<string, unknown> = {};
  const result: MythosResult = {
    operationId: b.operationId,
    entryId: b.entryId,
    action: "stage" in b ? b.stage : b.push ? "push" : "cast",
    mpPaid: 0,
    hpPaid: 0,
    powPaid: 0,
    sanLoss: 0,
    capLoss: 0,
    gain: 0,
  };
  if ("stage" in b) {
    if (entry.kind !== "tome") invalid("仅可研读典籍。");
    if (sheet.mythos + b.gain > 99) invalid("本次研读会使克苏鲁神话超过 99。");
    if (b.stage === "initial_read") progress.initialReads++;
    else progress.fullStudies++;
    result.gain = b.gain;
    sheet.mythos += b.gain;
    sheet.sanMax = derived(card.stats, card.profile.age, sheet.mythos).sanMax;
    if (b.gain) set["growth.left-26"] = (card.growth?.["left-26"] ?? 0) + b.gain;
  } else {
    if (entry.kind !== "spell") invalid("仅可施放法术。");
    Object.assign(result, cast(sheet, progress, b, batch, dice));
    if (b.powCost) {
      set._creationPow = card._creationPow ?? card.stats.POW;
      set["stats.POW"] = sheet.pow;
      const { mpMax } = derived({ ...card.stats, POW: sheet.pow }, card.profile.age);
      sheet.mp = Math.min(sheet.mp, mpMax);
    }
    set["resources.hp"] = sheet.hp;
    set["resources.mp"] = sheet.mp;
  }

  // Apply the fee first. SAN removed solely by the new maximum never counts as daily loss.
  const rawLoss = lossValue(
    b.sanCost,
    false,
    (count, sides) =>
      batch.roll({ ...dice, expression: `${count}d${sides}`, purpose: "神话 · 理智代价" }).total,
  );
  const change = applyLoss(state, sheet.san, rawLoss, {});
  sheet.san = Math.min(change.san, sheet.sanMax);
  result.sanLoss = change.result.actualLoss;
  result.capLoss = change.san - sheet.san;
  result.dayLoss = change.state.dayLoss;
  result.threshold = summary(change.state).threshold;
  progress.last = result;
  sheet.version++;
  set["resources.san"] = sheet.san;
  set[`_sanity.${tableId}`] = change.state;
  set[`_mythos.${tableId}`] = sheet.progress;
  return { set, result, card: sheet };
}
