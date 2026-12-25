import { z } from "zod";
import { channelBody } from "../sdk/index.js";

const operationId = z.uuid();
const count = z.int().nonnegative();
const note = z.string().trim().max(500).optional();
const command = { operationId, version: count };
const loss = z
  .string()
  .trim()
  .regex(/^(?:\d{1,3}|(?:[1-9]|10)[Dd](?:[2-9]|[1-9]\d|100)(?:\+\d{1,2})?)$/);
const settle = {
  ...command,
  characterId: z.uuid(),
  rollMessageId: z.uuid().optional(),
  successLoss: loss,
  failureLoss: loss,
  sourceKey: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[^.$]+$/)
    .optional(),
  sourceCap: count.max(999).optional(),
  overrideLoss: count.max(999).optional(),
  reason: note,
};
const duration = z.union([z.int().min(1).max(999), z.literal("roll")]).optional();
const mode = z.enum([
  "lucid",
  "temporary_active",
  "temporary_latent",
  "indefinite_active",
  "indefinite_latent",
  "permanent",
]);
const kind = z.enum(["realtime", "summary"]);
const conditions = z.array(z.string().trim().min(1).max(80)).max(20);
const base = "/coc7/scenarios/{id}";
const prompts = `POST ${base}/sanity/prompts` as const;
const publicLoss = `POST ${base}/sanity/settle` as const;
const privateLoss = `POST ${base}/whispers/{peerId}/sanity/settle` as const;
const madness = `POST ${base}/characters/{cid}/madness` as const;
const reality = `POST ${base}/characters/{cid}/reality-check` as const;

export const sanityRequests = {
  [prompts]: z.strictObject({
    operationId,
    characterIds: z.array(z.uuid()).min(1).max(100),
    audience: z.enum(["channel", "whisper"]),
    text: note,
    ...channelBody,
  }),
  [publicLoss]: z.strictObject({ ...settle, ...channelBody }),
  [privateLoss]: z.strictObject(settle),
  [madness]: z.strictObject({
    ...command,
    mode: mode.optional(),
    checkInt: z.boolean().optional(),
    drawSymptom: z.boolean().optional(),
    totalHours: duration,
    elapsedHours: count.max(9999).optional(),
    boutKind: kind.optional(),
    duration,
    conditions: conditions.optional(),
    dayStartSan: count.max(99).optional(),
    dayLoss: count.max(9999).optional(),
    audience: z.enum(["keeper", "whisper", "channel"]).optional(),
    text: note,
    reason: note,
    ...channelBody,
  }),
  [reality]: z.strictObject(command),
};

const day = { gameDay: z.int().positive(), dayStartSan: count, dayLoss: count };
const summary = z.strictObject({
  ...day,
  threshold: count,
  mode,
  conditions,
  history: z.array(z.strictObject(day)),
  episode: z.strictObject({ totalHours: count.optional(), elapsedHours: count }).optional(),
  bout: z.strictObject({ kind, rounds: count.optional(), hours: count.optional() }).optional(),
});
const view = summary.extend({
  characterId: z.uuid(),
  version: count,
  san: count,
  sourceLosses: z.record(z.string(), count).optional(),
});
const result = z.strictObject({
  card: view,
  messageId: z.uuid().optional(),
  value: count.optional(),
  target: count.optional(),
  success: z.boolean().optional(),
  rawLoss: count.optional(),
  suggestedLoss: count.optional(),
  actualLoss: count.optional(),
  before: count.optional(),
  hint: z
    .enum(["permanent", "indefinite", "relapse", "int", "temporary", "suppressed", "none"])
    .optional(),
});
const receipt = z.object({ data: result });
export const sanityResponses = {
  [`GET ${base}/sanity`]: z.object({
    data: z.strictObject({ gameDay: day.gameDay, cards: z.array(view) }),
  }),
  [prompts]: z.object({ data: z.strictObject({ messageIds: z.array(z.uuid()) }) }),
  [publicLoss]: receipt,
  [privateLoss]: receipt,
  [madness]: receipt,
  [reality]: receipt,
};

export type SanitySnapshot = z.infer<typeof summary>;
export type SanityView = z.infer<typeof view>;
export type SanityResult = z.infer<typeof result>;
export type SettleCommand = z.infer<(typeof sanityRequests)[typeof publicLoss]>;
export type MadnessCommand = z.infer<(typeof sanityRequests)[typeof madness]>;
export type PromptCommand = z.infer<(typeof sanityRequests)[typeof prompts]>;
