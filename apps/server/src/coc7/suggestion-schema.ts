import { z } from "zod";
import { sanityRequests } from "./sanity-schema.js";

const id = z.string().regex(/^[0-9a-f]{64}$/);
const kind = z.enum(["sanity", "item", "status"]);
const condition = z.enum(["normal", "unconscious", "dying", "dead"]);
const rollChannel = z.enum(["table", "whisper"]);
const version = z.int().nonnegative();
const note = z.string().trim().min(1).max(500);
const base = { suggestionId: id, operationId: z.uuid(), confirm: z.literal(true) };
const decision = { ...base, version, reason: note };
const sanity = sanityRequests["POST /coc7/scenarios/{id}/sanity/settle"].shape;

export const suggestionCommand = z.discriminatedUnion("action", [
  z.strictObject({ ...base, action: z.literal("ignore") }),
  z.strictObject({ ...base, action: z.literal("invite") }),
  z.strictObject({
    ...decision,
    action: z.literal("item"),
    name: z.string().trim().min(1).max(100),
    quantity: z.int().min(1).max(99999),
  }),
  z.strictObject({ ...decision, action: z.literal("status"), condition, major: z.boolean() }),
  z.strictObject({
    ...base,
    action: z.literal("sanity"),
    version,
    reason: sanity.reason,
    rollMessageId: z.uuid(),
    rollChannel,
    actualLoss: sanity.overrideLoss.unwrap(),
    sourceKey: sanity.sourceKey,
  }),
]);
export type SuggestionCommand = z.infer<typeof suggestionCommand>;

const lossNotes = { source: z.string(), success: z.string(), failure: z.string() };
const at = z.iso.datetime();
const roll = z.strictObject({
  rollMessageId: z.uuid(),
  rollChannel,
  value: z.int(),
  target: z.int(),
  success: z.boolean(),
  createdAt: at,
});
export const suggestionView = z.strictObject({
  suggestions: z.array(
    z.strictObject({
      id,
      kind,
      origin: z.string(),
      triggeredAt: at,
      state: z.enum(["pending", "invited", "ignored", "applied"]),
      characterId: z.uuid().optional(),
      characterName: z.string().optional(),
      version: version.optional(),
      san: z.int().optional(),
      freeSlots: z.int().optional(),
      currentCondition: condition.optional(),
      currentMajor: z.boolean().optional(),
      rolls: z.array(roll).optional(),
      source: z.string().optional(),
      success: z.string().optional(),
      failure: z.string().optional(),
      condition: condition.optional(),
      major: z.boolean().optional(),
      name: z.string().optional(),
      quantity: z.int().optional(),
    }),
  ),
  invitations: z.array(z.strictObject({ id, characterId: z.uuid(), ...lossNotes })),
});
export const suggestionResult = z.strictObject({
  state: z.enum(["ignored", "invited", "applied"]),
  hint: z.enum(["none", "permanent", "indefinite", "relapse", "int"]).optional(),
  slot: z.int().min(0).max(9).optional(),
  actualLoss: z.int().optional(),
});
export type SuggestionResult = z.infer<typeof suggestionResult>;
export const studioRecapView = z.strictObject({
  clues: z.array(
    z.strictObject({
      name: z.string(),
      detail: z.string(),
      audience: z.enum(["table", "private"]),
      createdAt: at,
    }),
  ),
  outcomes: z.array(z.strictObject({ kind, characterName: z.string(), createdAt: at })),
});
