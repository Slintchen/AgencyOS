import type { Collection } from "mongodb";
import type { StudioTableAdapter } from "../sdk/studio.js";
import type { GenericTableDoc } from "./generic-tables.js";

// A cancelled recruitment is not a played table, even after it ends.
export function scenarioStarted(table: Pick<GenericTableDoc, "status" | "startedAt">) {
  return table.status === "active" || (table.status === "ended" && !!table.startedAt);
}

export function genericStudio(
  tables: Collection<GenericTableDoc>,
  module: string,
): StudioTableAdapter {
  return {
    async load(tableId) {
      const t = await tables.findOne(
        { _id: tableId, module },
        {
          projection: {
            createdBy: 1,
            hostIds: 1,
            participantIds: 1,
            status: 1,
            startedAt: 1,
            scenario: 1,
          },
        },
      );
      if (!t?.scenario) return null;
      return {
        id: t._id,
        module,
        createdBy: t.createdBy,
        hostIds: t.hostIds,
        participantIds: t.participantIds,
        status: t.status,
        started: scenarioStarted(t),
        scenario: t.scenario,
      };
    },
    async advance({ tableId, hostId, releaseId, version, chapterId }) {
      const result = await tables.updateOne(
        {
          _id: tableId,
          module,
          hostIds: hostId,
          status: "active",
          "scenario.releaseId": releaseId,
          "scenario.version": version,
        },
        { $set: { "scenario.chapterId": chapterId }, $inc: { "scenario.version": 1 } },
      );
      return result.matchedCount === 1;
    },
  };
}
