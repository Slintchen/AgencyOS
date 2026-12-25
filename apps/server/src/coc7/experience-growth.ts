import { createHash, randomUUID } from "node:crypto";
import { ApiError, type DiceRollDoc, type ModuleStorage } from "../sdk/index.js";
import type { Card, Message, Scenario } from "./api.js";
import { eligibleId, experienceFilter, experienceState } from "./experience-model.js";
import { flushCardMessages } from "./operations.js";
import type { PlayAccess } from "./play.js";
import { growthResult } from "./progress.js";
import { dieByDie, type CocRollContext } from "./rolls.js";
import { derived, fullSkills } from "./rules.js";

export type GrowthSelection = { cycle: number; skills: { skillId: string; sourceIds: string[] }[] };
export type GrowthOutcome = {
  skillId: string;
  check: number;
  gain: number;
  before: number;
  after: number;
  sanDice: number[];
  san: number;
};
type GrowthCommand = {
  cardId: string;
  version: number;
  operationId: string;
  actorId: string;
  actorName: string;
  selection: GrowthSelection;
};
const skipped = () =>
  new ApiError(409, "COC_GROWTH_SKIPPED", "本周期没有可用的已确认来源，或该技能已结算。");
const stale = () => new ApiError(409, "COC_STALE", "档案或成长来源已变化，请重新核对。");

export function prepareGrowth(card: Card, scenarioId: string, skillIds: string[]): GrowthSelection {
  if (!skillIds.length || skillIds.length > 90 || new Set(skillIds).size !== skillIds.length)
    throw new ApiError(400, "COC_GROWTH_SKILL", "请选取不重复的待结算技能。");
  const state = experienceState(card, scenarioId);
  const sheet = fullSkills(card.profile, card.stats, card.growth);
  const skills = skillIds.map((skillId) => {
    const skill = sheet.find((s) => s.id === skillId);
    if (!skill || !eligibleId(skillId))
      throw new ApiError(400, "COC_GROWTH_SKILL", "请选择可成长的调查员技能。");
    const sources = state.sources.filter(
      (s) => s.skillId === skillId && s.specialty === skill.specialty,
    );
    const sourceIds = sources.filter((s) => s.status === "confirmed").map((s) => s.sourceId);
    if (!sourceIds.length || sources.some((s) => s.status === "consumed")) throw skipped();
    return { skillId, sourceIds };
  });
  return { cycle: state.cycle, skills };
}

/** Never silently fall back to new sources when retrying an old selection. */
async function validateSelection(
  storage: ModuleStorage,
  card: Card,
  scenarioId: string,
  selection: GrowthSelection,
) {
  const current = prepareGrowth(
    card,
    scenarioId,
    selection.skills.map((s) => s.skillId),
  );
  if (current.cycle !== selection.cycle) throw skipped();
  for (const [index, item] of selection.skills.entries()) {
    if (
      !item.sourceIds.length ||
      item.sourceIds.some((id) => !current.skills[index].sourceIds.includes(id))
    )
      throw skipped();
  }
  const ids = new Set(selection.skills.flatMap((s) => s.sourceIds));
  // A reservation already made on an original message precedes the card debit.
  // Check it as well as the card version; a completed debit also changes version.
  for (const [prefix, name] of [
    ["roll:", "coc7Messages"],
    ["whisper:", "coc7Whispers"],
  ]) {
    const messages = [...ids]
      .filter((id) => id.startsWith(prefix))
      .map((id) => id.slice(prefix.length));
    if (
      messages.length &&
      (await storage.collection<Message>(name).countDocuments({
        _id: { $in: messages },
        scenarioId,
        "roll.characterId": card._id,
        "roll.success": true,
        "roll.luck": { $exists: false },
        _luckPending: { $exists: false },
        retractedAt: { $exists: false },
      })) !== messages.length
    )
      throw stale();
  }
  return ids;
}

export async function applyBatchGrowth(
  storage: ModuleStorage,
  a: Pick<PlayAccess, "push" | "dice" | "cardChanged">,
  scenario: Scenario,
  input: GrowthCommand,
) {
  const scenarioId = scenario._id;
  const { cardId, version, operationId, actorId, selection } = input;
  if (scenario.keeperId !== actorId)
    throw new ApiError(403, "COC_KEEPER", "仅本桌守密人可结算成长。");
  const seat = scenario.participants.find((p) => p.characterId === cardId);
  if (!seat || scenario.status !== "active") throw skipped();
  const cards = storage.collection<Card & { _pendingDice?: DiceRollDoc[] }>("coc7Characters");
  const load = () =>
    cards.findOne({ _id: cardId, ownerId: seat.userId, "enrollmentLocks.scenarioId": scenarioId });
  const hash = createHash("sha256")
    .update(JSON.stringify({ action: "growth", scenarioId, cardId, actorId, selection }))
    .digest("hex");
  const replay = async (current: Card) => {
    const receipt = current._experience?.[scenarioId]?.receipts[operationId];
    if (!receipt || current._appliedCocOps?.[operationId] !== hash)
      throw new ApiError(409, "COC_OPERATION_CONFLICT", "同一操作编号不能用于其他结算。");
    await flushCardMessages(storage, current, a.push);
    await a.dice.settleCommitted(cards, current._id);
    await a.cardChanged(current._id);
    return receipt;
  };
  const card = await load();
  if (!card) throw skipped();
  if (card._appliedCocOps?.[operationId]) return replay(card);
  if (card.version !== version) throw stale();
  const selected = await validateSelection(storage, card, scenarioId, selection);
  const state = experienceState(card, scenarioId);
  const skills = fullSkills(card.profile, card.stats, card.growth);
  const mythos = skills.find((s) => s.id === "left-26")?.value ?? 0;
  const sanMax = derived(card.stats, card.profile.age, mythos).sanMax;
  const growth = { ...card.growth };
  const mastered = new Set(card.masteredSkills);
  const rolls = a.dice.batch();
  const results: GrowthOutcome[] = [];
  const announcements: Message[] = [];
  let san = card.resources.san;
  // Even a public check does not authorize publishing a character's growth or SAN.
  // The keeper owns the private dice ledger; only the card owner gets a whisper.
  const context: CocRollContext = { tableId: scenarioId, actorId, visibility: "private" };
  for (const { skillId } of selection.skills) {
    const skill = skills.find((s) => s.id === skillId)!;
    const label = skill.name + (skill.specialty ? `（${skill.specialty}）` : "");
    const { before, after, gain, check } = growthResult(
      skill.value,
      "check",
      0,
      dieByDie(rolls, context, `${card.profile.name} · ${label} 成长`),
    );
    if (after > 999) throw new ApiError(400, "COC_GROWTH_CAP", "本次成长超出该技能支持的范围。");
    growth[skillId] = (growth[skillId] ?? 0) + gain;
    const priorSan = san;
    let sanDice: number[] = [];
    if (before < 90 && after >= 90 && !mastered.has(skillId)) {
      sanDice = rolls.roll({
        ...context,
        expression: "2d6",
        purpose: `${card.profile.name} · 理智恢复`,
      }).terms[0].faces;
      san = Math.min(sanMax, san + sanDice.reduce((a, b) => a + b, 0));
      mastered.add(skillId);
    }
    results.push({ skillId, check: check!, gain, before, after, sanDice, san });
    const whisper = {
      _id: randomUUID(),
      scenarioId,
      userId: actorId,
      author: input.actorName,
      kind: "system" as const,
      createdAt: new Date(),
      _delivery: "whisper",
      senderId: actorId,
      recipientId: card.ownerId,
      recipientName: card.profile.name,
      authorRole: "gm" as const,
      content:
        `${card.profile.name} · ${label} 幕间成长检定 D100=${check}，${gain ? `1D10=${gain}` : "未能成长"}：${before} → ${after}。` +
        (sanDice.length
          ? `首次达到 90，恢复理智 2D6=${sanDice.join("+")}，SAN ${priorSan} → ${san}。`
          : ""),
    };
    announcements.push(whisper);
  }
  for (const source of state.sources) if (selected.has(source.sourceId)) source.status = "consumed";
  state.receipts[operationId] = { version: version + 1, results };
  const updated = await cards.findOneAndUpdate(
    experienceFilter(card, scenarioId, operationId),
    {
      $set: {
        growth,
        masteredSkills: [...mastered],
        "resources.san": san,
        updatedAt: new Date(),
        [`_experience.${scenarioId}`]: state,
        [`_appliedCocOps.${operationId}`]: hash,
      },
      $inc: { version: 1 },
      $push: { _pendingMessages: { $each: announcements }, _pendingDice: { $each: rolls.drafts } },
    },
    { returnDocument: "after" },
  );
  if (updated) return replay(updated);
  const current = await load();
  if (current?._appliedCocOps?.[operationId]) return replay(current);
  throw stale();
}
