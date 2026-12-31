import { cocRequestSchemas } from "./request-schemas.js";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { createHash, randomUUID } from "node:crypto";
import { ApiError, isPlatformGm, type ModuleDice, type ModuleStorage } from "../sdk/index.js";
import type { Card, Message } from "./api.js";
import { cardView as sheet } from "./character-view.js";
import { fullSkills, derived } from "./rules.js";
import { flushCardMessages } from "./operations.js";
import { noPush, type Coc7Push } from "./push.js";
import { dieByDie, type CocRollContext } from "./rolls.js";

export function growthResult(
  value: number,
  mode: "direct" | "check",
  amount: number,
  die: (s: number) => number,
) {
  const check = mode === "check" ? die(100) : null,
    success = mode === "direct" || (check !== null && (check > value || check > 95));
  const gain = success ? (mode === "direct" ? amount : die(10)) : 0;
  return { mode, check, success, gain, before: value, after: value + gain };
}
export async function registerProgress(
  app: FastifyInstance,
  storage: ModuleStorage,
  cardView: (c: Card, userId: string) => Promise<unknown>,
  dice: ModuleDice,
  push: Coc7Push = noPush,
  cardChanged: (cardId: string) => Promise<void> = async () => {},
) {
  const cards = storage.collection<Card>("coc7Characters"),
    scenarios = storage.collection<any>("coc7Scenarios");
  // A growth roll is stored on the card (`_pendingDice`) by the update that applies it and is
  // recorded afterwards; replays and restarts finish what an interruption left.
  const flush = async (card: Card) => {
    await flushCardMessages(storage, card, push);
    await dice.settleCommitted(cards, card._id);
    await cardChanged(card._id);
  };
  for await (const c of cards.find({ "_pendingMessages.0": { $exists: true } })) await flush(c);
  await dice.recover(cards);
  // Platform GMs may change any investigator. A keeper who is not a platform GM changes only the
  // investigators in a scenario they keep that is under way.
  const load = async (req: FastifyRequest) => {
    const c = await cards.findOne({ _id: (req.params as any).id });
    if (
      !isPlatformGm(req.user) &&
      !(
        c &&
        (await scenarios.countDocuments(
          { keeperId: req.user.id, status: "active", "participants.characterId": c._id },
          { limit: 1 },
        ))
      )
    )
      throw new ApiError(403, "COC_KEEPER", "此操作仅限守密人。");
    if (!c) throw new ApiError(404, "COC_CARD", "调查员不存在。");
    return c;
  };

  async function rooms(req: FastifyRequest, c: Card, scenarioId?: string) {
    const filter: any = {
      keeperId: req.user.id,
      status: "active",
      "participants.characterId": c._id,
    };
    if (scenarioId) filter._id = scenarioId;
    const list = await scenarios.find(filter).toArray();
    if (!list.length && (scenarioId || !isPlatformGm(req.user)))
      throw new ApiError(403, "COC_PROGRESS_ROOM", "只有本剧本守密人可以更新当前参与者。");
    return list;
  }
  /** Told where the investigator is, when the table keeps its scenes apart. */
  async function announcement(
    req: FastifyRequest,
    room: any,
    c: Card,
    content: string,
  ): Promise<Message> {
    return {
      ...(await push.scenes.ofCard(room._id, `investigator:${c._id}`)),
      _id: randomUUID(),
      scenarioId: room._id,
      userId: req.user.id,
      author: req.user.displayName,
      kind: "system",
      content,
      createdAt: new Date(),
    };
  }
  const requestHash = (b: unknown) => createHash("sha256").update(JSON.stringify(b)).digest("hex");
  async function replay(req: FastifyRequest, c: Card, operationId: string, hash: string) {
    const prior = c._appliedCocOps?.[operationId];
    if (!prior) return null;
    if (prior !== hash)
      throw new ApiError(409, "COC_OPERATION_CONFLICT", "同一操作编号不能用于不同的变更。");
    await flush(c);
    return { data: await cardView(await load(req), req.user.id) };
  }
  app.patch("/api/v1/coc7/characters/:id/resources", async (req) => {
    const c = await load(req),
      b = cocRequestSchemas["PATCH /coc7/characters/{id}/resources"].parse(req.body),
      hash = requestHash(b);
    const duplicate = await replay(req, c, b.operationId, hash);
    if (duplicate) return duplicate;
    const d = sheet(c).derived;
    if (b.hp > d.hpMax || b.mp > d.mpMax || b.san > d.sanMax)
      throw new ApiError(400, "COC_RESOURCE_CAP", "状态数值超过该调查员的上限。");
    const next = { hp: b.hp, mp: b.mp, san: b.san, luck: b.luck };
    const deltas = (["hp", "mp", "san", "luck"] as const)
      .filter((k) => next[k] !== c.resources[k])
      .map(
        (k) =>
          `${next[k] > c.resources[k] ? "恢复／增加" : "失去"}了 ${Math.abs(next[k] - c.resources[k])} ${{ hp: "HP", mp: "MP", san: "理智", luck: "幸运" }[k]}（${c.resources[k]} → ${next[k]}）`,
      );
    const targets = await rooms(req, c, b.scenarioId),
      events = await Promise.all(
        targets.map((s) =>
          announcement(
            req,
            s,
            c,
            `调查员 ${c.profile.name} 因为「${b.reason}」${deltas.length ? deltas.join("，") : "确认了当前状态（数值未变）"}。`,
          ),
        ),
      );
    const updated = await cards.findOneAndUpdate(
      {
        _id: c._id,
        version: b.version,
        ...(targets.length && {
          "enrollmentLocks.scenarioId": { $all: targets.map((t) => t._id) },
        }),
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
      const repeated = current && (await replay(req, current, b.operationId, hash));
      if (repeated) return repeated;
      throw new ApiError(409, "COC_STALE", "档案已更新或正在开场，请刷新后重试。");
    }
    await flush(updated);
    return { data: await cardView(updated, req.user.id) };
  });
  app.post("/api/v1/coc7/characters/:id/growth", async (req) => {
    const c = await load(req),
      b = cocRequestSchemas["POST /coc7/characters/{id}/growth"].parse(req.body),
      hash = requestHash(b);
    const duplicate = await replay(req, c, b.operationId, hash);
    if (duplicate) return duplicate;
    const targets = await rooms(req, c, b.scenarioId);
    const skill = fullSkills(c.profile, c.stats, c.growth).find((s) => s.id === b.skillId);
    if (!skill) throw new ApiError(400, "COC_GROWTH_SKILL", "请选择该调查员已有的技能。");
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
    // The growth check, its 1D10 and any sanity recovery are each recorded; the D10 depends on
    // the D100, so every die is its own roll. They belong to the scenario the keeper named, or
    // to the only one the investigator is in.
    const rolls = dice.batch(),
      tableId = b.scenarioId ?? (targets.length === 1 ? targets[0]._id : null),
      context: CocRollContext = {
        tableId,
        actorId: req.user.id,
        visibility: tableId ? "table" : "private",
        ...(tableId ? await push.scenes.ofCard(tableId, `investigator:${c._id}`) : {}),
      };
    const result = growthResult(
      skill.value,
      b.mode,
      b.amount ?? 0,
      dieByDie(rolls, context, `${c.profile.name} · ${skill.name} 成长`),
    );
    if (result.after > (["left-25", "left-26"].includes(b.skillId) ? 99 : 999))
      throw new ApiError(400, "COC_GROWTH_CAP", "本次成长超出该技能支持的范围。");
    const newGrowth = {
      ...c.growth,
      [b.skillId]: (c.growth?.[b.skillId] ?? 0) + result.gain,
    };
    const mythos =
        fullSkills(c.profile, c.stats, newGrowth).find((s) => s.id === "left-26")?.value ?? 0,
      sanMax = derived(c.stats, c.profile.age, mythos).sanMax;
    const sanDice =
      skill.value < 90 &&
      result.after >= 90 &&
      !c.masteredSkills?.includes(b.skillId) &&
      !["left-25", "left-26"].includes(b.skillId)
        ? rolls.roll({ ...context, expression: "2d6", purpose: `${c.profile.name} · 理智恢复` })
            .terms[0].faces
        : [];
    const san = Math.min(sanMax, c.resources.san + sanDice.reduce((a, b) => a + b, 0));
    const outcome =
      b.mode === "check"
        ? `成长检定 D100=${result.check}，${result.success ? `成功并掷得 1D10=${result.gain}` : "未能成长"}`
        : `由 KP 增加 ${result.gain} 点`;
    const events = await Promise.all(
      targets.map((s) =>
        announcement(
          req,
          s,
          c,
          `调查员 ${c.profile.name} 因为「${b.reason}」，${skill.name}${skill.specialty ? `（${skill.specialty}）` : ""} ${outcome}：${result.before} → ${result.after}。${sanDice.length ? `首次达到 90，恢复理智 2D6=${sanDice.join("+")}，SAN ${c.resources.san} → ${san}。` : san !== c.resources.san ? `理智上限变化，SAN ${c.resources.san} → ${san}。` : ""}`,
        ),
      ),
    );
    const updated = await cards.findOneAndUpdate(
      {
        _id: c._id,
        version: b.version,
        ...(targets.length && {
          "enrollmentLocks.scenarioId": { $all: targets.map((t) => t._id) },
        }),
        "editLocks.phase": { $ne: "starting" },
      },
      {
        $set: {
          growth: newGrowth,
          "resources.san": san,
          updatedAt: new Date(),
          ...(sanDice.length
            ? {
                masteredSkills: [...new Set([...(c.masteredSkills ?? []), b.skillId])],
              }
            : {}),
          [`_appliedCocOps.${b.operationId}`]: hash,
        },
        $push: {
          _pendingMessages: { $each: events },
          _pendingDice: { $each: rolls.drafts },
        } as any,
        $inc: { version: 1 },
      },
      { returnDocument: "after" },
    );
    if (!updated) {
      const current = await cards.findOne({ _id: c._id });
      const repeated = current && (await replay(req, current, b.operationId, hash));
      if (repeated) return repeated;
      throw new ApiError(409, "COC_STALE", "档案已更新或正在开场，请刷新后重试。");
    }
    await flush(updated);
    // The result is also announced in the scenario's chat; the response carries it directly.
    return { data: await cardView(updated, req.user.id), growth: result };
  });
}
