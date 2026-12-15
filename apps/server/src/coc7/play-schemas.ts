import { z } from "zod";
import { sceneIdSchema } from "../sdk/index.js";
export const customDiceSchema = z
  .object({
    operationId: z.uuid(),
    count: z.number().int().min(1).max(100),
    sides: z.number().int().min(2).max(1000),
    purpose: z.string().trim().max(500).default("自定义掷骰"),
    // The scene channel it is rolled in; a whisper has none.
    scene: sceneIdSchema.optional(),
  })
  .strict();
export const whisperDiceSchema = customDiceSchema.omit({ scene: true });
export const luckSchema = z
  .object({ operationId: z.uuid(), amount: z.number().int().min(1).max(99) })
  .strict();
export const retractSchema = z.object({ operationId: z.uuid() }).strict();
export const messageUpdatesSchema = z.object({ ids: z.array(z.uuid()).max(500) }).strict();
