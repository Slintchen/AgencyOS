import { z } from "zod";
import { channelBody } from "../sdk/index.js";

const difficulty = z.enum(["regular", "hard", "extreme"]);
const bonus = z.int().min(-2).max(2);
const kind = z.enum(["skill", "attribute"]);
const modifiers = {
  difficulty: difficulty.default("regular"),
  bonus: bonus.default(0),
  hidden: z.boolean().default(false),
};
const check = { kind, key: z.string().trim().min(1).max(50), ...modifiers };
const side = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("investigator"), characterId: z.uuid(), ...check }),
  z.strictObject({ type: z.literal("npc"), npcId: z.uuid(), ...check }),
  z.strictObject({
    type: z.literal("environment"),
    name: z.string().trim().min(1).max(80),
    target: z.int().min(0).max(999),
    ...modifiers,
  }),
]);
export const opposedCreateSchema = z.strictObject({
  operationId: z.uuid(),
  title: z.string().trim().min(1).max(120),
  first: side,
  second: side,
  ...channelBody,
});
const base = { operationId: z.uuid(), version: z.int().nonnegative() };
const position = z.enum(["first", "second"]);
const outcome = z.enum(["first", "second", "unchanged", "setback", "custom"]);
export const opposedCommandSchema = z.discriminatedUnion("action", [
  z.strictObject({ ...base, action: z.literal("roll"), side: position }),
  z.strictObject({ ...base, action: z.literal("confirm"), side: position }),
  z.strictObject({ ...base, action: z.literal("tie_break") }),
  z.strictObject({ ...base, action: z.literal("cancel") }),
  z.strictObject({ ...base, action: z.literal("reveal") }),
  z.strictObject({
    ...base,
    action: z.literal("rule"),
    outcome,
    note: z.string().trim().max(500).optional(),
  }),
]);

const face = z.int().min(1).max(100);
const sideView = z.strictObject({
  hidden: z.boolean(),
  canRoll: z.boolean(),
  canConfirm: z.boolean(),
  canLuck: z.boolean(),
  type: z.enum(["investigator", "npc", "environment"]).optional(),
  name: z.string().optional(),
  kind: kind.optional(),
  key: z.string().optional(),
  label: z.string().optional(),
  target: z.int().nonnegative().optional(),
  difficulty: difficulty.optional(),
  bonus: bonus.optional(),
  value: face.optional(),
  level: z.enum(["critical", "extreme", "hard", "regular", "failure", "fumble"]).optional(),
  passed: z.boolean().optional(),
  messageId: z.uuid().optional(),
  luckSpent: z.int().positive().optional(),
  confirmed: z.boolean().optional(),
  tieValue: face.optional(),
});
export const opposedViewSchema = z.strictObject({
  id: z.uuid(),
  scenarioId: z.uuid(),
  title: z.string(),
  version: z.int().nonnegative(),
  round: z.int().positive(),
  status: z.enum(["pending_rolls", "pending_luck", "tie_pending_kp", "resolved", "cancelled"]),
  first: sideView,
  second: sideView,
  createdAt: z.iso.datetime(),
  scene: z.string().optional(),
  faction: z.string().optional(),
  outcome: outcome.optional(),
  note: z.string().optional(),
  revealed: z.boolean(),
});
export type OpposedInput = z.infer<typeof opposedCreateSchema>;
export type OpposedCommand = z.infer<typeof opposedCommandSchema>;
export type OpposedView = z.infer<typeof opposedViewSchema>;
