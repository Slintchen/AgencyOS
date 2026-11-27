// Values an imported workbook did not provide, and how a player fills them in by hand.
//
// Readers report blanks and unusable cells instead of rejecting the file. The preview
// stores the sheet's values plus a list of `missing` fields; players fill those fields
// (PATCH /coc7/imports/{id} or the confirm request) and only those fields. Every read
// of the preview goes through `resolvePreview`, which applies the manual values and
// re-runs the skill checks, so clients always see checks for the values they entered.
import { z } from "zod";
import { ApiError } from "../platform/errors.js";
import {
  baseSkill,
  cocCatalog,
  derived,
  profileSchema,
  statKeys,
  type Profile,
  type Stats,
} from "./rules.js";
import { checkSkills, type SkillCheck } from "./import-check.js";
import { maxImportedStat, overLimitWarning, statLabels } from "./import-sheet.js";

export type FieldKey = keyof Stats | "age" | "luck" | "hp" | "mp" | "san" | "occupationId";
export type ImportField = {
  field: FieldKey;
  label: string;
  kind: "integer" | "occupation";
  required: boolean;
  min?: number;
  max?: number;
  /** What the sheet held when it was present but unusable. */
  sheetValue?: string;
  hint: string;
};
export type ManualValues = Partial<Record<FieldKey, number | string>>;

/** Values as read from a workbook; null means blank or unusable. */
export type RawSheet = {
  template: string;
  sourceHash: string;
  /** Profile fields read from the sheet, without age (see `values.age`). */
  profile: Record<string, unknown>;
  values: Record<keyof Stats | "age" | "luck" | "hp" | "mp" | "san", number | null>;
  /** Original text of cells that held a value outside the importable range. */
  invalid: Partial<Record<FieldKey, string>>;
  occupation: { matched: boolean; sheetName: string };
  warnings: string[];
  skillNotes: SkillCheck[];
  skillMode: "table" | "st";
};
/** What a preview stores: sheet values with placeholders, plus the missing fields. */
export type SheetRead = {
  template: string;
  sourceHash: string;
  profile: Profile;
  stats: Stats;
  luck: number;
  resources: { hp: number; mp: number; san: number; luck: number };
  missing: ImportField[];
  warnings: string[];
  skillNotes: SkillCheck[];
  skillMode: "table" | "st";
};

const ranges = {
  age: { label: "年龄", min: 15, max: 89 },
  luck: { label: "幸运", min: 1, max: 99 },
  hp: { label: "体力（HP）", min: 0, max: 50, rule: "（体质＋体型）÷10" },
  mp: { label: "魔法（MP）", min: 0, max: 50, rule: "意志÷5" },
  san: { label: "理智（SAN）", min: 0, max: 99, rule: "意志" },
} as const;
const resourceDeps = { hp: ["CON", "SIZ"], mp: ["POW"], san: ["POW"] } as const;
export const fieldLabel = (f: FieldKey) =>
  f === "occupationId"
    ? "职业"
    : f in statLabels
      ? statLabels[f as keyof Stats]
      : ranges[f as keyof typeof ranges].label;

function integerField(field: Exclude<FieldKey, "occupationId">, invalid?: string): ImportField {
  const stat = (statKeys as string[]).includes(field);
  const r = stat
    ? { label: statLabels[field as keyof Stats], min: 1, max: maxImportedStat }
    : ranges[field as keyof typeof ranges];
  const optional = field === "hp" || field === "mp" || field === "san";
  const found =
    invalid !== undefined ? `表格为“${invalid}”，须为 ${r.min}–${r.max} 的整数` : "表格未提供";
  return {
    field,
    label: r.label,
    kind: "integer",
    required: !optional,
    min: r.min,
    max: r.max,
    ...(invalid !== undefined ? { sheetValue: invalid.slice(0, 40) } : {}),
    hint: optional
      ? `${found}；留空则按${(r as { rule: string }).rule}计算。`
      : `${found}，请手动填写。`,
  };
}

/** Turn a reader's raw values into stored preview data with an explicit missing list. */
export function assemble(raw: RawSheet): SheetRead {
  const missing: ImportField[] = [];
  const v = raw.values;
  const stats = {} as Stats;
  for (const k of statKeys) {
    if (v[k] === null) missing.push(integerField(k, raw.invalid[k]));
    stats[k] = v[k] ?? 0;
  }
  if (v.age === null) missing.push(integerField("age", raw.invalid.age));
  if (v.luck === null) missing.push(integerField("luck", raw.invalid.luck));
  // A formula result of 0 that depends on a blank attribute is a blank, not a value.
  for (const k of ["hp", "mp", "san"] as const)
    if (v[k] === null || (v[k] === 0 && resourceDeps[k].some((s) => v[s] === null)))
      missing.push(integerField(k, raw.invalid[k]));
  if (!raw.occupation.matched)
    missing.push({
      field: "occupationId",
      label: "职业",
      kind: "occupation",
      required: true,
      ...(raw.occupation.sheetName ? { sheetValue: raw.occupation.sheetName.slice(0, 40) } : {}),
      hint: raw.occupation.sheetName
        ? `表格职业“${raw.occupation.sheetName}”不在平台职业表中，已填入职业名称；请选择最接近的职业用于计算技能点。`
        : "表格未填写职业，请选择。",
    });
  const profile: Profile = profileSchema
    .extend({ name: z.string().trim().max(60) })
    .parse({ ...raw.profile, age: v.age ?? ranges.age.min });
  return {
    template: raw.template,
    sourceHash: raw.sourceHash,
    profile,
    stats,
    luck: v.luck ?? 0,
    resources: { hp: v.hp ?? 0, mp: v.mp ?? 0, san: v.san ?? 0, luck: v.luck ?? 0 },
    missing,
    warnings: [
      ...raw.warnings,
      "导入只读取已保存的数值，不执行表格公式；随机／购点来源由玩家如实声明，未经平台验证。",
      "年龄属性调整、职业任选技能、经历包及成长数值请交守密人核对。",
      ...(!profile.name ? ["表格中未填写调查员姓名，请在确认前补全。"] : []),
    ],
    skillNotes: raw.skillNotes,
    skillMode: raw.skillMode,
  };
}

/**
 * Behaviour for clients that did not opt in to manual filling: reject any missing
 * required value (as before), keep the placeholder occupation, compute resources.
 */
export function requireSheetValues(read: SheetRead): SheetRead {
  const absent = read.missing.filter((f) => f.required && f.field !== "occupationId");
  if (absent.length)
    throw new ApiError(
      400,
      "COC_XLSX_VALUE",
      `表格缺少以下数值：${absent
        .map((f) =>
          f.sheetValue !== undefined
            ? `${f.label}（表格为“${f.sheetValue}”，须为 ${f.min}–${f.max}）`
            : `${f.label}尚未填写`,
        )
        .join("、")}。请填写后在 Excel/WPS 中重新计算并保存。`,
    );
  const occupation = read.missing.find((f) => f.field === "occupationId");
  return {
    ...read,
    missing: occupation ? [{ ...occupation, required: false }] : [],
    resources: resolvePreview({ ...read, manual: {} }).resources,
    warnings: occupation
      ? [
          `未识别表格职业${occupation.sheetValue ? `“${occupation.sheetValue}”` : ""}，暂用会计师模板计算技能点，原职业已填入职业名称，请守密人核对。`,
          ...read.warnings,
        ]
      : read.warnings,
  };
}

/** Validate manual values against the preview's missing fields and merge them. */
export function applyValues(
  doc: Pick<SheetRead, "missing"> & { manual?: ManualValues },
  values: Partial<Record<FieldKey, number | string | null>>,
): ManualValues {
  const manual: ManualValues = { ...(doc.manual ?? {}) };
  for (const [key, value] of Object.entries(values) as [
    FieldKey,
    number | string | null | undefined,
  ][]) {
    if (value === undefined) continue;
    const field = (doc.missing ?? []).find((f) => f.field === key);
    if (!field)
      throw new ApiError(
        400,
        "COC_IMPORT_FIELD",
        `${fieldLabel(key)}已由表格提供；导入时只能补填表格缺少的数值，其余请更正表格后重新上传。`,
      );
    if (value === null) delete manual[key];
    else if (field.kind === "occupation") {
      if (typeof value !== "string" || !cocCatalog.occupations.some((o) => o.id === value))
        throw new ApiError(400, "COC_IMPORT_FIELD", "请从平台职业表中选择职业。");
      manual[key] = value;
    } else {
      if (
        typeof value !== "number" ||
        !Number.isInteger(value) ||
        value < field.min! ||
        value > field.max!
      )
        throw new ApiError(
          400,
          "COC_IMPORT_FIELD",
          `${field.label}须为 ${field.min}–${field.max} 的整数。`,
        );
      manual[key] = value;
    }
  }
  return manual;
}

/** Sheet values with manual values applied, the fields still to fill, and skill checks. */
export function resolvePreview(
  doc: Omit<SheetRead, "missing" | "skillNotes" | "skillMode"> & {
    missing?: ImportField[];
    skillNotes?: SkillCheck[];
    skillMode?: "table" | "st";
    manual?: ManualValues;
  },
) {
  const manual = doc.manual ?? {},
    missing = doc.missing ?? [];
  const has = (f: FieldKey) => missing.some((m) => m.field === f);
  const num = (f: FieldKey) => (typeof manual[f] === "number" ? (manual[f] as number) : undefined);
  const stats = { ...doc.stats };
  for (const k of statKeys) if (has(k) && num(k) !== undefined) stats[k] = num(k)!;
  const statsComplete = statKeys.every((k) => !has(k) || num(k) !== undefined);
  // Previews stored before occupationTitle existed read it as empty.
  const profile: Profile = { ...doc.profile, occupationTitle: doc.profile.occupationTitle ?? "" };
  if (has("age") && num("age") !== undefined) profile.age = num("age")!;
  if (has("occupationId") && typeof manual.occupationId === "string")
    profile.occupationId = manual.occupationId;
  // Initial values the sheet computed from a blank attribute follow the filled-in attribute.
  if (statsComplete)
    profile.skills = profile.skills.map((s) => {
      const base = cocCatalog.skills.find((d) => d.id === s.id)?.base;
      return (base === "DEX/2" && has("DEX")) || (base === "EDU" && has("EDU"))
        ? { ...s, base: baseSkill(s.id, stats, s.specialty) }
        : s;
    });
  const luck = has("luck") ? (num("luck") ?? 0) : doc.luck;
  const d = derived(stats, profile.age);
  const resource = (k: "hp" | "mp" | "san", computed: number) =>
    has(k) ? (num(k) ?? (statsComplete ? computed : 0)) : doc.resources[k];
  const resources = {
    hp: resource("hp", d.hpMax),
    mp: resource("mp", d.mpMax),
    san: resource("san", stats.POW),
    luck,
  };
  const remaining = missing.filter((f) => f.required && manual[f.field] === undefined);
  const occupationKnown = !has("occupationId") || typeof manual.occupationId === "string";
  const skillChecks = [
    ...(doc.skillNotes ?? []),
    ...checkSkills(profile, statsComplete ? stats : null, {
      mode: doc.skillMode ?? "table",
      occupationKnown,
    }),
  ];
  return {
    profile,
    stats,
    luck,
    resources,
    missing: missing.map((f) => ({ ...f, value: manual[f.field] ?? null })),
    remaining,
    skillChecks,
    warnings: [...new Set([...doc.warnings, ...overLimitWarning(stats)])],
  };
}

/** Record of what did not come from the sheet, kept on the card for the Keeper. */
export function importAudit(
  template: string,
  resolved: ReturnType<typeof resolvePreview>,
  now: Date,
) {
  return {
    template,
    filled: resolved.missing.map((f) => ({
      field: f.field,
      label: f.label,
      // "default": left blank and computed from attributes (or the placeholder occupation).
      source: f.value === null ? ("default" as const) : ("manual" as const),
      value:
        f.field === "occupationId"
          ? (cocCatalog.occupations.find((o) => o.id === resolved.profile.occupationId)?.name ?? "")
          : f.value !== null
            ? String(f.value)
            : String(resolved.resources[f.field as "hp" | "mp" | "san"] ?? ""),
      ...(f.sheetValue !== undefined ? { sheetValue: f.sheetValue } : {}),
    })),
    skillChecks: resolved.skillChecks,
    checkedAt: now,
  };
}
