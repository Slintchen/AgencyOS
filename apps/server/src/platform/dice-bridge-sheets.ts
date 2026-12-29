// SPDX-License-Identifier: MIT
import { createHash, randomUUID } from "node:crypto";
import type { Db } from "mongodb";
import type { BridgeSheetReader } from "../sdk/index.js";

// The baseline is the last acknowledged platform projection, NOT Dice!'s mutable card.
// Comparing against that baseline preserves .st edits when unrelated fields change.
type Baseline = {
  _id: string;
  epoch: string;
  cardId?: string;
  values?: Record<string, number>;
  failed?: boolean;
};
export type SheetPlan = Required<Pick<Baseline, "_id" | "epoch" | "cardId" | "values">> & {
  commands: string[];
};
const reserved = /^(clear|show|del|delete|list|clr|rm|reset|清空|删除|展示|查看)$/i;
function permitted(name: string, value: number) {
  return (
    /^[a-zA-Z\p{Script=Han}]{1,24}$/u.test(name) &&
    !reserved.test(name) &&
    !Object.hasOwn(Object.prototype, name) &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= 999999999
  );
}
function batches(fields: string[]) {
  const commands: string[] = [];
  let command = ".st",
    size = 0;
  for (const field of fields) {
    if (size === 100 || command.length + 1 + field.length > 1000) {
      commands.push(command);
      command = ".st";
      size = 0;
    }
    command += ` ${field}`;
    size++;
  }
  if (size) commands.push(command);
  return commands;
}

export function bridgeSheets(db: Db) {
  const records = db.collection<Baseline>("diceBridgeSheets");
  const readers = new Map<string, BridgeSheetReader>();
  async function prepare(
    module: string,
    tableId: string,
    generation: string,
    userId: string,
    text: string,
  ) {
    const card = await readers.get(module)?.(tableId, userId);
    if (!card) return null;
    const fields = Object.entries(card.values).filter(([name, value]) => permitted(name, value));
    if (!fields.length || batches(fields.map(([k, v]) => k + v)).length > 10) return null;
    const _id = JSON.stringify([generation, userId]);
    const last = await records.findOne({ _id });
    const values = Object.fromEntries(fields);
    // Dice! has no atomic rename/remove operation. Isolate changed schemas instead
    // of leaving deleted or newly hidden fields readable on the current card.
    const cardId = createHash("sha256")
      .update(JSON.stringify([card.cardId, Object.keys(values).sort()]))
      .digest("hex");
    const before = last?.cardId === cardId ? last.values : undefined;
    const changes = fields.filter(([key, value]) => before?.[key] !== value);
    const commands = batches(changes.map(([key, value]) => key + value));
    // Keep free text, explicit targets, .st and the original chat record untouched.
    const command = text.replace(/^([./\\](?:ra|rc)\s*)([^\s]+)$/iu, (all, prefix, key) => {
      const name = card.aliases[key.toLowerCase()];
      if (typeof name !== "string" || !Object.hasOwn(values, name)) return all;
      // Expanding a short alias must not overflow the host's command limit.
      return prefix.length + name.length > 2000 ? prefix.trimEnd() + " " + name : prefix + name;
    });
    const plan: SheetPlan = {
      _id,
      epoch: last?.epoch ?? "",
      cardId,
      values,
      commands,
    };
    return { plan, command, failed: !!last?.failed && last.cardId === cardId };
  }
  async function reset(plan: SheetPlan) {
    // A late receipt for the previous job must not consume a newer manual reset.
    await records.replaceOne({ _id: plan._id }, { epoch: randomUUID() }, { upsert: true });
  }
  async function acknowledge(plan: SheetPlan, ok: boolean) {
    const { _id, epoch, cardId, values } = plan;
    // Partial batch failures make only the attempted fields uncertain. Preserve all
    // other baselines, including unrelated attributes edited manually in Dice!.
    const confirmed = { ...values };
    if (!ok)
      for (const cmd of plan.commands) {
        for (const field of cmd.slice(4).split(" ")) delete confirmed[field.replace(/\d+$/, "")];
      }
    const next = { epoch, cardId, values: confirmed, failed: !ok };
    try {
      await records.replaceOne({ _id, epoch }, next, { upsert: true });
    } catch (error) {
      // Only _id is unique: a different epoch means the user requested a new sync.
      if ((error as { code?: number }).code !== 11000) throw error;
    }
  }
  return { readers, prepare, reset, acknowledge };
}
