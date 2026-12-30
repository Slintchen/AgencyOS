import { z } from "zod";

const version = z.number().int().nonnegative();
const command = { version, operationId: z.uuid() };

// Keep the old normalization (including an optional empty title) for cross-client retries.
export const musicCommandSchema = z.discriminatedUnion("action", [
  z.strictObject({
    ...command,
    action: z.literal("add"),
    input: z.string().trim().min(1).max(500),
    title: z.string().trim().max(100).optional(),
  }),
  z.strictObject({ ...command, action: z.enum(["remove", "select"]), trackId: z.uuid() }),
  z.strictObject({ ...command, action: z.enum(["play", "pause"]) }),
  z.strictObject({ ...command, action: z.literal("loop"), loop: z.boolean() }),
]);

export const musicProviderSchema = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/);
export const musicBindingSchema = z.discriminatedUnion("action", [
  z.strictObject({ ...command, action: z.literal("bind"), provider: musicProviderSchema }),
  z.strictObject({ ...command, action: z.literal("unbind") }),
]);

// Don't coerce an empty, repeated or fractional query parameter into a version.
export const musicSinceSchema = z.strictObject({
  since: z.union([version, z.string().regex(/^\d+$/).transform(Number).pipe(version)]).optional(),
});
