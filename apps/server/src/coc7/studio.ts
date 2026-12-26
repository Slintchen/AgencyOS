import type { Collection } from "mongodb";
import type { ModuleStorage, StudioTableAdapter } from "../sdk/index.js";
import type { Scenario } from "./api.js";
import type { Coc7Push } from "./push.js";
import { flushStudio } from "./studio-outbox.js";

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
    async advance({ tableId, hostId, releaseId, version, chapterId }) {
      // The platform validates the target in the frozen release. Recheck the mutable
      // conditions here, against the same document as transferHost and sealScenario.
      await flushStudio(storage, tableId, push);
      const result = await scenarios.updateOne(
        {
          _id: tableId,
          keeperId: hostId,
          status: "active",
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
