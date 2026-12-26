import { ApiError, type ModuleStorage } from "../sdk/index.js";
import type { Card, Scenario } from "./api.js";
import { newDay } from "./sanity.js";

export function stale(): never {
  throw new ApiError(409, "COC_STALE", "游戏日或卡片已变化，请刷新核对。");
}

export function dayBusy(): never {
  throw new ApiError(409, "COC_DAY_BUSY", "本桌有未完成的新日，请先核对并续办。");
}

// The parent already exists before the table points at it. No other action has to
// wait for this reservation, except writes to this table's daily sanity account.
export async function reserveDay(
  storage: ModuleStorage,
  s: Scenario,
  operationId: string,
  day: number,
) {
  if (s._dayTransition?.operationId === operationId) return;
  if ((s._gameDay ?? 1) !== day - 1) stale();
  const scenarios = storage.collection<Scenario>("coc7Scenarios");
  const reserved = await scenarios.updateOne(
    {
      _id: s._id,
      status: "active",
      keeperId: s.keeperId,
      version: s.version,
      _gameDay: s._gameDay ?? { $exists: false },
      _dayTransition: { $exists: false },
      _suggestionBusy: { $exists: false },
    },
    { $set: { _dayTransition: { operationId, day } }, $inc: { version: 1 } },
  );
  if (reserved.matchedCount) return;
  const latest = await scenarios.findOne({ _id: s._id, status: "active", keeperId: s.keeperId });
  if (!latest?._dayTransition) stale();
  if (latest._dayTransition.operationId !== operationId) dayBusy();
}

export async function applyDay(
  storage: ModuleStorage,
  s: Scenario,
  day: number,
  target: { characterId: string; ownerId: string; operationId: string; version: number },
) {
  const cards = storage.collection<Card>("coc7Characters");
  const { characterId, ownerId, operationId, version } = target;
  const seat = {
    _id: characterId,
    ownerId,
    enrollmentLocks: { $elemMatch: { scenarioId: s._id, phase: "enrolled" as const } },
  };
  const card = await cards.findOne(seat);
  if (!card) stale();
  // A loss (or a change at a different table) may have advanced the sheet since
  // this child committed. The receipt takes precedence over its original version.
  if (card._dayReceipts?.[operationId]) return;
  const san = card.resources.san;
  const prior = card._sanity?.[s._id] ?? newDay(undefined, day - 1, san);
  if (card.version !== version || prior.gameDay !== day - 1) stale();
  const result = await cards.updateOne(
    {
      ...seat,
      version,
      "editLocks.phase": { $ne: "starting" },
      [`_dayReceipts.${operationId}`]: { $exists: false },
    },
    {
      $set: {
        [`_sanity.${s._id}`]: newDay(prior, day, san),
        [`_dayReceipts.${operationId}`]: {
          day: prior.gameDay,
          dayStartSan: prior.dayStartSan,
          dayLoss: prior.dayLoss,
        },
        updatedAt: new Date(),
      },
      $inc: { version: 1 },
    },
  );
  if (
    !result.matchedCount &&
    !(await cards.findOne({ ...seat, [`_dayReceipts.${operationId}`]: { $exists: true } }))
  )
    stale();
}

export async function publishDay(
  storage: ModuleStorage,
  s: Scenario,
  operationId: string,
  day: number,
) {
  const scenarios = storage.collection<Scenario>("coc7Scenarios");
  const result = await scenarios.updateOne(
    {
      _id: s._id,
      status: "active",
      keeperId: s.keeperId,
      "_dayTransition.operationId": operationId,
      "_dayTransition.day": day,
    },
    {
      $set: { _gameDay: day, updatedAt: new Date() },
      $unset: { _dayTransition: "" },
      $inc: { version: 1 },
    },
  );
  // A crash after publishing but before marking the parent complete is harmless.
  if (
    !result.matchedCount &&
    !(await scenarios.findOne({
      _id: s._id,
      status: "active",
      keeperId: s.keeperId,
      _gameDay: { $gte: day },
    }))
  )
    stale();
}
