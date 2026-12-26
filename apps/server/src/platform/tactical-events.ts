import { z } from "zod";
import { ApiError } from "./errors.js";
import {
  actions,
  controller,
  index,
  inside,
  requireManagePolicy,
  sceneKey,
  type Action,
  type Context,
  type Game,
  type Token,
} from "./tactical-model.js";
import { distances, inAudience, sight } from "./tactical-view.js";

const id = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-zA-Z0-9_:-]+$/);
const setOwn = <T>(record: Record<string, T>, key: string, value: T) => {
  Object.defineProperty(record, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
};
const getOwn = <T>(record: Record<string, T>, key: string) =>
  Object.hasOwn(record, key) ? record[key] : undefined;
const point = { x: z.number().finite().min(0).max(255), y: z.number().finite().min(0).max(255) };
const variableName = z.string().trim().min(1).max(80);
const isFloat = (value: number) => Number.isFinite(Math.fround(value));
const globalVariable = z.discriminatedUnion("type", [
  z
    .object({
      id,
      name: variableName,
      scope: z.literal("global"),
      type: z.literal("int"),
      initialValue: z.number().int().safe(),
    })
    .strict(),
  z
    .object({
      id,
      name: variableName,
      scope: z.literal("global"),
      type: z.literal("float"),
      initialValue: z.number().finite().refine(isFloat),
    })
    .strict(),
  z
    .object({
      id,
      name: variableName,
      scope: z.literal("global"),
      type: z.literal("double"),
      initialValue: z.number().finite(),
    })
    .strict(),
  z
    .object({
      id,
      name: variableName,
      scope: z.literal("global"),
      type: z.literal("string"),
      initialValue: z.string().max(4_000),
    })
    .strict(),
  z
    .object({
      id,
      name: variableName,
      scope: z.literal("global"),
      type: z.literal("boolean"),
      initialValue: z.boolean(),
    })
    .strict(),
]);
const sceneVariable = z.discriminatedUnion("type", [
  z
    .object({
      id,
      name: variableName,
      scope: z.literal("scene"),
      scene: id,
      type: z.literal("int"),
      initialValue: z.number().int().safe(),
    })
    .strict(),
  z
    .object({
      id,
      name: variableName,
      scope: z.literal("scene"),
      scene: id,
      type: z.literal("float"),
      initialValue: z.number().finite().refine(isFloat),
    })
    .strict(),
  z
    .object({
      id,
      name: variableName,
      scope: z.literal("scene"),
      scene: id,
      type: z.literal("double"),
      initialValue: z.number().finite(),
    })
    .strict(),
  z
    .object({
      id,
      name: variableName,
      scope: z.literal("scene"),
      scene: id,
      type: z.literal("string"),
      initialValue: z.string().max(4_000),
    })
    .strict(),
  z
    .object({
      id,
      name: variableName,
      scope: z.literal("scene"),
      scene: id,
      type: z.literal("boolean"),
      initialValue: z.boolean(),
    })
    .strict(),
]);
export const tacticalVariableDefinition = z.union([globalVariable, sceneVariable]);
export const tacticalVariableDefinitions = z
  .array(tacticalVariableDefinition)
  .max(256)
  .superRefine((variables, ctx) => {
    const keys = variables.map((item) =>
      item.scope === "global"
        ? JSON.stringify(["global", item.id])
        : JSON.stringify(["scene", item.scene, item.id]),
    );
    if (new Set(keys).size !== keys.length)
      ctx.addIssue({ code: "custom", message: "variable ids must be unique within their scope" });
    if (variables.some((item) => item.id === "round" || item.id === "current_time"))
      ctx.addIssue({
        code: "custom",
        message: "round and current_time are reserved built-in variables",
      });
  });

export type TacticalVariableDefinition = z.infer<typeof tacticalVariableDefinition>;
export type TacticalVariableValue = string | number | boolean;
export type TacticalEventCondition =
  | { op: "all"; conditions: TacticalEventCondition[] }
  | { op: "any"; conditions: TacticalEventCondition[] }
  | { op: "not"; condition: TacticalEventCondition }
  | { op: "players_in_scene"; scene: string }
  | {
      op: "compare";
      variable: string;
      scene?: string;
      comparator: "eq" | "ne" | "lt" | "lte" | "gt" | "gte";
      value: TacticalVariableValue;
    };
export type TacticalEventStep =
  | { id: string; kind: "presentation"; text: string }
  | { id: string; kind: "wait"; durationMs: number }
  | { id: string; kind: "action"; action: string; payload: Record<string, unknown> }
  | { id: string; kind: "tactical_action"; action: Action }
  | {
      id: string;
      kind: "variable";
      variable: string;
      scene?: string;
      operation:
        | { type: "set"; value: TacticalVariableValue }
        | { type: "add" | "subtract"; amount: number }
        | { type: "toggle" };
    }
  | {
      id: string;
      kind: "condition";
      branches: { id: string; condition: TacticalEventCondition; steps: TacticalEventStep[] }[];
      else?: { id: string; steps: TacticalEventStep[] };
    };

const scalar = z.union([z.string().max(4_000), z.number().finite(), z.boolean()]);
const conditionSchema: z.ZodType<TacticalEventCondition> = z.lazy(() =>
  z.discriminatedUnion("op", [
    z
      .object({ op: z.literal("all"), conditions: z.array(conditionSchema).min(1).max(16) })
      .strict(),
    z
      .object({ op: z.literal("any"), conditions: z.array(conditionSchema).min(1).max(16) })
      .strict(),
    z.object({ op: z.literal("not"), condition: conditionSchema }).strict(),
    z.object({ op: z.literal("players_in_scene"), scene: id }).strict(),
    z
      .object({
        op: z.literal("compare"),
        variable: id,
        scene: id.optional(),
        comparator: z.enum(["eq", "ne", "lt", "lte", "gt", "gte"]),
        value: scalar,
      })
      .strict(),
  ]),
);
const moduleAction = z
  .object({
    id,
    kind: z.literal("action"),
    action: id,
    payload: z.record(z.string(), z.unknown()).default({}),
  })
  .strict();
function makeEventStep(eventActions: z.ZodType<Action>, allowModuleAction: boolean) {
  const step: z.ZodType<TacticalEventStep> = z.lazy(() =>
    z.discriminatedUnion("kind", [
      z
        .object({ id, kind: z.literal("presentation"), text: z.string().trim().min(1).max(4_000) })
        .strict(),
      z
        .object({
          id,
          kind: z.literal("wait"),
          durationMs: z.number().int().min(50).max(30_000),
        })
        .strict(),
      ...(allowModuleAction ? [moduleAction] : []),
      z.object({ id, kind: z.literal("tactical_action"), action: eventActions }).strict(),
      z
        .object({
          id,
          kind: z.literal("variable"),
          variable: id,
          scene: id.optional(),
          operation: z.discriminatedUnion("type", [
            z.object({ type: z.literal("set"), value: scalar }).strict(),
            z.object({ type: z.literal("add"), amount: z.number().finite() }).strict(),
            z.object({ type: z.literal("subtract"), amount: z.number().finite() }).strict(),
            z.object({ type: z.literal("toggle") }).strict(),
          ]),
        })
        .strict(),
      z
        .object({
          id,
          kind: z.literal("condition"),
          branches: z
            .array(
              z.object({ id, condition: conditionSchema, steps: z.array(step).max(64) }).strict(),
            )
            .min(1)
            .max(16),
          else: z
            .object({ id, steps: z.array(step).max(64) })
            .strict()
            .optional(),
        })
        .strict(),
    ]),
  );
  return step;
}
const trigger = z.discriminatedUnion("type", [
  z.object({ id, type: z.literal("manual") }).strict(),
  z.object({ id, type: z.literal("teleport") }).strict(),
  z
    .object({
      id,
      type: z.literal("enter_scene"),
      scene: id,
      ids: z
        .array(sceneKey)
        .min(1)
        .max(128)
        .refine((ids) => new Set(ids).size === ids.length, "entry token ids must be unique")
        .optional(),
    })
    .strict(),
  z
    .object({
      id,
      type: z.literal("enter_zone"),
      scene: id,
      ...point,
      radius: z.number().finite().min(0).max(64),
    })
    .strict(),
  z.object({ id, type: z.literal("round"), round: z.number().int().min(1).max(100_000) }).strict(),
]);
const audience = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("host") }).strict(),
  z.object({ kind: z.literal("table") }).strict(),
  z.object({ kind: z.literal("scene"), scene: id }).strict(),
  z
    .object({ kind: z.literal("faction"), scene: id, faction: z.string().trim().min(1).max(24) })
    .strict(),
  z.object({ kind: z.literal("witnesses"), scene: id, ...point }).strict(),
]);

// Bound the recursive parts *before* Zod enters the lazy schemas. A superRefine alone
// runs too late for deeply nested imports. Do not traverse opaque module payloads.
function guardStepDepth(input: unknown, ctx: z.RefinementCtx) {
  function expressionTooDeep(value: unknown, depth = 0): boolean {
    if (depth > 8) return true;
    if (!value || typeof value !== "object") return false;
    if ("condition" in value && expressionTooDeep(value.condition, depth + 1)) return true;
    return (
      "conditions" in value &&
      Array.isArray(value.conditions) &&
      value.conditions.some((child) => expressionTooDeep(child, depth + 1))
    );
  }
  function stepsTooDeep(value: unknown, depth = 0): boolean {
    if (depth > 8) return true;
    return (
      Array.isArray(value) &&
      value.some((item) => {
        if (item?.kind !== "condition") return false;
        if (item.else && stepsTooDeep(item.else.steps, depth + 1)) return true;
        const branches: unknown = item.branches;
        return (
          Array.isArray(branches) &&
          branches.some(
            (branch) =>
              expressionTooDeep(branch?.condition) || stepsTooDeep(branch?.steps, depth + 1),
          )
        );
      })
    );
  }
  if (!stepsTooDeep(input)) return input;
  ctx.addIssue({
    code: "custom",
    message: "conditional nesting and expression depth cannot exceed 8",
  });
  return z.NEVER;
}

/** Portable setups can restrict actions, including inside nested conditional branches. */
export function makeTacticalEventDefinitions(
  eventActions: z.ZodType<Action>,
  allowModuleAction = true,
) {
  const step = makeEventStep(eventActions, allowModuleAction);
  const tacticalEventDefinition = z
    .object({
      id,
      title: z.string().trim().min(1).max(120),
      secretNotes: z.string().max(4_000).optional(),
      branchGroup: id.optional(),
      lockMovement: z.boolean().optional(),
      audience,
      triggers: z.array(trigger).min(1).max(32),
      steps: z.preprocess(guardStepDepth, z.array(step).max(64)),
    })
    .strict()
    .superRefine((event, ctx) => {
      const identifiers = event.triggers.map((item) => item.id);
      let nodeCount = 0;
      const walk = (steps: TacticalEventStep[]) => {
        for (const item of steps) {
          nodeCount++;
          identifiers.push(item.id);
          if (item.kind === "condition") {
            for (const branch of item.branches) {
              identifiers.push(branch.id);
              walk(branch.steps);
            }
            if (item.else) {
              identifiers.push(item.else.id);
              walk(item.else.steps);
            }
          }
        }
      };
      walk(event.steps);
      if (nodeCount > 256)
        ctx.addIssue({ code: "custom", message: "an event cannot contain more than 256 steps" });
      if (new Set(identifiers).size !== identifiers.length)
        ctx.addIssue({
          code: "custom",
          message: "trigger, branch, and step ids must be unique within the event",
        });
    });
  return z
    .array(tacticalEventDefinition)
    .max(128)
    .superRefine((events, ctx) => {
      if (new Set(events.map((event) => event.id)).size !== events.length)
        ctx.addIssue({ code: "custom", message: "event ids must be unique" });
    });
}

export const tacticalEventDefinitions = makeTacticalEventDefinitions(actions);
export const tacticalEventDefinition = tacticalEventDefinitions.element;

export type TacticalEventDefinition = z.infer<typeof tacticalEventDefinition>;
export type TacticalEventTrigger = z.infer<typeof trigger>;
export type TacticalEventAudience = z.infer<typeof audience>;
export type EventStepStatus = "done" | "skipped";
type EventSlot = { slotId: string; cardId: string };
type EventSeat = { cardId: string; userId: string };
type TriggerSnapshot = {
  executionId: string;
  bindings: (EventSlot & EventSeat)[];
  witnesses: EventSeat[];
};
export type TacticalEventExecution = TriggerSnapshot & {
  eventId: string;
  triggerId: string;
  triggeredAt: string;
  stepId: string;
};
export type TacticalEventRun = {
  eventId: string;
  triggerId: string;
  triggerType: TacticalEventTrigger["type"];
  triggeredAt: string;
  triggeredBy?: string;
  visibleTo: string[];
  /** Private trigger-time evidence; unlike replay permissions, it never follows a rebind. */
  snapshot?: TriggerSnapshot;
  status: "running" | "paused" | "completed";
  cursor: number;
  plan: string[];
  branchDecisions: Record<string, string>;
  stepStatus: Record<string, EventStepStatus>;
  skipPresentation?: boolean;
  waitUntil?: string;
  /** Server-only remainder while paused, including a delay after an already committed walk. */
  pausedWaitMs?: number;
};
export type StoredTacticalEvents = {
  revision: number;
  definitions: TacticalEventDefinition[];
  consumed: string[];
  branches: Record<string, string>;
  runs: TacticalEventRun[];
  /** Installed only on live chapter maps, never part of a portable definition. */
  tracking?: { slots: EventSlot[]; eventIds: string[] };
  variableDefinitions: TacticalVariableDefinition[];
  globalValues: Record<string, TacticalVariableValue>;
  sceneValues: Record<string, Record<string, TacticalVariableValue>>;
  utcOffsetMinutes: number;
};

export const emptyTacticalEvents = (): StoredTacticalEvents => ({
  revision: 0,
  definitions: [],
  consumed: [],
  branches: {},
  runs: [],
  variableDefinitions: [],
  globalValues: {},
  sceneValues: {},
  utcOffsetMinutes: 0,
});

export function normalizeStoredTacticalEvents(
  value?: Partial<StoredTacticalEvents> | null,
): StoredTacticalEvents {
  const state = {
    ...emptyTacticalEvents(),
    ...(value ? structuredClone(value) : {}),
  } as StoredTacticalEvents;
  state.runs = (state.runs ?? []).map((run) => {
    const event = state.definitions.find((item) => item.id === run.eventId);
    const compatible = run as TacticalEventRun & {
      plan?: string[];
      branchDecisions?: Record<string, string>;
    };
    return {
      ...compatible,
      plan: compatible.plan ?? event?.steps.map((item) => item.id) ?? [],
      branchDecisions: compatible.branchDecisions ?? {},
      stepStatus: compatible.stepStatus ?? {},
    };
  });
  return state;
}

export const tacticalEventTriggerKey = (eventId: string, triggerId: string) =>
  JSON.stringify([eventId, triggerId]);
const branchKey = (branchGroup: string) => JSON.stringify([branchGroup]);
const stepKey = (stepId: string) => JSON.stringify([stepId]);

export function resetTacticalVariableValues(
  state: StoredTacticalEvents,
  definitions: TacticalVariableDefinition[],
  game: Game,
) {
  const globalValues: StoredTacticalEvents["globalValues"] = {};
  const sceneValues: StoredTacticalEvents["sceneValues"] = {};
  for (const variable of definitions) {
    const initialValue =
      variable.type === "float"
        ? Math.fround(variable.initialValue as number)
        : variable.initialValue;
    if (variable.scope === "global") setOwn(globalValues, variable.id, initialValue);
    else if (game.scenes.some((scene) => scene.id === variable.scene)) {
      if (!Object.hasOwn(sceneValues, variable.scene)) setOwn(sceneValues, variable.scene, {});
      setOwn(sceneValues[variable.scene], variable.id, initialValue);
    }
  }
  state.variableDefinitions = definitions;
  state.globalValues = globalValues;
  state.sceneValues = sceneValues;
}

export function initializeAddedSceneVariables(state: StoredTacticalEvents, game: Game) {
  let changed = false;
  for (const variable of state.variableDefinitions) {
    if (variable.scope !== "scene" || !game.scenes.some((scene) => scene.id === variable.scene))
      continue;
    if (!Object.hasOwn(state.sceneValues, variable.scene)) {
      setOwn(state.sceneValues, variable.scene, {});
      changed = true;
    }
    if (Object.hasOwn(state.sceneValues[variable.scene], variable.id)) continue;
    const initial =
      variable.type === "float"
        ? Math.fround(variable.initialValue as number)
        : variable.initialValue;
    setOwn(state.sceneValues[variable.scene], variable.id, initial);
    changed = true;
  }
  return changed;
}

function variableFor(
  definitions: TacticalVariableDefinition[],
  variableId: string,
  scene?: string,
) {
  const matches = definitions.filter(
    (variable) =>
      variable.id === variableId &&
      (scene === undefined
        ? variable.scope === "global"
        : variable.scope === "scene" && variable.scene === scene),
  );
  return matches.length === 1 ? matches[0] : undefined;
}

function checkValueType(
  variable: TacticalVariableDefinition,
  value: unknown,
): value is TacticalVariableValue {
  if (variable.type === "int") return typeof value === "number" && Number.isSafeInteger(value);
  if (variable.type === "float")
    return typeof value === "number" && Number.isFinite(Math.fround(value));
  if (variable.type === "double") return typeof value === "number" && Number.isFinite(value);
  if (variable.type === "string") return typeof value === "string" && value.length <= 4_000;
  return typeof value === "boolean";
}

function visitConditions(
  condition: TacticalEventCondition,
  visit: (item: Extract<TacticalEventCondition, { op: "compare" | "players_in_scene" }>) => void,
) {
  if (condition.op === "all" || condition.op === "any")
    condition.conditions.forEach((item) => visitConditions(item, visit));
  else if (condition.op === "not") visitConditions(condition.condition, visit);
  else visit(condition);
}

/** Reusable at authoring time and immediately before execution to catch stale references. */
export function validateTacticalEventConfiguration(
  definitions: TacticalEventDefinition[],
  variables: TacticalVariableDefinition[],
  game: Game,
  policy: Context["policy"] = {},
) {
  const sceneIds = new Set(game.scenes.map((scene) => scene.id));
  const tokenIds = new Set(game.tokens.map((token) => token.id));
  for (let index = 0; index < variables.length; index++) {
    const variable = variables[index];
    if (variable.scope === "scene" && !sceneIds.has(variable.scene))
      throw new ApiError(
        409,
        "TACTICAL_EVENT_REFERENCE",
        `variables[${index}].scene references missing scene ${variable.scene}`,
      );
  }
  for (let eventIndex = 0; eventIndex < definitions.length; eventIndex++) {
    const event = definitions[eventIndex];
    const checkCondition = (condition: TacticalEventCondition, path: string) =>
      visitConditions(condition, (item) => {
        if (item.op === "players_in_scene") {
          if (!sceneIds.has(item.scene))
            throw new ApiError(
              409,
              "TACTICAL_EVENT_REFERENCE",
              `${path} references missing scene ${item.scene}`,
            );
          return;
        }
        const variable = variableFor(variables, item.variable, item.scene);
        if (!variable && item.scene === undefined && item.variable === "round") {
          if (
            !checkValueType(
              { id: "round", name: "round", scope: "global", type: "int", initialValue: 0 },
              item.value,
            )
          )
            throw new ApiError(409, "TACTICAL_EVENT_REFERENCE", `${path}.value does not match int`);
          if (["lt", "lte", "gt", "gte"].includes(item.comparator)) return;
          return;
        }
        if (!variable && item.scene === undefined && item.variable === "current_time") {
          if (typeof item.value !== "string")
            throw new ApiError(
              409,
              "TACTICAL_EVENT_REFERENCE",
              `${path}.value does not match string`,
            );
          return;
        }
        if (!variable)
          throw new ApiError(
            409,
            "TACTICAL_EVENT_REFERENCE",
            `${path} references missing or ambiguous variable ${item.variable}`,
          );
        if (variable.scope === "scene" && item.scene === undefined)
          throw new ApiError(
            409,
            "TACTICAL_EVENT_REFERENCE",
            `${path}.scene is required for a map-scoped variable`,
          );
        if (!checkValueType(variable, item.value))
          throw new ApiError(
            409,
            "TACTICAL_EVENT_REFERENCE",
            `${path}.value does not match ${variable.type}`,
          );
        if (
          ["lt", "lte", "gt", "gte"].includes(item.comparator) &&
          !["int", "float", "double", "string"].includes(variable.type)
        )
          throw new ApiError(
            409,
            "TACTICAL_EVENT_REFERENCE",
            `${path}.comparator is not supported for ${variable.type}`,
          );
      });
    const walk = (steps: TacticalEventStep[], path: string) =>
      steps.forEach((item, index) => {
        const location = `${path}[${index}]`;
        if (item.kind === "variable") {
          if (item.variable === "round" || item.variable === "current_time")
            throw new ApiError(
              409,
              "TACTICAL_EVENT_REFERENCE",
              `${location}.variable is a read-only built-in`,
            );
          const variable = variableFor(variables, item.variable, item.scene);
          if (!variable)
            throw new ApiError(
              409,
              "TACTICAL_EVENT_REFERENCE",
              `${location}.variable references missing or ambiguous variable ${item.variable}`,
            );
          if (variable.scope === "scene" && item.scene === undefined)
            throw new ApiError(
              409,
              "TACTICAL_EVENT_REFERENCE",
              `${location}.scene is required for a map-scoped variable`,
            );
          if (item.operation.type === "set" && !checkValueType(variable, item.operation.value))
            throw new ApiError(
              409,
              "TACTICAL_EVENT_REFERENCE",
              `${location}.operation.value does not match ${variable.type}`,
            );
          if (
            ["add", "subtract"].includes(item.operation.type) &&
            !["int", "float", "double"].includes(variable.type)
          )
            throw new ApiError(
              409,
              "TACTICAL_EVENT_REFERENCE",
              `${location}.operation is not supported for ${variable.type}`,
            );
          if (
            variable.type === "int" &&
            (item.operation.type === "add" || item.operation.type === "subtract") &&
            !Number.isSafeInteger(item.operation.amount)
          )
            throw new ApiError(
              409,
              "TACTICAL_EVENT_REFERENCE",
              `${location}.operation.amount must be a safe integer for int variables`,
            );
          if (item.operation.type === "toggle" && variable.type !== "boolean")
            throw new ApiError(
              409,
              "TACTICAL_EVENT_REFERENCE",
              `${location}.operation is not supported for ${variable.type}`,
            );
        } else if (item.kind === "tactical_action") {
          const action = item.action;
          if (action.op === "manage") requireManagePolicy(action, policy, game.settings.turn);
          if (
            ![
              "move",
              "manage",
              "portal",
              "transfer",
              "cell",
              "weather",
              "emotion",
              "face",
            ].includes(action.op)
          )
            throw new ApiError(
              409,
              "TACTICAL_EVENT_ACTION",
              `${location}.action.op is not an executable event state action`,
            );
          if (
            (action.op === "move" ||
              action.op === "cell" ||
              action.op === "weather" ||
              action.op === "transfer") &&
            !sceneIds.has(action.scene)
          )
            throw new ApiError(
              409,
              "TACTICAL_EVENT_REFERENCE",
              `${location}.action.scene references missing scene ${action.scene}`,
            );
          if (
            (action.op === "move" ||
              action.op === "manage" ||
              action.op === "portal" ||
              action.op === "emotion" ||
              action.op === "face") &&
            !tokenIds.has(action.id)
          )
            throw new ApiError(
              409,
              "TACTICAL_EVENT_REFERENCE",
              `${location}.action.id references missing token ${action.id}`,
            );
          if (action.op === "transfer" && action.ids.some((tokenId) => !tokenIds.has(tokenId)))
            throw new ApiError(
              409,
              "TACTICAL_EVENT_REFERENCE",
              `${location}.action.ids references a missing token`,
            );
        } else if (item.kind === "condition") {
          item.branches.forEach((branch, branchIndex) => {
            checkCondition(branch.condition, `${location}.branches[${branchIndex}].condition`);
            walk(branch.steps, `${location}.branches[${branchIndex}].steps`);
          });
          if (item.else) walk(item.else.steps, `${location}.else.steps`);
        }
      });
    for (const trigger of event.triggers) {
      if (
        (trigger.type === "enter_zone" || trigger.type === "enter_scene") &&
        !sceneIds.has(trigger.scene)
      )
        throw new ApiError(
          409,
          "TACTICAL_EVENT_REFERENCE",
          `events[${eventIndex}].triggers.${trigger.id} references missing scene ${trigger.scene}`,
        );
      if (trigger.type === "enter_scene" && trigger.ids) {
        const missing = trigger.ids.find((tokenId) => !tokenIds.has(tokenId));
        if (missing)
          throw new ApiError(
            409,
            "TACTICAL_EVENT_REFERENCE",
            `events[${eventIndex}].triggers.${trigger.id}.ids references missing token ${missing}`,
          );
      }
    }
    if (
      event.audience.kind !== "host" &&
      event.audience.kind !== "table" &&
      !sceneIds.has(event.audience.scene)
    )
      throw new ApiError(
        409,
        "TACTICAL_EVENT_REFERENCE",
        `events[${eventIndex}].audience references missing scene ${event.audience.scene}`,
      );
    walk(event.steps, `events[${eventIndex}].steps`);
  }
}

function formatOffsetTime(now: string | Date, offsetMinutes: number) {
  const instant = typeof now === "string" ? new Date(now) : now;
  const local = new Date(instant.getTime() + offsetMinutes * 60_000).toISOString().slice(0, 19);
  const sign = offsetMinutes < 0 ? "-" : "+";
  const absolute = Math.abs(offsetMinutes);
  return `${local}${sign}${String(Math.floor(absolute / 60)).padStart(2, "0")}:${String(absolute % 60).padStart(2, "0")}`;
}

function readVariable(
  state: StoredTacticalEvents,
  game: Game,
  variableId: string,
  scene?: string,
  now = new Date().toISOString(),
): TacticalVariableValue | undefined {
  if (variableId === "round" && scene === undefined) return game.round;
  if (variableId === "current_time" && scene === undefined)
    return formatOffsetTime(now, state.utcOffsetMinutes);
  const definition = variableFor(state.variableDefinitions, variableId, scene);
  if (!definition) return undefined;
  const value =
    definition.scope === "global"
      ? (getOwn(state.globalValues, definition.id) ?? definition.initialValue)
      : ((Object.hasOwn(state.sceneValues, definition.scene)
          ? getOwn(state.sceneValues[definition.scene], definition.id)
          : undefined) ?? definition.initialValue);
  return definition.type === "float" && typeof value === "number" ? Math.fround(value) : value;
}

function visiblePlayer(token: Token, context: Context) {
  const owner = controller(token, context);
  return !token.hidden && !!owner && context.players.includes(owner);
}

function evaluateCondition(
  condition: TacticalEventCondition,
  state: StoredTacticalEvents,
  game: Game,
  context: Context,
  now: string,
): boolean {
  if (condition.op === "all")
    return condition.conditions.every((item) => evaluateCondition(item, state, game, context, now));
  if (condition.op === "any")
    return condition.conditions.some((item) => evaluateCondition(item, state, game, context, now));
  if (condition.op === "not")
    return !evaluateCondition(condition.condition, state, game, context, now);
  if (condition.op === "players_in_scene")
    return game.tokens.some(
      (token) => token.scene === condition.scene && visiblePlayer(token, context),
    );
  const left = readVariable(state, game, condition.variable, condition.scene, now);
  if (left === undefined)
    throw new ApiError(
      409,
      "TACTICAL_EVENT_REFERENCE",
      `condition references missing variable ${condition.variable}`,
    );
  const definition = variableFor(state.variableDefinitions, condition.variable, condition.scene);
  const right =
    definition?.type === "float" && typeof condition.value === "number"
      ? Math.fround(condition.value)
      : condition.value;
  if (condition.comparator === "eq") return left === right;
  if (condition.comparator === "ne") return left !== right;
  if (typeof left !== typeof right || typeof left === "boolean") return false;
  if (condition.comparator === "lt") return left < right;
  if (condition.comparator === "lte") return left <= right;
  if (condition.comparator === "gt") return left > right;
  return left >= right;
}

function setVariableValue(
  state: StoredTacticalEvents,
  variable: TacticalVariableDefinition,
  value: TacticalVariableValue,
) {
  if (!checkValueType(variable, value))
    throw new ApiError(
      409,
      "TACTICAL_EVENT_VALUE",
      `value does not match variable ${variable.id} (${variable.type})`,
    );
  const normalized = variable.type === "float" ? Math.fround(value as number) : value;
  if (variable.scope === "global") setOwn(state.globalValues, variable.id, normalized);
  else {
    if (!Object.hasOwn(state.sceneValues, variable.scene))
      setOwn(state.sceneValues, variable.scene, {});
    setOwn(state.sceneValues[variable.scene], variable.id, normalized);
  }
}

function projectStoredVariables(stored: StoredTacticalEvents) {
  const variables = stored.variableDefinitions.map((variable) =>
    tacticalVariableDefinition.parse(
      variable.scope === "global"
        ? {
            id: variable.id,
            name: variable.name,
            scope: variable.scope,
            type: variable.type,
            initialValue: variable.initialValue,
          }
        : {
            id: variable.id,
            name: variable.name,
            scope: variable.scope,
            scene: variable.scene,
            type: variable.type,
            initialValue: variable.initialValue,
          },
    ),
  );
  const globalValues = Object.fromEntries(
    variables.flatMap((variable) => {
      if (variable.scope !== "global") return [];
      const value = getOwn(stored.globalValues, variable.id);
      const safe = checkValueType(variable, value)
        ? variable.type === "float"
          ? Math.fround(value as number)
          : value
        : variable.initialValue;
      return [[variable.id, safe]];
    }),
  );
  const sceneValues = Object.fromEntries(
    Object.entries(stored.sceneValues).flatMap(([scene, values]) => {
      const projected = Object.fromEntries(
        variables.flatMap((variable) => {
          if (variable.scope !== "scene" || variable.scene !== scene) return [];
          const value = getOwn(values, variable.id);
          const safe = checkValueType(variable, value)
            ? variable.type === "float"
              ? Math.fround(value as number)
              : value
            : variable.initialValue;
          return [[variable.id, safe]];
        }),
      );
      return Object.keys(projected).length ? [[scene, projected]] : [];
    }),
  );
  return { variables, globalValues, sceneValues };
}

export function projectTacticalVariables(
  state: StoredTacticalEvents | undefined,
  game: Game,
  now = new Date().toISOString(),
) {
  const stored = state ?? emptyTacticalEvents();
  return {
    revision: stored.revision,
    utcOffsetMinutes: stored.utcOffsetMinutes,
    ...projectStoredVariables(stored),
    builtins: { round: game.round, current_time: formatOffsetTime(now, stored.utcOffsetMinutes) },
  };
}

function projectCondition(condition: TacticalEventCondition): TacticalEventCondition {
  if (condition.op === "all" || condition.op === "any")
    return { op: condition.op, conditions: condition.conditions.map(projectCondition) };
  if (condition.op === "not")
    return { op: "not", condition: projectCondition(condition.condition) };
  if (condition.op === "players_in_scene") return { op: condition.op, scene: condition.scene };
  return {
    op: condition.op,
    variable: condition.variable,
    ...(condition.scene === undefined ? {} : { scene: condition.scene }),
    comparator: condition.comparator,
    value: condition.value,
  };
}

function projectStep(item: TacticalEventStep): TacticalEventStep {
  if (item.kind === "presentation") return { id: item.id, kind: item.kind, text: item.text };
  if (item.kind === "wait") return { id: item.id, kind: item.kind, durationMs: item.durationMs };
  if (item.kind === "action")
    return { id: item.id, kind: item.kind, action: item.action, payload: item.payload };
  if (item.kind === "tactical_action")
    return { id: item.id, kind: item.kind, action: actions.parse(item.action) };
  if (item.kind === "variable") {
    const operation = item.operation;
    return {
      id: item.id,
      kind: item.kind,
      variable: item.variable,
      ...(item.scene === undefined ? {} : { scene: item.scene }),
      operation:
        operation.type === "toggle"
          ? { type: operation.type }
          : operation.type === "set"
            ? { type: operation.type, value: operation.value }
            : { type: operation.type, amount: operation.amount },
    };
  }
  return {
    id: item.id,
    kind: item.kind,
    branches: item.branches.map((branch) => ({
      id: branch.id,
      condition: projectCondition(branch.condition),
      steps: branch.steps.map(projectStep),
    })),
    ...(item.else ? { else: { id: item.else.id, steps: item.else.steps.map(projectStep) } } : {}),
  };
}

export function projectDefinition(event: TacticalEventDefinition): TacticalEventDefinition {
  let target: TacticalEventAudience;
  if (event.audience.kind === "host" || event.audience.kind === "table")
    target = { kind: event.audience.kind };
  else if (event.audience.kind === "scene")
    target = { kind: event.audience.kind, scene: event.audience.scene };
  else if (event.audience.kind === "faction")
    target = {
      kind: event.audience.kind,
      scene: event.audience.scene,
      faction: event.audience.faction,
    };
  else
    target = {
      kind: event.audience.kind,
      scene: event.audience.scene,
      x: event.audience.x,
      y: event.audience.y,
    };
  return {
    id: event.id,
    title: event.title,
    ...(event.secretNotes === undefined ? {} : { secretNotes: event.secretNotes }),
    ...(event.branchGroup === undefined ? {} : { branchGroup: event.branchGroup }),
    ...(event.lockMovement === undefined ? {} : { lockMovement: event.lockMovement }),
    audience: target,
    triggers: event.triggers.map((item) =>
      item.type === "manual" || item.type === "teleport"
        ? { id: item.id, type: item.type }
        : item.type === "enter_scene"
          ? {
              id: item.id,
              type: item.type,
              scene: item.scene,
              ...(item.ids ? { ids: [...item.ids] } : {}),
            }
          : item.type === "round"
            ? { id: item.id, type: item.type, round: item.round }
            : {
                id: item.id,
                type: item.type,
                scene: item.scene,
                x: item.x,
                y: item.y,
                radius: item.radius,
              },
    ),
    steps: event.steps.map(projectStep),
  };
}

function collectEventStepIds(event: TacticalEventDefinition) {
  const steps = new Set<string>();
  const branches = new Map<string, Set<string>>();
  const visit = (items: TacticalEventStep[]) =>
    items.forEach((item) => {
      steps.add(item.id);
      if (item.kind === "condition") {
        const choices = new Set<string>([
          ...item.branches.map((branch) => branch.id),
          ...(item.else ? [item.else.id] : []),
          "none",
        ]);
        branches.set(item.id, choices);
        item.branches.forEach((branch) => visit(branch.steps));
        if (item.else) visit(item.else.steps);
      }
    });
  visit(event.steps);
  return { steps, branches };
}

export const tacticalEventDefinitionRequest = z
  .object({
    revision: z.number().int().nonnegative(),
    events: tacticalEventDefinitions,
  })
  .strict();
export const tacticalVariableDefinitionRequest = z
  .object({
    revision: z.number().int().nonnegative(),
    utcOffsetMinutes: z.number().int().min(-840).max(840),
    variables: tacticalVariableDefinitions,
  })
  .strict();
export const tacticalVariablesResponseSchema = z
  .object({
    revision: z.number().int().nonnegative(),
    utcOffsetMinutes: z.number().int(),
    variables: tacticalVariableDefinitions,
    globalValues: z.record(z.string(), scalar),
    sceneValues: z.record(z.string(), z.record(z.string(), scalar)),
    builtins: z.object({ round: z.number().int(), current_time: z.string() }).strict(),
  })
  .strict();
export const tacticalEventTriggerRequest = z
  .object({
    revision: z.number().int().nonnegative(),
    triggerId: id,
  })
  .strict();
export const tacticalEventControlRequest = z
  .object({
    revision: z.number().int().nonnegative(),
    action: z.enum(["pause", "resume", "advance", "skip"]),
  })
  .strict();
export const tacticalEventPreviewRequest = z
  .object({
    version: z.number().int().nonnegative(),
    action: actions,
  })
  .strict();

type Source =
  | { type: "teleport"; scene?: string; x?: number; y?: number }
  | { type: "enter_scene"; scene: string; arrivals: Set<string>; present: Set<string> }
  | { type: "enter_zone"; scene: string; x: number; y: number }
  | { type: "round"; round: number };

function moved(before: Game, after: Game) {
  return after.tokens.flatMap((token) => {
    const old = before.tokens.find((candidate) => candidate.id === token.id);
    if (!old || (old.scene === token.scene && old.x === token.x && old.y === token.y)) return [];
    return [{ old, token }];
  });
}

function sourcesForAction(before: Game, after: Game, action: Action, context: Context): Source[] {
  const changes = moved(before, after);
  const sources: Source[] = [];
  if (action.op === "round" && after.round > before.round)
    sources.push({ type: "round", round: after.round });
  if ((action.op === "portal" || action.op === "transfer") && changes.length) {
    for (const { token } of changes)
      sources.push({ type: "teleport", scene: token.scene, x: token.x, y: token.y });
  }
  const entered = new Map<string, Set<string>>();
  for (const { old, token } of changes) {
    if (old.scene !== token.scene && visiblePlayer(token, context)) {
      const ids = entered.get(token.scene) ?? new Set<string>();
      ids.add(token.id);
      entered.set(token.scene, ids);
    }
    if (old.scene !== token.scene || old.x !== token.x || old.y !== token.y)
      sources.push({ type: "enter_zone", scene: token.scene, x: token.x, y: token.y });
  }
  // Check the whole party against the final positions, not an intermediate transfer.
  for (const [scene, arrivals] of entered) {
    const present = new Set(
      after.tokens
        .filter((token) => token.scene === scene && visiblePlayer(token, context))
        .map((token) => token.id),
    );
    sources.push({ type: "enter_scene", scene, arrivals, present });
  }
  return sources;
}

function matches(source: Source, condition: TacticalEventTrigger) {
  if (condition.type === "manual") return false;
  if (condition.type === "teleport") return source.type === "teleport";
  if (condition.type === "enter_scene") {
    if (source.type !== "enter_scene" || source.scene !== condition.scene) return false;
    return (
      !condition.ids ||
      (condition.ids.some((id) => source.arrivals.has(id)) &&
        condition.ids.every((id) => source.present.has(id)))
    );
  }
  if (condition.type === "round") return source.type === "round" && source.round >= condition.round;
  return (
    source.type === "enter_zone" &&
    source.scene === condition.scene &&
    Math.hypot(source.x - condition.x, source.y - condition.y) <= condition.radius
  );
}

export function setEventTracking(
  events: StoredTacticalEvents,
  slots: EventSlot[],
  eventIds: string[],
) {
  if (eventIds.length)
    events.tracking = { slots: structuredClone(slots), eventIds: [...new Set(eventIds)] };
  else delete events.tracking;
}

export function remapEventTracking(events: StoredTacticalEvents, ids: Map<string, string>) {
  for (const slot of events.tracking?.slots ?? [])
    slot.cardId = ids.get(slot.cardId) ?? slot.cardId;
}

/** The one-shot trigger and each completed step are already committed with the map cursor. */
export function tacticalEventExecutions(events?: StoredTacticalEvents): TacticalEventExecution[] {
  if (!events) return [];
  return events.runs.flatMap((run) => {
    if (!run.snapshot) return [];
    const event = events.definitions.find((item) => item.id === run.eventId);
    if (!event) return [];
    const { eventId, triggerId, triggeredAt } = run;
    const snapshot = structuredClone(run.snapshot);
    return [...collectEventStepIds(event).steps]
      .filter((stepId) => run.stepStatus[stepKey(stepId)] === "done")
      .map((stepId) => ({ eventId, triggerId, triggeredAt, stepId, ...snapshot }));
  });
}

function seesEvent(target: TacticalEventAudience, game: Game, context: Context, user: string) {
  const viewer = { ...context, user, host: false };
  if (!inAudience(target, game, viewer)) return false;
  if (target.kind !== "witnesses") return true;
  const scene = game.scenes.find((item) => item.id === target.scene);
  // Freeze sight at trigger time: a subsequent action can leave a witness downed and blind.
  return (
    !!scene && inside(scene, target) && sight(scene, user, game, viewer).has(index(scene, target))
  );
}

function triggerSnapshot(
  executionId: string,
  slots: EventSlot[],
  audience: TacticalEventAudience,
  game: Game,
  context: Context,
): TriggerSnapshot {
  const owners = new Map<string, string | undefined>();
  for (const { id, owner } of context.cards) {
    // A duplicate card id cannot reliably identify either a target or a witness.
    const seated = owner && context.players.includes(owner);
    owners.set(id, seated && !owners.has(id) ? owner : undefined);
  }
  const bindings = slots.flatMap(({ slotId, cardId }) => {
    const userId = owners.get(cardId);
    return userId ? [{ slotId, cardId, userId }] : [];
  });
  const witnesses = game.tokens.flatMap((token) => {
    const userId = owners.get(token.id);
    // Even an explicit table audience needs a visible, deployed card to count as a witness.
    if (!userId || token.manual || token.hidden) return [];
    // Shared sight, a borrowed pawn or another card on this account is not evidence for this card.
    return seesEvent(audience, { ...game, tokens: [token] }, context, userId)
      ? [{ cardId: token.id, userId }]
      : [];
  });
  return { executionId, bindings, witnesses };
}

function startRun(
  state: StoredTacticalEvents,
  event: TacticalEventDefinition,
  condition: TacticalEventTrigger,
  context: Context,
  game: Game,
  at: string,
) {
  const key = tacticalEventTriggerKey(event.id, condition.id);
  if (state.consumed.includes(key) || state.runs.some((run) => run.eventId === event.id))
    return false;
  if (event.branchGroup) {
    const key = branchKey(event.branchGroup);
    if (Object.hasOwn(state.branches, key)) return false;
    state.branches[key] = event.id;
  }
  state.consumed.push(key);
  const plan = event.steps.map((item) => item.id);
  state.runs.push({
    eventId: event.id,
    triggerId: condition.id,
    triggerType: condition.type,
    triggeredAt: at,
    ...(context.user ? { triggeredBy: context.user } : {}),
    visibleTo: context.players.filter((user) => seesEvent(event.audience, game, context, user)),
    ...(context.active && state.tracking?.eventIds.includes(event.id)
      ? { snapshot: triggerSnapshot(key, state.tracking.slots, event.audience, game, context) }
      : {}),
    status: plan.length ? "running" : "completed",
    cursor: 0,
    plan,
    branchDecisions: {},
    stepStatus: {},
  });
  return true;
}

export function settleAutomaticTriggers(
  current: StoredTacticalEvents | undefined,
  before: Game,
  after: Game,
  action: Action,
  context: Context,
  at = new Date().toISOString(),
) {
  const state = structuredClone(normalizeStoredTacticalEvents(current));
  if (!context.active) return { state, changed: false };
  const sources = sourcesForAction(before, after, action, context);
  let changed = false;
  for (const event of state.definitions) {
    if (state.runs.some((run) => run.eventId === event.id)) continue;
    for (const condition of event.triggers) {
      const key = tacticalEventTriggerKey(event.id, condition.id);
      if (condition.type === "manual" || state.consumed.includes(key)) continue;
      if (!sources.some((candidate) => matches(candidate, condition))) continue;
      changed = startRun(state, event, condition, context, after, at) || changed;
      break;
    }
  }
  if (changed) state.revision++;
  return { state, changed };
}

export function settleManualTrigger(
  current: StoredTacticalEvents,
  eventId: string,
  triggerId: string,
  context: Context,
  game: Game,
  at = new Date().toISOString(),
) {
  const state = structuredClone(normalizeStoredTacticalEvents(current));
  const event = state.definitions.find((item) => item.id === eventId);
  if (!event) throw new ApiError(404, "TACTICAL_EVENT_NOT_FOUND", "没有找到这个事件。");
  const condition = event.triggers.find((item) => item.id === triggerId);
  if (!condition || condition.type !== "manual")
    throw new ApiError(409, "TACTICAL_EVENT_TRIGGER", "这个事件没有对应的手动触发条件。");
  if (state.runs.some((run) => run.eventId === eventId)) return { state, changed: false };
  const changed = startRun(state, event, condition, context, game, at);
  if (changed) state.revision++;
  return { state, changed };
}

export type TacticalEventControl = "pause" | "resume" | "advance" | "skip";
export function controlEvent(
  current: StoredTacticalEvents,
  eventId: string,
  action: TacticalEventControl,
  nowMs = Date.now(),
) {
  const state = structuredClone(normalizeStoredTacticalEvents(current));
  const run = state.runs.find((item) => item.eventId === eventId);
  if (!run) throw new ApiError(404, "TACTICAL_EVENT_NOT_FOUND", "这个事件还没有触发。");
  if (run.status === "completed")
    throw new ApiError(409, "TACTICAL_EVENT_COMPLETE", "这个事件已经结算完成。");
  const event = state.definitions.find((item) => item.id === eventId)!;
  if (action === "pause") {
    if (run.status === "running" && run.waitUntil)
      run.pausedWaitMs = Math.max(0, Date.parse(run.waitUntil) - nowMs);
    run.status = "paused";
  } else if (action === "resume") {
    if (run.pausedWaitMs !== undefined) {
      run.waitUntil = new Date(nowMs + run.pausedWaitMs).toISOString();
      delete run.pausedWaitMs;
    }
    run.status = "running";
  } else if (action === "skip") {
    run.skipPresentation = true;
    run.status = "running";
    delete run.pausedWaitMs;
    advanceSkippedPresentations(run, event);
  } else {
    const currentStep = currentPresentation(run, event);
    if (run.status !== "running" || !currentStep)
      throw new ApiError(409, "TACTICAL_EVENT_STEP", "当前步骤不是可推进的演出步骤。");
    run.stepStatus[stepKey(currentStep.id)] = "done";
    run.cursor++;
    run.status = run.cursor >= run.plan.length ? "completed" : "running";
  }
  state.revision++;
  return state;
}

function currentPresentation(run: TacticalEventRun, event: TacticalEventDefinition) {
  if (run.status === "completed" || run.skipPresentation || run.waitUntil) return;
  const item = findEventStep(event, run.plan[run.cursor]);
  if (item?.kind === "presentation" && !run.stepStatus[stepKey(item.id)]) return item;
}

function advanceSkippedPresentations(run: TacticalEventRun, event: TacticalEventDefinition) {
  delete run.waitUntil;
  while (true) {
    const item = findEventStep(event, run.plan[run.cursor]);
    if (item?.kind !== "presentation" && item?.kind !== "wait") break;
    run.stepStatus[stepKey(item.id)] = "skipped";
    run.cursor++;
  }
  if (run.cursor >= run.plan.length) run.status = "completed";
}

const MOVE_SYNC_BUFFER_MS = 250;
const MOVE_STEP_MS = 180;
const MOVE_MAX_WALK_MS = 1_800;

/**
 * Matches the client walk animation duration in `tactical-map/motion.ts`
 * (`min(180 * edges, 1800)`) plus a sync cushion so subsequent steps wait
 * until the pawn finishes walking.
 */
export function moveAnimationDurationMs(before: Game, after: Game, action: Action): number {
  if (action.op !== "move") return 0;
  const old = before.tokens.find((token) => token.id === action.id);
  const current = after.tokens.find((token) => token.id === action.id);
  if (!old || !current || old.scene !== current.scene) return 0;
  if (old.x === current.x && old.y === current.y) return 0;
  let edges = 0;
  const scene = before.scenes.find((item) => item.id === old.scene);
  if (scene && !before.settings.free) {
    const dist = distances(scene, old, before, Infinity).d[index(scene, current)];
    if (typeof dist === "number" && dist > 0) edges = dist;
  }
  if (edges <= 0) edges = Math.max(1, Math.ceil(Math.hypot(current.x - old.x, current.y - old.y)));
  const speed = action.speed ?? 1;
  return Math.round(Math.min(MOVE_STEP_MS * edges, MOVE_MAX_WALK_MS) / speed) + MOVE_SYNC_BUFFER_MS;
}

/** True when any currently running event on this table locks non-host player movement. */
export function isMovementLocked(state: StoredTacticalEvents | undefined): boolean {
  if (!state) return false;
  return state.runs.some((run) => {
    if (run.status !== "running") return false;
    const event = state.definitions.find((item) => item.id === run.eventId);
    return !!event?.lockMovement;
  });
}

export function nextWaitDelayMs(
  state: StoredTacticalEvents | undefined,
  nowMs = Date.now(),
): number | undefined {
  if (!state) return undefined;
  let soonest: number | undefined;
  for (const run of state.runs) {
    if (run.status !== "running" || run.skipPresentation || !run.waitUntil) continue;
    const due = Date.parse(run.waitUntil);
    if (!Number.isFinite(due)) continue;
    const remaining = Math.max(0, due - nowMs);
    if (soonest === undefined || remaining < soonest) soonest = remaining;
  }
  return soonest;
}

function findEventStep(
  event: TacticalEventDefinition,
  stepId: string | undefined,
): TacticalEventStep | undefined {
  if (!stepId) return undefined;
  const find = (steps: TacticalEventStep[]): TacticalEventStep | undefined => {
    for (const item of steps) {
      if (item.id === stepId) return item;
      if (item.kind === "condition") {
        for (const branch of item.branches) {
          const nested = find(branch.steps);
          if (nested) return nested;
        }
        if (item.else) {
          const nested = find(item.else.steps);
          if (nested) return nested;
        }
      }
    }
    return undefined;
  };
  return find(event.steps);
}

/** Check only reachable actions and triggers, including unstarted events and paused runs. */
function hasPendingReference(
  state: StoredTacticalEvents | undefined,
  usesAction: (action: Action) => boolean,
  usesTrigger?: (trigger: TacticalEventTrigger) => boolean,
): boolean {
  if (!state) return false;
  const usesStep = (item: TacticalEventStep): boolean => {
    if (item.kind === "tactical_action") return usesAction(item.action);
    if (item.kind !== "condition") return false;
    return (
      item.branches.some((branch) => branch.steps.some(usesStep)) ||
      !!item.else?.steps.some(usesStep)
    );
  };
  return state.definitions.some((event) => {
    const run = state.runs.find((candidate) => candidate.eventId === event.id);
    if (run?.status === "completed") return false;
    if (!run) {
      if (event.branchGroup && Object.hasOwn(state.branches, branchKey(event.branchGroup)))
        return false;
      const pending = event.triggers.filter(
        (trigger) => !state.consumed.includes(tacticalEventTriggerKey(event.id, trigger.id)),
      );
      if (!pending.length) return false;
      return (usesTrigger && pending.some(usesTrigger)) || event.steps.some(usesStep);
    }
    // Conditions are replaced in the persisted plan by only the branch actually taken.
    const plan = run.plan ?? event.steps.map((step) => step.id);
    return plan.slice(run.cursor).some((stepId) => {
      if (run.stepStatus?.[stepKey(stepId)]) return false;
      const step = findEventStep(event, stepId);
      return step && usesStep(step);
    });
  });
}

/** A switch to free turns is safe once no reachable step can spend a movement budget. */
export function hasPendingExhaust(state: StoredTacticalEvents | undefined): boolean {
  return hasPendingReference(state, (action) => action.op === "manage" && action.exhaust === true);
}

export function hasPendingToken(state: StoredTacticalEvents | undefined, id: string): boolean {
  return hasPendingReference(
    state,
    (action) =>
      action.op === "transfer" ? action.ids.includes(id) : "id" in action && action.id === id,
    (trigger) => trigger.type === "enter_scene" && !!trigger.ids?.includes(id),
  );
}

/** Resolves one condition/variable/wait/skipped-presentation node for atomic persistence. */
export function settleNextLocalEventStep(
  current: StoredTacticalEvents,
  game: Game,
  context: Context,
  at = new Date().toISOString(),
  onFailure?: (error: ApiError, run: TacticalEventRun) => void,
) {
  const state = structuredClone(current);
  const nowMs = Date.parse(at);
  for (const run of state.runs) {
    if (run.status !== "running") continue;
    const event = state.definitions.find((item) => item.id === run.eventId);
    const stepId = run.plan[run.cursor];
    if (!event || !stepId) continue;
    try {
      const item = findEventStep(event, stepId);
      if (!item)
        throw new ApiError(
          409,
          "TACTICAL_EVENT_REFERENCE",
          `run ${run.eventId} references missing step ${stepId}`,
        );
      // Repair an older snapshot whose cursor still points to a committed step. Persist
      // the cursor through the normal revision CAS instead of dispatching the action again.
      if (run.stepStatus[stepKey(item.id)]) {
        run.cursor++;
      } else if (item.kind === "wait") {
        if (run.skipPresentation) {
          delete run.waitUntil;
          run.stepStatus[stepKey(item.id)] = "skipped";
          run.cursor++;
        } else if (!run.waitUntil) {
          run.waitUntil = new Date(nowMs + item.durationMs).toISOString();
          state.revision++;
          return state;
        } else if (nowMs < Date.parse(run.waitUntil)) {
          continue;
        } else {
          delete run.waitUntil;
          run.stepStatus[stepKey(item.id)] = "done";
          run.cursor++;
        }
      } else {
        if (run.waitUntil) {
          if (!run.skipPresentation && nowMs < Date.parse(run.waitUntil)) continue;
          delete run.waitUntil;
          if (
            (item.kind === "presentation" && !run.skipPresentation) ||
            item.kind === "action" ||
            item.kind === "tactical_action"
          ) {
            state.revision++;
            return state;
          }
        }
        if (item.kind === "presentation") {
          if (!run.skipPresentation) continue;
          run.stepStatus[stepKey(item.id)] = "skipped";
          run.cursor++;
        } else if (item.kind === "action" || item.kind === "tactical_action") continue;
        else if (item.kind === "condition") {
          const branch = item.branches.find((candidate) =>
            evaluateCondition(candidate.condition, state, game, context, at),
          );
          const selected = branch?.steps ?? item.else?.steps ?? [];
          setOwn(run.branchDecisions, item.id, branch?.id ?? item.else?.id ?? "none");
          run.stepStatus[stepKey(item.id)] = "done";
          run.plan.splice(run.cursor, 1, ...selected.map((child) => child.id));
        } else {
          const variable = variableFor(state.variableDefinitions, item.variable, item.scene);
          if (!variable)
            throw new ApiError(
              409,
              "TACTICAL_EVENT_REFERENCE",
              `step ${item.id} references missing or ambiguous variable ${item.variable}`,
            );
          const previous = readVariable(state, game, item.variable, item.scene, at);
          let next: TacticalVariableValue;
          if (item.operation.type === "set") next = item.operation.value;
          else if (item.operation.type === "toggle" && variable.type === "boolean")
            next = previous !== true;
          else if (
            (item.operation.type === "add" || item.operation.type === "subtract") &&
            typeof previous === "number"
          ) {
            const amount =
              item.operation.type === "add" ? item.operation.amount : -item.operation.amount;
            next = previous + amount;
          } else
            throw new ApiError(
              409,
              "TACTICAL_EVENT_VALUE",
              `step ${item.id} has an invalid operation for ${variable.type}`,
            );
          setVariableValue(state, variable, next);
          run.stepStatus[stepKey(item.id)] = "done";
          run.cursor++;
        }
      }
      if (run.cursor >= run.plan.length) run.status = "completed";
      state.revision++;
      return state;
    } catch (error) {
      if (!onFailure || !(error instanceof ApiError) || error.status !== 409) throw error;
      // Discard tentative changes. A live table can commit the pause and continue
      // settling other runs; previews without a handler must report the error.
      onFailure(error, run);
      return controlEvent(current, run.eventId, "pause");
    }
  }
  return null;
}

export function nextPendingAction(
  state: StoredTacticalEvents | undefined,
  tableId: string,
  nowMs = Date.now(),
) {
  if (!state) return undefined;
  for (const run of state.runs) {
    if (run.status !== "running") continue;
    if (!run.skipPresentation && run.waitUntil && nowMs < Date.parse(run.waitUntil)) continue;
    const event = state.definitions.find((item) => item.id === run.eventId);
    if (!event) continue;
    const current = findEventStep(event, run.plan[run.cursor]);
    if (
      (current?.kind === "action" || current?.kind === "tactical_action") &&
      !run.stepStatus[stepKey(current.id)]
    )
      return {
        event,
        run,
        step: current,
        idempotencyKey: JSON.stringify([tableId, run.eventId, current.id]),
      };
  }
  return undefined;
}

export function completePendingAction(
  current: StoredTacticalEvents,
  eventId: string,
  stepId: string,
  waitUntil?: string,
) {
  const state = structuredClone(current);
  const run = state.runs.find((item) => item.eventId === eventId);
  const event = state.definitions.find((item) => item.id === eventId);
  const kind = event && findEventStep(event, stepId)?.kind;
  if (
    !run ||
    !event ||
    run.status !== "running" ||
    run.plan[run.cursor] !== stepId ||
    run.stepStatus[stepKey(stepId)] ||
    (kind !== "action" && kind !== "tactical_action")
  )
    return null;
  delete run.waitUntil;
  run.stepStatus[stepKey(stepId)] = "done";
  run.cursor++;
  run.status = run.cursor >= run.plan.length ? "completed" : "running";
  if (run.skipPresentation) advanceSkippedPresentations(run, event);
  else if (waitUntil && run.status === "running") {
    // A walk and the following explicit wait use the same persisted timer. Include
    // both intervals here, once, so recovery cannot swallow or restart the wait.
    const next = findEventStep(event, run.plan[run.cursor]);
    run.waitUntil =
      next?.kind === "wait"
        ? new Date(Date.parse(waitUntil) + next.durationMs).toISOString()
        : waitUntil;
  }
  state.revision++;
  return state;
}

/** Host definitions are private. Players receive only the currently authorized line, not a transcript. */
export function projectTacticalEvents(
  state: StoredTacticalEvents | undefined,
  context: Context,
  game?: Game,
) {
  const stored = state ?? emptyTacticalEvents();
  if (context.host) {
    return {
      revision: stored.revision,
      definitions: stored.definitions.map(projectDefinition),
      variables: {
        ...(() => {
          const projected = projectStoredVariables(stored);
          return {
            definitions: projected.variables,
            globalValues: projected.globalValues,
            sceneValues: projected.sceneValues,
          };
        })(),
        utcOffsetMinutes: stored.utcOffsetMinutes,
      },
      runs: stored.runs.flatMap((run) => {
        const event = stored.definitions.find((item) => item.id === run.eventId);
        if (!event) return [];
        const known = collectEventStepIds(event);
        const stepStatus = Object.fromEntries(
          [...known.steps].flatMap((stepId) => {
            const value = run.stepStatus?.[stepKey(stepId)];
            return value === "done" || value === "skipped" ? [[stepId, value]] : [];
          }),
        );
        const branchDecisions = Object.fromEntries(
          Object.entries(run.branchDecisions ?? {}).flatMap(([stepId, branchId]) =>
            known.branches.get(stepId)?.has(branchId) ? [[stepId, branchId]] : [],
          ),
        );
        return [
          {
            eventId: run.eventId,
            triggerId: run.triggerId,
            triggerType: run.triggerType,
            triggeredAt: run.triggeredAt,
            status: run.status,
            cursor: run.cursor,
            plan: run.plan.filter((stepId) => known.steps.has(stepId)),
            branchDecisions,
            stepStatus,
            ...(run.skipPresentation ? { skipPresentation: true } : {}),
            ...(run.waitUntil ? { waitUntil: run.waitUntil } : {}),
          },
        ];
      }),
    };
  }
  return {
    revision: stored.revision,
    runs: stored.runs.flatMap((run) => {
      if (!run.visibleTo?.includes(context.user)) return [];
      const event = stored.definitions.find((item) => item.id === run.eventId);
      if (!event || !inAudience(event.audience, game, context)) return [];
      const active = currentPresentation(run, event);
      return [
        {
          id: event.id,
          title: event.title,
          triggeredAt: run.triggeredAt,
          status: run.status,
          steps: [], // Keep the v1 response shape without replaying completed or skipped lines.
          ...(active ? { currentStep: { id: active.id, text: active.text } } : {}),
        },
      ];
    }),
  };
}

export function validateTacticalEventActions(
  definitions: TacticalEventDefinition[],
  supported: boolean,
) {
  const hasActions = (steps: TacticalEventStep[]): boolean =>
    steps.some(
      (item) =>
        item.kind === "action" ||
        (item.kind === "condition" && item.branches.some((branch) => hasActions(branch.steps))) ||
        (item.kind === "condition" && !!item.else && hasActions(item.else.steps)),
    );
  if (!supported && definitions.some((event) => hasActions(event.steps)))
    throw new ApiError(
      409,
      "TACTICAL_EVENT_ACTION_UNSUPPORTED",
      "当前规则模块尚未实现事件状态动作。",
    );
}
