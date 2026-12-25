import { ApiError, type ModuleStorage } from "../sdk/index.js";
import type { Card, Message } from "./api.js";
import { positions, type Opposed } from "./opposed-model.js";

type Pending = Message & {
  _luckPending: {
    operationId: string;
    fingerprint: string;
    amount: number;
    characterId: string;
    userId: string;
    roll: { value: number; level: Opposed["first"]["level"]; success: boolean };
  };
};
const session = (m: Pending) => ({ _id: m.roll.opposedId as string, scenarioId: m.scenarioId });
const lock = (m: Pending) => ({
  ...session(m),
  "_luckReservation.operationId": m._luckPending.operationId,
  "_luckReservation.messageId": m._id,
});
const pending = (m: Pending) => ({
  _id: m._id,
  "_luckPending.fingerprint": m._luckPending.fingerprint,
});

/** Only a definitive refusal before debit may discard both durable reservations. */
export async function releaseOpposedLuck(storage: ModuleStorage, m: Pending) {
  if (!m.roll?.opposedId) return;
  await storage
    .collection<Opposed>("coc7OpposedChecks")
    .updateOne(lock(m), { $unset: { _luckReservation: "" } });
  await storage
    .collection<Pending>("coc7Messages")
    .updateOne(pending(m), { $unset: { _luckPending: "" } });
}

export async function reserveOpposedLuck(storage: ModuleStorage, m: Pending) {
  if (!m.roll?.opposedId) return;
  const checks = storage.collection<Opposed>("coc7OpposedChecks");
  const op = m._luckPending;
  const messages = storage.collection<Pending>("coc7Messages");
  for (let attempt = 0; attempt < 4; attempt++) {
    const o = await checks.findOne(session(m));
    const key = o && positions.find((k) => o[k].messageId === m._id);
    const side = o && key && o[key];
    // Recovery can race a confirmation after a completed debit. Neither step is repeated.
    if (
      side &&
      side.luckId === op.operationId &&
      (await storage.collection<Card>("coc7Characters").findOne({
        _id: op.characterId,
        [`_appliedCocOps.${op.operationId}`]: op.fingerprint,
      }))
    )
      return;
    if (
      !o ||
      !side ||
      side.type !== "investigator" ||
      side.hidden ||
      side.confirmed ||
      side.luckId ||
      o.status !== "pending_luck" ||
      o.round !== m.roll.opposedRound ||
      side.value !== m.roll.value ||
      side.characterId !== op.characterId ||
      side.ownerId !== op.userId ||
      m.userId !== op.userId
    ) {
      await releaseOpposedLuck(storage, m);
      throw new ApiError(409, "COC_LUCK_CLOSED", "对抗检定不在燃运窗口内。");
    }
    if (o._luckReservation) {
      if (
        o._luckReservation.operationId === op.operationId &&
        o._luckReservation.messageId === m._id
      )
        return;
      break;
    }
    if (!(await messages.findOne(pending(m))))
      throw new ApiError(409, "COC_LUCK_CLOSED", "燃运预约已变更。");
    const reserved = await checks.updateOne(
      { ...session(m), version: o.version, _luckReservation: { $exists: false } },
      {
        $set: {
          _luckReservation: { operationId: op.operationId, messageId: m._id, version: o.version },
        },
      },
    );
    if (reserved.matchedCount) return;
  }
  await messages.updateOne(pending(m), { $unset: { _luckPending: "" } });
  throw new ApiError(409, "COC_LUCK_PENDING", "对抗正在更新，请刷新后重试。");
}

/** Commit the adjusted face before releasing the window to confirm/cancel. */
export async function commitOpposedLuck(storage: ModuleStorage, m: Pending) {
  if (!m.roll?.opposedId) return;
  const checks = storage.collection<Opposed>("coc7OpposedChecks");
  const op = m._luckPending;
  const o = await checks.findOne(session(m));
  const key = o && positions.find((k) => o[k].messageId === m._id);
  if (o && key) {
    if (o[key].luckId === op.operationId) return;
    const done = await checks.updateOne(
      { ...lock(m), version: o.version, "_luckReservation.version": o.version },
      {
        $set: {
          [key]: {
            ...o[key],
            value: op.roll.value,
            level: op.roll.level,
            passed: op.roll.success,
            luckSpent: op.amount,
            luckId: op.operationId,
          },
        },
        $inc: { version: 1, publicVersion: 1 },
        $unset: { _luckReservation: "" },
      },
    );
    if (done.matchedCount || (await checks.findOne(session(m)))?.[key].luckId === op.operationId)
      return;
  }
  // A committed debit must stay in the recovery queue rather than disappear on a transient failure.
  throw new Error("Could not commit the reserved opposed Luck adjustment");
}
