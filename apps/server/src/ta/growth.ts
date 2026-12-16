import { manages, branchOf } from "./branches.js";
import { triangleRequestSchemas } from "./request-schemas.js";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { ApiError, type AuthUser, type ModuleStorage } from "../sdk/index.js";
import { publicCharacter } from "./views.js";
import {
  trackIds,
  type CharacterDoc,
  type GrowthAward,
  type GrowthEvent,
  type TrackId,
} from "./domain.js";

export function advanceGrowth(
  card: CharacterDoc,
  track: TrackId,
  kind: "time" | "reward",
  actorId: string,
  id: string,
  missionId?: string,
) {
  const workLife = structuredClone(card.workLife);
  const position = workLife[track].findIndex((state) => state === "empty");
  if (position < 0) throw new ApiError(409, "TRACK_FULL", "该轨道已没有可标记的空格。");
  if (kind === "time" && (card.timeSpent ?? 0) >= 30)
    throw new ApiError(409, "TIME_EXHAUSTED", "30 个生涯时间单位已用尽。");
  if (kind === "time" && (card.timeBudget ?? 0) < 1)
    throw new ApiError(409, "NO_TIME_BUDGET", "总经理尚未分配可花的幕间时间。");
  workLife[track][position] = "marked";
  const struck: GrowthEvent["struck"] = [];
  if (kind === "time")
    for (const other of trackIds.filter((t) => t !== track)) {
      const last = workLife[other].lastIndexOf("empty");
      if (last >= 0) {
        workLife[other][last] = "struck";
        struck.push({ track: other, position: last + 1 });
      }
    }
  const event: GrowthEvent = {
    id,
    kind,
    track,
    position: position + 1,
    struck,
    actorId,
    ...(missionId ? { missionId } : {}),
    at: new Date(),
  };
  return {
    ...card,
    workLife,
    timeSpent: (card.timeSpent ?? 0) + (kind === "time" ? 1 : 0),
    timeBudget: (card.timeBudget ?? 0) - (kind === "time" ? 1 : 0),
    growthEvents: [...(card.growthEvents ?? []), event],
  };
}

export function rewardGrowth(
  card: CharacterDoc,
  growth: GrowthAward | undefined,
  actorId: string,
  missionId: string,
) {
  let next = card;
  for (const track of trackIds)
    for (let i = 0; i < (growth?.[track] ?? 0); i++)
      next = advanceGrowth(
        next,
        track,
        "reward",
        actorId,
        `reward:${missionId}:${track}:${i}`,
        missionId,
      );
  return next;
}

export async function registerGrowth(
  app: FastifyInstance,
  storage: ModuleStorage,
  ensureCard: (user: AuthUser) => Promise<CharacterDoc>,
  nextCodes: (card: CharacterDoc, updates: { workLife?: unknown }) => string[],
) {
  app.post("/api/v1/ta/gm/characters/:id/work-life/time", async (req) => {
    if (!manages(req.user)) throw new ApiError(403, "GM_REQUIRED", "只有总经理可以分配幕间时间。");
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const body = triangleRequestSchemas["POST /gm/characters/{id}/work-life/time"].parse(req.body);
    const characters = storage.collection<CharacterDoc>("characters");
    const card = await characters.findOne({ _id: id, branchId: branchOf(req.user) });
    if (!card) throw new ApiError(404, "CHARACTER_NOT_FOUND", "未找到特工档案。");
    if (card.timeAllocationIds?.includes(body.operationId)) return { data: publicCharacter(card) };
    if ((card.timeSpent ?? 0) + body.availableTime > 30)
      throw new ApiError(409, "TIME_EXHAUSTED", "分配额度不能超过剩余生涯时间。");
    const saved = await characters.findOneAndUpdate(
      { _id: id, version: body.version },
      {
        $set: { timeBudget: body.availableTime, updatedAt: new Date() },
        $inc: { version: 1 },
        $addToSet: { timeAllocationIds: body.operationId },
      },
      { returnDocument: "after" },
    );
    if (!saved) throw new ApiError(409, "VERSION_CONFLICT", "档案已更新，请刷新后重试。");
    await storage.collection("auditLogs").insertOne({
      actorId: req.user.id,
      action: "growth.allocate-time",
      targetId: id,
      operationId: body.operationId,
      previous: card.timeBudget ?? 0,
      availableTime: body.availableTime,
      createdAt: new Date(),
    });
    return { data: publicCharacter(saved) };
  });
  // Marks the caller's own card, a platform GM's included once they keep one.
  app.post("/api/v1/ta/characters/me/work-life/mark", async (req) => {
    const body = triangleRequestSchemas["POST /characters/me/work-life/mark"].parse(req.body);
    const card = await ensureCard(req.user);
    const previous = card.growthEvents?.find((event) => event.id === body.operationId);
    if (previous) {
      if (
        previous.kind !== "time" ||
        previous.track !== body.track ||
        previous.position !== body.position
      )
        throw new ApiError(409, "OPERATION_CONFLICT", "该操作编号已用于另一次成长。");
      return { data: publicCharacter(card) };
    }
    if (body.version !== card.version)
      throw new ApiError(409, "VERSION_CONFLICT", "档案已更新，请刷新后重试。");
    const next = advanceGrowth(card, body.track, "time", req.user.id, body.operationId);
    if (next.growthEvents.at(-1)!.position !== body.position)
      throw new ApiError(
        409,
        "TRACK_ORDER",
        "只能标记该轨道最前面的空格，不能跳格或撤销已标记格。",
      );
    const saved = await storage.collection<CharacterDoc>("characters").findOneAndUpdate(
      { _id: card._id, version: card.version },
      {
        $set: {
          workLife: next.workLife,
          timeSpent: next.timeSpent,
          timeBudget: next.timeBudget,
          growthEvents: next.growthEvents,
          unlockedCodes: nextCodes(card, { workLife: next.workLife }),
          updatedAt: new Date(),
        },
        $inc: { version: 1 },
      },
      { returnDocument: "after" },
    );
    if (!saved) throw new ApiError(409, "VERSION_CONFLICT", "档案已更新，请刷新后重试。");
    return { data: publicCharacter(saved) };
  });
}
