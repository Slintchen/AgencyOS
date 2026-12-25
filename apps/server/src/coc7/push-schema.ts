import { z } from "zod";

const operationId = z.uuid();
const note = z.string().trim().max(500).optional();

export const pushRollSchema = z.discriminatedUnion("action", [
  z.strictObject({ operationId, action: z.literal("request"), justification: note }),
  z.strictObject({
    operationId,
    action: z.literal("approve"),
    consequence: note,
    bonus: z.int().min(-2).max(2).optional(),
    rollNow: z.boolean().optional(),
  }),
  z.strictObject({ operationId, action: z.literal("reject"), rejectionNote: note }),
  z.strictObject({ operationId, action: z.literal("roll") }),
]);

export type PushCommand = z.infer<typeof pushRollSchema>;
