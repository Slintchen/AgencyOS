import { z } from "zod";

const command = { scenarioId: z.uuid(), version: z.int().nonnegative(), operationId: z.uuid() };
const skillId = z
  .string()
  .trim()
  .min(1)
  .max(50)
  .regex(/^[a-zA-Z0-9_-]+$/);
const patch = z.discriminatedUnion("action", [
  z.strictObject({
    ...command,
    action: z.enum(["confirm", "revoke"]),
    skillId,
    sourceId: z.string().min(1).max(100),
  }),
  z.strictObject({ ...command, action: z.enum(["add", "revokeAll"]), skillId }),
  z.strictObject({ ...command, action: z.literal("nextCycle") }),
]);
const source = z.strictObject({
  sourceId: z.string(),
  kind: z.enum(["roll", "manual"]),
  status: z.enum(["candidate", "confirmed"]),
  markedAt: z.iso.datetime(),
});
const skill = z.strictObject({
  skillId,
  name: z.string(),
  specialty: z.string(),
  value: z.int(),
  marked: z.boolean(),
  settled: z.boolean(),
  sources: z.array(source),
});
const card = z.strictObject({
  cardId: z.uuid(),
  name: z.string(),
  version: z.int().nonnegative(),
  cycle: z.int().positive(),
  skills: z.array(skill),
});
const response = z.object({ data: z.strictObject({ cards: z.array(card) }) });
export type ExperienceCommand = z.infer<typeof patch>;
export type ExperienceView = z.infer<typeof card>;
export const experienceRequests = { "PATCH /coc7/characters/{id}/experience-marks": patch };
export const experienceResponses = {
  "GET /coc7/scenarios/{id}/experience": response,
  "PATCH /coc7/characters/{id}/experience-marks": response,
};
