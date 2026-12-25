import { project, shapeOf } from "../sdk/index.js";
import type { Scenario } from "./api.js";
import { invalid, missing, stale, type MythosStore, type NpcResult } from "./mythos-operations.js";
import { payMythosCosts } from "./mythos-rules.js";
import { mythosResponses, type NpcCastCommand } from "./mythos-schema.js";
import type { PlayAccess } from "./play.js";
import { lossValue } from "./sanity-rules.js";

const fields = shapeOf(mythosResponses["POST /coc7/scenarios/{id}/mythos/npc-cast"].shape.data);

export function npcCast(store: MythosStore, a: PlayAccess, s: Scenario, b: NpcCastCommand) {
  const { npcs } = store;
  const op = store.operation(s._id, s.keeperId, "npc-cast", b);
  const where = { _id: b.npcId, scenarioId: s._id, keeperId: s.keeperId };
  const deliver = async (result: NpcResult) => {
    await a.dice.settleCommitted(npcs, b.npcId);
    return { data: project(result, fields) };
  };
  return op.run(async () => {
    const npc = (await npcs.findOne(where)) ?? missing();
    const receipt = op.replay(npc);
    if (receipt) return deliver(receipt);
    if (npc.version !== b.version) stale();
    if (npc.hp === undefined || npc.mp === undefined || npc.san === undefined)
      invalid("请先补全 NPC 的 HP、MP 和理智。");
    const before = npc.san;
    const { hp, mp, hpPaid } = payMythosCosts(npc.hp, npc.mp, b);
    await op.bind();
    // NPCs lack investigators' enrollment/edit barriers. Keep the table open until the
    // version, cost, receipt and private dice are committed to this NPC in one write.
    return store.withTable(s, async () => {
      const batch = a.dice.batch();
      // NPCs do not roll first-cast POW. Only the actual SAN cost may create dice.
      const loss = lossValue(
        b.sanCost,
        false,
        (count, sides) =>
          batch.roll({
            actorId: s.keeperId,
            tableId: s._id,
            visibility: "private",
            expression: `${count}d${sides}`,
            purpose: "临时施法·理智代价",
          }).total,
      );
      const sanLoss = Math.min(before, loss);
      const san = before - sanLoss;
      const result: NpcResult = {
        npcId: b.npcId,
        version: b.version + 1,
        hp,
        mp,
        san,
        sanLoss,
        effective: true,
      };
      const write = () =>
        npcs.updateOne(
          { ...where, version: b.version, [op.key]: { $exists: false } },
          {
            $set: {
              hp,
              mp,
              san,
              updatedAt: new Date(),
              [op.key]: { fingerprint: op.fingerprint, result },
            },
            $inc: { version: 1 },
            ...(batch.drafts.length && { $push: { _pendingDice: { $each: batch.drafts } } }),
          },
        );
      const saved = hpPaid ? await store.withHealth(s, "npc", npc._id, write) : await write();
      if (!saved.matchedCount) return deliver(op.replay(await npcs.findOne(where)) ?? stale());
      a.push.changed(s._id, "npcs", { users: [s.keeperId] });
      if (hpPaid && s._combat) a.push.changed(s._id, "combat", { users: [s.keeperId] });
      return deliver(result);
    });
  });
}
