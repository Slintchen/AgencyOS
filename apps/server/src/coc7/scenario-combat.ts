import { randomUUID } from "node:crypto";
import { MongoServerError } from "mongodb";
import type { ModuleStorage } from "../sdk/index.js";
import type { Scenario } from "./api.js";
import type { CombatState } from "./combat-rules.js";
import { flushChase } from "./chase.js";
import { finishSnapshot, sealScenario } from "./snapshot.js";
import { noMapSwitch } from "./studio.js";

type CombatStart = {
  combatId: string;
  attempt: string;
  previousRejection?: string;
  draft: CombatState;
};

export type ScenarioCombat = CombatStart | { combatId: string; draft?: undefined };

type RejectedStart = {
  _id: string;
  scenarioId: string;
  status: "start_rejected";
  attempt: string;
};
type CombatRecord = CombatState | RejectedStart;
type StartResult =
  { kind: "started"; combat: CombatState } | { kind: "closed" | "busy" | "operationChanged" };

const duplicateKey = (error: unknown) => error instanceof MongoServerError && error.code === 11000;

export function createScenarioCombat(storage: ModuleStorage) {
  const scenarios = storage.collection<Scenario>("coc7Scenarios");
  const combats = storage.collection<CombatRecord>("coc7Combats");

  function matchesAttempt(reservation: CombatStart) {
    return {
      _id: reservation.draft.scenarioId,
      "_combat.combatId": reservation.combatId,
      "_combat.attempt": reservation.attempt,
    };
  }

  async function releaseAttempt(reservation: CombatStart) {
    await scenarios.updateOne(matchesAttempt(reservation), { $unset: { _combat: "" } });
  }

  async function releaseFinished(combat: CombatState) {
    if (combat.status !== "ended") return;
    const finished = await combats.findOne({
      _id: combat._id,
      status: "ended",
      effects: { $size: 0 },
      outbox: { $size: 0 },
    });
    if (finished)
      await scenarios.updateOne(
        { _id: combat.scenarioId, "_combat.combatId": combat._id },
        { $unset: { _combat: "" } },
      );
  }

  async function writeAttempt(start: CombatStart, record: CombatRecord) {
    if (start.previousRejection === undefined) {
      await combats.insertOne(record);
      return true;
    }
    const result = await combats.replaceOne(
      { _id: start.combatId, status: "start_rejected", attempt: start.previousRejection },
      record,
    );
    return result.matchedCount === 1;
  }

  function replay(
    combat: CombatState,
    scenarioId: string,
    operationId: string,
    hash: string | undefined,
  ): StartResult {
    return combat.scenarioId === scenarioId && combat.operations[operationId]?.hash === hash
      ? { kind: "started", combat }
      : { kind: "operationChanged" };
  }

  async function confirmOrRelease(start: CombatStart, combat: CombatState): Promise<StartResult> {
    const result = replay(
      combat,
      start.draft.scenarioId,
      start.combatId,
      start.draft.operations[start.combatId]?.hash,
    );
    if (result.kind !== "started") await releaseAttempt(start);
    else if (combat.status === "ended") await releaseFinished(combat);
    else {
      // The reservation excludes chase commands. Only a committed opening takes over
      // the track; a rejected opening must leave its turn and proposals intact.
      const filter = matchesAttempt(start);
      const _combat = { combatId: start.combatId };
      const handoff = await scenarios.updateOne(
        { ...filter, "_chase.status": "active" },
        {
          $set: { _combat, "_chase.status": "combat", "_chase.pending": [] },
          $inc: { "_chase.version": 1 },
          $unset: { "_chase.current": "" },
        },
      );
      if (!handoff.matchedCount) await scenarios.updateOne(filter, { $set: { _combat } });
    }
    return result;
  }

  async function commit(start: CombatStart): Promise<StartResult> {
    const { combatId, draft, attempt } = start;
    const prior = await combats.findOne({ _id: combatId });
    if (prior && prior.status !== "start_rejected") return confirmOrRelease(start, prior);
    if (prior && prior.attempt !== start.previousRejection) {
      await releaseAttempt(start);
      return { kind: "busy" };
    }
    try {
      if (await writeAttempt(start, draft)) return confirmOrRelease(start, draft);
    } catch (error) {
      if (!duplicateKey(error)) throw error;
      // A shared actor can already be fighting elsewhere. Record this rejection using the
      // same compare-and-set as the draft, so a concurrent retry cannot commit after release.
      try {
        await writeAttempt(start, {
          _id: combatId,
          scenarioId: draft.scenarioId,
          status: "start_rejected",
          attempt,
        });
      } catch (rejectionError) {
        if (!duplicateKey(rejectionError)) throw rejectionError;
      }
    }

    const winner = await combats.findOne({ _id: combatId });
    if (winner && winner.status !== "start_rejected") return confirmOrRelease(start, winner);
    await releaseAttempt(start);
    return { kind: "busy" };
  }

  async function resume(scenario: Scenario, combatId: string, hash: string): Promise<StartResult> {
    const reservation = scenario._combat;
    if (reservation?.combatId !== combatId) return { kind: "busy" };
    if (reservation.draft) {
      if (reservation.draft.operations[combatId]?.hash !== hash)
        return { kind: "operationChanged" };
      return commit(reservation);
    }
    // Another request may have converted the draft to a battle since our first lookup.
    const battle = await combats.findOne({ _id: combatId });
    return battle && battle.status !== "start_rejected"
      ? replay(battle, scenario._id, combatId, hash)
      : { kind: "busy" };
  }

  return {
    async start(
      scenarioId: string,
      combatId: string,
      hash: string,
      buildDraft: () => Promise<CombatState>,
    ): Promise<StartResult> {
      const prior = await combats.findOne({ _id: combatId });
      if (prior && prior.status !== "start_rejected")
        return replay(prior, scenarioId, combatId, hash);
      let current = await scenarios.findOne({ _id: scenarioId });
      if (current?._chaseEffect) {
        await flushChase(storage, current);
        current = await scenarios.findOne({ _id: scenarioId });
      }
      if (current?.status !== "active") return { kind: "closed" };
      if (current._combat) return resume(current, combatId, hash);
      if (current._recovery || current._suggestionBusy) return { kind: "busy" };
      // Snapshot *before* reading cards. A reservation that already advanced our epoch
      // could finish and disappear during buildDraft. Later charges invalidate the CAS.
      const seats = current.participants.map((p) => `investigator:${p.characterId}`);
      const charging = seats.length
        ? await scenarios.distinct("_chaseEffect.effect.actor", {
            "_chaseEffect.effect.actor": { $in: seats },
          })
        : [];
      if (seats.length)
        charging.push(
          ...(await scenarios.distinct("_suggestionBusy.actor", {
            "_suggestionBusy.actor": { $in: seats },
          })),
        );
      const draft = await buildDraft();
      if (draft.activeActorKeys.some((key) => charging.includes(key))) return { kind: "busy" };
      const reservation = {
        combatId,
        attempt: randomUUID(),
        ...(prior ? { previousRejection: prior.attempt } : {}),
        draft,
      };
      // Opening and sealing contend on this single scenario document.
      const acquired = await scenarios.updateOne(
        {
          _id: scenarioId,
          status: "active",
          ...noMapSwitch,
          _combat: { $exists: false },
          _recovery: { $exists: false },
          _mythosBusy: { $exists: false },
          _chaseEffect: { $exists: false },
          _suggestionBusy: { $exists: false },
          // A recovery admitted while building the draft invalidates its health snapshot.
          _recoveryEpoch: current._recoveryEpoch ?? { $exists: false },
        },
        { $set: { _combat: reservation }, $inc: { _combatEpoch: 1 } },
      );
      if (acquired.matchedCount) return commit(reservation);

      const latest = await scenarios.findOne({ _id: scenarioId });
      if (latest?.status !== "active") return { kind: "closed" };
      return resume(latest, combatId, hash);
    },

    close: sealScenario.bind(null, storage),

    async recover() {
      for await (const s of scenarios.find({ status: "completed", "_snapshot.pending": true }))
        await finishSnapshot(storage, s);
      // Adopt existing live battles before accepting requests. Repair old sealed scenarios
      // without discarding already committed effects or room messages.
      for await (const battle of combats.find({ status: "active" })) {
        if (battle.status === "start_rejected") continue;
        const scenario = await scenarios.findOne({ _id: battle.scenarioId });
        if (scenario?.status === "completed") {
          await combats.updateOne(
            { _id: battle._id, status: "active" },
            { $set: { status: "ended", updatedAt: new Date() }, $inc: { version: 1 } },
          );
        } else if (scenario?.status === "active" && !scenario._combat) {
          const adopted = await scenarios.updateOne(
            { _id: scenario._id, status: "active", _combat: { $exists: false } },
            { $set: { _combat: { combatId: battle._id } } },
          );
          if (adopted.matchedCount) {
            const latest = await combats.findOne({ _id: battle._id, status: "ended" });
            if (latest?.status === "ended") await releaseFinished(latest);
          }
        }
      }
      for await (const scenario of scenarios.find({
        status: "active",
        _combat: { $exists: true },
      })) {
        const reservation = scenario._combat;
        if (!reservation) continue;
        if (reservation.draft) await commit(reservation);
        const battle = await combats.findOne({ _id: reservation.combatId, status: "ended" });
        if (battle?.status === "ended") await releaseFinished(battle);
      }
    },
    releaseFinished,
  };
}

export type ScenarioCombatLifecycle = ReturnType<typeof createScenarioCombat>;
