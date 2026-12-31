import { createHash } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { z } from "zod";
import { ApiError, project, shapeOf, type ModuleStorage } from "../sdk/index.js";
import type { Scenario } from "./api.js";
import { roomScope } from "./closed-access.js";
import { applyEffect, chaseOptions, prepareEffect, type ChaseEffect } from "./chase-roster.js";
import { startChase, stepChase } from "./chase-rules.js";
import {
  chaseRequests,
  chaseResponses,
  type ChaseCommand,
  type ChaseStart,
  type ChaseView,
} from "./chase-schema.js";
import type { PlayAccess } from "./play.js";
import { percentile } from "./rolls.js";

export type PendingChaseEffect = {
  effect: ChaseEffect;
  hash: string;
  next: ChaseView;
};

const viewFields = shapeOf(chaseResponses["GET /coc7/scenarios/{id}/chase"]);
const optionFields = shapeOf(chaseResponses["GET /coc7/scenarios/{id}/chase/options"]);

function forbidden(): never {
  throw new ApiError(403, "COC_CHASE_FORBIDDEN", "仅限本桌守密人或获准的调查员本人。");
}
function stale(): never {
  throw new ApiError(409, "COC_CHASE_CONFLICT", "追逐、角色或场次状态已变化，请刷新后重试。");
}
function parse<T>(schema: z.ZodType<T>, req: FastifyRequest) {
  const result = schema.safeParse(req.body);
  if (!result.success) throw new ApiError(400, "COC_CHASE_INPUT", "请核对追逐参数及操作编号。");
  return result.data;
}

// Only the seated investigator is "mine". A keeper's authority is a separate permission,
// not ownership of everyone on the track. Stored views are never personalized.
function owned(s: Scenario, userId: string) {
  return s.participants
    .filter((p) => p.userId === userId)
    .map((p) => `investigator:${p.characterId}`);
}
function view(s: Scenario, userId: string) {
  const chase = s._chase ?? null;
  const mine = owned(s, userId);
  const result = project({ data: { chase } }, viewFields) as { data: { chase: ChaseView | null } };
  for (const u of result.data.chase?.units ?? [])
    for (const p of [u.driver, ...u.passengers]) p.mine = mine.includes(p.key);
  return result;
}

// GET, command retries, opening combat and sealing can all encounter the same interrupted
// charge. Share in-flight work, not HTTP responses; a later attempt always rechecks its slot.
const flushing = new Map<string, Promise<void>>();
export async function flushChase(
  storage: ModuleStorage,
  s: Scenario,
  a?: PlayAccess,
): Promise<void> {
  const pending = s._chaseEffect;
  if (!pending) return;
  const { effect, hash, next } = pending;
  const { attempt } = effect;
  const running = flushing.get(attempt);
  if (running) return running;
  const tables = storage.collection<Scenario>("coc7Scenarios");
  const slot = { _id: s._id, "_chaseEffect.effect.attempt": attempt };
  async function finish() {
    if (!(await tables.findOne(slot, { projection: { _id: 1 } }))) return;
    // A thrown storage error leaves the journal intact. A definitive rejection releases
    // only this attempt; the same operation number alone cannot identify a reservation.
    const applied = await applyEffect(storage, s, effect);
    const saved = await tables.updateOne(slot, {
      ...(applied && { $set: { _chase: next, [`_chaseOps.${effect.operationId}`]: hash } }),
      $unset: { _chaseEffect: "" },
    });
    if (!applied || !saved.matchedCount || !a) return;
    if (effect.actor.startsWith("investigator:")) await a.cardChanged(effect.actor.split(":")[1]);
    else {
      a.push.changed(s._id, "npcs", "secrets");
      a.push.changed(s._id, "room");
    }
  }
  const task = finish();
  flushing.set(attempt, task);
  try {
    await task;
  } finally {
    flushing.delete(attempt);
  }
}

export async function registerChase(app: FastifyInstance, storage: ModuleStorage, a: PlayAccess) {
  const tables = storage.collection<Scenario>("coc7Scenarios");
  const prefix = "/api/v1/coc7/scenarios/:id/chase";
  for await (const s of tables.find({ _chaseEffect: { $exists: true } }))
    await flushChase(storage, s, a);
  await a.dice.recover(tables);

  async function table(req: FastifyRequest, keeperOnly = false) {
    const id = (req.params as { id: string }).id;
    async function load() {
      const s = await tables.findOne({ _id: id, ...roomScope(req.user.id) });
      if (!s) throw new ApiError(404, "COC_CHASE_NOT_FOUND", "未找到追逐所在剧本。");
      if (s.keeperId !== req.user.id && (keeperOnly || !owned(s, req.user.id).length)) forbidden();
      if (s.status === "recruiting") stale();
      return s;
    }
    let s = await load();
    if (s._chaseEffect) {
      await flushChase(storage, s, a);
      s = await load();
    }
    if (s._pendingDice?.length) await a.dice.settleCommitted(tables, id);
    return s;
  }

  app.get(prefix, async (req) => view(await table(req), req.user.id));
  app.get(prefix + "/options", async (req) => {
    const s = await table(req, true);
    if (s.status !== "active") stale();
    return project({ data: { options: await chaseOptions(storage, s) } }, optionFields);
  });

  async function write(req: FastifyRequest, b: ChaseStart | ChaseCommand) {
    const user = req.user.id;
    const start = !("action" in b);
    const s = await table(req, start);
    const hash = createHash("sha256")
      .update(JSON.stringify([s._id, user, b]))
      .digest("hex");
    const receipt = `_chaseOps.${b.operationId}`;
    function replay(latest: Scenario) {
      const saved = latest._chaseOps?.[b.operationId];
      if (saved === undefined) return false;
      if (saved !== hash)
        throw new ApiError(409, "COC_OPERATION_CONFLICT", "操作编号已用于其他请求。");
      return true;
    }
    if (replay(s)) return view(s, user);
    if (s.status !== "active" || s._combat || s._chaseEffect) stale();
    const old = s._chase;
    const allowed = s.keeperId === user ? null : owned(s, user);
    const batch = a.dice.batch();
    let next: ChaseView;
    if (start) {
      if (old?.status === "active") stale();
      next = startChase(b, await chaseOptions(storage, s));
    } else {
      if (old?.status !== "active" || old.id !== b.chaseId || old.version !== b.version) stale();
      if (allowed && b.action === "add") forbidden();
      const options =
        b.action === "speed" || b.action === "add" ? await chaseOptions(storage, s) : [];
      next = stepChase(old, b, options, allowed, (target) => {
        const context = { tableId: s._id, actorId: user, visibility: "table" as const };
        const { value, level } = percentile(
          batch,
          context,
          target,
          "regular",
          0,
          "追逐 · 速度检定",
        ).result;
        return { value, level };
      });
    }
    const filter = {
      _id: s._id,
      status: "active" as const,
      keeperId: s.keeperId,
      ...(allowed && {
        $and: allowed.map((key) => ({
          participants: { $elemMatch: { userId: user, characterId: key.split(":")[1] } },
        })),
      }),
      _combat: { $exists: false },
      _combatEpoch: s._combatEpoch ?? { $exists: false },
      _chaseEffect: { $exists: false },
      [receipt]: { $exists: false },
      ...(old
        ? { "_chase.id": old.id, "_chase.version": old.version }
        : { _chase: { $exists: false } }),
    };
    if (!start && b.action === "effect") {
      if (allowed) forbidden();
      let effect: ChaseEffect;
      try {
        effect = await prepareEffect(storage, s, b);
      } catch (error) {
        // Another server may have charged this very operation since we read the table.
        // Finish its journal and verify the caller's receipt before reporting a conflict.
        if (error instanceof ApiError && error.status === 409) {
          const latest = await table(req, true);
          if (replay(latest)) return view(latest, user);
        }
        throw error;
      }
      const journal = { effect, hash, next };
      const held = await tables.findOneAndUpdate(
        {
          ...filter,
          _mythosBusy: { $exists: false },
          _suggestionBusy: { $exists: false },
          _recovery: { $exists: false },
          _recoveryEpoch: s._recoveryEpoch ?? { $exists: false },
        },
        { $set: { _chaseEffect: journal }, $inc: { _recoveryEpoch: 1 } },
        { returnDocument: "after" },
      );
      if (held) await flushChase(storage, held, a);
    } else {
      const saved = await tables.findOneAndUpdate(
        filter,
        {
          $set: { _chase: next, [receipt]: hash },
          ...(batch.drafts.length && { $push: { _pendingDice: { $each: batch.drafts } } }),
        },
        { returnDocument: "after" },
      );
      if (saved) {
        if (batch.drafts.length) await a.dice.settleCommitted(tables, s._id);
        a.push.changed(s._id, "room");
        return view(saved, user);
      }
    }
    const latest = await table(req, start);
    if (!replay(latest)) stale();
    return view(latest, user);
  }

  // Don't draft a second roll or prepare a stale charge for a concurrent retry. Each caller
  // still checks its own permissions, fingerprint and projection against the current table.
  const running = new Map<string, Promise<unknown>>();
  async function submit(req: FastifyRequest, b: ChaseStart | ChaseCommand) {
    const run = () => write(req, b);
    const task = (running.get(b.operationId) ?? Promise.resolve()).then(run, run);
    running.set(b.operationId, task);
    try {
      return await task;
    } finally {
      if (running.get(b.operationId) === task) running.delete(b.operationId);
    }
  }
  app.post(prefix + "/start", (req) =>
    submit(req, parse(chaseRequests["POST /coc7/scenarios/{id}/chase/start"], req)),
  );
  app.post(prefix + "/commands", (req) =>
    submit(req, parse(chaseRequests["POST /coc7/scenarios/{id}/chase/commands"], req)),
  );
}
