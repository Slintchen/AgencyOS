import { randomInt } from "node:crypto";
import { z } from "zod";
import occupations from "./occupations.json" with { type: "json" };
import skillDefinitions from "./skills.json" with { type: "json" };
import statDescriptions from "./stat-descriptions.json" with { type: "json" };
import { ApiError } from "../sdk/index.js";
import { sheetShape, sheetCatalog, equippedWeapons } from "./sheet.js";
import { occupationTemplate, occupationTemplateVersion, validateOccupation } from "./occupation.js";
import type { Card } from "./api.js";

export const statNames = {
  STR: "力量",
  CON: "体质",
  SIZ: "体型",
  DEX: "敏捷",
  APP: "外貌",
  INT: "智力",
  POW: "意志",
  EDU: "教育",
} as const;
export const statKeys = Object.keys(statNames) as (keyof typeof statNames)[];
export type Stats = Record<keyof typeof statNames, number>;
/** The sheet's descriptive text for an attribute value (see stat-descriptions.json). */
export function statDescription(key: keyof Stats, value: number) {
  if (value > statDescriptions.beyondHumanAbove)
    return statDescriptions.beyondHumanTemplate.replace("{name}", statNames[key]);
  return statDescriptions.bands[key].find((b) => value <= b.max)?.text ?? "";
}
export const statsSchema = z.object(
  Object.fromEntries(
    statKeys.map((k) => [
      k,
      z
        .number()
        .int()
        .min(15)
        .max(90)
        .refine((n) => n % 5 === 0, "属性应为 5 的倍数"),
    ]),
  ) as Record<keyof Stats, z.ZodNumber>,
);
export const text = (max: number) => z.string().trim().max(max);
export const skillSchema = z.object({
  id: text(50).min(1),
  specialty: text(60).default(""),
  occupation: z.number().int().min(0).max(99).default(0),
  personal: z.number().int().min(0).max(99).default(0),
  growth: z.number().int().min(0).max(999).default(0),
  base: z.number().int().min(0).max(99).optional(),
  name: text(70).optional(),
});
export type Skill = z.infer<typeof skillSchema>;
export const profileSchema = z.object({
  name: text(60).min(1),
  age: z.number().int().min(15).max(89),
  gender: text(40).default(""),
  era: text(60).default("1920年代"),
  residence: text(120).default(""),
  birthplace: text(120).default(""),
  occupationId: z.string().refine((id) => occupations.some((o) => o.id === id), "请选择职业"),
  /** The investigator's own occupation as written on the sheet (e.g. 星空智慧圣女);
   * occupationId only selects the rules template used for skill points. */
  occupationTitle: text(60).default(""),
  occupationSkills: z.array(text(50)).max(8).default([]),
  occupationTemplateVersion: z.literal(occupationTemplateVersion).optional(),
  skills: z.array(skillSchema).max(90).default([]),
  backstory: text(12000).default(""),
  possessions: text(6000).default(""),
  ...sheetShape,
});
export type Profile = z.infer<typeof profileSchema>;
export const generationRule = "coc7-core-3d6-v1";
// The module rolls attributes through the platform dice service (rolls.ts); the default die is
// only for tests that check the ranges.
export function randomSet(d6 = () => randomInt(1, 7)) {
  return Object.fromEntries(
    statKeys.map((k) => {
      const high = k === "SIZ" || k === "INT" || k === "EDU";
      return [k, (d6() + d6() + (high ? 6 : d6())) * 5];
    }),
  ) as Stats;
}
export function randomLuck(d6: () => number) {
  return (d6() + d6() + d6()) * 5;
}
export function attributeTotal(stats: Stats) {
  return statKeys.reduce((n, k) => n + stats[k], 0);
}
export function occupationBudget(id: string, stats: Stats) {
  const o = occupations.find((o) => o.id === id);
  if (!o) throw new ApiError(400, "COC_OCCUPATION", "请选择职业。");
  return (
    stats.EDU * o.factor +
    (o.secondary.length ? Math.max(...o.secondary.map((k) => stats[k as keyof Stats])) * 2 : 0)
  );
}
export function baseSkill(id: string, stats: Stats, specialty?: string) {
  const d = skillDefinitions.find((d) => d.id === id);
  const option = d?.options?.find((o) => o.name === (specialty || d.defaultSpecialty));
  if (option) return option.base;
  return d?.base === "DEX/2"
    ? Math.floor(stats.DEX / 2)
    : d?.base === "EDU"
      ? stats.EDU
      : Number(d?.base ?? 0);
}
const skillsById = (profile: Profile) => new Map(profile.skills.map((s) => [s.id, s]));
const effectiveSpecialty = (skill?: Skill, fallback?: string) => skill?.specialty || fallback || "";

// Growth and first mastery are keyed by slot. Compare the actual specialties after occupation
// defaults, including slots absent from an old sheet but already awarded growth by the keeper.
export function validateSpecialtyChange(
  card: Pick<Card, "profile" | "growth" | "masteredSkills" | "_experience" | "enrollmentLocks">,
  next: Profile,
) {
  const saved = skillsById(card.profile),
    proposed = skillsById(next);
  const marked = new Set(
    card.enrollmentLocks?.flatMap(
      ({ scenarioId }) =>
        card._experience?.[scenarioId]?.sources
          .filter((s) => s.status === "confirmed")
          .map((s) => s.skillId) ?? [],
    ),
  );
  for (const d of skillDefinitions) {
    if (!d.specialty) continue;
    const previous = saved.get(d.id);
    if (
      !previous?.growth &&
      !card.growth?.[d.id] &&
      !card.masteredSkills?.includes(d.id) &&
      !marked.has(d.id)
    )
      continue;
    const current = effectiveSpecialty(previous, d.defaultSpecialty);
    if (effectiveSpecialty(proposed.get(d.id), d.defaultSpecialty) !== current)
      throw new ApiError(
        400,
        "COC_SPECIALTY_LOCKED",
        `「${d.name}${current || "未填写专长"}」已有成长标记、成长或精通记录，不能更换专长。`,
      );
  }
}

export function fullSkills(profile: Profile, stats: Stats, earned: Record<string, number> = {}) {
  const allocated = skillsById(profile);
  return [
    ...skillDefinitions.map((d) => {
      const s = allocated.get(d.id);
      const base = s?.base ?? baseSkill(d.id, stats, s?.specialty);
      return {
        ...d,
        ...s,
        specialty: effectiveSpecialty(s, d.defaultSpecialty),
        base,
        growth: (s?.growth ?? 0) + (earned[d.id] ?? 0),
        value:
          base + (s?.occupation ?? 0) + (s?.personal ?? 0) + (s?.growth ?? 0) + (earned[d.id] ?? 0),
      };
    }),
    ...profile.skills
      .filter((s) => !skillDefinitions.some((d) => d.id === s.id))
      .map((s) => ({
        ...s,
        name: s.name ?? "自设技能",
        base: s.base ?? 1,
        growth: s.growth + (earned[s.id] ?? 0),
        value: (s.base ?? 1) + s.occupation + s.personal + s.growth + (earned[s.id] ?? 0),
      })),
  ];
}
export function validateAllocation(
  profile: Profile,
  stats: Stats,
  imported = false,
  creationPow = stats.POW,
) {
  if (!imported && profile.occupationTemplateVersion === occupationTemplateVersion)
    validateOccupation(profile);
  if (
    new Set(profile.skills.map((s) => s.id)).size !== profile.skills.length ||
    new Set(profile.occupationSkills).size !== profile.occupationSkills.length
  )
    throw new ApiError(400, "COC_SKILLS", "技能不能重复。");
  let occupation = 0,
    personal = 0;
  for (const s of profile.skills) {
    const d = skillDefinitions.find((d) => d.id === s.id);
    if (!d && !imported)
      throw new ApiError(400, "COC_SKILLS", "不支持该技能，请在现有专长栏中选择。");
    if (!imported && s.base !== undefined)
      throw new ApiError(400, "COC_SKILL_BASE", "初始技能值由系统计算。");
    if (!imported && s.growth)
      throw new ApiError(400, "COC_GROWTH", "新建调查员不能自行添加成长。");
    if (!imported && d?.name === "信用评级" && s.personal)
      throw new ApiError(400, "COC_CREDIT", "信用评级只能使用职业点。");
    if (!imported && d?.name === "克苏鲁神话" && (s.occupation || s.personal))
      throw new ApiError(400, "COC_MYTHOS", "初始克苏鲁神话不能通过职业或兴趣点购买。");
    if (
      !imported &&
      s.occupation &&
      d?.name !== "信用评级" &&
      !profile.occupationSkills.includes(s.id)
    )
      throw new ApiError(400, "COC_OCCUPATION_SKILL", "职业点只能用于选定的本职技能及信用评级。");
    const base =
      imported && s.base !== undefined
        ? s.base
        : d
          ? baseSkill(s.id, stats, s.specialty)
          : (s.base ?? 1);
    const cap = imported && !["left-25", "left-26"].includes(s.id) ? 999 : 99;
    if (base + s.occupation + s.personal + s.growth > cap)
      throw new ApiError(400, "COC_SKILL_CAP", `该技能数值超过允许范围 ${cap}。`);
    occupation += s.occupation;
    personal += s.personal;
  }
  const occupationMax = occupationBudget(profile.occupationId, { ...stats, POW: creationPow });
  if (!imported && (occupation > occupationMax || personal > stats.INT * 2))
    throw new ApiError(400, "COC_SKILL_BUDGET", "职业或兴趣技能点超过可用额度。");
  const weapons = equippedWeapons(
    profile.backpack,
    fullSkills(profile, stats),
    derived(stats, profile.age).damageBonus,
  );
  if (weapons.some((w) => w?.invalidSkill))
    throw new ApiError(400, "COC_WEAPON_SKILL", "武器所选技能与类型不符，请重新选择对应技能。");
  return {
    occupation,
    occupationMax,
    personal,
    personalMax: stats.INT * 2,
  };
}
/** What to show as the investigator's occupation: the own title first, else the template name. */
export function occupationDisplay(
  profile: Pick<Profile, "occupationId"> & { occupationTitle?: string },
) {
  return (
    profile.occupationTitle?.trim() ||
    occupations.find((o) => o.id === profile.occupationId)?.name ||
    ""
  );
}
export function derived(stats: Stats, age: number, mythos = 0) {
  const sum = stats.STR + stats.SIZ;
  const build =
    sum < 65
      ? -2
      : sum < 85
        ? -1
        : sum < 125
          ? 0
          : sum < 165
            ? 1
            : sum < 205
              ? 2
              : 3 + Math.floor((sum - 205) / 80);
  const damageBonus =
    build < 0 ? String(build) : build === 0 ? "0" : build === 1 ? "+1D4" : `+${build - 1}D6`;
  return {
    hpMax: Math.floor((stats.CON + stats.SIZ) / 10),
    mpMax: Math.floor(stats.POW / 5),
    sanMax: 99 - mythos,
    build,
    damageBonus,
    move: Math.max(
      0,
      (stats.STR < stats.SIZ && stats.DEX < stats.SIZ
        ? 7
        : stats.STR > stats.SIZ && stats.DEX > stats.SIZ
          ? 9
          : 8) - Math.max(0, Math.floor(age / 10) - 3),
    ),
  };
}
export const difficulties = { regular: "通常", hard: "困难", extreme: "极难" };
export function percentileResult(
  value: number,
  target: number,
  difficulty: keyof typeof difficulties = "regular",
) {
  const level =
    value === 1
      ? "critical"
      : value === 100 || (target < 50 && value >= 96)
        ? "fumble"
        : value <= Math.floor(target / 5)
          ? "extreme"
          : value <= Math.floor(target / 2)
            ? "hard"
            : value <= target
              ? "regular"
              : "failure";
  const rank = {
    critical: 4,
    extreme: 3,
    hard: 2,
    regular: 1,
    failure: 0,
    fumble: -1,
  };
  return {
    value,
    target,
    difficulty,
    level,
    label: {
      critical: "大成功",
      extreme: "极难成功",
      hard: "困难成功",
      regular: "成功",
      failure: "失败",
      fumble: "大失败",
    }[level],
    success: rank[level] >= { regular: 1, hard: 2, extreme: 3 }[difficulty],
  };
}
export function rollPercentile(
  target: number,
  difficulty: keyof typeof difficulties,
  bonus: number,
  random: (max: number) => number,
) {
  const units = random(10),
    tens = Array.from({ length: Math.abs(bonus) + 1 }, () => random(10));
  const candidates = tens.map((t) => t * 10 + units || 100);
  const value = bonus < 0 ? Math.max(...candidates) : Math.min(...candidates);
  return {
    ...percentileResult(value, target, difficulty),
    units,
    tens,
    candidates,
    bonus,
  };
}
export const cocCatalog = {
  ...sheetCatalog,
  statNames,
  statKeys,
  statDescriptions,
  occupations: occupations.map((o) => ({
    ...o,
    template: occupationTemplate(o.id),
  })),
  skills: skillDefinitions,
  rules: {
    attributeStep: 5,
    attributeMin: 15,
    attributeMax: 90,
    randomSetCount: 5,
    luck: "3D6×5，单独生成，不计入购点总额",
    generation:
      "力量、体质、敏捷、外貌、意志为 3D6×5（15～90）；体型、智力、教育为 (2D6+6)×5（40～90）。保留五组选一。",
    generationRule,
    age: "录入的是最终属性；年龄带来的属性调整与教育提升由守密人核对。系统自动计算年龄对应的移动力。",
    skills:
      "职业点按职业公式计算，兴趣点为 INT×2。本职技能的任选项由玩家选择，守密人核对职业描述。",
    sourceUrl: "https://www.chaosium.com/cthulhu-quickstart/",
  },
};
