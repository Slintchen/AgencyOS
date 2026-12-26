import { createHash } from "node:crypto";
import { ApiError, type ModuleStorage } from "../sdk/index.js";
import type { Scenario } from "./api.js";
import type { CombatState } from "./combat-rules.js";
import { flushCardMessages } from "./operations.js";
import type { PlayAccess } from "./play.js";
import { announcement, invalid, type Seat } from "./sanity-messages.js";
import { applyLoss, newDay } from "./sanity-rules.js";
import { sanityRequests } from "./sanity-schema.js";
import { backpackSchema, normalizedSheet } from "./sheet.js";
import {
  enrolled,
  linkedRoll,
  settlementKey,
  type SuggestionRoll,
  type WithSettlements,
} from "./suggestion-rolls.js";

export { suggestionRolls, type SuggestionRoll } from "./suggestion-rolls.js";

const conditions = { normal: "正常", unconscious: "昏迷", dying: "濒死", dead: "死亡" };
const sanity = sanityRequests["POST /coc7/scenarios/{id}/sanity/settle"].shape;

export type SuggestionEffect = {
  suggestionId: string;
  characterId: string;
  userId: string;
  version: number;
  reason: string;
} & (
  | { kind: "status"; condition: keyof typeof conditions; major: boolean }
  | { kind: "item"; name: string; icon?: string; quantity: number }
  | ({ kind: "sanity"; actualLoss: number; sourceKey?: string } & Pick<
      SuggestionRoll,
      "rollMessageId" | "rollChannel"
    >)
);

export type SuggestionEffectResult = {
  version: number;
  messageId: string;
  slot?: number;
  actualLoss?: number;
  hint?: "none" | "permanent" | "indefinite" | "relapse" | "int";
};

type Access = Pick<PlayAccess, "push">;
type Sheet = WithSettlements & {
  _suggestionReceipts?: Record<string, { fingerprint: string; result: SuggestionEffectResult }>;
};
type Change = {
  fields: Record<string, unknown>;
  text: string;
  result: Omit<SuggestionEffectResult, "version" | "messageId">;
};

function stale(): never {
  throw new ApiError(409, "COC_STALE", "调查员或席位已变化，请刷新后重新核对建议。");
}

function target(s: Scenario, input: SuggestionEffect) {
  if (!/^[0-9a-f]{64}$/.test(input.suggestionId)) stale();
  return (
    s.participants.find((p) => p.characterId === input.characterId && p.userId === input.userId) ??
    stale()
  );
}

function fingerprint(s: Scenario, input: SuggestionEffect) {
  // Explicit tuples keep field order and omitted optional fields stable across BSON round trips.
  const effect =
    input.kind === "item"
      ? [input.name, input.quantity, input.icon ?? "📦"]
      : input.kind === "status"
        ? [input.condition, input.major]
        : [input.rollChannel, input.rollMessageId, input.actualLoss, input.sourceKey];
  return createHash("sha256")
    .update(
      JSON.stringify([
        s._id,
        s.keeperId,
        input.suggestionId,
        input.characterId,
        input.userId,
        input.version,
        input.reason,
        input.kind,
        ...effect,
      ]),
    )
    .digest("hex");
}

/** The table holds its status reservation while we fence drafts at every other table using
 * this sheet. New drafts check that reservation before reading the card (as for chase effects). */
async function checkCombat(storage: ModuleStorage, s: Scenario, characterId: string) {
  const scenarios = storage.collection<Scenario>("coc7Scenarios");
  const actor = `investigator:${characterId}`;
  await scenarios.updateMany(
    { _id: { $ne: s._id }, status: "active", "participants.characterId": characterId },
    { $inc: { _recoveryEpoch: 1 } },
  );
  if (
    s._combat ||
    (await scenarios.findOne(
      { "_combat.draft.activeActorKeys": actor },
      { projection: { _id: 1 } },
    )) ||
    (await storage.collection<CombatState>("coc7Combats").findOne(
      {
        $or: [{ status: "active", activeActorKeys: actor }, { "effects.actorId": characterId }],
      },
      { projection: { _id: 1 } },
    ))
  )
    throw new ApiError(409, "COC_COMBAT_ACTIVE", "请先结束战斗并完成结算。");
}

async function prepare(
  storage: ModuleStorage,
  a: Access,
  s: Scenario,
  seat: Seat,
  card: Sheet,
  input: SuggestionEffect,
): Promise<Change> {
  const name = card.profile.name;
  if (input.reason.length > 500 || (input.kind !== "sanity" && !input.reason.trim())) stale();
  if (input.kind === "status") {
    const { condition, major } = input;
    if (!Object.hasOwn(conditions, condition) || typeof major !== "boolean") stale();
    await checkCombat(storage, s, card._id);
    return {
      fields: { combatStatus: { condition, major } },
      text: `${name} · 守密人裁定：${conditions[condition]}、${major ? "重伤" : "无重伤"}。HP 不变。`,
      result: {},
    };
  }
  if (input.kind === "item") {
    const item = backpackSchema.shape.items.element.unwrap().safeParse({
      name: input.name,
      quantity: input.quantity,
      icon: input.icon,
    });
    if (!item.success) throw new ApiError(400, "COC_BACKPACK_CAP", "请核对物品名称、图标与数量。");
    const backpack = normalizedSheet(card.profile).backpack;
    // Identity belongs to this award. Never merge into a stack based on its name or icon.
    const slot = backpack.items.indexOf(null);
    if (slot < 0)
      throw new ApiError(409, "COC_BACKPACK_OCCUPIED", "背包已满，物品仍待处理，请先腾出空槽。");
    backpack.items[slot] = item.data;
    return {
      fields: { "profile.backpack": backpack },
      text: `${name} 获得了 ${item.data.icon}【${item.data.name}】×${item.data.quantity}。`,
      result: { slot },
    };
  }

  // KP confirms the actual amount. The invitation and this settlement never roll new dice.
  const source = sanity.sourceKey.safeParse(input.sourceKey);
  if (
    input.kind !== "sanity" ||
    !sanity.rollMessageId.unwrap().safeParse(input.rollMessageId).success ||
    !["table", "whisper"].includes(input.rollChannel) ||
    !sanity.overrideLoss.unwrap().safeParse(input.actualLoss).success ||
    !source.success ||
    (source.data && (source.data in Object.prototype || source.data.includes("\0")))
  )
    invalid("请核对理智检定、实际损失和恐怖源。");
  const key = settlementKey(input);
  if (card._sanitySettled?.[key])
    throw new ApiError(409, "COC_SANITY_SETTLED", "这次理智检定已确认损失，请勿重复结算。");
  const day = s._gameDay ?? 1;
  const before = card.resources.san;
  const state = card._sanity?.[s._id] ?? newDay(undefined, day, before);
  if (s._dayTransition || state.gameDay !== day)
    throw new ApiError(409, "COC_SANITY_CONFLICT", "游戏日已变化，请刷新后重新核对。");
  const roll = await linkedRoll(storage, a, s, seat, input);
  const change = applyLoss(state, before, input.actualLoss, { sourceKey: source.data });
  const { actualLoss, hint } = change.result;
  return {
    fields: {
      [`_sanitySettled.${key}`]: input.suggestionId,
      [`_sanity.${s._id}`]: change.state,
      "resources.san": change.san,
    },
    text: `${name} · 理智 ${roll.value} / ${roll.target}（${roll.success ? "成功" : "失败"}），损失 ${actualLoss} SAN。`,
    result: { actualLoss, hint },
  };
}

async function replay(
  storage: ModuleStorage,
  a: Access,
  s: Scenario,
  input: SuggestionEffect,
  card: Sheet,
) {
  const receipt = card._suggestionReceipts?.[input.suggestionId];
  if (!receipt) return;
  if (receipt.fingerprint !== fingerprint(s, input))
    throw new ApiError(409, "COC_OPERATION_CONFLICT", "这条建议已有不同的裁定。");
  const pending = card._pendingMessages?.filter(
    (m) => m.scenarioId === s._id && m._id === receipt.result.messageId,
  );
  if (pending?.length)
    await flushCardMessages(storage, { ...card, _pendingMessages: pending }, a.push);
  a.push.changed(s._id, "room", { users: [s.keeperId, input.userId] });
  return receipt.result;
}

/** A table reservation is not proof of a charge. Recovery only drains an existing receipt. */
export async function recoverSuggestionEffect(
  storage: ModuleStorage,
  a: Access,
  s: Scenario,
  input: SuggestionEffect,
): Promise<SuggestionEffectResult | undefined> {
  const seat = target(s, input);
  const key = `_suggestionReceipts.${input.suggestionId}`;
  const card = await storage
    .collection<Sheet>("coc7Characters")
    .findOne(
      { _id: seat.characterId, ownerId: seat.userId, [key]: { $exists: true } },
      { projection: { [key]: 1, _pendingMessages: 1 } },
    );
  return card ? replay(storage, a, s, input, card) : undefined;
}

/** Called only under the current keeper's table reservation. A single versioned write commits
 * the effect, the stable per-target receipt and the exact private message to retry. */
export async function applySuggestionEffect(
  storage: ModuleStorage,
  a: Access,
  s: Scenario,
  input: SuggestionEffect,
  until: Date,
): Promise<SuggestionEffectResult> {
  if (s.status !== "active") stale();
  const seat = target(s, input);
  const cards = storage.collection<Sheet>("coc7Characters");
  const where = enrolled(s, seat);
  const card = await cards.findOne(where);
  if (!card) stale();
  const prior = await replay(storage, a, s, input, card);
  if (prior) return prior;
  if (card.version !== input.version) stale();
  const change = await prepare(storage, a, s, seat, card, input);
  // Source names, reasons and other keeper notes never enter a player's transcript.
  const message = announcement(
    { s, seat, req: { user: { id: s.keeperId } } },
    change.text,
    "whisper",
  );
  const key = `_suggestionReceipts.${input.suggestionId}`;
  const result = { version: card.version + 1, messageId: message._id, ...change.result };
  const saved = await cards.findOneAndUpdate(
    {
      ...where,
      version: input.version,
      // Recovery may release an expired reservation. Fence late writers on the same DB clock.
      $expr: { $gt: [until, "$$NOW"] },
      "editLocks.phase": { $ne: "starting" },
      [key]: { $exists: false },
      ...(input.kind === "sanity" && {
        [`_sanitySettled.${settlementKey(input)}`]: { $exists: false },
      }),
    },
    {
      $set: {
        ...change.fields,
        updatedAt: message.createdAt,
        [key]: { fingerprint: fingerprint(s, input), result },
      },
      $inc: { version: 1 },
      $push: { _pendingMessages: message },
    },
    { returnDocument: "after", projection: { [key]: 1, _pendingMessages: 1 } },
  );
  const committed = saved
    ? await replay(storage, a, s, input, saved)
    : await recoverSuggestionEffect(storage, a, s, input);
  return committed ?? stale();
}
