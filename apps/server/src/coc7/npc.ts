import { randomInt, randomUUID } from "node:crypto";
import { z } from "zod";
import { statKeys, statNames, text } from "./rules.js";

export const npcInput = z
  .object({
    name: text(80).min(1),
    description: text(6000).default(""),
    notes: text(12000).default(""),
    stats: z
      .partialRecord(z.enum(statKeys), z.number().int().min(0).max(999))
      .default({}),
    hp: z.number().int().min(0).max(9999).optional(),
    hpMax: z.number().int().min(0).max(9999).optional(),
    san: z.number().int().min(0).max(99).optional(),
    mp: z.number().int().min(0).max(9999).optional(),
    armor: text(150).default(""),
    move: text(80).default(""),
    build: text(80).default(""),
    damageBonus: text(80).default(""),
    skills: z
      .array(
        z.object({
          id: z.uuid().default(() => randomUUID()),
          name: text(80).min(1),
          value: z.number().int().min(0).max(999),
        }),
      )
      .max(100)
      .default([]),
    weapons: z
      .array(
        z.object({
          id: z.uuid().default(() => randomUUID()),
          name: text(100).min(1),
          skill: text(80).default(""),
          value: z.number().int().min(0).max(999).optional(),
          damage: text(100).default(""),
          notes: text(500).default(""),
        }),
      )
      .max(40)
      .default([]),
    sourceText: text(24000).default(""),
  })
  .superRefine((n, ctx) => {
    if (n.hp !== undefined && n.hpMax !== undefined && n.hp > n.hpMax)
      ctx.addIssue({
        code: "custom",
        path: ["hp"],
        message: "当前生命不能高于上限",
      });
    if (
      new Set([...n.skills, ...n.weapons].map((s) => s.id)).size !==
      n.skills.length + n.weapons.length
    )
      ctx.addIssue({
        code: "custom",
        path: ["skills"],
        message: "技能和武器编号重复",
      });
  });
export type NpcInput = z.infer<typeof npcInput>;
const aliases: Record<string, string[]> = {
  STR: ["STR", "力量"],
  CON: ["CON", "体质"],
  SIZ: ["SIZ", "体型"],
  DEX: ["DEX", "敏捷"],
  APP: ["APP", "外貌"],
  INT: ["INT", "智力", "灵感"],
  POW: ["POW", "意志"],
  EDU: ["EDU", "教育"],
  hp: ["HP", "生命值", "生命", "耐久值", "耐久", "体力"],
  san: ["SAN", "理智值", "理智", "san值"],
  mp: ["MP", "魔法值", "魔法"],
  move: ["MOV", "移动力", "移动"],
  build: ["体格", "BUILD"],
  armor: ["护甲", "装甲", "ARMOR"],
};
export function parseNpcText(raw: string) {
  const source = raw
    .normalize("NFKC")
    .replace(/(?<=[\u3400-\u9fff]) +(?=[\u3400-\u9fff])/g, "")
    .replace(/\r\n?/g, "\n");
  const lines = source
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean),
    stats: Record<string, number> = {};
  const result: any = {
    name: "",
    description: "",
    notes: "",
    stats,
    skills: [],
    weapons: [],
    sourceText: raw,
  };
  const warnings: string[] = [];
  const named = source.match(
    /(?:姓名|名称|名字|name)\s*[:：]\s*([^\n,，;；]{1,80})/i,
  );
  result.name =
    named?.[1]?.trim() ??
    (lines[0] &&
    !/\b(?:STR|CON|SIZ|DEX|POW|INT|HP)\b|力量|体质|体型|技能|武器/i.test(
      lines[0],
    )
      ? lines[0].split(/[,，]/)[0].slice(0, 80)
      : "");
  for (const [key, names] of Object.entries(aliases)) {
    const pattern = names.map((n) => n.split("").join("\\s*")).join("|");
    const matches = [
      ...source.matchAll(
        new RegExp(
          "(?<![A-Za-z])(?:" +
            pattern +
            ")(?![A-Za-z])\\s*[:=]?\\s*(\\d{1,4})(?:\\s*[/／]\\s*(\\d{1,4}))?",
          "gi",
        ),
      ),
    ];
    if (!matches.length) continue;
    const values = [...new Set(matches.map((m) => Number(m[1])))];
    if (values.length > 1)
      warnings.push(
        `${statNames[key as keyof typeof statNames] ?? key} 识别到多个数值，暂取第一个，请核对。`,
      );
    const value = Number(matches[0][1]);
    if (statKeys.includes(key as any)) {
      if (value <= 999) stats[key] = value;
      else warnings.push(`${key} 超出支持范围，未自动填写。`);
    } else if (key === "hp") {
      result.hp = value;
      result.hpMax = Number(matches[0][2] ?? value);
    } else if (key === "san") {
      if (value <= 99) result.san = value;
      else warnings.push("理智超过 99，未自动填写。");
    } else if (key === "mp") result.mp = value;
    else result[key] = String(value);
  }
  const db = source.match(
    /(?:伤害加值|伤害加成|DB)\s*[:=]?\s*([+\-]?\s*\d+(?:\s*[dD]\s*\d+)?)/i,
  );
  if (db) result.damageBonus = db[1].replace(/\s/g, "");
  const reserved = new Set(
    Object.values(aliases)
      .flat()
      .map((x) => x.toLowerCase()),
  );
  for (const line of lines) {
    const damage = line
      .replace(/伤害加值|伤害加成/g, "DB")
      .match(/(?:伤害|damage)\s*[:=]?\s*([^,，;；\n]+)/i);
    const percent = [
      ...line.matchAll(/([^\d%:：,，;；\n]{1,70}?)\s*(\d{1,3})\s*%/g),
    ];
    if (damage || /^(?:武器|攻击|weapon)\s*[:：]/i.test(line)) {
      const first = percent[0];
      let name = (
        first?.[1] ??
        line
          .split(/[,，:：]/)
          .filter(Boolean)
          .at(1) ??
        line
      )
        .replace(/^(?:武器|攻击|weapon|技能)\s*/i, "")
        .trim();
      if (!name) name = "未命名武器";
      const value = first ? Number(first[2]) : undefined;
      result.weapons.push({
        id: randomUUID(),
        name: name.slice(0, 100),
        skill: name.slice(0, 80),
        ...(value === undefined ? {} : { value }),
        damage: damage?.[1].replace(/\s/g, "") ?? "",
        notes: line.slice(0, 500),
      });
    } else
      for (const match of percent) {
        const name = match[1].replace(/^(?:技能|skills?)\s*/i, "").trim();
        if (!name || reserved.has(name.toLowerCase())) continue;
        if (!result.skills.some((s: any) => s.name === name))
          result.skills.push({
            id: randomUUID(),
            name: name.slice(0, 80),
            value: Number(match[2]),
          });
      }
  }
  if (!result.name) warnings.push("未识别姓名，请补填后保存。");
  if (Object.keys(stats).length === 0)
    warnings.push("未识别属性；允许只填写已知资料，不会自动猜测缺失属性。");
  warnings.push(
    "这是解析预览，尚未建立 NPC。请核对属性、技能、武器和伤害；未识别文字保留在原文。",
  );
  return { draft: result as NpcInput, warnings };
}

// Deliberately small grammar: no eval, arbitrary functions, or unbounded dice counts.
export function rollDamage(
  expression: string,
  damageBonus = "",
  d = (sides: number) => randomInt(1, sides + 1),
) {
  if (/DB/i.test(expression) && !damageBonus.trim())
    throw new Error("请先填写 NPC 的伤害加值，或把伤害改为完整表达式。");
  const expanded = expression
    .toUpperCase()
    .replace(/DB/g, `(${damageBonus})`)
    .replace(/[()\s]/g, "")
    .replace(/\+\+/g, "+")
    .replace(/\+-/g, "-");
  if (
    !expanded ||
    expanded.length > 100 ||
    !/^[+\-]?(?:\d{0,2}D\d{1,3}|\d{1,4})(?:[+\-](?:\d{0,2}D\d{1,3}|\d{1,4})){0,5}$/.test(
      expanded,
    )
  )
    throw new Error("伤害支持 1D6、1D8+1D4、1D3+DB 等表达式；请先补全或更正。");
  const terms = expanded.match(/[+\-]?[^+\-]+/g)!;
  let total = 0;
  const details: { term: string; dice: number[] }[] = [];
  for (const term of terms) {
    const sign = term.startsWith("-") ? -1 : 1,
      value = term.replace(/^[+\-]/, "");
    if (value.includes("D")) {
      const [countText, sidesText] = value.split("D"),
        count = Number(countText || 1),
        sides = Number(sidesText);
      if (count < 1 || count > 20 || sides < 2 || sides > 100)
        throw new Error("伤害每项支持 1～20 枚 D2～D100。");
      const dice = Array.from({ length: count }, () => d(sides));
      total += sign * dice.reduce((a, b) => a + b, 0);
      details.push({ term, dice });
    } else {
      total += sign * Number(value);
      details.push({ term, dice: [] });
    }
  }
  return { expression: expanded, total: Math.max(0, total), details };
}
