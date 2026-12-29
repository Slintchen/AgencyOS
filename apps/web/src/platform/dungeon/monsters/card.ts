import type { RulesModule, Sheet, SheetKind } from "../../types";
import { kindFields } from "../../sheets/helpers";
import { monsterConfiguration, monsterFeatures } from "./configuration";

export type Edition = "2014" | "2024";

export const stats = [
  ["hp", "生命上限", 1, 9999, 10],
  ["ac", "护甲 AC", 1, 99, 10],
  ["speed", "步速（尺）", 0, 999, 30],
  ["str", "力量", 1, 30, 10],
  ["dex", "敏捷", 1, 30, 10],
  ["con", "体质", 1, 30, 10],
  ["int", "智力", 1, 30, 10],
  ["wis", "感知", 1, 30, 10],
  ["cha", "魅力", 1, 30, 10],
] as const;

export function monsterKind(module: RulesModule, edition: Edition) {
  if (
    !module.id ||
    module.state !== "running" ||
    !module.capabilities.includes(`${module.id}.board-encounter-v1`) ||
    (edition !== "2014" && edition !== "2024")
  )
    return;
  return module.sheets?.kinds.find(
    (kind) => kind.ruleSet === edition && kind.hostSeat && kind.id === `adventurer${edition}`,
  );
}

export function options(kind: SheetKind, id: "mainWeapon" | "size") {
  return kindFields(kind).find((field) => field.id === id)?.options ?? [];
}

function text(value: unknown, max: number, label: string) {
  if (typeof value !== "string" || value.length > max || /[<>\p{Cc}\p{Cf}]/u.test(value))
    throw new Error(`请核对${label}，只能填写 ${max} 字以内的纯文本。`);
  return value.trim();
}

function note(form: FormData, key: string, max: number) {
  const value = form.get(key);
  if (typeof value !== "string" || value.length > max) throw new Error("请核对主持备注的长度。");
  return value.trim();
}

function integer(form: FormData, key: string, label: string, min: number, max: number) {
  const value = form.get(key);
  if (typeof value !== "string" || !/^-?\d+$/.test(value) || +value < min || +value > max)
    throw new Error(`${label}须为 ${min} 至 ${max} 的整数。`);
  return Number(value);
}

function monsterName(form: FormData) {
  const name = text(form.get("name"), 80, "名称");
  if (!name) throw new Error("请填写 NPC 名称。");
  return name;
}

/** Already-seated quick NPCs can still serve as a source. Do not keep their private fields. */
export function monsterTemplates(
  module: RulesModule,
  edition: Edition,
  ownerId: string,
  cards: Sheet[],
) {
  const kind = monsterKind(module, edition);
  if (!ownerId || !kind || !monsterFeatures(module, kind).templates) return [];
  return cards
    .filter(
      (s) =>
        s.module === module.id &&
        s.kind === kind.id &&
        s.access.owner &&
        s.owner.id === ownerId &&
        !s.snapshot &&
        s.values.monsterNpc === true,
    )
    .map(({ id, name, version }) => ({ id, name, version }));
}

export type Template = ReturnType<typeof monsterTemplates>[number];

/** Only the module copies stats and resets damage, conditions and spent charges. */
export function monsterInstanceCard(
  module: RulesModule,
  edition: Edition,
  form: FormData,
  source: Template | null,
  ownerId: string,
) {
  const kind = monsterKind(module, edition);
  if (
    !kind ||
    !module.id ||
    !monsterFeatures(module, kind).templates ||
    !ownerId ||
    !source?.id ||
    source.id !== form.get("monsterTemplateId")
  )
    throw new Error("请选择自己同版的快速 NPC 卡。");
  return {
    module: module.id,
    kind: kind.id,
    name: monsterName(form),
    values: { monsterTemplateId: source.id },
    source: { ownerId, version: source.version },
  };
}

/** Only map known inputs. Never forward the archive record or computed fields to the sheet API. */
export function monsterCard(module: RulesModule, edition: Edition, form: FormData, source: string) {
  const kind = monsterKind(module, edition);
  if (!kind || !module.id) throw new Error("本桌没有匹配的 NPC 卡种，请刷新后再试。");
  const name = monsterName(form);
  const choice = (key: "mainWeapon" | "size") => {
    const value = form.get(key);
    if (typeof value !== "string" || !options(kind, key).some((opt) => opt.value === value))
      throw new Error("请核对本版的体型和主手武器。");
    return value;
  };
  const [hp, ac, speed, str, dex, con, int, wis, cha] = stats.map(([key, label, min, max]) =>
    integer(form, key, label, min, max),
  );
  return {
    module: module.id,
    kind: kind.id,
    name,
    values: {
      monsterNpc: true,
      monsterSource: text(source, 32, "来源"),
      monsterCr: text(form.get("cr"), 12, "挑战等级"),
      monsterSenses: note(form, "senses", 200),
      monsterTraits: note(form, "traits", 1200),
      monsterActions: note(form, "actions", 1200),
      ...monsterConfiguration(module, kind, form),
      species: "custom",
      background: "custom",
      size: choice("size"),
      originNotes: "",
      toolTraining: "",
      languages: "",
      skill_insight: "none",
      skill_perception: "none",
      skill_survival: "none",
      skill_religion: "none",
      skill_athletics: "none",
      skill_intimidation: "none",
      save_str: "none",
      save_con: "none",
      scoreMethod: "manual",
      str,
      dex,
      con,
      int,
      wis,
      cha,
      // At level one a fighter's base HP is 10 + CON modifier in both editions.
      classId: "fighter",
      level: 1,
      hpAdjustment: hp - 10 - Math.floor((con - 10) / 2),
      armor: "custom",
      customAc: ac,
      shield: false,
      acBonus: 0,
      speedOverride: speed,
      initiativeAdjustment: integer(form, "initiativeAdjustment", "先攻额外修正", -100, 100),
      diesAtZero: form.has("diesAtZero"),
      mainWeapon: choice("mainWeapon"),
      ...(edition === "2024" ? { mainMastered: false } : {}),
    },
  };
}
