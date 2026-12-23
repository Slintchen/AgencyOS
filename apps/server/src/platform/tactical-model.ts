import { z } from "zod";
import { ApiError } from "./errors.js";
import type { TacticalPolicy, TacticalCard } from "../sdk/tactical.js";
import type { TacticalEventAudience } from "./tactical-events.js";

/** Ids of scenes, tokens and lights. */
export const sceneKey = z
  .string()
  .min(1)
  .max(96)
  .regex(/^[a-zA-Z0-9_:-]+$/);
const key = sceneKey;
export const factionName = z.string().trim().min(1).max(24);
const num = z.number().finite();
const coord = num.int().min(0).max(255);
const pos = z.object({ x: coord, y: coord });
const radius = num.int().min(0).max(64);
const lamp = z
  .object({
    range: radius,
    angle: num.int().min(1).max(360),
    name: z.string().trim().min(1).max(40),
  })
  .strict();
export const settings = z
  .object({
    enabled: z.boolean(),
    turn: z.enum(["free", "shared", "ordered"]),
    free: z.boolean(),
    fog: z.boolean(),
    share: z.enum(["team", "individual", "faction"]),
    shape: z.enum(["circle", "cone"]),
    angle: num.int().min(15).max(360),
    vision: radius,
    move: num.int().min(0).max(512),
    downVision: z.enum(["keep", "half", "none"]),
    downMove: z.boolean(),
    remember: z.boolean(),
    // Added later: a client that does not know it leaves it as it is.
    sceneChat: z.boolean().optional(),
  })
  .strict();
export type Settings = z.infer<typeof settings>;
export function defaults(policy: TacticalPolicy): Settings {
  return {
    enabled: false,
    turn: policy.turns?.[0] ?? "shared",
    free: false,
    fog: false,
    share: "team",
    shape: "circle",
    angle: 90,
    vision: 6,
    move: 6,
    downVision: policy.downVision === "host" ? "none" : (policy.downVision ?? "none"),
    downMove: policy.downMove === "allow",
    remember: true,
    sceneChat: false,
  };
}
const cells = z.array(num.int().min(0).max(799999999)).max(65536);
const floor = pos.extend({ group: z.string().trim().min(1).max(30) });
const light = pos.extend({
  range: radius,
  angle: num.min(1).max(360),
  facing: coord.max(3),
  on: z.boolean(),
});
const portal = pos.extend({
  target: key,
  to: z.object({ x: num.int(), y: num.int() }),
  kind: z.enum(["door", "stairs", "gate"]),
  name: z.string().min(1).max(50),
});
export const decoration = pos.extend({
  name: z.string().min(1).max(40),
  portrait: coord.max(3),
  hidden: z.boolean(),
  sprite: z.string().max(160).optional(),
  down: z.boolean().optional(),
});
const weather = z.enum(["clear", "rain", "snow", "fog", "storm", "dust", "leaves"]);
const effect = z.enum(["none", "flash", "thunder", "shake", "door", "steps", "glass", "fade"]);
export const scene = z.object({
  pictures: z
    .record(
      z.string().regex(/^\d{1,8}$/),
      z
        .string()
        .max(65000)
        .regex(/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/),
    )
    .optional(),
  underlay: cells.optional(),
  weather: weather.optional(),
  effect: effect.optional(),
  id: key,
  name: z.string().trim().min(1).max(70),
  width: coord.min(1).or(z.literal(256)),
  height: coord.min(1).or(z.literal(256)),
  ground: cells,
  rugs: cells,
  objects: cells,
  props: cells,
  blocked: cells,
  opaque: cells.optional(),
  secrets: cells.optional(),
  spawns: z.array(floor).max(128).optional(),
  lights: z.array(light).max(64).optional(),
  portals: z.array(portal).max(256).optional(),
  pawns: z.array(decoration).max(64).optional(),
});
const ident = { id: key };
const atScene = { scene: key };
const target = { ...ident, ...atScene };
export const actions = z.discriminatedUnion("op", [
  z.object({ op: z.literal("settings"), settings }),
  z.object({ op: z.literal("publish"), scenes: z.array(scene).min(1).max(32) }),
  z.object({
    op: z.literal("design"),
    ...ident,
    sprite: z.string().max(420000).optional(),
    lamp: lamp.nullable().optional(),
  }),
  z.object({ op: z.literal("approve"), ...ident, allow: z.boolean() }),
  z.object({ op: z.literal("deploy"), ...target, ...pos.shape }),
  z.object({
    op: z.literal("manage"),
    ...ident,
    controller: key.nullable().optional(),
    faction: factionName.optional(),
    hidden: z.boolean().optional(),
    locked: z.boolean().optional(),
    override: z.boolean().nullable().optional(),
    exhaust: z.boolean().optional(),
    remove: z.boolean().optional(),
  }),
  z.object({ op: z.literal("round") }),
  z.object({ op: z.literal("order"), ids: z.array(key).max(128) }),
  z.object({
    op: z.literal("move"),
    ...target,
    x: num,
    y: num,
    speed: num.min(0.25).max(4).optional(),
  }),
  z.object({ op: z.literal("portal"), ...ident }),
  z.object({
    op: z.literal("transfer"),
    ...atScene,
    group: z.string().min(1).max(30),
    ids: z.array(key).min(1).max(128),
  }),
  z.object({ op: z.literal("face"), ...ident, facing: coord.max(3) }),
  z.object({ op: z.literal("switch"), ...ident, on: z.boolean() }),
  z.object({
    op: z.literal("emotion"),
    ...ident,
    icon: z.enum([
      "",
      "!",
      "?",
      "spiral",
      "skull",
      "heart",
      "sleep",
      "anger",
      "music",
      "sweat",
      "dots",
    ]),
    jump: z.boolean().optional(),
  }),
  z.object({
    op: z.literal("cell"),
    ...atScene,
    ...pos.shape,
    kind: z.enum([
      "hide",
      "reveal",
      "private",
      "wall",
      "passage",
      "light",
      "removeLight",
      "spawn",
      "removeSpawn",
      "prop",
    ]),
    user: key.optional(),
    group: floor.shape.group.optional(),
    range: radius.optional(),
    tile: num.int().min(0).max(799999999).optional(),
  }),
  z.object({
    op: z.literal("mark"),
    ...atScene,
    ...pos.shape,
    text: z.string().max(80),
    to: pos.optional(),
    kind: z.enum(["pin", "circle", "arrow", "rect"]),
  }),
  z.object({ op: z.literal("unmark"), ...ident }),
  z.object({
    op: z.literal("weather"),
    ...atScene,
    weather,
    effect,
    durationMs: num.int().min(50).max(5000).optional(),
  }),
]);
export const tacticalRequest = z
  .object({ version: num.int().nonnegative(), action: actions })
  .strict();
export type Action = z.infer<typeof actions>;
export type Point = { x: number; y: number };
// Frozen witnesses plus the live scene/faction requirement, never sent to clients.
export type CueAudience = { visibleTo: string[]; audience: TacticalEventAudience };
export type Scene = z.infer<typeof scene> & {
  privateItems?: { i: number; users: string[] }[];
  effectId?: string;
  /** Internal cutscene audience, never a client-provided field. */
  effectViewers?: CueAudience;
  effectCell?: number;
  effectDurationMs?: number;
};
export type Token = Point & {
  id: string;
  scene: string;
  name: string;
  controller?: string;
  faction: string;
  hidden: boolean;
  locked: boolean;
  portrait: number;
  sprite?: string;
  down?: boolean;
  override?: boolean;
  facing: number;
  remaining: number;
  /** Unlike walking the last step, an explicit exhaustion also prevents portal use this round. */
  exhausted?: true;
  icon?: string;
  manual?: boolean;
  /** The cell a grid walk set out from, while that walk is the token's last change of place. */
  from?: Point;
  /** Internal cutscene audience for this particular walk. */
  walkViewers?: CueAudience;
  /** Optional walk speed multiplier for the recorded grid walk (default 1, e.g. 2 for 2x speed). */
  moveSpeed?: number;
  /** Transient animation id incremented whenever the token performs an emote hop. */
  jumpId?: string;
  /** Internal cutscene audience for this particular hop. */
  jumpViewers?: CueAudience;
};
export type Design = {
  id: string;
  sprite?: string;
  lamp?: z.infer<typeof lamp>;
  fromInventory?: boolean;
  approved?: boolean;
  on?: boolean;
};
export type Mark = Omit<Extract<Action, { op: "mark" }>, "op"> & { id: string; author: string };
export type Game = {
  version: number;
  settings: Settings;
  round: number;
  turnId?: string;
  tokens: Token[];
  designs: Design[];
  scenes: Scene[];
  marks: Mark[];
  memory: { scene: string; user: string; seen: Record<string, number[]> }[];
};
export type Context = {
  user: string;
  host: boolean;
  active: boolean;
  ended?: boolean;
  players: string[];
  cards: TacticalCard[];
  policy: TacticalPolicy;
  /** The module's chat can keep scenes apart (tables.features.sceneChat). */
  sceneChat?: boolean;
  /** True while an active cutscene event with lockMovement is running on this table. */
  movementLocked?: boolean;
};
export const layers = ["ground", "rugs", "objects", "props", "blocked"] as const;
export function requireRule(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new ApiError(409, "TACTICAL_RULE", reason);
}
export function requireManagePolicy(
  action: Extract<Action, { op: "manage" }>,
  policy: TacticalPolicy,
  turn: Settings["turn"],
) {
  if (!action.exhaust) return;
  requireRule(policy.exhaust === true, "模块未授权耗尽本回合移动额度");
  requireRule(!action.remove, "不能同时移除棋子和耗尽移动额度");
  requireRule(turn !== "free", "自由行动没有移动额度，请先在沙盘设置中选择统一回合或顺序回合");
}
export function permitted(ok: unknown): asserts ok {
  if (!ok) throw new ApiError(403, "TACTICAL_FORBIDDEN", "当前没有这项战棋操作权限。");
}
export const cell = (p: Point) => ({ x: Math.floor(p.x + 0.5), y: Math.floor(p.y + 0.5) });
export const index = (m: Scene, p: Point) => cell(p).y * m.width + cell(p).x;
export const inside = (m: Scene, p: Point) =>
  p.x >= -0.5 && p.y >= -0.5 && p.x < m.width - 0.5 && p.y < m.height - 0.5;
export const same = (a: Point, b: Point) => cell(a).x === cell(b).x && cell(a).y === cell(b).y;
export const blankGame = (policy: TacticalPolicy): Game => ({
  version: 0,
  settings: defaults(policy),
  round: 0,
  tokens: [],
  scenes: [],
  designs: [],
  marks: [],
  memory: [],
});
export function cardOf(t: Token, c: Context) {
  return t.manual ? undefined : c.cards.find((v) => v.id === t.id);
}
export function controller(t: Token, c: Context) {
  const owner = cardOf(t, c)?.owner;
  return owner ?? (t.controller && c.players.includes(t.controller) ? t.controller : undefined);
}
export function stats(t: Token, g: Game, c: Context) {
  const card = cardOf(t, c),
    s = g.settings;
  const down = t.override ?? card?.down ?? t.down ?? false;
  const vision = Math.min(64, Math.max(0, Math.floor(card?.vision ?? s.vision)));
  return {
    down,
    vision: down
      ? s.downVision === "none"
        ? 0
        : s.downVision === "half"
          ? Math.floor(vision / 2)
          : vision
      : vision,
    move: Math.min(512, Math.max(0, Math.floor(card?.movement ?? s.move))),
  };
}
export function mayMove(t: Token, g: Game, c: Context) {
  if (c.host) return true;
  if (c.movementLocked) return false;
  return (
    c.active &&
    g.settings.enabled &&
    !t.locked &&
    !t.hidden &&
    !t.exhausted &&
    controller(t, c) === c.user &&
    (!stats(t, g, c).down || g.settings.downMove) &&
    (g.settings.turn === "free" ||
      (g.round > 0 && (g.settings.turn === "shared" || g.turnId === t.id)))
  );
}
