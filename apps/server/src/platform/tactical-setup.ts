import { randomUUID } from "node:crypto";
import { BSON } from "mongodb";
import { z } from "zod";
import type { TacticalPolicy } from "../sdk/tactical.js";
import { ApiError } from "./errors.js";
import { hasTile, validateSceneTiles } from "./setup/tiles.js";
import { apply, isBuiltInSprite, validateSceneLayers } from "./tactical-actions.js";
import {
  emptyTacticalEvents,
  makeTacticalEventDefinitions,
  resetTacticalVariableValues,
  tacticalVariableDefinitionRequest,
  validateTacticalEventConfiguration,
  type StoredTacticalEvents,
  type TacticalEventStep,
} from "./tactical-events.js";
import {
  actions,
  blankGame,
  decoration,
  index,
  inside,
  permitted,
  requireRule as check,
  scene,
  sceneKey,
  type Action,
  type Context,
  type Game,
  type Point,
} from "./tactical-model.js";

// Unlike individual map edits, a portable template must not silently discard local-only fields.
type ActionSchema = (typeof actions.options)[number];
function actionSchema<T extends Action["op"]>(op: T) {
  return actions.options.find(
    (entry): entry is Extract<ActionSchema, { shape: { op: z.ZodLiteral<T> } }> =>
      entry.shape.op.value === op,
  )!;
}
const editCell = actionSchema("cell");
const setupActions = z.discriminatedUnion("op", [
  actionSchema("move").strict(),
  actionSchema("manage").omit({ controller: true }).strict(),
  actionSchema("portal").strict(),
  actionSchema("transfer").strict(),
  actionSchema("face").strict(),
  actionSchema("emotion").strict(),
  actionSchema("weather").strict(),
  editCell
    .omit({ user: true })
    .extend({ kind: editCell.shape.kind.exclude(["private"]) })
    .strict(),
]);
const position = { x: decoration.shape.x, y: decoration.shape.y };
const label = (max: number) => z.string().max(max).trim().min(1);
const portal = scene.shape.portals
  .unwrap()
  .element.extend({ to: z.strictObject(position), name: label(50) })
  .strict();
const spawn = scene.shape.spawns
  .unwrap()
  .element.extend({ group: label(30) })
  .strict();
const setupPawn = decoration
  .extend({
    id: sceneKey,
    name: label(40),
    sprite: decoration.shape.sprite.refine(
      (value) => !value || isBuiltInSprite(value),
      "模板棋子只能使用平台内置外观或配方",
    ),
  })
  .strict();
const setupScene = scene
  .extend({
    name: label(70),
    spawns: z.array(spawn).max(128).optional(),
    lights: z.array(scene.shape.lights.unwrap().element.strict()).max(64).optional(),
    portals: z.array(portal).max(256).optional(),
    pawns: z.array(setupPawn).max(64).optional(),
  })
  .strict()
  .superRefine((room, ctx) => {
    validateSceneLayers(room, (ok, message) => {
      if (!ok) ctx.addIssue({ code: "custom", message });
    });
  });
const slot = z.strictObject({
  id: sceneKey,
  name: label(40),
  scene: sceneKey,
  ...position,
});
export const tacticalSetup = z.strictObject({
  scenes: z.array(setupScene).min(1).max(32),
  slots: z.array(slot).max(128),
  events: makeTacticalEventDefinitions(setupActions, false),
  variables: tacticalVariableDefinitionRequest.shape.variables,
  utcOffsetMinutes: tacticalVariableDefinitionRequest.shape.utcOffsetMinutes,
});
export type TacticalSetup = z.infer<typeof tacticalSetup>;

const binding = z.strictObject({ slotId: sceneKey, cardId: sceneKey });
const install = {
  version: z.number().int().nonnegative(),
  revision: z.number().int().nonnegative(),
  bindings: z.array(binding).max(128),
};
export const tacticalSetupRequest = z.union([
  z.strictObject({ ...install, setup: tacticalSetup }),
  z.strictObject({
    ...install,
    resourceId: z
      .string()
      .min(1)
      .max(256)
      .refine((id) => id === id.trim()),
  }),
]);

/** Resolve only declared template IDs, even when a string happens to name a live card. */
function resolveEvents(setup: TacticalSetup, game: Game, ids: Map<string, string>) {
  const scenes = new Map(game.scenes.map((room) => [room.id, room]));
  const slots = new Set(setup.slots.map((slot) => slot.id));
  function token(id: string) {
    const resolved = ids.get(id);
    check(resolved, `事件引用了不存在的模板棋子或角色位：${id}`);
    return resolved;
  }
  function point(p: Point & { scene: string }) {
    const room = scenes.get(p.scene);
    check(room && inside(room, p), `事件坐标超出场景范围：${p.scene}`);
    return room;
  }

  // Steps in other events may create rally points. Occupation and execution order remain dynamic.
  const groups = new Map<string, Set<number>>();
  const key = (scene: string, group: string) => JSON.stringify([scene, group]);
  const transfers: Extract<Action, { op: "transfer" }>[] = [];
  function spawn(scene: string, p: Point & { group?: string }) {
    const room = scenes.get(scene)!;
    const i = index(room, p);
    if (!game.settings.free && room.blocked[i]) return;
    const group = key(scene, p.group ?? "入口");
    if (!groups.has(group)) groups.set(group, new Set());
    groups.get(group)!.add(i);
  }
  for (const room of game.scenes) for (const p of room.spawns ?? []) spawn(room.id, p);

  function visit(steps: TacticalEventStep[]) {
    for (const step of steps) {
      if (step.kind === "condition") {
        for (const branch of step.branches) visit(branch.steps);
        if (step.else) visit(step.else.steps);
      } else if (step.kind === "tactical_action") {
        const action = step.action;
        if ("id" in action) action.id = token(action.id);
        if (action.op === "move") point(action);
        if (action.op === "cell") {
          const room = point(action);
          if (action.kind === "spawn") spawn(action.scene, action);
          if (action.kind === "prop" && action.tile)
            check(
              hasTile(room, action.tile),
              `事件摆件图块 ${action.tile} 在「${room.name}」不存在`,
            );
        }
        if (action.op === "transfer") {
          action.ids = action.ids.map(token);
          check(new Set(action.ids).size === action.ids.length, "事件不能重复传送同一枚棋子");
          transfers.push(action);
        }
      }
    }
  }
  for (const event of setup.events) {
    if (event.audience.kind === "witnesses") point(event.audience);
    for (const trigger of event.triggers) {
      if (trigger.type === "enter_zone") point(trigger);
      if (trigger.type === "enter_scene" && trigger.ids) {
        check(
          trigger.ids.every((id) => slots.has(id)),
          "到场组只能指定本模板的玩家角色位",
        );
        trigger.ids = trigger.ids.map(token);
      }
    }
    visit(event.steps);
  }
  for (const transfer of transfers) {
    const points = groups.get(key(transfer.scene, transfer.group));
    check(points && points.size >= transfer.ids.length, `事件传送的集结点不足：${transfer.group}`);
  }
}

/** Build a replacement in isolation. Only the table route commits the two revisions together. */
export function compileSetup(
  setup: TacticalSetup,
  bindings: z.infer<typeof binding>[],
  game: Game,
  context: Context,
  revision: number,
): { game: Game; events: StoredTacticalEvents } {
  permitted(context.host && !context.active && !context.ended);
  // Parsing gives load() and the event rewriter their own writable snapshot, including on replay.
  const copy = tacticalSetup.parse(setup);
  for (const room of copy.scenes) validateSceneTiles(room);
  const pawns = copy.scenes.flatMap((room) => room.pawns ?? []);
  const keys = [...pawns, ...copy.slots].map((p) => p.id);
  check(new Set(keys).size === keys.length, "模板棋子和角色位的编号不可重复");
  const cards = new Map(bindings.map(({ slotId, cardId }) => [slotId, cardId]));
  check(
    bindings.length === copy.slots.length &&
      cards.size === bindings.length &&
      new Set(cards.values()).size === bindings.length,
    "每个角色位须绑定一张不同的本桌玩家卡",
  );

  const next = blankGame(context.policy);
  next.designs = structuredClone(game.designs);
  apply(next, { op: "settings", settings: { ...game.settings, enabled: true } }, context);
  apply(next, { op: "publish", scenes: copy.scenes }, context);
  // publish consumes scenes[].pawns and appends fresh manual tokens in scene/pawn order.
  const ids = new Map(pawns.map((pawn, i) => [pawn.id, next.tokens[i].id]));
  for (const { id: slotId, scene, x, y } of copy.slots) {
    const id = cards.get(slotId);
    check(id, `未绑定角色位：${slotId}`);
    const matches = context.cards.filter((card) => card.id === id);
    const owner = matches[0]?.owner;
    check(
      matches.length === 1 && owner && context.players.includes(owner),
      "请选择本桌玩家的角色卡",
    );
    apply(next, { op: "deploy", id, scene, x, y }, context);
    ids.set(slotId, id);
  }
  resolveEvents(copy, next, ids);
  validateTacticalEventConfiguration(copy.events, copy.variables, next, context.policy);
  const events = emptyTacticalEvents();
  events.revision = revision + 1;
  events.definitions = copy.events;
  events.utcOffsetMinutes = copy.utcOffsetMinutes;
  resetTacticalVariableValues(events, copy.variables, next);
  // Events share the map's BSON document with up to 14 MiB of compressed board data.
  if (BSON.calculateObjectSize(events) > 1.5 * 1024 * 1024)
    throw new ApiError(413, "TACTICAL_FULL", "战棋事件与变量超过 1.5 MiB，请精简演出内容。");
  next.version = game.version + 1;
  return { game: next, events };
}

/** Preflight immutable releases with one synthetic participant per slot, never a real table. */
export function validateSetup(setup: TacticalSetup, policy: TacticalPolicy): void {
  const cards = setup.slots.map(({ name }, i) => ({
    id: randomUUID(),
    name,
    owner: `player:${i}`,
  }));
  const bindings = setup.slots.map(({ id }, i) => ({ slotId: id, cardId: cards[i].id }));
  const context = {
    policy,
    host: true,
    active: false,
    user: "host",
    players: cards.map((card) => card.owner),
    cards,
  };
  compileSetup(setup, bindings, blankGame(policy), context, 0);
}
