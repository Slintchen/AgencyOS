import { MongoServerError } from "mongodb";
import { ApiError, type ModuleStorage } from "../sdk/index.js";
import type { Message, Scenario } from "./api.js";
import type { Npc } from "./npc-api.js";
import type { Coc7Push } from "./push.js";

export const studioBusy = () =>
  new ApiError(409, "COC_BUSY", "主持操作尚未完成，请稍后用原请求重试。");

// One durable slot per table. A late retry may race another flusher, a host
// transfer, or even a subsequent action: neither replace a delivered record
// (which may already have been edited) nor release a different operation.
export async function flushStudio(
  storage: ModuleStorage,
  tableId: string,
  push: Coc7Push,
  operationId?: string,
): Promise<void> {
  try {
    const scenarios = storage.collection<Scenario>("coc7Scenarios");
    const s = await scenarios.findOne(
      {
        _id: tableId,
        status: "active",
        "_studioPending.operationId": operationId ?? { $exists: true },
      },
      { projection: { _studioPending: 1, keeperId: 1 } },
    );
    const pending = s?._studioPending;
    if (!pending) return;
    const record = pending.kind === "npc" ? pending.create : pending.message;
    const owner = pending.kind === "npc" ? pending.create.keeperId : pending.message.userId;
    if (record.scenarioId !== tableId || owner !== s.keeperId) throw studioBusy();
    const records = storage.collection<Npc | Message>(
      pending.kind === "npc" ? "coc7Npcs" : "coc7Messages",
    );
    const target = { _id: record._id, scenarioId: tableId };
    let inserted = false;
    try {
      const sent = await records.updateOne(target, { $setOnInsert: record }, { upsert: true });
      if (!sent.matchedCount && !sent.upsertedCount) throw studioBusy();
      inserted = !!sent.upsertedCount;
    } catch (error) {
      if (
        !(error instanceof MongoServerError) ||
        error.code !== 11000 ||
        !(await records.findOne(target, { projection: { _id: 1 } }))
      )
        throw error;
    }
    if (inserted) {
      if (pending.kind === "npc") push.changed(tableId, "npcs", "secrets");
      else push.chat(tableId, pending.message);
    }
    await scenarios.updateOne(
      { _id: tableId, "_studioPending.operationId": pending.operationId },
      { $unset: { _studioPending: "" } },
    );
  } catch {
    // The receipt and full payload survive both a failed write and an uncertain
    // acknowledgement. Never expose the contents of a driver error to clients.
    throw studioBusy();
  }
}
