import type { FastifyRequest } from "fastify";
import { z } from "zod";
import { ApiError, type StudioExecution } from "../sdk/index.js";
import type { Card, Coc7Context, Scenario } from "./api.js";
import { roomScope } from "./closed-access.js";
import type { Coc7Push } from "./push.js";
import { normalizedSheet } from "./sheet.js";
import { hasStudioChapter } from "./studio.js";
import { suggestionRolls } from "./suggestion-effects.js";
import { decide, digest, finishSuggestion, replay, stale } from "./suggestion-journal.js";
import { suggestionCommand } from "./suggestion-schema.js";

export { finishSuggestion } from "./suggestion-journal.js";

type Seat = { userId: string; characterId: string };
type Proposal = Pick<StudioExecution, "effect" | "origin" | "triggeredAt"> & {
  id: string;
  seat?: Seat;
};

// A visible role is not evidence for somebody else's card. A slot can only
// narrow SAN witnesses. For an explicit item/status award it names the target.
function proposals(s: Scenario, executions: StudioExecution[]) {
  const result = new Map<string, Proposal>();
  for (const {
    instanceId,
    executionId,
    effect,
    witnesses,
    bindings,
    origin,
    triggeredAt,
  } of executions) {
    const id = (cardId?: string) =>
      digest([s._id, instanceId, executionId, effect.stepId, effect.id, cardId]);
    const targets =
      effect.slotId === undefined
        ? witnesses
        : bindings.filter(
            (b) =>
              b.slotId === effect.slotId &&
              (effect.kind !== "sanity" ||
                witnesses.some((w) => w.userId === b.userId && w.cardId === b.cardId)),
          );
    const base = { effect, origin, triggeredAt };
    if (!targets.length) result.set(id(), { ...base, id: id() });
    for (const target of targets) {
      const member = s.participants.find(
        (p) => `investigator:${p.characterId}` === target.cardId && p.userId === target.userId,
      );
      const seat = member && { userId: member.userId, characterId: member.characterId };
      const key = id(target.cardId);
      result.set(key, { ...base, id: key, seat });
    }
  }
  return result;
}

function invitationView(s: Scenario, userId: string) {
  const seat = s.participants.find((p) => p.userId === userId);
  if (!seat) return [];
  return Object.entries(s._suggestions ?? {}).flatMap(([id, row]) =>
    row.state === "invited" &&
    row.invitation &&
    row.userId === userId &&
    row.characterId === seat.characterId
      ? [{ id, characterId: seat.characterId, ...row.invitation }]
      : [],
  );
}

function notes(effect: StudioExecution["effect"]) {
  if (effect.kind === "sanity")
    return { source: effect.source, success: effect.success, failure: effect.failure };
  if (effect.kind === "status") return { condition: effect.condition, major: effect.major };
  return { name: effect.name, quantity: effect.quantity };
}

export async function registerSuggestions(ctx: Coc7Context, push: Coc7Push) {
  const { app, storage } = ctx;
  const scenarios = storage.collection<Scenario>("coc7Scenarios");
  const cards = storage.collection<Card>("coc7Characters");
  const path = "/api/v1/coc7/scenarios/:id/studio/suggestions";
  // Recover only existing charges, never turn pending suggestions into actions.
  for await (const row of scenarios.find(
    { status: "active", _suggestionBusy: { $exists: true } },
    { projection: { _id: 1 } },
  ))
    await finishSuggestion(storage, push, row._id);

  async function load(req: FastifyRequest, hostOnly: boolean) {
    const tableId = z.uuid().parse((req.params as { id: string }).id);
    const s = await scenarios.findOne({ _id: tableId, ...roomScope(req.user.id) });
    if (!s?._studio || !s.createdBy)
      throw new ApiError(404, "STUDIO_NOT_FOUND", "找不到本桌的剧本。");
    if ((hostOnly && s.keeperId !== req.user.id) || !hasStudioChapter(s, req.user.id))
      throw new ApiError(403, "STUDIO_ACCESS", "无权查看或处理本桌建议。");
    return s;
  }
  async function queue(req: FastifyRequest, s: Scenario) {
    if (!ctx.studio?.executions)
      throw new ApiError(409, "STUDIO_MODULE", "当前服务不支持实桌联动。");
    return proposals(s, await ctx.studio.executions(req.user, s._id));
  }

  app.get(path, async (req) => {
    const s = await load(req, false);
    if (s.status !== "active") return { data: { suggestions: [], invitations: [] } };
    if (s.keeperId !== req.user.id)
      return { data: { suggestions: [], invitations: invitationView(s, req.user.id) } };
    const rows = await queue(req, s);
    const ids = new Set(
      Array.from(rows.values(), (row) => row.seat?.characterId).filter((id): id is string => !!id),
    );
    const sheets = new Map(
      (ids.size
        ? await cards
            .find(
              {
                _id: { $in: [...ids] },
                enrollmentLocks: { $elemMatch: { scenarioId: s._id, phase: "enrolled" } },
              },
              {
                projection: {
                  ownerId: 1,
                  version: 1,
                  profile: 1,
                  combatStatus: 1,
                  "resources.san": 1,
                },
              },
            )
            .toArray()
        : []
      ).map((c) => [c._id, c]),
    );
    const rolls = new Map<string, Awaited<ReturnType<typeof suggestionRolls>>>();
    const suggestions = [];
    for (const { id, effect, origin, triggeredAt, seat } of rows.values()) {
      const state = s._suggestions?.[id]?.state ?? "pending";
      const row = { id, kind: effect.kind, origin, triggeredAt, state, ...notes(effect) };
      const c = seat && sheets.get(seat.characterId);
      if (!c || c.ownerId !== seat?.userId) {
        suggestions.push(row);
        continue;
      }
      const card = {
        ...row,
        characterId: c._id,
        characterName: c.profile.name,
        version: c.version,
      };
      if (effect.kind === "sanity") {
        if (state === "invited" && !rolls.has(c._id))
          rolls.set(c._id, await suggestionRolls(storage, { push }, s, c._id));
        suggestions.push({
          ...card,
          san: c.resources.san,
          ...(state === "invited" && { rolls: rolls.get(c._id) }),
        });
      } else if (effect.kind === "item") {
        suggestions.push({
          ...card,
          freeSlots: normalizedSheet(c.profile).backpack.items.filter((x) => !x).length,
        });
      } else {
        suggestions.push({
          ...card,
          currentCondition: c.combatStatus?.condition ?? "normal",
          currentMajor: c.combatStatus?.major ?? false,
        });
      }
    }
    // Do not hand a late reply containing private card data to a former keeper.
    if (
      !(await scenarios.findOne(
        { _id: s._id, keeperId: req.user.id, status: "active", version: s.version },
        { projection: { _id: 1 } },
      ))
    )
      stale();
    return { data: { suggestions, invitations: [] } };
  });

  app.post(path, async (req) => {
    const command = suggestionCommand.parse(req.body);
    command.operationId = command.operationId.toLowerCase();
    let s = await load(req, true);
    const fingerprint = digest([s._id, req.user.id, command]);
    if (s._suggestionBusy) {
      await finishSuggestion(storage, push, s._id);
      s = await load(req, true);
    }
    if (s.status !== "active")
      throw new ApiError(409, "COC_ROOM_CLOSED", "仅进行中的调查可以处理建议。");
    const prior = replay(s, command, fingerprint);
    if (prior) return { data: prior };
    if (s._suggestionBusy) stale();
    const row = (await queue(req, s)).get(command.suggestionId);
    if (!row) stale();
    const saved = await decide(storage, push, s, command, fingerprint, row.effect, row.seat);
    return { data: saved ?? replay(await load(req, true), command, fingerprint) ?? stale() };
  });
}
