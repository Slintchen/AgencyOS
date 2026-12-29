import type { ModuleStorage } from "../sdk/index.js";
import type { Card, Scenario } from "./api.js";
import { cocCatalog, fullSkills, statKeys, statNames } from "./rules.js";

const synonyms: Record<string, string[]> = {
  体型: ["体形"],
  智力: ["灵感", "idea"],
  教育: ["知识", "know"],
  HP: ["生命", "生命值", "体力", "血量", "耐久"],
  MP: ["魔法", "魔法值", "魔力"],
  SAN: ["理智", "理智值", "sanity", "san值"],
  幸运: ["运气", "luck", "luk"],
  侦查: ["侦察", "spot", "spothidden"],
  图书馆使用: ["图书馆", "图书", "library", "libraryuse"],
  聆听: ["听力", "listen"],
  斗殴: ["格斗", "搏斗", "brawl"],
  手枪: ["射击", "handgun"],
  闪避: ["dodge"],
  魅惑: ["取悦"],
  计算机使用: ["计算机", "电脑"],
  信用评级: ["信用", "信誉", "cr"],
  克苏鲁神话: ["克苏鲁", "cm"],
  汽车驾驶: ["汽车", "驾驶"],
  锁匠: ["开锁", "撬锁"],
  自然学: ["博物学"],
  导航: ["领航"],
  操作重型机械: ["重型操作", "重型机械", "重型"],
  骑乘: ["骑术"],
  驯兽: ["动物驯养", "驯养动物"],
};

// The bridge inserts names into a Dice! .st command. Never use arbitrary sheet text as syntax.
const safeName = (name: string) =>
  /^[a-zA-Z\p{Script=Han}]{1,24}$/u.test(name) && !Object.hasOwn(Object.prototype, name);
const definitions = new Map(cocCatalog.skills.map((s) => [s.id, s]));

export async function diceSheet(
  storage: Pick<ModuleStorage, "collection">,
  tableId: string,
  userId: string,
) {
  const scenario = await storage.collection<Scenario>("coc7Scenarios").findOne(
    { _id: tableId, status: "active" },
    {
      projection: {
        "participants.userId": 1,
        "participants.characterId": 1,
        "participants.review.status": 1,
      },
    },
  );
  const seat = scenario?.participants.find((p) => p.userId === userId);
  if (seat?.review?.status !== "approved") return null;

  // Approval was version-checked on start. Growth and resource spending advance the live version.
  const card = await storage.collection<Card>("coc7Characters").findOne(
    {
      _id: seat.characterId,
      ownerId: userId,
      enrollmentLocks: { $elemMatch: { scenarioId: tableId, phase: "enrolled" } },
    },
    { projection: { stats: 1, resources: 1, "profile.skills": 1, growth: 1 } },
  );
  if (!card) return null;

  const values: Record<string, number> = {};
  const aliases: Record<string, string> = {};
  function add(name: string, value: number, extra: string[] = []) {
    if (
      !safeName(name) ||
      !Number.isSafeInteger(value) ||
      Object.hasOwn(aliases, name.toLowerCase())
    )
      return;
    values[name] = value;
    for (const alias of [name, ...(synonyms[name] ?? []), ...extra]) {
      if (!safeName(alias)) continue;
      aliases[alias.toLowerCase()] ??= name;
      aliases[alias] ??= name;
    }
  }
  for (const key of statKeys) add(statNames[key], card.stats[key], [key]);
  const { hp, mp, san, luck } = card.resources;
  add("HP", hp);
  add("MP", mp);
  add("SAN", san);
  add("幸运", luck);

  // A player's specialty or imported skill named 侦查 must not shadow the catalogue skill.
  const skills = fullSkills(card.profile, card.stats, card.growth);
  for (const skill of skills) {
    const definition = definitions.get(skill.id);
    if (definition && !definition.specialty) add(definition.name, skill.value);
  }
  for (const skill of skills) {
    const definition = definitions.get(skill.id);
    if (definition && !definition.specialty) continue;
    const label = definition?.name ?? skill.name;
    if (!skill.specialty) {
      if (!definition) add(label, skill.value);
      continue;
    }
    // Unassigned specialty slots aren't checks. 步枪/霰弹枪 is a single shared proficiency.
    const family = label.replace(/[：:①②③]$/u, "");
    const parts = skill.specialty.split(/[／/]/u).map((p) => p.trim());
    const names = parts.map((p) => family + p);
    const primary = Object.hasOwn(aliases, parts[0].toLowerCase()) ? names[0] : parts[0];
    add(primary, skill.value, [...parts, ...names]);
  }
  return { cardId: card._id, values, aliases };
}
