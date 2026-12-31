import type { FastifyInstance, FastifyRequest } from "fastify";
import { createHash, randomUUID } from "node:crypto";
import { ApiError, type ModuleStorage } from "../sdk/index.js";
import type { Card, Scenario } from "./api.js";
import { applyBatchGrowth, prepareGrowth, type GrowthSelection } from "./experience-growth.js";
import { isKeeper } from "./hosts.js";
import { applyDay, dayBusy, publishDay, reserveDay, stale } from "./intermission-day.js";
import { intermissionRequests, type BatchRequest, type BatchView } from "./intermission-schema.js";
import type { PlayAccess } from "./play.js";

type Item = BatchView["cards"][number] & {
  ownerId: string;
  operationId: string;
  version: number;
  selection?: GrowthSelection;
  attempt: number;
};
type Batch = Omit<BatchView, "operationId" | "cards"> & {
  _id: string;
  scenarioId: string;
  cards: Item[];
  requests: { id: string; hash: string }[];
};
type Action = Batch["action"];

function view(batch: Batch): BatchView {
  return {
    operationId: batch._id,
    action: batch.action,
    complete: batch.complete,
    ...(batch.day && { day: batch.day }),
    cards: batch.cards.map(({ characterId, status, skillIds, results }) => ({
      characterId,
      status,
      ...(skillIds && { skillIds }),
      ...(results && { results }),
    })),
  };
}

function invalid(): never {
  throw new ApiError(400, "COC_BATCH_TARGETS", "请核对本桌调查员、选中技能及待续办名单。");
}
function conflict(): never {
  throw new ApiError(409, "COC_OPERATION_CONFLICT", "此编号已用于其他操作。");
}

async function freeze(
  storage: ModuleStorage,
  s: Scenario,
  body: Exclude<BatchRequest, { resumeOf: string }>,
) {
  if ("gameDay" in body && body.cards.length !== s.participants.length) invalid();
  const live = await storage
    .collection<Card>("coc7Characters")
    .find({
      _id: { $in: body.cards.map((c) => c.characterId) },
      "enrollmentLocks.scenarioId": s._id,
    })
    .toArray();
  return body.cards.map((input): Item => {
    const { characterId, version } = input;
    const card = live.find((c) => c._id === characterId);
    if (
      !card ||
      !s.participants.some((p) => p.characterId === characterId && p.userId === card.ownerId)
    )
      invalid();
    const item: Item = {
      characterId,
      ownerId: card.ownerId,
      operationId: randomUUID(),
      version,
      status: card.version === version ? "pending" : "conflict",
      attempt: 0,
    };
    if ("skillIds" in input) {
      if (new Set(input.skillIds).size !== input.skillIds.length) invalid();
      item.skillIds = input.skillIds;
      try {
        item.selection = prepareGrowth(card, s._id, input.skillIds);
      } catch (err) {
        if (!(err instanceof ApiError && err.code === "COC_GROWTH_SKIPPED")) throw err;
        item.status = "skipped";
      }
    }
    return item;
  });
}

export async function registerIntermission(
  app: FastifyInstance,
  storage: ModuleStorage,
  a: PlayAccess,
) {
  const batches = storage.collection<Batch>("coc7Intermissions");
  // Initial and follow-up numbers share one namespace. The receipt and the change
  // from conflict to pending are one write, including on standalone MongoDB.
  await batches.createIndex({ "requests.id": 1 }, { unique: true });
  await batches.createIndex({ scenarioId: 1, complete: 1 });
  async function current(req: FastifyRequest) {
    const s = await a.loadScenario((req.params as { id: string }).id, req);
    if (!isKeeper(s, req.user))
      throw new ApiError(403, "COC_KEEPER", "仅本桌守密人可办理幕间批次。");
    if (s.status !== "active")
      throw new ApiError(409, "COC_ROOM_CLOSED", "仅进行中的剧本可办理幕间批次。");
    return s;
  }
  const base = "/api/v1/coc7/scenarios/:id";
  app.get(base + "/intermission", async (req) => {
    const s = await current(req);
    const items = await batches
      .find({
        scenarioId: s._id,
        complete: false,
        $or: [
          { action: "growth" },
          ...(s._dayTransition ? [{ _id: s._dayTransition.operationId }] : []),
        ],
      })
      .toArray();
    return { data: { gameDay: s._gameDay ?? 1, items: items.map(view) } };
  });

  async function obtain(s: Scenario, action: Action, body: BatchRequest): Promise<Batch> {
    const receipt = {
      id: body.operationId,
      hash: createHash("sha256")
        .update(JSON.stringify([action, s._id, s.keeperId, body]))
        .digest("hex"),
    };
    const prior = async () => {
      const b = await batches.findOne({ "requests.id": receipt.id });
      if (b && !b.requests.some((r) => r.id === receipt.id && r.hash === receipt.hash)) conflict();
      return b;
    };
    const known = await prior();
    if (known) return known;
    if (new Set(body.cards.map((c) => c.characterId)).size !== body.cards.length) invalid();
    try {
      if ("resumeOf" in body) {
        const parent = await batches.findOne({ _id: body.resumeOf, scenarioId: s._id, action });
        if (!parent) invalid();
        // Only confirmed conflicts may take a new version. Never rebuild a growth
        // selection here: sources added meanwhile belong to a later check.
        const cards = parent.cards.map((item) => {
          const target = body.cards.find((c) => c.characterId === item.characterId);
          if (!target) return item;
          if (item.status !== "conflict") invalid();
          const skip = "skip" in target && target.skip;
          return {
            ...item,
            version: target.version,
            attempt: item.attempt + 1,
            status: skip ? ("skipped" as const) : ("pending" as const),
          };
        });
        if (body.cards.some((c) => !cards.some((item) => item.characterId === c.characterId)))
          invalid();
        const next = await batches.findOneAndUpdate(
          {
            _id: parent._id,
            cards: parent.cards,
            complete: false,
            "requests.id": { $ne: receipt.id },
          },
          { $set: { cards }, $push: { requests: receipt } },
          { returnDocument: "after" },
        );
        return next ?? (await prior()) ?? stale();
      }
      if ("gameDay" in body) {
        if (body.gameDay !== (s._gameDay ?? 1)) stale();
        if (s._dayTransition) dayBusy();
      }
      const batch: Batch = {
        _id: receipt.id,
        scenarioId: s._id,
        action,
        complete: false,
        ...("gameDay" in body && { day: body.gameDay + 1 }),
        cards: await freeze(storage, s, body),
        requests: [receipt],
      };
      await batches.insertOne(batch);
      return batch;
    } catch (err) {
      // A parallel submit can win while this request is reading the original
      // selection, or between its first lookup and the unique-index write.
      const winner = await prior();
      if (winner) return winner;
      throw err;
    }
  }

  async function run(req: FastifyRequest, action: Action, body: BatchRequest) {
    const s = await current(req);
    const batch = await obtain(s, action, body);
    if (batch.complete) return { data: view(batch) };
    const reload = async () => (await batches.findOne({ _id: batch._id })) ?? stale();
    const finished = (b: Batch) =>
      b.cards.every((c) => c.status === "done" || c.status === "skipped");
    if (batch.day && !finished(batch)) {
      try {
        await reserveDay(storage, s, batch._id, batch.day);
      } catch (err) {
        // This request may have been overtaken all the way to publication.
        if (!finished(await reload())) throw err;
      }
    }
    for (const [i, item] of batch.cards.entries()) {
      if (item.status !== "pending") continue;
      const latest = await current(req);
      if (
        !latest.participants.some(
          (p) => p.characterId === item.characterId && p.userId === item.ownerId,
        )
      )
        stale();
      if (batch.day && latest._dayTransition?.operationId !== batch._id) {
        if (finished(await reload())) break;
        stale();
      }
      const next = { ...item };
      try {
        if (batch.day) await applyDay(storage, latest, batch.day, item);
        else {
          const result = await applyBatchGrowth(storage, a, latest, {
            cardId: item.characterId,
            version: item.version,
            operationId: item.operationId,
            actorId: req.user.id,
            actorName: req.user.displayName,
            selection: item.selection!,
          });
          next.results = result.results;
        }
        next.status = "done";
      } catch (err) {
        if (!(err instanceof ApiError)) throw err;
        if (err.code === "COC_STALE") next.status = "conflict";
        else if (!batch.day && ["COC_GROWTH_SKIPPED", "COC_GROWTH_CAP"].includes(err.code))
          next.status = "skipped";
        else throw err;
      }
      // A concurrent retry may already have advanced to another attempt. Do not
      // let a delayed conflict overwrite that attempt or another card's result.
      await batches.updateOne(
        { _id: batch._id, [`cards.${i}.attempt`]: item.attempt, [`cards.${i}.status`]: "pending" },
        { $set: { [`cards.${i}`]: next } },
      );
    }
    const progress = await reload();
    const latest = await current(req);
    if (!progress.complete && finished(progress)) {
      if (progress.day) await publishDay(storage, latest, progress._id, progress.day);
      const done = await batches.updateOne(
        { _id: progress._id, complete: false },
        { $set: { complete: true } },
      );
      progress.complete = true;
      if (done.modifiedCount) a.push.changed(s._id, "room");
    }
    return { data: view(progress) };
  }
  app.post(base + "/intermission/growth", (req) =>
    run(
      req,
      "growth",
      intermissionRequests["POST /coc7/scenarios/{id}/intermission/growth"].parse(req.body),
    ),
  );
  app.post(base + "/sanity/new-day", (req) =>
    run(
      req,
      "new-day",
      intermissionRequests["POST /coc7/scenarios/{id}/sanity/new-day"].parse(req.body),
    ),
  );
}
