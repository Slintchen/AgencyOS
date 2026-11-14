import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Db } from "mongodb";
import { createHash, randomInt, randomUUID } from "node:crypto";
import { z } from "zod";
import { ApiError } from "../domain.js";
import type { Card, Message } from "./api.js";
import { fullSkills, derived, text } from "./rules.js";

export function growthResult(
  value: number,
  mode: "direct" | "check",
  amount: number,
  die = (s: number) => randomInt(1, s + 1),
) {
  const check = mode === "check" ? die(100) : null,
    success =
      mode === "direct" || (check !== null && (check > value || check > 95));
  const gain = success ? (mode === "direct" ? amount : die(10)) : 0;
  return { mode, check, success, gain, before: value, after: value + gain };
}
export async function registerProgress(
  app: FastifyInstance,
  db: Db,
  cardView: (c: Card) => any,
) {
  const cards = db.collection<Card>("coc7Characters"),
    scenarios = db.collection<any>("coc7Scenarios"),
    messages = db.collection<Message>("coc7Messages");
  async function flush(card: Card) {
    for (const m of card._pendingMessages ?? []) {
      await messages.updateOne(
        { _id: m._id },
        { $setOnInsert: m },
        { upsert: true },
      );
      await cards.updateOne(
        { _id: card._id },
        { $pull: { _pendingMessages: { _id: m._id } } },
      );
    }
  }
  for await (const c of cards.find({ "_pendingMessages.0": { $exists: true } }))
    await flush(c);
  const load = async (req: FastifyRequest) => {
    if (req.user.role !== "gm")
      throw new ApiError(403, "COC_KEEPER", "此操作仅限守密人。");
    const c = await cards.findOne({ _id: (req.params as any).id });
    if (!c) throw new ApiError(404, "COC_CARD", "调查员不存在。");
    return c;
  };
  const bodyBase = {
    version: z.number().int().min(0),
    operationId: z.uuid().default(() => randomUUID()),
    reason: text(500).min(1),
    scenarioId: z.uuid().optional(),
  };
  async function rooms(req: FastifyRequest, c: Card, scenarioId?: string) {
    const filter: any = {
      keeperId: req.user.id,
      status: "active",
      "participants.characterId": c._id,
    };
    if (scenarioId) filter._id = scenarioId;
    const list = await scenarios.find(filter).toArray();
    if (scenarioId && !list.length)
      throw new ApiError(
        403,
        "COC_PROGRESS_ROOM",
        "只有本剧本守密人可以更新当前参与者。",
      );
    return list;
  }
  function announcement(
    req: FastifyRequest,
    room: any,
    content: string,
  ): Message {
    return {
      _id: randomUUID(),
      scenarioId: room._id,
      userId: req.user.id,
      author: req.user.displayName,
      kind: "system",
      content,
      createdAt: new Date(),
    };
  }
  const requestHash = (b: unknown) =>
    createHash("sha256").update(JSON.stringify(b)).digest("hex");
  async function replay(c: Card, operationId: string, hash: string) {
    const prior = c._appliedCocOps?.[operationId];
    if (!prior) return null;
    if (prior !== hash)
      throw new ApiError(
        409,
        "COC_OPERATION_CONFLICT",
        "同一操作编号不能用于不同的变更。",
      );
    await flush(c);
    return { data: cardView((await cards.findOne({ _id: c._id }))!) };
  }
  app.patch("/api/v1/coc7/characters/:id/resources", async (req) => {
    const c = await load(req),
      b = z
        .object({
          ...bodyBase,
          hp: z.number().int().min(0),
          mp: z.number().int().min(0),
          san: z.number().int().min(0),
          luck: z.number().int().min(0).max(99),
        })
        .parse(req.body),
      hash = requestHash(b);
    const duplicate = await replay(c, b.operationId, hash);
    if (duplicate) return duplicate;
    const d = cardView(c).derived;
    if (b.hp > d.hpMax || b.mp > d.mpMax || b.san > d.sanMax)
      throw new ApiError(
        400,
        "COC_RESOURCE_CAP",
        "状态数值超过该调查员的上限。",
      );
    const next = { hp: b.hp, mp: b.mp, san: b.san, luck: b.luck };
    const deltas = (["hp", "mp", "san", "luck"] as const)
      .filter((k) => next[k] !== c.resources[k])
      .map(
        (k) =>
          `${next[k] > c.resources[k] ? "恢复／增加" : "失去"}了 ${Math.abs(next[k] - c.resources[k])} ${{ hp: "HP", mp: "MP", san: "理智", luck: "幸运" }[k]}（${c.resources[k]} → ${next[k]}）`,
      );
    const targets = await rooms(req, c, b.scenarioId),
      events = targets.map((s) =>
        announcement(
          req,
          s,
          `调查员 ${c.profile.name} 因为「${b.reason}」${deltas.length ? deltas.join("，") : "确认了当前状态（数值未变）"}。`,
        ),
      );
    const updated = await cards.findOneAndUpdate(
      {
        _id: c._id,
        version: b.version,
        "editLocks.phase": { $ne: "starting" },
      },
      {
        $set: {
          resources: next,
          updatedAt: new Date(),
          [`_appliedCocOps.${b.operationId}`]: hash,
        },
        $push: {
          resourceHistory: {
            $each: [
              {
                at: new Date(),
                actorId: req.user.id,
                actorName: req.user.displayName,
                reason: b.reason,
                before: c.resources,
                after: next,
              },
            ],
            $slice: -100,
          },
          _pendingMessages: { $each: events },
        },
        $inc: { version: 1 },
      },
      { returnDocument: "after" },
    );
    if (!updated) {
      const current = await cards.findOne({ _id: c._id });
      const repeated = current && (await replay(current, b.operationId, hash));
      if (repeated) return repeated;
      throw new ApiError(
        409,
        "COC_STALE",
        "档案已更新或正在开场，请刷新后重试。",
      );
    }
    await flush(updated);
    return { data: cardView(updated) };
  });
  app.post("/api/v1/coc7/characters/:id/growth", async (req) => {
    const c = await load(req),
      b = z
        .object({
          ...bodyBase,
          scenarioId: z.uuid(),
          skillId: text(50)
            .min(1)
            .regex(/^[a-zA-Z0-9_-]+$/),
          mode: z.enum(["direct", "check"]),
          amount: z.number().int().min(1).max(99).optional(),
          experienceConfirmed: z.boolean().default(false),
        })
        .parse(req.body),
      hash = requestHash(b);
    const duplicate = await replay(c, b.operationId, hash);
    if (duplicate) return duplicate;
    const targets = await rooms(req, c, b.scenarioId);
    const skill = fullSkills(c.profile, c.stats, c.growth).find(
      (s) => s.id === b.skillId,
    );
    if (!skill)
      throw new ApiError(400, "COC_GROWTH_SKILL", "请选择该调查员已有的技能。");
    if (
      b.mode === "check" &&
      (["left-25", "left-26"].includes(b.skillId) || !b.experienceConfirmed)
    )
      throw new ApiError(
        400,
        "COC_GROWTH_CHECK",
        "信用评级／克苏鲁神话不能做成长检定；其他技能须由 KP 确认本次成长机会。",
      );
    if (b.mode === "direct" && !b.amount)
      throw new ApiError(400, "COC_GROWTH_AMOUNT", "请填写增加点数。");
    const result = growthResult(skill.value, b.mode, b.amount ?? 0);
    if (result.after > (["left-25", "left-26"].includes(b.skillId) ? 99 : 999))
      throw new ApiError(
        400,
        "COC_GROWTH_CAP",
        "本次成长超出该技能支持的范围。",
      );
    const newGrowth = {
      ...c.growth,
      [b.skillId]: (c.growth?.[b.skillId] ?? 0) + result.gain,
    };
    const mythos =
        fullSkills(c.profile, c.stats, newGrowth).find(
          (s) => s.id === "left-26",
        )?.value ?? 0,
      sanMax = derived(c.stats, c.profile.age, mythos).sanMax;
    const sanDice =
      skill.value < 90 &&
      result.after >= 90 &&
      !c.masteredSkills?.includes(b.skillId) &&
      !["left-25", "left-26"].includes(b.skillId)
        ? [randomInt(1, 7), randomInt(1, 7)]
        : [];
    const san = Math.min(
      sanMax,
      c.resources.san + sanDice.reduce((a, b) => a + b, 0),
    );
    const outcome =
      b.mode === "check"
        ? `成长检定 D100=${result.check}，${result.success ? `成功并掷得 1D10=${result.gain}` : "未能成长"}`
        : `由 KP 增加 ${result.gain} 点`;
    const events = targets.map((s) =>
      announcement(
        req,
        s,
        `调查员 ${c.profile.name} 因为「${b.reason}」，${skill.name}${skill.specialty ? `（${skill.specialty}）` : ""} ${outcome}：${result.before} → ${result.after}。${sanDice.length ? `首次达到 90，恢复理智 2D6=${sanDice.join("+")}，SAN ${c.resources.san} → ${san}。` : san !== c.resources.san ? `理智上限变化，SAN ${c.resources.san} → ${san}。` : ""}`,
      ),
    );
    const updated = await cards.findOneAndUpdate(
      {
        _id: c._id,
        version: b.version,
        "editLocks.phase": { $ne: "starting" },
      },
      {
        $set: {
          growth: newGrowth,
          "resources.san": san,
          updatedAt: new Date(),
          ...(sanDice.length
            ? {
                masteredSkills: [
                  ...new Set([...(c.masteredSkills ?? []), b.skillId]),
                ],
              }
            : {}),
          [`_appliedCocOps.${b.operationId}`]: hash,
        },
        $push: { _pendingMessages: { $each: events } },
        $inc: { version: 1 },
      },
      { returnDocument: "after" },
    );
    if (!updated) {
      const current = await cards.findOne({ _id: c._id });
      const repeated = current && (await replay(current, b.operationId, hash));
      if (repeated) return repeated;
      throw new ApiError(
        409,
        "COC_STALE",
        "档案已更新或正在开场，请刷新后重试。",
      );
    }
    await flush(updated);
    return { data: cardView(updated), growth: result };
  });
}
