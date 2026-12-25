import { z } from "zod";

const count = z.int().nonnegative();
const points = count.max(99);
const text = (max: number) => z.string().trim().max(max);
const sanCost = z
  .string()
  .trim()
  .regex(/^(?:\d{1,3}|(?:[1-9]|10)[Dd](?:[2-9]|[1-9]\d|100)(?:\+\d{1,2})?)$/);
const costs = { mpSpend: count.max(999), hpCost: count.max(999), sanCost };
const confirmation = {
  confirmOverflow: z.boolean().optional(),
  confirmZero: z.boolean().optional(),
};
const versioned = { operationId: z.uuid(), version: count };
const target = { characterId: z.uuid(), entryId: z.uuid() };
const base = { ...versioned, ...target };

// Owner knowledge is never an extension of the keeper's secret record.
export const mythosEntry = z.strictObject({
  id: z.uuid(),
  kind: z.enum(["spell", "tome"]),
  name: text(80).min(1),
  category: text(80).optional(),
  summary: text(500).optional(),
  time: text(80).optional(),
  mpSpend: costs.mpSpend.optional(),
  hpCost: costs.hpCost.optional(),
  powCost: points.optional(),
  sanCost: sanCost.optional(),
  cmiInitial: points.optional(),
  cmiFull: points.optional(),
  mythosRating: points.optional(),
});
export const mythosSecret = z.strictObject({
  ...target,
  trueName: text(80).optional(),
  hiddenCost: text(300).optional(),
  backlash: text(500).optional(),
  notes: text(500).optional(),
});
const result = z.strictObject({
  operationId: z.uuid(),
  entryId: z.uuid(),
  action: z.enum(["cast", "push", "initial_read", "full_study"]),
  mpPaid: count,
  hpPaid: count,
  powPaid: count,
  sanLoss: count,
  capLoss: count,
  gain: count,
  roll: z.int().min(1).max(100).optional(),
  passed: z.boolean().optional(),
  effective: z.boolean().optional(),
  severe: z.boolean().optional(),
  dayLoss: count.optional(),
  threshold: count.optional(),
});
const progress = z.strictObject({
  entryId: z.uuid(),
  verified: z.boolean(),
  attempts: count,
  mastered: z.boolean(),
  initialReads: count,
  fullStudies: count,
  requested: z.enum(["cast", "push"]).optional(),
  last: result.optional(),
});
const sheet = z.strictObject({
  characterId: z.uuid(),
  name: z.string(),
  version: count,
  hp: count,
  mp: count,
  san: count,
  pow: count,
  mythos: count,
  sanMax: count,
  entries: z.array(mythosEntry),
  progress: z.array(progress),
});
const character = "/coc7/characters/{id}/mythos";
const room = "/coc7/scenarios/{id}/mythos";
const cast = z.strictObject({
  ...base,
  ...costs,
  ...confirmation,
  powCost: points,
  confirmPow: z.boolean().optional(),
  push: z.boolean().optional(),
  decision: z.enum(["roll", "success", "failure"]).optional(),
});
const study = z.strictObject({
  ...base,
  stage: z.enum(["initial_read", "full_study"]),
  gain: points,
  sanCost,
});
const npcCast = z.strictObject({ ...versioned, npcId: z.uuid(), ...costs, ...confirmation });
const entries = z.strictObject({
  ...base,
  action: z.enum(["grant", "request", "cancel"]),
  entry: mythosEntry.optional(),
  push: z.boolean().optional(),
});
const library = z.strictObject({
  ...versioned,
  action: z.enum(["save", "remove"]),
  entryId: z.uuid(),
  entry: mythosEntry.optional(),
});
export const mythosRequests = {
  [`POST ${character}` as const]: library,
  [`POST ${room}/secrets` as const]: mythosSecret.extend({ operationId: z.uuid() }),
  [`POST ${room}/entries` as const]: entries,
  [`POST ${room}/cast` as const]: cast,
  [`POST ${room}/study` as const]: study,
  [`POST ${room}/npc-cast` as const]: npcCast,
};
const saved = z.object({ data: z.strictObject({ card: sheet, result: result.optional() }) });
export const mythosResponses = {
  [`GET ${character}` as const]: z.object({ data: sheet }),
  [`POST ${character}` as const]: z.object({ data: sheet }),
  [`GET ${room}` as const]: z.object({ data: z.strictObject({ cards: z.array(sheet) }) }),
  [`GET ${room}/secrets` as const]: z.object({
    data: z.strictObject({ secrets: z.array(mythosSecret) }),
  }),
  [`POST ${room}/secrets` as const]: z.object({ data: mythosSecret }),
  [`POST ${room}/entries` as const]: saved,
  [`POST ${room}/cast` as const]: saved,
  [`POST ${room}/study` as const]: saved,
  [`POST ${room}/npc-cast` as const]: z.object({
    data: z.strictObject({
      npcId: z.uuid(),
      version: count,
      hp: count,
      mp: count,
      san: count,
      sanLoss: count,
      effective: z.literal(true),
    }),
  }),
};
export type MythosEntry = z.infer<typeof mythosEntry>;
export type MythosSecret = z.infer<typeof mythosSecret>;
export type MythosSheet = z.infer<typeof sheet>;
export type MythosProgress = z.infer<typeof progress>;
export type MythosResult = z.infer<typeof result>;
export type CastCommand = z.infer<typeof cast>;
export type StudyCommand = z.infer<typeof study>;
export type NpcCastCommand = z.infer<typeof npcCast>;
export type EntryCommand = z.infer<typeof entries>;
export type LibraryCommand = z.infer<typeof library>;
