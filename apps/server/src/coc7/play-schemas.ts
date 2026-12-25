import { z } from "zod";
import { channelBody } from "../sdk/index.js";
export const customDiceSchema = z
  .object({
    operationId: z.uuid(),
    count: z.number().int().min(1).max(100),
    sides: z.number().int().min(2).max(1000),
    purpose: z.string().trim().max(500).default("自定义掷骰"),
    // The channel of the map it is rolled in; a whisper has none.
    ...channelBody,
  })
  .strict();
export const whisperDiceSchema = customDiceSchema.omit({ scene: true, faction: true });
export const luckSchema = z
  .object({ operationId: z.uuid(), amount: z.number().int().min(1).max(99) })
  .strict();
export const retractSchema = z.object({ operationId: z.uuid() }).strict();
export const messageUpdatesSchema = z.object({ ids: z.array(z.uuid()).max(500) }).strict();

// `value` is a precondition, not a supplied roll. A local comparison target stays with the KP.
const linkedRoll = z.strictObject({ messageId: z.uuid(), value: z.int().min(1).max(100) });
export const opposedLinkSchema = z.strictObject({
  operationId: z.uuid(),
  first: linkedRoll,
  second: linkedRoll,
  outcome: z.enum(["first", "second", "unchanged", "setback", "custom"]),
  note: z.string().trim().max(500).optional(),
});
