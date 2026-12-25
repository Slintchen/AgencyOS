import { z } from "zod";
const root = "/coc7/scenarios/{id}/chase";
const count = z.int().nonnegative();
const distance = z.int().min(1).max(50);
const position = count.max(50);
const speed = z.int().min(1).max(100);
const dex = count.max(999);
const actions = count.max(100);
const key = z.string().regex(/^(investigator|npc):[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i);
const label = z.string().trim().min(1).max(60);
const mode = z.enum(["guided", "narrative"]);
const node = z.strictObject({ at: distance, kind: z.enum(["barrier", "hazard"]), label });
const route = { finish: distance, nodes: z.array(node).max(50) };
const option = z.strictObject({
  key,
  name: z.string(),
  version: count,
  mov: count.optional(),
  dex: count.optional(),
  con: count.optional(),
  drive: count.optional(),
  ride: count.optional(),
  pilot: count.optional(),
  hp: count.optional(),
  weapons: z.array(
    z.strictObject({
      slot: count,
      name: z.string(),
      capacity: count,
      rounds: count,
      reserve: count,
      jammed: z.boolean(),
    }),
  ),
});
const input = z.strictObject({
  id: z.uuid(),
  side: z.enum(["escape", "pursue"]),
  label,
  kind: z.enum(["foot", "vehicle", "mount"]),
  driver: key,
  passengers: z.array(key).max(12),
  position,
  mov: z.int().min(1).max(99),
  dex,
  skill: z.enum(["con", "drive", "ride", "pilot"]),
  speed: speed.optional(),
  actions: actions.optional(),
});
const person = z.strictObject({ key, name: z.string(), mine: z.boolean(), used: z.boolean() });
const unit = input.extend({
  driver: person,
  passengers: z.array(person).max(12),
  speed,
  actions,
  max: actions,
  roll: speed.optional(),
  level: z.string().optional(),
});
const note = z.string().trim().max(160).optional();
const proposal = {
  unitId: z.uuid(),
  actor: key,
  kind: z.enum(["shoot", "navigate", "ram", "intercept"]),
  target: z.uuid().optional(),
  note,
};
const pending = z.strictObject({ id: z.uuid(), ...proposal });
const view = z.strictObject({
  id: z.uuid(),
  version: count,
  status: z.enum(["active", "ended", "combat"]),
  mode,
  ...route,
  units: z.array(unit).max(24),
  round: z.int().positive(),
  order: z.array(z.uuid()),
  current: z.uuid().optional(),
  log: z.array(z.string()).max(40),
  pending: z.array(pending),
});
const start = z.strictObject({
  operationId: z.uuid(),
  mode,
  ...route,
  units: z.array(input).min(1).max(24),
});
const base = { operationId: z.uuid(), chaseId: z.uuid(), version: count };
const moving = { ...base, unitId: z.uuid() };
const command = z.discriminatedUnion("action", [
  z.strictObject({ ...moving, action: z.literal("speed") }),
  z.strictObject({
    ...moving,
    action: z.literal("move"),
    steps: distance,
    bypass: z.boolean().optional(),
  }),
  z.strictObject({ ...base, action: z.literal("propose"), ...proposal }),
  z.strictObject({
    ...base,
    action: z.literal("resolve"),
    pendingId: z.uuid(),
    accept: z.boolean(),
    note,
  }),
  z.strictObject({
    ...base,
    action: z.literal("effect"),
    actor: key,
    actorVersion: count,
    damage: count.max(999),
    slot: count.max(99).optional(),
    shots: z.int().min(1).max(999).optional(),
  }),
  z.strictObject({
    ...moving,
    action: z.literal("adjust"),
    position: position.optional(),
    speed: speed.optional(),
    actions: actions.optional(),
    dex: dex.optional(),
  }),
  z.strictObject({ ...base, action: z.literal("add"), unit: input }),
  z.strictObject({ ...moving, action: z.literal("remove") }),
  z.strictObject({ ...base, action: z.literal("route"), ...route }),
  z.strictObject({ ...base, action: z.literal("mode"), mode }),
  z.strictObject({ ...base, action: z.literal("next") }),
  z.strictObject({ ...base, action: z.literal("round") }),
  z.strictObject({ ...base, action: z.literal("end") }),
]);
export const chaseRequests = {
  [`POST ${root}/start` as const]: start,
  [`POST ${root}/commands` as const]: command,
};
const result = z.object({ data: z.strictObject({ chase: view.nullable() }) });
export const chaseResponses = {
  [`GET ${root}/options` as const]: z.object({
    data: z.strictObject({ options: z.array(option) }),
  }),
  [`GET ${root}` as const]: result,
  [`POST ${root}/start` as const]: result,
  [`POST ${root}/commands` as const]: result,
};
export type ChaseOption = z.infer<typeof option>;
export type ChaseNode = z.infer<typeof node>;
export type ChaseInput = z.infer<typeof input>;
export type ChaseStart = z.infer<typeof start>;
export type ChasePerson = z.infer<typeof person>;
export type ChaseUnit = z.infer<typeof unit>;
export type ChasePending = z.infer<typeof pending>;
export type ChaseView = z.infer<typeof view>;
export type ChaseCommand = z.infer<typeof command>;
