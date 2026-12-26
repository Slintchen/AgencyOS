import { z } from "zod";

const root = "/coc7/scenarios/{id}/studio";
const base = {
  version: z.int().nonnegative(),
  operationId: z.uuid(),
  confirm: z.literal(true),
};
// A manuscript key is opaque, not a UUID. Reject outer whitespace instead of changing the key.
const resourceId = z
  .string()
  .min(1)
  .max(256)
  .regex(/^\S(?:[\s\S]*\S)?$/);
const recipientIds = z
  .array(z.uuid())
  .min(1)
  .max(30)
  .refine((ids) => new Set(ids).size === ids.length)
  .meta({ uniqueItems: true });
const narrate = z.strictObject(base);
const give = z.discriminatedUnion("audience", [
  z.strictObject({ ...base, resourceId, audience: z.literal("table") }),
  z.strictObject({ ...base, resourceId, audience: z.literal("private"), recipientIds }),
]);
const npc = z.discriminatedUnion("mode", [
  z.strictObject({ ...base, resourceId, mode: z.literal("link"), npcId: z.uuid() }),
  z.strictObject({
    ...base,
    resourceId,
    mode: z.literal("create"),
    name: z.string().trim().min(1).max(80),
    description: z.string().trim().max(6000).optional(),
  }),
]);
export const studioActionRequests = {
  [`POST ${root}/narrate` as const]: narrate,
  [`POST ${root}/clues` as const]: give,
  [`POST ${root}/npcs` as const]: npc,
};

const clue = z.strictObject({
  id: z.uuid(),
  name: z.string().min(1).max(256),
  detail: z.string(),
  audience: z.enum(["table", "private"]),
  createdAt: z.iso.datetime(),
});
const binding = z.strictObject({ resourceId, npcId: z.uuid() });
const keeperClue = z.discriminatedUnion("audience", [
  clue.extend({ audience: z.literal("table"), resourceId }),
  clue.extend({ audience: z.literal("private"), resourceId, recipientIds }),
]);
export type StudioResources = {
  clues: (z.infer<typeof clue> & { resourceId?: string; recipientIds?: string[] })[];
  npcs?: z.infer<typeof binding>[];
};
// The response must be one complete viewer projection, never a mix of players' and KP fields.
const resources: z.ZodType<StudioResources> = z.union([
  z.strictObject({ clues: z.array(clue) }),
  z.strictObject({ clues: z.array(keeperClue), npcs: z.array(binding) }),
]);
export const studioActionResponses = {
  [`GET ${root}/resources` as const]: z.strictObject({ data: resources }),
  [`POST ${root}/narrate` as const]: z.strictObject({
    data: z.strictObject({ messageId: z.uuid() }),
  }),
  [`POST ${root}/clues` as const]: z.strictObject({ data: z.strictObject({ clueId: z.uuid() }) }),
  [`POST ${root}/npcs` as const]: z.strictObject({ data: z.strictObject({ npcId: z.uuid() }) }),
};
export type StudioNarrateInput = z.infer<typeof narrate>;
export type StudioClueInput = z.infer<typeof give>;
export type StudioNpcInput = z.infer<typeof npc>;
