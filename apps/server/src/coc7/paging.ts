import type { Collection, Filter } from "mongodb";
import { z } from "zod";
import { ApiError, isPlatformGm, type AuthUser } from "../sdk/index.js";
import type { Card, Scenario } from "./api.js";
import { visibleCardViews } from "./character-view.js";
import { canApply, listedScenarios, scenarioSeats } from "./closed-access.js";
import { statKeys } from "./rules.js";

// A cursor is only a position, never a source of filters or permissions. Both keys are
// immutable, so even an insertion above the page or a removed boundary row is harmless.
const cursor = z
  .base64url()
  .min(1)
  .max(512)
  .transform((value) => {
    const bytes = Buffer.from(value, "base64url");
    if (bytes.toString("base64url") !== value) return null;
    try {
      return JSON.parse(bytes.toString()) as unknown;
    } catch {
      return null;
    }
  })
  .pipe(z.tuple([z.iso.datetime().nullable(), z.string().min(1).max(128)]));
const pagination = {
  cursor: cursor.optional(),
  limit: z
    .string()
    .regex(/^[1-9]\d{0,2}$/)
    .transform(Number)
    .pipe(z.int().max(100))
    .default(30),
  q: z
    .string()
    .trim()
    .max(100)
    .refine((q) => !q.includes("\0"))
    .optional(),
};
const cardQuery = z.strictObject({
  ...pagination,
  scope: z.enum(["all", "mine"]).default("all"),
  scenarioId: z.uuid().optional(),
});
const scenarioQuery = z.strictObject({
  ...pagination,
  scope: z.enum(["all", "mine", "keeper", "player"]).default("all"),
  status: z.enum(["recruiting", "active", "completed"]).optional(),
});
const order = { createdAt: -1, _id: -1 } as const;

// The ordinary table views need the cursor's presence, not the private handbook.
export const scenarioListProjection = {
  _invites: 0,
  _roomCode: 0,
  "_snapshot.cards": 0,
  _combat: 0,
  _recovery: 0,
  _freeRolls: 0,
  _studioOps: 0,
  _studioNpcs: 0,
  _studioClues: 0,
  _studioPending: 0,
  _studioEpoch: 0,
  _studioMapUntil: 0,
  _suggestions: 0,
  _suggestionBusy: 0,
  _suggestionEpoch: 0,
  _resubmission: 0,
  _copyJoins: 0,
};

function before([at, id]: z.infer<typeof cursor>) {
  // Old documents without a timestamp sort last but do not match $lt on a BSON date.
  const undated = { createdAt: { $exists: false } };
  if (at === null) return { ...undated, _id: { $lt: id } };
  const createdAt = new Date(at);
  return { $or: [{ createdAt: { $lt: createdAt } }, { createdAt, _id: { $lt: id } }, undated] };
}

function search(q: string, fields: string[]) {
  const term = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
  return { $or: [{ _id: q }, ...fields.map((field) => ({ [field]: term }))] };
}

function page<T extends { _id: string; createdAt: Date }>(rows: T[], limit: number) {
  const last = rows[limit - 1];
  const nextCursor =
    rows.length > limit
      ? Buffer.from(JSON.stringify([last.createdAt, last._id])).toString("base64url")
      : null;
  return { items: rows.slice(0, limit), nextCursor };
}

// Match the card checks in join/eligibility *before* applying the page limit. A card may
// play at several tables; only a start in progress temporarily prevents another enrollment.
function eligible(s: Scenario): Filter<Card> {
  const random = { method: "random" } as const;
  const total = { $add: statKeys.map((key) => `$stats.${key}`) };
  return {
    "editLocks.phase": { $ne: "starting" },
    ...(s.pointBuy
      ? { $or: [random, { method: "point_buy", $expr: { $lte: [total, s.pointCap ?? 0] } }] }
      : random),
  };
}

export function historyQueries(cards: Collection<Card>, scenarios: Collection<Scenario>) {
  return {
    async cardPage(user: AuthUser, query: unknown, admitted?: (id: string) => Promise<boolean>) {
      const { scope, scenarioId, q, cursor, limit } = cardQuery.parse(query);
      const filters: Filter<Card>[] = [];
      if (scenarioId || scope === "mine" || !isPlatformGm(user)) filters.push({ ownerId: user.id });
      if (scenarioId) {
        const scenario = await scenarios.findOne(
          { _id: scenarioId },
          {
            projection: {
              pointBuy: 1,
              pointCap: 1,
              status: 1,
              visibility: 1,
              keeperId: 1,
              "participants.userId": 1,
            },
          },
        );
        if (!scenario || !(await canApply(scenario, user.id, admitted)))
          throw new ApiError(404, "COC_SCENARIO", "剧本不存在。");
        filters.push(eligible(scenario));
      }
      if (q) filters.push(search(q, ["profile.name", "ownerName"]));
      if (cursor) filters.push(before(cursor));
      const rows = await cards
        .find(filters.length ? { $and: filters } : {})
        .sort(order)
        .limit(limit + 1)
        .toArray();
      const { items, nextCursor } = page(rows, limit);
      return { items: await visibleCardViews(scenarios, items, user.id), nextCursor };
    },
    async scenarioPage(user: AuthUser, query: unknown) {
      const { scope, status, q, cursor, limit } = scenarioQuery.parse(query);
      const filters: Filter<Scenario>[] = [];
      if (scope === "keeper") filters.push({ keeperId: user.id });
      if (scope === "player") filters.push({ "participants.userId": user.id });
      if (scope === "mine") filters.push({ $or: scenarioSeats(user.id) });
      if (scope === "all") filters.push(listedScenarios(user.id));
      if (status) filters.push({ status });
      if (q) filters.push(search(q, ["title", "keeperName"]));
      if (cursor) filters.push(before(cursor));
      const rows = await scenarios
        .find({ $and: filters }, { projection: scenarioListProjection })
        .sort(order)
        .limit(limit + 1)
        .toArray();
      return page(rows, limit);
    },
    async currentCardNames(list: Scenario[]) {
      const ids = list.flatMap((s) =>
        s.status === "completed" ? [] : s.participants.map((p) => p.characterId),
      );
      if (!ids.length) return [];
      return cards
        .find(
          { _id: { $in: [...new Set(ids)] } },
          { projection: { _id: 1, version: 1, "profile.name": 1 } },
        )
        .toArray();
    },
  };
}
