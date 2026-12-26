import { randomUUID } from "node:crypto";
import { project, shapeOf, type ModuleDice, type ModuleStorage } from "../sdk/index.js";
import type { Card, Message, Scenario } from "./api.js";
import { cardView } from "./character-view.js";
import { flushChase } from "./chase.js";
import { experienceSnapshot } from "./experience-model.js";
import { mythosSheet } from "./mythos-rules.js";
import { mythosResponses, type MythosSheet } from "./mythos-schema.js";
import { offlineCocCard } from "./offline.js";
import { flushCardMessages } from "./operations.js";
import { flushPushRolls } from "./push-roll.js";
import { flushOpposed } from "./opposed.js";
import { noPush, type Coc7Push } from "./push.js";
import { sanitySnapshot } from "./sanity-rules.js";
import { noMapSwitch } from "./studio.js";

// Store the computed view, not the changing rule inputs alone. The scenario's participants are
// frozen in the very same update. No other table's locks, mutable portrait URL or journals.
type FrozenCard = ReturnType<typeof cardView> &
  Pick<Card, "stats" | "resources" | "growth" | "combatStatus">;
// Only the dedicated owner/keeper views read these projections. Room observers may
// see ordinary sheets, so snapshotCards must keep using the offline sheet allowlist.
type StoredCard = FrozenCard & {
  _sanitySnapshot?: ReturnType<typeof sanitySnapshot>;
  _experienceSnapshot?: ReturnType<typeof experienceSnapshot>;
  _mythosSnapshot?: MythosSheet;
};
export type ScenarioSnapshot = {
  messageId: string;
  cards: StoredCard[];
  pending?: boolean;
};

function seatedCards(s: Scenario, ownerId?: string) {
  if (s.status !== "completed" || !s._snapshot) return [];
  return s._snapshot.cards.filter(
    (c) =>
      (ownerId === undefined || ownerId === c.ownerId) &&
      s.participants.some((p) => p.userId === c.ownerId && p.characterId === c.id),
  );
}

export function snapshotCards(s: Scenario, ownerId?: string) {
  return seatedCards(s, ownerId).map((c) => offlineCocCard(c) as FrozenCard);
}

const mythosFields = shapeOf(mythosResponses["GET /coc7/characters/{id}/mythos"].shape.data);

/** Platform observers may see a room's sheets, but not its investigators' private libraries. */
export function frozenMythosSheets(s: Scenario, userId: string): MythosSheet[] {
  return seatedCards(s, userId === s.keeperId ? undefined : userId).flatMap((c) => {
    const sheet = c._mythosSnapshot;
    return sheet && sheet.characterId === c.id ? [project(sheet, mythosFields) as MythosSheet] : [];
  });
}

export async function sealScenario(
  storage: ModuleStorage,
  scenarioId: string,
  keeperId?: string,
  dice?: ModuleDice,
  push: Coc7Push = noPush,
) {
  const scenarios = storage.collection<Scenario>("coc7Scenarios");
  const cards = storage.collection<Card>("coc7Characters");
  const find = () => scenarios.findOne({ _id: scenarioId, ...(keeperId ? { keeperId } : {}) });
  const state = (s: Scenario | null) => {
    if (s?.status === "completed" && s._snapshot) return { kind: "closed" as const, scenario: s };
    if (s?.status !== "active") return { kind: "inactive" as const };
    if (s._combat || s._recovery) return { kind: "busy" as const };
    return { kind: "pending" as const };
  };
  let s = await find();
  if (s?._chaseEffect) {
    await flushChase(storage, s);
    s = await find();
  }
  if (
    s?.status !== "active" ||
    s._combat ||
    s._recovery ||
    s._mythosBusy ||
    s._suggestionBusy ||
    s._freeRolls?.length ||
    s._studioPending
  )
    return state(s);
  const ids = s.participants.map((p) => p.characterId);
  const operationId = randomUUID();
  let committed = false;
  // Reuse the short-lived start barrier on the sheets. A restart already removes a barrier
  // whose operationId is not a committed start. Concurrent attempts may each hold a barrier;
  // only the winning scenario CAS can publish its cards or release the actual table locks.
  try {
    await cards.updateMany(
      { _id: { $in: ids }, "enrollmentLocks.scenarioId": scenarioId },
      { $push: { editLocks: { scenarioId, operationId, phase: "starting" } } },
    );
    const enrolled = await cards
      .find(
        { _id: { $in: ids }, "editLocks.operationId": operationId },
        // Journals and write receipts can belong to other tables and are not part of a sheet.
        { projection: { resourceHistory: 0, _appliedCocOps: 0, _suggestionReceipts: 0 } },
      )
      .toArray();
    const frozen: StoredCard[] = [];
    for (const p of s.participants) {
      const c = enrolled.find((c) => c._id === p.characterId && c.ownerId === p.userId);
      if (!c) {
        const latest = await find();
        return latest?.status === "active" ? { kind: "missing" as const } : state(latest);
      }
      const pending = c._pendingMessages?.filter((m) => m.scenarioId === scenarioId);
      if (pending?.length)
        await flushCardMessages(storage, { ...c, _pendingMessages: pending }, push);
      if (dice && "_pendingDice" in c) await dice.settle(cards, c._id);
      const sanity = sanitySnapshot(c, scenarioId);
      const experience = experienceSnapshot(c, scenarioId);
      frozen.push({
        ...cardView(c),
        portrait: null,
        editAccess: { enrolled: true, scenarioIds: [scenarioId] },
        ...(sanity && { _sanitySnapshot: sanity }),
        ...(experience && { _experienceSnapshot: experience }),
        _mythosSnapshot: mythosSheet(c, scenarioId),
      } as StoredCard);
    }
    if (dice) {
      // Speed rolls are committed on the scenario, not on a participant or message.
      if (s._pendingDice?.length) await dice.settle(scenarios, scenarioId);
      await flushPushRolls(storage, dice, push, scenarioId);
      await flushOpposed(storage, dice, push, scenarioId);
      for (const name of ["coc7Messages", "coc7Whispers", "coc7Npcs"]) {
        const records = storage.collection<{ _id: string; scenarioId: string }>(name);
        for await (const m of records.find(
          { scenarioId, "_pendingDice.0": { $exists: true } },
          { projection: { _id: 1 } },
        ))
          await dice.settle(records, m._id);
      }
    }
    const participants = s.participants.map((p, i) => ({
      ...p,
      characterName: frozen[i].profile.name,
      _frozenCardVersion: frozen[i].version,
    }));
    const scenario = await scenarios.findOneAndUpdate(
      {
        _id: scenarioId,
        keeperId: s.keeperId,
        version: s.version,
        status: "active",
        _combat: { $exists: false },
        _recovery: { $exists: false },
        _mythosBusy: { $exists: false },
        // A confirmed suggestion may have changed a sheet and released its reservation
        // while the snapshot was reading it. Unresolved suggestions never block closing.
        _suggestionBusy: { $exists: false },
        _suggestionEpoch: s._suggestionEpoch ?? { $exists: false },
        _chaseEffect: { $exists: false },
        ...(s._chase
          ? { "_chase.id": s._chase.id, "_chase.version": s._chase.version }
          : { _chase: { $exists: false } }),
        // An intervening NPC cast also advances the recovery epoch, even if already finished.
        _combatEpoch: s._combatEpoch ?? { $exists: false },
        _recoveryEpoch: s._recoveryEpoch ?? { $exists: false },
        // A day may have been reserved or published while we were acquiring the barriers.
        _gameDay: s._gameDay ?? { $exists: false },
        "_dayTransition.operationId": s._dayTransition?.operationId ?? { $exists: false },
        "_freeRolls.0": { $exists: false },
        ...noMapSwitch,
        _studioPending: { $exists: false },
      },
      {
        $set: {
          status: "completed",
          ...(s._chase?.status === "active" && {
            "_chase.status": "ended",
            "_chase.pending": [],
            "_chase.version": s._chase.version + 1,
          }),
          updatedAt: new Date(),
          participants,
          _snapshot: { messageId: operationId, cards: frozen, pending: true },
        },
        // Committed per-card results are frozen above. Discard only the unfinished reservation.
        $unset: {
          _dayTransition: "",
          ...(s._chase?.status === "active" && { "_chase.current": "" }),
        },
        $inc: { version: 1 },
      },
      { returnDocument: "after" },
    );
    committed = !!scenario;
    return scenario ? { kind: "closed" as const, scenario } : state(await find());
  } finally {
    // The winning barrier stays up until both kinds of locks are pulled together.
    if (!committed)
      await cards.updateMany(
        { "editLocks.operationId": operationId },
        { $pull: { editLocks: { operationId } } },
      );
  }
}

/** Replay only the post-commit effects, never the capture itself. */
export async function finishSnapshot(storage: ModuleStorage, s: Scenario, push: Coc7Push = noPush) {
  if (s.status !== "completed" || !s._snapshot?.pending) return;
  const message: Message = {
    _id: s._snapshot.messageId,
    userId: s.keeperId,
    scenarioId: s._id,
    author: "守密人",
    authorRole: "gm",
    presentation: "narration",
    kind: "system",
    content: "本次调查已结束。记录封存。",
    createdAt: s.updatedAt,
  };
  const sent = await storage
    .collection<Message>("coc7Messages")
    .updateOne({ _id: message._id }, { $setOnInsert: message }, { upsert: true });
  if (sent.upsertedCount) push.chat(s._id, message);
  await storage
    .collection<Card>("coc7Characters")
    .updateMany(
      { $or: [{ "enrollmentLocks.scenarioId": s._id }, { "editLocks.scenarioId": s._id }] },
      { $pull: { enrollmentLocks: { scenarioId: s._id }, editLocks: { scenarioId: s._id } } },
    );
  await storage
    .collection<Scenario>("coc7Scenarios")
    .updateOne(
      { _id: s._id, "_snapshot.messageId": message._id },
      { $unset: { "_snapshot.pending": "" } },
    );
}
