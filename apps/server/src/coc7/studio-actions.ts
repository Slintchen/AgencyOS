import type { FastifyRequest } from "fastify";
import { BSON, type Collection } from "mongodb";
import { createHash } from "node:crypto";
import { z } from "zod";
import { ApiError } from "../sdk/index.js";
import type { Coc7Context, Scenario } from "./api.js";
import { roomScope } from "./closed-access.js";
import type { Coc7Push } from "./push.js";
import { studioActionRequests } from "./studio-action-schema.js";
import type {
  StudioClueInput,
  StudioEnv,
  StudioNarrateInput,
  StudioNpcInput,
  StudioPending,
  StudioPlan,
  StudioReceipt,
} from "./studio-action-types.js";
import { planClue, studioResources } from "./studio-clues.js";
import { planNarration } from "./studio-narrate.js";
import { planNpc } from "./studio-npcs.js";
import { flushStudio, studioBusy } from "./studio-outbox.js";

export { flushStudio } from "./studio-outbox.js";

type Action =
  | { kind: "narrate"; input: StudioNarrateInput }
  | { kind: "clue"; input: StudioClueInput }
  | { kind: "npc"; input: StudioNpcInput };

const stale = () => new ApiError(409, "STUDIO_PROGRESS", "桌内进度或主持状态已变化，请重新读取。");
const missing = () => new ApiError(404, "STUDIO_NOT_FOUND", "找不到可用的剧本或发布版本。");

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new ApiError(400, "VALIDATION_ERROR", "提交内容不符合字段要求。");
  return parsed.data;
}

const table = (req: FastifyRequest) => parse(z.uuid(), (req.params as { id: string }).id);

function prepare(env: StudioEnv, action: Action) {
  switch (action.kind) {
    case "clue":
      return planClue(env, action.input);
    case "npc":
      return planNpc(env, action.input);
    case "narrate":
      return planNarration(env, action.input);
  }
}

function result({ kind, resultId }: StudioReceipt) {
  switch (kind) {
    case "clue":
      return { data: { clueId: resultId } };
    case "npc":
      return { data: { npcId: resultId } };
    case "narrate":
      return { data: { messageId: resultId } };
  }
}

// Replanning after an unrelated receipt is safe, but it must not retarget a
// handout if a seat was replaced without incrementing the public version.
function sameSeats(first: Scenario, latest: Scenario) {
  return (
    first.participants.length === latest.participants.length &&
    first.participants.every(({ userId, characterId }) =>
      latest.participants.some(
        (seat) => seat.userId === userId && seat.characterId === characterId,
      ),
    )
  );
}

// This is the only commit point. The module's private journal shares a document
// with the mutable seats, host and cursor, but advances neither public version.
async function reserve(
  scenarios: Collection<Scenario>,
  { s, current }: StudioEnv,
  plan: StudioPlan,
  operationId: string,
  fingerprint: string,
) {
  const receipt: StudioReceipt = {
    operationId,
    fingerprint,
    kind: plan.kind,
    resultId:
      plan.kind === "npc"
        ? plan.binding.npcId
        : plan.kind === "clue"
          ? plan.clue.id
          : plan.message._id,
  };
  const binding =
    plan.kind === "npc" && !s._studioNpcs?.some((n) => n.resourceId === plan.binding.resourceId)
      ? plan.binding
      : undefined;
  const clue = plan.kind === "clue" ? plan.clue : undefined;
  const pending: StudioPending | undefined =
    plan.kind === "narrate"
      ? { operationId, kind: "narrate", message: plan.message }
      : plan.kind === "npc" && plan.create
        ? { operationId, kind: "npc", create: plan.create }
        : undefined;
  // Bound the whole private journal, not just this request. Receipts must never
  // be evicted to make room: even very old operation IDs are still idempotent.
  const bytes = BSON.calculateObjectSize({
    _studioOps: [...(s._studioOps ?? []), receipt],
    _studioNpcs: [...(s._studioNpcs ?? []), ...(binding ? [binding] : [])],
    _studioClues: [...(s._studioClues ?? []), ...(clue ? [clue] : [])],
    ...(pending && { _studioPending: pending }),
  });
  if (bytes > 2 * 1024 * 1024)
    throw new ApiError(413, "COC_STUDIO_SIZE", "本桌主持记录已超过容量限制。");

  const saved = await scenarios.findOneAndUpdate(
    {
      _id: s._id,
      createdBy: s.createdBy,
      keeperId: s.keeperId,
      status: "active",
      version: s.version,
      "_studio.releaseId": current.releaseId,
      "_studio.chapterId": current.chapterId,
      "_studio.version": current.version,
      "_studioOps.operationId": { $ne: operationId },
      _studioPending: { $exists: false },
      _studioEpoch: s._studioEpoch ?? { $exists: false },
      ...(binding && { "_studioNpcs.resourceId": { $ne: binding.resourceId } }),
      ...(clue && {
        participants: {
          ...(clue.audience === "table" && { $size: clue.recipients.length }),
          ...(clue.recipients.length > 0 && {
            $all: clue.recipients.map(({ userId, characterId }) => ({
              $elemMatch: { userId, characterId },
            })),
          }),
        },
      }),
    },
    {
      $inc: { _studioEpoch: 1 },
      $push: {
        _studioOps: receipt,
        ...(binding && { _studioNpcs: binding }),
        ...(clue && { _studioClues: clue }),
      },
      ...(pending && { $set: { _studioPending: pending } }),
    },
    { returnDocument: "after", projection: { _id: 1 } },
  );
  return saved ? { receipt, pending } : null;
}

export function registerStudioActions(ctx: Coc7Context, push: Coc7Push): void {
  const { app, storage } = ctx;
  const scenarios = storage.collection<Scenario>("coc7Scenarios");
  const prefix = "/api/v1/coc7/scenarios/:id/studio";
  const fields = {
    createdBy: 1,
    keeperId: 1,
    status: 1,
    startOperationId: 1,
    participants: 1,
    version: 1,
    _studio: 1,
    _studioClues: 1,
    _studioNpcs: 1,
    _studioPending: 1,
  };
  app.get(prefix + "/resources", async (req) => {
    const s = await scenarios.findOne(
      { _id: table(req), ...roomScope(req.user.id) },
      { projection: fields },
    );
    if (!s?._studio?.releaseId || !s.createdBy) throw missing();
    // Seat authorization and projection share this read. GET never drains the outbox.
    return { data: studioResources(s, req.user.id) };
  });

  async function execute(req: FastifyRequest, action: Action) {
    const { kind, input } = action;
    const tableId = table(req);
    const actorId = req.user.id;
    const operationId = input.operationId.toLowerCase();
    // Strict object schemas produce a fixed field order. Private audiences are sets.
    const body = {
      ...input,
      operationId,
      ...("recipientIds" in input && { recipientIds: [...input.recipientIds].sort() }),
    };
    const fingerprint = createHash("sha256")
      .update(JSON.stringify({ tableId, actorId, kind, body }))
      .digest("hex");
    const load = async (retry: boolean) => {
      const s = await scenarios.findOne(
        { _id: tableId, ...roomScope(actorId) },
        { projection: { ...fields, _studioOps: 1, _studioEpoch: 1 } },
      );
      if (!s?._studio?.releaseId || !s.createdBy) throw missing();
      if (s.keeperId !== actorId) {
        if (retry) throw stale();
        throw new ApiError(403, "STUDIO_ACCESS", "仅本桌守密人可以执行主持操作。");
      }
      return s;
    };
    const first = await load(false);
    if (!ctx.studio?.current) throw new ApiError(409, "STUDIO_MODULE", "该模块未启用剧本工作室。");
    let s = first;
    for (let attempt = 0; ; attempt++) {
      const prior = s._studioOps?.find((op) => op.operationId === operationId);
      if (prior) {
        if (prior.kind !== kind || prior.fingerprint !== fingerprint)
          throw new ApiError(409, "COC_OPERATION_CONFLICT", "操作编号已用于其他请求。");
        // A finished receipt is read-only, even after a chapter change or seal.
        // Do not dispatch somebody else's later pending action on its behalf.
        if (s._studioPending?.operationId !== operationId) return result(prior);
      }
      if (s.status !== "active")
        throw new ApiError(409, "COC_ROOM_CLOSED", "仅进行中的调查可以执行主持操作。");
      if (attempt >= 8) throw studioBusy();
      if (s._studioPending) {
        await flushStudio(storage, tableId, push, s._studioPending.operationId);
        s = await load(true);
        continue;
      }
      if (
        s.version !== first.version ||
        s.createdBy !== first.createdBy ||
        (kind === "clue" && s !== first && !sameSeats(first, s)) ||
        s._studio?.version !== input.version ||
        s._studio.releaseId !== first._studio?.releaseId ||
        s._studio.chapterId !== first._studio?.chapterId
      )
        throw stale();
      const current = await ctx.studio.current(req.user, tableId);
      if (
        current.version !== input.version ||
        current.releaseId !== s._studio.releaseId ||
        current.chapterId !== s._studio.chapterId
      )
        throw stale();
      const env = { storage, s, current };
      const plan = await prepare(env, action);
      const saved = await reserve(scenarios, env, plan, operationId, fingerprint);
      if (!saved) {
        s = await load(true);
        continue;
      }
      if (saved.pending) await flushStudio(storage, tableId, push, operationId);
      if (plan.kind === "clue") {
        push.changed(tableId, "room", {
          users: [actorId, ...plan.clue.recipients.map((p) => p.userId)],
        });
      }
      return result(saved.receipt);
    }
  }

  app.post(prefix + "/narrate", async (req) =>
    execute(req, {
      kind: "narrate",
      input: parse(studioActionRequests["POST /coc7/scenarios/{id}/studio/narrate"], req.body),
    }),
  );
  app.post(prefix + "/clues", async (req) =>
    execute(req, {
      kind: "clue",
      input: parse(studioActionRequests["POST /coc7/scenarios/{id}/studio/clues"], req.body),
    }),
  );
  app.post(prefix + "/npcs", async (req) =>
    execute(req, {
      kind: "npc",
      input: parse(studioActionRequests["POST /coc7/scenarios/{id}/studio/npcs"], req.body),
    }),
  );
}
