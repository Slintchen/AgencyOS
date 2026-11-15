import {parseDamage} from "./dice.js";
import { z } from "zod";
import weaponTypes from "./weapons.json" with { type: "json" };
import lifestyles from "./lifestyles.json" with { type: "json" };
const txt = (n: number) => z.string().trim().max(n);
export const backgroundRows = [
  { key: "description", label: "个人描述" },
  { key: "belief", label: "思想／信念" },
  { key: "person", label: "重要之人" },
  { key: "place", label: "意义非凡之地" },
  { key: "treasure", label: "宝贵之物" },
  { key: "traits", label: "特点" },
  { key: "scars", label: "伤口／疤痕" },
  { key: "phobias", label: "恐惧症／狂躁症" },
] as const;
export const blankBackpack = () => ({
  items: Array.from({ length: 10 }, () => null),
  weapons: [
    { typeId: "unarmed", name: "肉搏" },
    ...Array.from({ length: 5 }, () => null),
  ],
});
export const blankBackground = () => ({
  rows: backgroundRows.map((r) => ({ key: r.key, value: "", marked: false })),
  story: "",
});
export const blankWealth = () => ({
  era: "auto" as const,
  currency: "",
  description: "",
  customTiers: Array.from({ length: 6 }, () => ({
    cash: "",
    assets: "",
    spending: "",
  })),
});
export const customWeaponSchema = z
  .object({
    skill: txt(80).min(1),
    damage: txt(100).min(1).refine(value=>{try{parseDamage(value,"1D4");return true;}catch{return false;}},{message:"伤害支持 2D3+DB、1D6+1、1D4+半DB 等有界骰式；不能含脚本或任意函数。"}),
    range: txt(80).min(1),
    attacks: txt(80).min(1),
    ammo: txt(80).min(1),
    malfunction: txt(80).min(1),
    impale: z.boolean(),
  })
  .strict();
const weaponSlot = z
  .object({
    typeId: z
      .string()
      .refine((id) => id === "custom" || weaponTypes.some((t) => t.id === id)),
    name: txt(100),
    skillId: txt(50).optional(),
    custom: customWeaponSchema.optional(),
  })
  .refine((slot) => slot.typeId !== "custom" || !!slot.custom, {
    message: "自定义武器必须填写完整属性",
    path: ["custom"],
  })
  .nullable();
export const backpackSchema = z.object({
  items: z
    .array(
      z
        .object({
          name: txt(100).min(1),
          quantity: z.number().int().min(1).max(99999),
          icon: txt(16).default("📦"),
        })
        .nullable(),
    )
    .length(10),
  weapons: z
    .array(weaponSlot)
    .length(6)
    .refine((slots) => slots[0]?.typeId === "unarmed", "第一个武器槽为肉搏"),
});
export const backgroundSchema = z.object({
  rows: z
    .array(
      z.object({
        key: z.enum(backgroundRows.map((r) => r.key)),
        value: txt(2000),
        marked: z.boolean(),
      }),
    )
    .length(8)
    .refine(
      (rows) => rows.every((r, i) => r.key === backgroundRows[i].key),
      "背景行顺序不匹配",
    ),
  story: txt(12000),
});
export const wealthSchema = z.object({
  era: z.enum(["auto", "1920s", "modern", "custom"]),
  currency: txt(30),
  description: txt(4000),
  customTiers: z
    .array(z.object({ cash: txt(80), assets: txt(80), spending: txt(80) }))
    .length(6),
});
export const sheetShape = {
  backpack: backpackSchema.default(blankBackpack),
  background: backgroundSchema.default(blankBackground),
  wealth: wealthSchema.default(blankWealth),
};
export function normalizedSheet(p: {
  backpack?: unknown;
  background?: unknown;
  wealth?: unknown;
  backstory?: string;
  possessions?: string;
}) {
  const background = backgroundSchema.parse(p.background ?? blankBackground());
  if (!p.background && p.backstory) background.story = p.backstory;
  const backpack = backpackSchema.parse(p.backpack ?? blankBackpack());
  if (!p.backpack && p.possessions) {
    const lines = p.possessions
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
    for (let i = 0; i < Math.min(10, lines.length); i++)
      backpack.items[i] = {
        name: lines[i].slice(0, 100),
        quantity: 1,
        icon: "📦",
      };
  }
  return {
    background,
    backpack,
    wealth: wealthSchema.parse(p.wealth ?? blankWealth()),
  };
}
export type Sheet = z.infer<z.ZodObject<typeof sheetShape>>;
export function wealthView(
  credit: number,
  eraText: string,
  wealth: z.infer<typeof wealthSchema>,
) {
  const i = lifestyles.reduce(
      (index, t, k) => (credit >= t.threshold ? k : index),
      0,
    ),
    lifestyle = lifestyles[i];
  const era =
    wealth.era !== "auto"
      ? wealth.era
      : /1920|20年代/i.test(eraText)
        ? "1920s"
        : /现代|modern/i.test(eraText)
          ? "modern"
          : "custom";
  const classicCash = [0.5, credit, credit * 2, credit * 5, credit * 20, 50000],
    classicAssets: [number | string, number, number, number, number, string] = [
      "没有",
      credit * 10,
      credit * 50,
      credit * 500,
      credit * 2000,
      "$5M+",
    ];
  const modernCash = [
      10,
      credit * 20,
      credit * 40,
      credit * 100,
      credit * 400,
      1000000,
    ],
    modernAssets = [
      "没有",
      credit * 200,
      credit * 1000,
      credit * 10000,
      credit * 40000,
      "$100M+",
    ];
  const custom = wealth.customTiers[i];
  return {
    credit,
    tier: i,
    ...lifestyle,
    era,
    currency: era === "custom" ? wealth.currency : "$",
    cash:
      era === "custom"
        ? custom.cash || null
        : era === "1920s"
          ? classicCash[i]
          : modernCash[i],
    assets:
      era === "custom"
        ? custom.assets || null
        : era === "1920s"
          ? classicAssets[i]
          : modernAssets[i],
    spending:
      era === "custom"
        ? custom.spending || null
        : era === "1920s"
          ? [0.5, 2, 10, 50, 250, 5000][i]
          : [10, 40, 200, 1000, 5000, 100000][i],
    assetDescription: wealth.description,
    custom: era === "custom",
  };
}
const normalize = (s: string) =>
  s
    .normalize("NFKC")
    .replace(/[\s()（）/／：:①②③]/g, "")
    .toLowerCase();
export function equippedWeapons(
  backpack: z.infer<typeof backpackSchema>,
  skills: { id: string; name: string; specialty?: string; value: number }[],
  db: string,
) {
  return backpack.weapons.map((slot, index) => {
    if (!slot) return null;
    const template =
      slot.typeId === "custom"
        ? {
            id: "custom",
            type: "自定义武器",
            skill: "",
            damage: "",
            range: "",
            attacks: "",
            ammo: "",
            malfunction: "",
            impale: false,
            eras: "自定义",
            price: "—",
            source: "platform:custom",
          }
        : weaponTypes.find((t) => t.id === slot.typeId)!;
    const type = { ...template, ...slot.custom };
    const expected = normalize(type.skill);
    const compatible = skills.filter(
      (s) =>
        normalize(s.specialty ?? "") === expected ||
        normalize(s.name) === expected ||
        (s.id === "left-33" && expected === "斗殴"),
    );
    const selected = slot.skillId
      ? compatible.find((s) => s.id === slot.skillId)
      : compatible[0];
    let fallback: number | undefined;
    for (const s of skills as any[]) {
      const option = s.options?.find(
        (o: any) => normalize(o.name) === expected,
      );
      if (option) fallback = option.base;
    }
    return {
      ...type,
      customized: !!slot.custom,
      slot: index,
      name: slot.name || type.type,
      skillId: selected?.id ?? null,
      success: selected?.value ?? fallback ?? null,
      hard: selected
        ? Math.floor(selected.value / 2)
        : fallback === undefined
          ? null
          : Math.floor(fallback / 2),
      extreme: selected
        ? Math.floor(selected.value / 5)
        : fallback === undefined
          ? null
          : Math.floor(fallback / 5),
      damageFormula: type.damage
        .replace(/半DB/gi, `(${db})÷2`)
        .replace(/DB/gi, `(${db})`),
      skillChoices: compatible.map((s) => ({
        id: s.id,
        label: s.name + (s.specialty ? `（${s.specialty}）` : ""),
        value: s.value,
      })),
      invalidSkill: !!slot.skillId && !selected,
    };
  });
}
export const sheetCatalog = { weaponTypes, backgroundRows, lifestyles };
