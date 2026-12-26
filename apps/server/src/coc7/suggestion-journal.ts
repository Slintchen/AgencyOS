import { createHash, randomUUID } from "node:crypto";
import { BSON } from "mongodb";
import { ApiError, type ModuleStorage, type StudioExecution } from "../sdk/index.js";
import type { Scenario } from "./api.js";
import type { Coc7Push } from "./push.js";
import { noMapSwitch } from "./studio.js";
import {
  applySuggestionEffect,
  recoverSuggestionEffect,
  type SuggestionEffect,
  type SuggestionEffectResult,
} from "./suggestion-effects.js";
import type { SuggestionCommand, SuggestionResult } from "./suggestion-schema.js";

export const digest = (parts: unknown[]) =>
  createHash("sha256").update(JSON.stringify(parts)).digest("hex");
export function stale(): never {
  throw new ApiError(409, "COC_STALE", "建议、席位或卡片已变化，请刷新后重新核对。");
}

type Operation = { operationId: string; fingerprint: string; result: SuggestionResult };
export type SuggestionJournal = {
  state: SuggestionResult["state"];
  kind: StudioExecution["effect"]["kind"];
  characterId?: string;
  userId?: string;
  invitation?: { source: string; success: string; failure: string };
  createdAt: Date;
  operations: Operation[];
};
export type SuggestionReservation = {
  token: string;
  until: Date;
  actor?: string;
  input: SuggestionEffect;
  journal: SuggestionJournal;
};

export function replay(s: Scenario, command: SuggestionCommand, fingerprint: string) {
  for (const row of Object.values(s._suggestions ?? {})) {
    const prior = row.operations.find((op) => op.operationId === command.operationId);
    if (!prior) continue;
    if (prior.fingerprint !== fingerprint)
      throw new ApiError(409, "COC_OPERATION_CONFLICT", "操作编号已用于其他裁定。");
    return prior.result;
  }
}

async function complete(
  storage: ModuleStorage,
  tableId: string,
  held: SuggestionReservation,
  result: SuggestionEffectResult,
) {
  const { input, journal, token } = held;
  const { hint, actualLoss, slot } = result;
  // The sheet receipt and private message are durable before the recap becomes visible.
  const answer: SuggestionResult = {
    state: "applied",
    ...(hint && { hint }),
    ...(actualLoss !== undefined && { actualLoss }),
    ...(slot !== undefined && { slot }),
  };
  journal.operations[journal.operations.length - 1].result = answer;
  await storage.collection<Scenario>("coc7Scenarios").updateOne(
    { _id: tableId, "_suggestionBusy.token": token },
    {
      $set: { [`_suggestions.${input.suggestionId}`]: journal },
      $unset: { _suggestionBusy: "" },
    },
  );
  return answer;
}

/** Never infer a charge from a reservation. Only an existing card receipt can
 * finish it. Check expiry BEFORE the receipt read: a late CAS is fenced by the
 * same database clock, even with more than one app server. */
export async function finishSuggestion(storage: ModuleStorage, push: Coc7Push, tableId: string) {
  const scenarios = storage.collection<Scenario>("coc7Scenarios");
  const s = await scenarios.findOne({ _id: tableId, _suggestionBusy: { $exists: true } });
  if (!s?._suggestionBusy) return;
  const held = s._suggestionBusy;
  const where = { _id: tableId, "_suggestionBusy.token": held.token };
  const expired = await scenarios.findOne(
    { ...where, $expr: { $lte: ["$_suggestionBusy.until", "$$NOW"] } },
    { projection: { _id: 1 } },
  );
  const committed = await recoverSuggestionEffect(storage, { push }, s, held.input);
  if (committed) await complete(storage, tableId, held, committed);
  else if (expired) await scenarios.updateOne(where, { $unset: { _suggestionBusy: "" } });
}

export async function decide(
  storage: ModuleStorage,
  push: Coc7Push,
  s: Scenario,
  command: SuggestionCommand,
  fingerprint: string,
  effect: StudioExecution["effect"],
  seat?: { characterId: string; userId: string },
) {
  const scenarios = storage.collection<Scenario>("coc7Scenarios");
  const { action, operationId, suggestionId } = command;
  const prior = s._suggestions?.[suggestionId];
  if (prior && (prior.state !== "invited" || action === "invite")) stale();
  if (
    action !== "ignore" &&
    (!seat || (action === "invite" ? effect.kind !== "sanity" : action !== effect.kind))
  )
    stale();
  if (action === "sanity" && !prior) stale();
  const state = action === "ignore" ? "ignored" : action === "invite" ? "invited" : "applied";
  const result: SuggestionResult = { state };
  const journal: SuggestionJournal = {
    kind: effect.kind,
    state,
    createdAt: new Date(),
    ...seat,
    ...(action === "invite" &&
      effect.kind === "sanity" && {
        invitation: {
          source: effect.source,
          success: effect.success,
          failure: effect.failure,
        },
      }),
    operations: [...(prior?.operations ?? []), { operationId, fingerprint, result }],
  };
  // Bound the private journal; leave room for the last receipt and the short-lived reservation.
  if (
    BSON.calculateObjectSize(s._suggestions ?? {}) + BSON.calculateObjectSize(journal) + 1024 >
    2 * 1024 * 1024
  )
    throw new ApiError(413, "COC_STUDIO_SIZE", "本桌建议记录已满，请改用手动裁定。");
  const where = {
    _id: s._id,
    status: "active" as const,
    keeperId: s.keeperId,
    version: s.version,
    _suggestionBusy: { $exists: false },
    _suggestionEpoch: s._suggestionEpoch ?? { $exists: false },
    ...(seat && { participants: { $elemMatch: seat } }),
  };
  if (action === "ignore" || action === "invite") {
    const saved = await scenarios.updateOne(where, {
      $set: { [`_suggestions.${suggestionId}`]: journal },
      $inc: { _suggestionEpoch: 1 },
    });
    if (!saved.matchedCount) return;
    if (seat && (action === "invite" || prior?.invitation))
      push.changed(s._id, "room", { users: [seat.userId] });
    return result;
  }
  if (!seat) stale();
  const base = { suggestionId, ...seat, version: command.version, reason: command.reason ?? "" };
  const input: SuggestionEffect =
    command.action === "sanity"
      ? {
          ...base,
          kind: "sanity",
          actualLoss: command.actualLoss,
          rollChannel: command.rollChannel,
          rollMessageId: command.rollMessageId,
          ...(command.sourceKey && { sourceKey: command.sourceKey }),
        }
      : command.action === "status"
        ? { ...base, kind: "status", condition: command.condition, major: command.major }
        : { ...base, kind: "item", name: command.name, quantity: command.quantity };
  const token = randomUUID();
  const reservation = {
    token,
    input,
    journal,
    ...(action === "status" && { actor: `investigator:${seat.characterId}` }),
  };
  const saved = await scenarios.findOneAndUpdate(
    {
      ...where,
      ...noMapSwitch,
      _mythosBusy: { $exists: false },
      _chaseEffect: { $exists: false },
      _recovery: { $exists: false },
      ...(action === "status" && { _combat: { $exists: false } }),
      ...(action === "sanity" && { _dayTransition: { $exists: false } }),
    },
    [
      {
        $set: {
          _suggestionBusy: {
            $mergeObjects: [{ $literal: reservation }, { until: { $add: ["$$NOW", 60000] } }],
          },
          _suggestionEpoch: { $add: [{ $ifNull: ["$_suggestionEpoch", 0] }, 1] },
          _recoveryEpoch: { $add: [{ $ifNull: ["$_recoveryEpoch", 0] }, 1] },
        },
      },
    ],
    { returnDocument: "after" },
  );
  if (!saved?._suggestionBusy) return;
  const held = saved._suggestionBusy;
  try {
    const charged = await applySuggestionEffect(storage, { push }, saved, input, held.until);
    return await complete(storage, s._id, held, charged);
  } catch (error) {
    // A definitive refusal (e.g. a full bag) leaves the suggestion pending.
    // A transport failure is ambiguous: keep the lease, never apply on recovery.
    if (error instanceof ApiError) {
      const committed = await recoverSuggestionEffect(storage, { push }, saved, input);
      if (committed) return complete(storage, s._id, held, committed);
      await scenarios.updateOne(
        { _id: s._id, "_suggestionBusy.token": token },
        { $unset: { _suggestionBusy: "" } },
      );
    }
    throw error;
  }
}
