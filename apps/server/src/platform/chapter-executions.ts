import type { Db } from "mongodb";
import type { StudioExecution, StudioManuscript } from "../sdk/index.js";
import { tacticalEventExecutions, type StoredTacticalEvents } from "./tactical-events.js";

type RecordView = { _id: string; instanceId?: string; events?: StoredTacticalEvents };

// The active record supersedes its bookmark. Project only the event journal, never
// inflate map images, and resolve all references against the table's own edition.
export async function chapterExecutions(
  db: Db,
  tableId: string,
  release: StudioManuscript & { _id: string; module: string },
): Promise<StudioExecution[]> {
  const effects = release.adaptation?.mapEffects;
  if (!effects?.length) return [];
  const assets = new Map(release.library?.map((r) => [r.id, r]));
  const chapters = new Map(release.chapters.map((c) => [c.id, c]));
  const result: StudioExecution[] = [];
  function append(key: string, { instanceId, events }: RecordView) {
    if (!instanceId || !events?.tracking) return;
    const [table, version, chapterId, resourceId] = JSON.parse(key);
    const chapter = chapters.get(chapterId);
    const resource = assets.get(resourceId);
    if (
      table !== tableId ||
      version !== release._id ||
      !chapter?.resources?.includes(resourceId) ||
      !resource?.setup
    )
      return;
    const rules = effects!.filter((e) => e.resourceId === resourceId);
    if (!rules.length) return;
    const names = new Map(resource.setup.events.map((e) => [e.id, e.title]));
    for (const step of tacticalEventExecutions(events)) {
      for (const effect of rules) {
        if (effect.eventId !== step.eventId || effect.stepId !== step.stepId) continue;
        result.push({
          instanceId,
          executionId: step.executionId,
          triggeredAt: step.triggeredAt,
          origin: `${chapter.title} · ${resource.name} · ${names.get(step.eventId) ?? step.eventId} / ${step.stepId}`,
          effect,
          bindings: step.bindings,
          witnesses: step.witnesses,
        });
      }
    }
  }
  const projection = {
    instanceId: 1,
    "events.runs": 1,
    "events.tracking": 1,
    "events.definitions": 1,
  };
  const active = await db
    .collection<RecordView & { module: string; place?: { key: string } }>("tableTacticalMaps")
    .findOne(
      { _id: tableId, module: release.module },
      { projection: { ...projection, "place.key": 1 } },
    );
  if (active?.place) append(active.place.key, active);
  // JSON tuple prefix (two UUIDs) is ordered by the ordinary _id index. Only
  // visit maps actually deployed, not a cartesian product of chapters and assets.
  const prefix = JSON.stringify([tableId, release._id]).slice(0, -1) + ",";
  for await (const row of db
    .collection<RecordView>("tableChapterMaps")
    .find(
      { _id: { $gte: prefix, $lt: prefix + "\uffff" }, "events.tracking": { $exists: true } },
      { projection },
    )) {
    if (row._id !== active?.place?.key) append(row._id, row);
  }
  return result;
}
