import { z } from "zod";

const target = z.strictObject({ characterId: z.uuid(), version: z.int().nonnegative() });
const skillIds = z.array(z.string().trim().min(1).max(50)).min(1).max(90);
const operationId = z.uuid();
const resume = z.strictObject({ operationId, resumeOf: z.uuid(), cards: z.array(target).max(30) });
const growth = z.union([
  z.strictObject({
    operationId,
    cards: z.array(target.extend({ skillIds })).min(1).max(30),
  }),
  resume.extend({ cards: z.array(target.extend({ skip: z.literal(true).optional() })).max(30) }),
]);
const day = z.union([
  z.strictObject({
    operationId,
    gameDay: z
      .int()
      .positive()
      .max(Number.MAX_SAFE_INTEGER - 1),
    cards: z.array(target).min(1).max(30),
  }),
  resume,
]);
export const intermissionRequests = {
  "POST /coc7/scenarios/{id}/intermission/growth": growth,
  "POST /coc7/scenarios/{id}/sanity/new-day": day,
};
export type BatchRequest = z.infer<typeof growth> | z.infer<typeof day>;

const result = z.strictObject({
  skillId: z.string(),
  check: z.int().min(1).max(100),
  gain: z.int().nonnegative(),
  before: z.int(),
  after: z.int(),
  sanDice: z.array(z.int().min(1).max(6)),
  san: z.int(),
});
const batch = z.strictObject({
  operationId,
  action: z.enum(["growth", "new-day"]),
  complete: z.boolean(),
  day: z.int().positive().optional(),
  cards: z.array(
    z.strictObject({
      characterId: z.uuid(),
      status: z.enum(["done", "conflict", "pending", "skipped"]),
      skillIds: skillIds.optional(),
      results: z.array(result).optional(),
    }),
  ),
});
export type BatchView = z.infer<typeof batch>;
export const intermissionResponses = {
  "GET /coc7/scenarios/{id}/intermission": z.object({
    data: z.strictObject({ gameDay: z.int().positive(), items: z.array(batch) }),
  }),
  "POST /coc7/scenarios/{id}/intermission/growth": z.object({ data: batch }),
  "POST /coc7/scenarios/{id}/sanity/new-day": z.object({ data: batch }),
};
