import { sceneIdSchema, type NpcLines, type SceneTag } from "../sdk/index.js";
import { z } from "zod";
import { percentileResult, rollPercentile } from "./rules.js";
import { parseDamage, rollDamage } from "./dice.js";
export const combatMember = z
  .object({
    kind: z.enum(["investigator", "npc"]),
    id: z.uuid(),
    side: z.string().trim().min(1).max(30),
    weapon: z.number().int().min(0).max(39).default(0),
    readyFirearm: z.boolean().default(false),
    attacks: z.number().int().min(1).max(10).default(1),
    armor: z.number().int().min(0).max(999).optional(),
    defense: z.enum(["dodge", "fight_back", "none"]).default("dodge"),
    ammo: z
      .array(
        z.object({
          slot: z.number().int().min(0).max(39),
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
    ]),
    target: z.string().max(100).optional(),
    weapon: z.number().int().min(0).max(39).optional(),
    defense: z.enum(["dodge", "fight_back", "dive", "none"]).optional(),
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
  impale: boolean;
  capacity: number;
  rounds: number;
  reserve: number;
  malfunction: number;
  key: string;
  jammed?: boolean;
};
type WeaponSource = {
  name: string;
  skill: string;
  success?: number | null;
  damage: string;
  ammo: string;
  attacks?: string;
  customized?: boolean;
};
// Catalog entries have a fixed skill, but a player can rename the weapon. NPCs and custom
// slots instead use free text and sometimes have only a generic skill such as “射击”.
const catalogKinds = new Map([
  ["手枪", "firearm"],
  ["步枪/霰弹枪", "firearm"],
  ["冲锋枪", "firearm"],
  ["机关枪", "machineGun"],
  ["弓术", "projectile"],
  ["投掷", "projectile"],
]);
function weaponKind(w: WeaponSource) {
  if (w.customized === false) return catalogKinds.get(w.skill) ?? "melee";
  const label = `${w.skill} ${w.name}`;
  if (/机(?:关)?枪|machine[ -]?gun|minigun|gatling/i.test(label)) return "machineGun";
  if (/弓|弩|投掷|throw|\b(?:cross|long|short)?bow\b/i.test(label)) return "projectile";
  if (
    /手枪|步枪|霰弹|冲锋枪|火器|火枪|firearm|handgun|pistol|revolver|rifle|shotgun|\bsmg\b/i.test(
      label,
    )
  )
    return "firearm";
  return "melee";
}
/** Check one slot at a time. Never rewrite a special damage expression to make it rollable. */
export function weaponRules(w: WeaponSource, db: string) {
  const kind = weaponKind(w);
  const firearm = kind === "firearm" || kind === "machineGun";
  const capacity = firearm && /^\d+$/.test(w.ammo) && Number(w.ammo) <= 9999 ? Number(w.ammo) : 0;
  const reasons: string[] = [];
  if (!Number.isFinite(w.success)) reasons.push("缺少技能成功率");
  try {
    parseDamage(w.damage, db);
  } catch (e) {
    reasons.push(`伤害「${w.damage || "未填写"}」无法自动结算：${(e as Error).message}`);
  }
  if (firearm) {
    if (!capacity) reasons.push(`弹容量「${w.ammo}」不是 1～9999 的单一数值`);
    const rate = w.attacks?.normalize("NFKC").replace(/\s/g, "") ?? "";
    // E.g. “1(2)or全自动” permits a single shot; “全自动” does not. NPC weapons have no
    // rate field, so don't assume an unknown machine gun can fire a single shot either.
    if (
      (kind === "machineGun" || /自动|连射|连发|点射|auto|burst/i.test(rate)) &&
      !/^(?:1(?:\(\d+\))?(?:or|或|\/|$)|单发|半自动|single|semi-?auto)/i.test(rate)
    )
      reasons.push(`射击方式「${w.attacks || "未填写"}」无法确认可单发`);
  }
  if (kind === "projectile") reasons.push("弓弩、投掷不能按近战结算");
  return {
    firearm,
    capacity,
    manualOnly: reasons.length > 0,
    ...(reasons.length && { manualReason: reasons.join("；") }),
  };
}
export const canFightBack = (w: CombatWeapon) => !w.firearm && !w.manualOnly;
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
  defense?: "dodge" | "fight_back" | "dive" | "none";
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
  if (choice === "fight_back")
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
