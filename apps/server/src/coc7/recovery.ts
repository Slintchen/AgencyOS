import { createHash, randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { z } from "zod";
import { ApiError, type ModuleStorage } from "../sdk/index.js";
import type { Card, Message, Scenario } from "./api.js";
import type { Npc } from "./npc-api.js";
import type { PlayAccess } from "./play.js";
import { cocRequestSchemas } from "./request-schemas.js";

const schema = cocRequestSchemas["POST /coc7/scenarios/{id}/recovery"];
const conditions: Record<string, string> = {
  normal: "正常",
  unconscious: "昏迷",
  dying: "濒死",
  dead: "死亡",
};
export type Recovery = {
  body: z.infer<typeof schema>;
  fingerprint: string;
  message: Message;
};
type Subject = Pick<Card, "_id" | "version" | "combatStatus" | "_appliedCocOps">;

/** The scenario holds the announcement until both the versioned change and its delivery finish.
 * Opening combat and sealing the scenario wait for this same reservation. */
export async function registerRecovery(
  app: FastifyInstance,
  storage: ModuleStorage,
  access: PlayAccess,
) {
  const scenarios = storage.collection<Scenario>("coc7Scenarios");
  const combats = storage.collection<{
    _id: string;
    status: string;
    activeActorKeys: string[];
    effects: { actorId: string }[];
  }>("coc7Combats");
  const messages = storage.collection<Message>("coc7Messages");
  const cards = storage.collection<Card>("coc7Characters");
  const npcs = storage.collection<Npc & Subject>("coc7Npcs");
  const success = { data: { changed: true } };
  const replay = (subject: Subject, operationId: string, fingerprint: string) => {
    const prior = subject._appliedCocOps?.[operationId];
    if (prior && prior !== fingerprint)
      throw new ApiError(409, "COC_OPERATION_CONFLICT", "操作编号已用于其他裁定。");
    return !!prior;
  };
  async function finish({ body: b, fingerprint, message }: Recovery) {
    const collection = storage.collection<Subject>(
      b.kind === "npc" ? "coc7Npcs" : "coc7Characters",
    );
    const release = () =>
      scenarios.updateOne(
        { _id: message.scenarioId, "_recovery.message._id": message._id },
        { $unset: { _recovery: "" } },
      );
    const saved = await collection.updateOne(
      {
        _id: b.id,
        version: b.version,
        [`_appliedCocOps.${b.operationId}`]: { $exists: false },
        ...(b.kind === "npc"
          ? { keeperId: message.userId, scenarioId: message.scenarioId }
          : { "editLocks.phase": { $ne: "starting" } }),
      },
      {
        $set: {
          combatStatus: { condition: b.condition, major: b.major },
          [`_appliedCocOps.${b.operationId}`]: fingerprint,
          updatedAt: message.createdAt,
        },
        $inc: { version: 1 },
      },
    );
    if (!saved.matchedCount) {
      const latest = await collection.findOne({ _id: b.id });
      if (latest?._appliedCocOps?.[b.operationId] !== fingerprint) {
        await release();
        return false;
      }
    }
    const sent = await messages.updateOne(
      { _id: message._id },
      { $setOnInsert: message },
      { upsert: true },
    );
    if (sent.upsertedCount) access.push.chat(message.scenarioId, message);
    await release();
    if (b.kind === "investigator") await access.cardChanged(b.id);
    else access.push.changed(message.scenarioId, "npcs", "secrets");
    return true;
  }
  for await (const s of scenarios.find({ _recovery: { $exists: true } }))
    if (s._recovery) await finish(s._recovery);

  app.post("/api/v1/coc7/scenarios/:id/recovery", async (req) => {
    const s = await access.loadScenario((req.params as { id: string }).id, req);
    if (s.keeperId !== req.user.id)
      throw new ApiError(403, "COC_KEEPER", "仅本桌守密人可裁定伤势。");
    const b = schema.parse(req.body);
    const fingerprint = createHash("sha256")
      .update(JSON.stringify([s._id, s.keeperId, b]))
      .digest("hex");
    const stale = () => new ApiError(409, "COC_STALE", "角色或战斗状态已变化，请刷新后重新裁定。");
    const load = async () => {
      if (b.kind === "npc")
        return npcs.findOne({ _id: b.id, scenarioId: s._id, keeperId: s.keeperId });
      const seat = s.participants.find((p) => p.characterId === b.id);
      return seat && cards.findOne({ _id: b.id, ownerId: seat.userId });
    };
    if (s._recovery) await finish(s._recovery);
    const subject = await load();
    if (!subject) throw new ApiError(404, "COC_RECOVERY_TARGET", "未找到本桌角色。");
    if (replay(subject, b.operationId, fingerprint)) return success;
    if (s.status !== "active" || subject.version !== b.version) throw stale();
    const key = `${b.kind}:${b.id}`;
    if (
      s._combat ||
      (await combats.findOne({
        $or: [{ status: "active", activeActorKeys: key }, { "effects.actorId": b.id }],
      }))
    )
      throw new ApiError(409, "COC_COMBAT_ACTIVE", "请先结束战斗并完成结算。");
    const name = "profile" in subject ? subject.profile.name : subject.name;
    const describe = (status: Subject["combatStatus"]) =>
      `${conditions[status?.condition ?? "normal"]}、${status?.major ? "重伤" : "无重伤"}`;
    const message: Message = {
      _id: randomUUID(),
      scenarioId: s._id,
      userId: req.user.id,
      author: req.user.displayName,
      kind: "system",
      createdAt: new Date(),
      content: `守密人因「${b.reason}」裁定 ${name} 的伤势：${describe(subject.combatStatus)} → ${describe(b)}。HP 不变。`,
      ...(b.kind === "npc"
        ? { visibility: "keeper" as const, npcId: b.id }
        : await access.push.scenes.ofCard(s._id, key)),
    };
    const pending = { body: b, fingerprint, message };
    const acquired = await scenarios.updateOne(
      {
        _id: s._id,
        keeperId: s.keeperId,
        status: "active",
        _combat: { $exists: false },
        _recovery: { $exists: false },
        _mythosBusy: { $exists: false },
        _chaseEffect: { $exists: false },
        _suggestionBusy: { $exists: false },
        // A concurrent retry may already have delivered its message and released the slot.
        _recoveryEpoch: s._recoveryEpoch ?? { $exists: false },
        ...(b.kind === "investigator" ? { "participants.characterId": b.id } : {}),
      },
      { $set: { _recovery: pending }, $inc: { _recoveryEpoch: 1 } },
    );
    if (!acquired.matchedCount) {
      const latest = await access.loadScenario(s._id, req);
      if (latest._recovery?.fingerprint === fingerprint) await finish(latest._recovery);
      const current = await load();
      if (current && replay(current, b.operationId, fingerprint)) return success;
      throw stale();
    }
    if (!(await finish(pending))) throw stale();
    return success;
  });
}
