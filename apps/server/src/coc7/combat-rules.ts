import { sceneIdSchema, type NpcLines, type SceneTag } from "../sdk/index.js";
import { z } from "zod";
import { percentileResult, rollPercentile } from "./rules.js";
import { rollDamage } from "./dice.js";
export { weaponRules } from "./advanced-weapons.js";
export const combatMember = z
  .object({
    kind: z.enum(["investigator", "npc"]),
    id: z.uuid(),
    side: z.string().trim().min(1).max(30),
    weapon: z.number().int().min(0).max(39).default(0),
    readyFirearm: z.boolean().default(false),
    attacks: z.number().int().min(1).max(10).default(1),
    armor: z.number().int().min(0).max(999).optional(),
    build: z.int().min(-99).max(999).optional(),
    defense: z.enum(["dodge", "fight_back", "none"]).default("dodge"),
    ammo: z
      .array(
        z.object({
          slot: z.number().int().min(0).max(39),
          capacity: z.int().min(1).max(9999).optional(),
          rounds: z.number().int().min(0).max(9999),
          reserve: z.number().int().min(0).max(99999),
        }),
      )
      .max(40)
      .default([]),
  })
  .strict();
const combatMode = z.enum(["manual", "auto", "narrative"]);
const combatCondition = z.enum(["normal", "unconscious", "dying", "dead"]);
export const combatStartSchema = z
  .object({
    operationId: z.uuid(),
    mode: combatMode,
    // The scene it takes place in: its chat lines go to that channel.
    scene: sceneIdSchema.optional(),
    members: z.array(combatMember).min(2).max(30),
    opening: z
      .object({
        attacker: z.string(),
        target: z.string(),
        awareness: z.enum(["aware", "unaware"]),
        advantage: z.enum(["bonus", "automatic"]).default("bonus"),
      })
      .strict()
      .optional(),
  })
  .strict();
export const combatCommandSchema = z
  .object({
    operationId: z.uuid(),
    combatId: z.uuid(),
    version: z.number().int().min(0),
    action: z.enum([
      "attack",
      "respond",
      "confirm",
      "pass",
      "reload",
      "aid",
      "medicine",
      "next",
      "end",
      "mode",
      "adjust",
      "condition",
      "repair",
      "aim",
      "maneuver",
      "volley",
    ]),
    intent: z.enum(["knockdown", "restrain", "disarm", "advantage", "custom"]).optional(),
    tactics: z
      .array(z.enum(["aim", "quick_reload", "cover", "prone", "build", "melee"]))
      .max(6)
      .optional(),
    segment: z.int().min(0).max(2).optional(),
    fireMode: z.enum(["rapid", "burst", "full_auto"]).optional(),
    progressive: z.boolean().optional(),
    shots: z.int().min(1).max(100).optional(),
    groupSize: z.int().min(1).max(100).optional(),
    fired: z.int().min(0).max(100).optional(),
    hits: z.int().min(0).max(100).optional(),
    impales: z.int().min(0).max(100).optional(),
    jam: z.boolean().optional(),
    stop: z.boolean().optional(),
    target: z.string().max(100).optional(),
    weapon: z.number().int().min(0).max(39).optional(),
    defense: z.enum(["dodge", "fight_back", "dive", "maneuver", "none"]).optional(),
    range: z.enum(["base", "long", "extreme", "point_blank"]).default("base"),
    bonus: z.number().int().min(-2).max(2).default(0),
    mode: combatMode.optional(),
    condition: combatCondition.optional(),
    changes: z
      .object({
        hp: z.int().min(0).max(9999).optional(),
        hpMax: z.int().min(1).max(9999).optional(),
        major: z.boolean().optional(),
        condition: combatCondition.optional(),
        armor: z.int().min(0).max(999).optional(),
        dex: z.int().min(0).max(999).optional(),
        dodge: z.int().min(0).max(999).optional(),
        attacks: z.int().min(1).max(10).optional(),
      })
      .strict()
      .optional(),
    reason: z.string().trim().max(500).default(""),
  })
  .strict();
export type CombatCommand = z.infer<typeof combatCommandSchema>;
export type CombatWeapon = {
  slot: number;
  name: string;
  skill: number;
  damage: string;
  firearm: boolean;
  manualOnly?: boolean;
  manualReason?: string;
  capacities?: number[];
  segments?: string[];
  rate?: string;
  ranges?: string;
  volleyOnly?: boolean;
  projectile?: boolean;
  impale: boolean;
  capacity: number;
  rounds: number;
  reserve: number;
  malfunction: number;
  key: string;
  jammed?: boolean;
};
export const canFightBack = (w: CombatWeapon) => !w.firearm && !w.projectile && !w.manualOnly;
export type CombatActor = {
  /** Private snapshot. Never include lines or trigger bookkeeping in a combat view. */
  combatLines?: Partial<NpcLines>;
  halfSpoken?: boolean;
  downSpoken?: boolean;
  key: string;
  kind: "investigator" | "npc";
  id: string;
  ownerId: string;
  name: string;
  side: string;
  dex: number;
  con: number;
  hp: number;
  hpMax: number;
  db: string;
  build?: number;
  armor: number;
  dodge: number;
  aid: number;
  medicine?: number; // Absent from combat snapshots created before 1.42.0.
  weapons: CombatWeapon[];
  weapon: number;
  readyFirearm: boolean;
  initiative: number;
  attacks: number;
  used: number;
  defenses: number;
  skipAttack: boolean;
  condition: "normal" | "unconscious" | "dying" | "dead";
  major: boolean;
  wound: number;
  aidWound: number;
  defense: "dodge" | "fight_back" | "none";
  tie: number;
};
export type CombatRoll = ReturnType<typeof rollPercentile> & {
  kind: "skill";
  characterId?: string;
  characterName: string;
  label: string;
  purpose: string;
  combatId: string;
  attackId: string;
  luck?: {
    operationId: string;
    amount: number;
    originalValue: number;
  };
  growthEligible?: boolean;
  malfunction?: boolean;
};
export type CombatPending = {
  id: string;
  attacker: string;
  target: string;
  weapon: number;
  range: "base" | "long" | "extreme" | "point_blank";
  bonus: number;
  phase: "response" | "luck";
  defense?: CombatCommand["defense"];
  intent?: CombatCommand["intent"];
  reason?: string;
  tactics?: string[];
  segment?: number;
  fireMode?: CombatCommand["fireMode"];
  progressive?: boolean;
  shots?: number;
  groupSize?: number;
  fired?: number;
  groupIndex?: number;
  attackRoll?: CombatRoll;
  defenseRoll?: CombatRoll;
  attackMessageId?: string;
  defenseMessageId?: string;
  confirmed: string[];
  automatic?: boolean;
};
export type CombatState = {
  _id: string;
  scenarioId: string;
  keeperId: string;
  combatId: string;
  activeActorKeys: string[];
  /** Private reservation while paying a cost from an actor's HP. */
  _mythosBusy?: string;
  _mythosEpoch?: number;
  version: number;
  status: "active" | "ended";
  mode: z.infer<typeof combatMode>;
  round: number;
  index: number;
  order: string[];
  actors: CombatActor[];
  pending?: CombatPending;
  /** The scene it takes place in; without one its lines are for the whole table. */
  scene?: SceneTag;
  opening?: z.infer<typeof combatStartSchema>["opening"];
  openingDone?: boolean;
  effects: any[];
  outbox: any[];
  operations: Record<
    string,
    {
      hash: string;
    }
  >;
  autoPaused?: boolean;
  createdAt: Date;
  updatedAt: Date;
};
export const combatRank = (level: string) =>
  ({ critical: 4, extreme: 3, hard: 2, regular: 1, failure: 0, fumble: -1 })[level] ?? -1;
export function orderActors(actors: CombatActor[]) {
  return [...actors]
    .sort(
      (a, b) =>
        b.initiative - a.initiative ||
        (b.weapons.find((w) => w.slot === b.weapon)?.skill ?? 0) -
          (a.weapons.find((w) => w.slot === a.weapon)?.skill ?? 0) ||
        a.tie - b.tie,
    )
    .map((a) => a.key);
}
export const currentActor = (s: CombatState) => s.actors.find((a) => a.key === s.order[s.index]);
export function advance(s: CombatState) {
  const prior = currentActor(s);
  if (prior) {
    prior.used = 0;
    prior.skipAttack = false;
  }
  if (s.opening && !s.openingDone) {
    s.openingDone = true;
    s.order = orderActors(s.actors).filter((k) => k !== s.opening!.attacker);
    s.order.push(s.opening.attacker);
    s.index = 0;
    return;
  }
  s.index++;
  if (s.index >= s.order.length) {
    s.round++;
    s.index = 0;
    s.order = orderActors(s.actors);
    for (const a of s.actors) {
      a.defenses = 0;
      a.used = 0;
    }
  }
}
export function meleeOutcome(
  attack: CombatRoll,
  defense: CombatRoll | undefined,
  choice: string,
  automatic = false,
) {
  const a = combatRank(attack.level),
    d = defense ? combatRank(defense.level) : -1;
  if (automatic && attack.level !== "fumble") return "attacker";
  if (a < 1 && d < 1) return "neither";
  if (choice === "fight_back" || choice === "maneuver")
    return a >= 1 && a >= d ? "attacker" : d >= 1 ? "defender" : "neither";
  return a >= 1 && a > d ? "attacker" : "neither";
}
export function calculateHit(s: CombatState, p: CombatPending) {
  const attacker = s.actors.find((a) => a.key === p.attacker)!,
    weapon = attacker.weapons.find((w) => w.slot === p.weapon)!;
  if (weapon.firearm) return p.attackRoll!.success ? "attacker" : "neither";
  return meleeOutcome(p.attackRoll!, p.defenseRoll, p.defense ?? "none", p.automatic);
}
/** An extreme success (not a counter-attack) impales or deals maximum damage. */
export function damageMode(weapon: CombatWeapon, level: string, counter = false) {
  return !counter && combatRank(level) >= 3 ? (weapon.impale ? "impale" : "maximum") : "normal";
}
export function damageFor(
  actor: CombatActor,
  weapon: CombatWeapon,
  level: string,
  counter: boolean,
  die: (s: number) => number,
) {
  return rollDamage(weapon.damage, actor.db, die, damageMode(weapon, level, counter));
}
export function adjustedRoll(r: CombatRoll, amount: number, operationId: string): CombatRoll {
  if (r.luck || r.malfunction || ["critical", "fumble"].includes(r.level) || r.value - amount < 2)
    throw new Error("此战斗检定不能燃运。");
  return {
    ...r,
    ...percentileResult(r.value - amount, r.target, r.difficulty),
    label: r.label,
    luck: { operationId, amount, originalValue: r.value },
    growthEligible: false,
  };
}
