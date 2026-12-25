import { createHash, randomUUID } from "node:crypto";
import { ApiError, type ModuleStorage } from "../sdk/index.js";
import { weaponRules, type WeaponSource } from "./advanced-weapons.js";
import type { Card, Scenario } from "./api.js";
import type { ChaseCommand, ChaseOption } from "./chase-schema.js";
import type { CombatState } from "./combat-rules.js";
import type { Npc } from "./npc-api.js";
import { derived, fullSkills, type Stats } from "./rules.js";
import { equippedWeapons, normalizedSheet } from "./sheet.js";

type Magazine = { key: string; rounds: number; reserve: number; jammed: boolean };
type Ledger = Pick<Card, "_id" | "version" | "_appliedCocOps"> & {
  ammunition?: Record<string, Magazine>;
  _chaseEffectEpoch?: number;
};
type EffectCommand = Extract<ChaseCommand, { action: "effect" }>;
export type ChaseEffect = EffectCommand & {
  attempt: string;
  scenarioId: string;
  keeperId: string;
  epoch?: number;
  fingerprint: string;
  hp?: number;
  magazine?: Magazine;
};

const hash = (data: unknown) => createHash("sha256").update(JSON.stringify(data)).digest("hex");

// Keep the key and first-load defaults identical to combat.actorFor. Multiple sizes
// are not a choice until combat has recorded a matching magazine on this slot.
function magazines(
  weapons: ((WeaponSource & { slot: number }) | null)[],
  db: string,
  stored: Ledger["ammunition"],
) {
  return weapons.flatMap((w) => {
    if (!w) return [];
    const rules = weaponRules(w, db);
    if (!rules.firearm || rules.manualOnly) return [];
    const { name, skill, damage, slot } = w;
    const keyFor = (capacity: number) => hash({ name, skill, damage, capacity });
    const prior = stored?.[slot];
    const capacity = rules.capacities
      ? rules.capacities.find((n) => keyFor(n) === prior?.key)
      : rules.capacity;
    if (!capacity) return [];
    const key = keyFor(capacity);
    const { rounds, reserve, jammed } =
      prior?.key === key ? prior : { rounds: capacity, reserve: 0, jammed: false };
    if (
      !Number.isInteger(rounds) ||
      rounds < 0 ||
      rounds > capacity ||
      !Number.isInteger(reserve) ||
      reserve < 0 ||
      reserve > 99999
    )
      return [];
    return [{ slot, name, capacity, rounds, reserve, jammed: !!jammed, key }];
  });
}

function describe(subject: (Card | Npc) & Ledger) {
  const { version, stats, _id, ammunition } = subject;
  const common = { version, dex: stats.DEX, con: stats.CON };
  if ("profile" in subject) {
    const { profile, stats, growth, resources } = subject;
    const skills = fullSkills(profile, stats, growth);
    const skill = (id: string) => skills.find((s) => s.id === id)?.value;
    const { move, damageBonus } = derived(stats, profile.age);
    const weapons = equippedWeapons(normalizedSheet(profile).backpack, skills, damageBonus);
    return {
      ...common,
      key: `investigator:${_id}`,
      name: profile.name,
      hp: resources.hp,
      mov: move,
      drive: skill("left-29"),
      ride: skill("right-29"),
      pilot: skill("right-26"),
      weapons: magazines(weapons, damageBonus, ammunition),
    };
  }
  const { name, hp, skills, move } = subject;
  const skill = (pattern: RegExp) => skills.find((s) => pattern.test(s.name))?.value;
  const db =
    subject.damageBonus ||
    (stats.STR !== undefined && stats.SIZ !== undefined
      ? derived(stats as Stats, 25).damageBonus
      : "");
  const weapons = subject.weapons.map((w, slot) => ({
    ...w,
    slot,
    success: w.value ?? skills.find((s) => s.name === w.skill)?.value,
  }));
  return {
    ...common,
    key: `npc:${_id}`,
    name,
    hp,
    mov: /^\d{1,2}$/.test(move.trim()) ? Number(move) : undefined,
    drive: skill(/^(汽车驾驶|驾驶汽车|驾驶[：:]?汽车|drive auto|drive)$/i),
    ride: skill(/^(骑乘|骑术|ride)$/i),
    pilot: skill(/^(驾驶|驾驶[：:].+|飞行驾驶|pilot(?: .+)?)$/i),
    weapons: magazines(weapons, db, ammunition),
  };
}

export async function chaseOptions(storage: ModuleStorage, s: Scenario): Promise<ChaseOption[]> {
  if (s.status !== "active") return [];
  const [cards, npcs] = await Promise.all([
    storage
      .collection<Card & Ledger>("coc7Characters")
      .find({ _id: { $in: s.participants.map((p) => p.characterId) } })
      .toArray(),
    storage
      .collection<Npc & Ledger>("coc7Npcs")
      .find({ scenarioId: s._id, keeperId: s.keeperId })
      .sort({ createdAt: 1 })
      .limit(500)
      .toArray(),
  ]);
  const seated = s.participants.flatMap((p) =>
    cards.filter((c) => c._id === p.characterId && c.ownerId === p.userId),
  );
  return [...seated, ...npcs].map((subject) => {
    const { weapons, ...option } = describe(subject);
    return {
      ...option,
      weapons: weapons.map(({ slot, name, capacity, rounds, reserve, jammed }) => ({
        slot,
        name,
        capacity,
        rounds,
        reserve,
        jammed,
      })),
    };
  });
}

function target(s: Scenario, actor: string) {
  const [kind, _id] = actor.split(":");
  if (kind === "npc") return { _id, scenarioId: s._id, keeperId: s.keeperId };
  const seat = s.participants.find((p) => p.characterId === _id);
  if (kind === "investigator" && seat) return { _id, ownerId: seat.userId };
}

function invalid(message: string): never {
  throw new ApiError(400, "COC_CHASE_INPUT", message);
}

export async function prepareEffect(
  storage: ModuleStorage,
  s: Scenario,
  b: EffectCommand,
): Promise<ChaseEffect> {
  if ((b.slot === undefined) !== (b.shots === undefined) || (!b.damage && !b.shots))
    invalid("请确认伤害或同时指定武器槽和消耗发数。");
  const filter = target(s, b.actor);
  if (!filter) invalid("请选择本桌的角色。");
  const subject =
    "scenarioId" in filter
      ? await storage.collection<Npc & Ledger>("coc7Npcs").findOne(filter)
      : await storage.collection<Card & Ledger>("coc7Characters").findOne(filter);
  if (!subject) throw new ApiError(404, "COC_CHASE_NOT_FOUND", "未找到本桌角色。");
  if (subject._appliedCocOps?.[b.operationId])
    throw new ApiError(409, "COC_OPERATION_CONFLICT", "操作编号已用于其他裁定。");
  if (s.status !== "active" || s._combat || subject.version !== b.actorVersion)
    throw new ApiError(409, "COC_CHASE_CONFLICT", "角色或战斗状态已变化，请刷新后重新裁定。");
  const effect: ChaseEffect = {
    ...b,
    attempt: randomUUID(),
    scenarioId: s._id,
    keeperId: s.keeperId,
    fingerprint: hash(["chase", s._id, s.keeperId, b]),
    ...(subject._chaseEffectEpoch !== undefined && { epoch: subject._chaseEffectEpoch }),
  };
  if (b.damage) {
    const hp = "profile" in subject ? subject.resources.hp : subject.hp;
    if (hp === undefined) invalid("该角色未填写 HP，请先补齐或只确认弹药。");
    effect.hp = Math.max(0, hp - b.damage);
  }
  if (b.shots) {
    const gun = describe(subject).weapons.find((w) => w.slot === b.slot);
    if (!gun || gun.jammed || gun.rounds < b.shots) invalid("弹匣未确定、武器卡壳或余弹不足。");
    effect.magazine = {
      key: gun.key,
      rounds: gun.rounds - b.shots,
      reserve: gun.reserve,
      jammed: false,
    };
  }
  return effect;
}

export async function applyEffect(
  storage: ModuleStorage,
  s: Scenario,
  e: ChaseEffect,
): Promise<boolean> {
  const filter = target(s, e.actor);
  if (!filter || s._id !== e.scenarioId || s.keeperId !== e.keeperId) return false;
  const npc = "scenarioId" in filter;
  const collection = storage.collection<Ledger>(npc ? "coc7Npcs" : "coc7Characters");
  const receipt = `_appliedCocOps.${e.operationId}`;
  const applied = async () =>
    !!(await collection.findOne(
      { ...filter, [receipt]: e.fingerprint },
      { projection: { _id: 1 } },
    ));
  if (await applied()) return true;
  const scenarios = storage.collection<Scenario>("coc7Scenarios");
  // Other tables check our reservation before building a combat draft. Invalidate
  // drafts already past that check, then rule out reservations won before this bump.
  if (!npc)
    await scenarios.updateMany(
      { _id: { $ne: s._id }, status: "active", "participants.characterId": filter._id },
      { $inc: { _recoveryEpoch: 1 } },
    );
  const busy =
    s.status !== "active" ||
    s._combat ||
    (await scenarios.findOne(
      { "_combat.draft.activeActorKeys": e.actor },
      { projection: { _id: 1 } },
    )) ||
    (await storage.collection<CombatState>("coc7Combats").findOne(
      {
        $or: [{ status: "active", activeActorKeys: e.actor }, { "effects.actorId": filter._id }],
      },
      { projection: { _id: 1 } },
    ));
  const cas = {
    ...filter,
    version: e.actorVersion,
    [receipt]: { $exists: false },
    _chaseEffectEpoch: e.epoch ?? { $exists: false },
  };
  if (!busy) {
    const saved = await collection.updateOne(
      { ...cas, ...(!npc && { "editLocks.phase": { $ne: "starting" } }) },
      {
        $set: {
          ...(e.hp !== undefined && { [npc ? "hp" : "resources.hp"]: e.hp }),
          ...(e.magazine && { [`ammunition.${e.slot}`]: e.magazine }),
          [receipt]: e.fingerprint,
          updatedAt: new Date(),
        },
        $inc: { version: 1 },
      },
    );
    if (saved.matchedCount) return true;
  }
  // A temporary start/commit lock may disappear while another recovery is in
  // flight. Fence off late writers before allowing the caller to release the slot.
  await collection.updateOne(cas, { $inc: { _chaseEffectEpoch: 1 } });
  return applied();
}
