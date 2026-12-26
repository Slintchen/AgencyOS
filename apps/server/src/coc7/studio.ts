import type { Collection } from "mongodb";
import type { ModuleStorage, StudioTableAdapter } from "../sdk/index.js";
import type { Scenario } from "./api.js";
import type { Coc7Push } from "./push.js";
import { flushStudio } from "./studio-outbox.js";

// Use the database clock on both collections. A crash must not strand a table,
// and a delayed map write must not outlive the reservation that authorised it.
export const noMapSwitch = {
  $expr: { $lte: [{ $ifNull: ["$_studioMapUntil", new Date(0)] }, "$$NOW"] },
};

// Completed alone is not proof of play. Only a successful /start writes startOperationId.
function started(s: Scenario) {
  return s.status === "active" || (s.status === "completed" && !!s.startOperationId);
}

// Observation (including TableAccess.secrets) never grants access to a manuscript.
export function hasStudioChapter(s: Scenario, userId: string) {
  return (
    !!s._studio &&
    !!s.createdBy &&
    (s.keeperId === userId || (started(s) && s.participants.some((p) => p.userId === userId)))
  );
}

export function cocStudio(
  scenarios: Collection<Scenario>,
  storage: ModuleStorage,
  push: Coc7Push,
): StudioTableAdapter {
  return {
    async load(tableId) {
      const s = await scenarios.findOne(
        { _id: tableId },
        {
          projection: {
            createdBy: 1,
            keeperId: 1,
            "participants.userId": 1,
            status: 1,
            startOperationId: 1,
            _studio: 1,
          },
        },
      );
      if (!s?._studio || !s.createdBy) return null;
      return {
        id: s._id,
        module: "coc7",
        createdBy: s.createdBy,
        hostIds: [s.keeperId],
        participantIds: s.participants.map((p) => p.userId),
        status: s.status === "completed" ? "ended" : s.status,
        started: started(s),
        scenario: s._studio,
      };
    },
    async withMapSwitch({ tableId, hostId, tableVersion, releaseId, chapterId, version }, commit) {
      if (tableVersion === undefined) return false;
      const reserved = await scenarios.findOneAndUpdate(
        {
          _id: tableId,
          status: "active",
          keeperId: hostId,
          version: tableVersion,
          "_studio.releaseId": releaseId,
          "_studio.chapterId": chapterId,
          "_studio.version": version,
          _combat: { $exists: false },
          _suggestionBusy: { $exists: false },
          ...noMapSwitch,
        },
        [{ $set: { _studioMapUntil: { $add: ["$$NOW", 15000] } } }],
        { projection: { _studioMapUntil: 1 }, returnDocument: "after" },
      );
      const until = reserved?._studioMapUntil;
      if (!until) return false;
      try {
        await commit(until);
        return true;
      } finally {
        await scenarios.updateOne(
          { _id: tableId, _studioMapUntil: until },
          { $unset: { _studioMapUntil: "" } },
        );
      }
    },
    async advance({ tableId, hostId, releaseId, version, chapterId }) {
      // The platform validates the target in the frozen release. Recheck the mutable
      // conditions here, against the same document as transferHost and sealScenario.
      await flushStudio(storage, tableId, push);
      const result = await scenarios.updateOne(
        {
          _id: tableId,
          keeperId: hostId,
          status: "active",
          ...noMapSwitch,
          _studioPending: { $exists: false },
          "_studio.releaseId": releaseId,
          "_studio.version": version,
        },
        { $set: { "_studio.chapterId": chapterId }, $inc: { "_studio.version": 1 } },
      );
      if (!result.matchedCount) return false;
      push.changed(tableId, "room");
      return true;
    },
  };
}
