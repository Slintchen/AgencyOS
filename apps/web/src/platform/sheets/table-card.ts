import type { SheetTemplate } from "../types";
import { pickLabel } from "./helpers";

export function tableCard(input: unknown, template: SheetTemplate) {
  if (!input || typeof input !== "object") throw Error("无效的桌卡。");
  const c = input as Record<string, unknown>;
  const kind = template.kinds.find(
    (k) => k.seat !== "none" && k.ruleSet && k.ruleSet === c.edition,
  );
  if (
    c.format !== "agencyos-table-v1" ||
    !kind ||
    typeof c.name !== "string" ||
    !c.name.trim() ||
    c.name.length > 80 ||
    !Number.isInteger(c.level) ||
    Number(c.level) < 1 ||
    Number(c.level) > 20
  )
    throw Error("请从角色簿导出有版本、姓名和等级的 AgencyOS 桌卡。");
  const fields = kind.groups.flatMap((g) => g.fields);
  const options = fields.find((f) => f.id === "classId")?.options;
  const rows = fields.find((f) => f.id === "multiclass" && f.type === "list");
  if (!Array.isArray(c.classes) || !c.classes.length || c.classes.length > Number(c.level))
    throw Error("请核对职业与总等级。");
  if (c.classes.length > 1 && (!rows || c.classes.length - 1 > (rows.maxItems ?? 0)))
    throw Error("当前模块无法保存这些兼职，请核对模块版本。");
  // Older exports carried only a total. Never guess how to split it, or drop a class.
  const levels = c.classLevels === undefined && c.classes.length === 1 ? [c.level] : c.classLevels;
  if (!Array.isArray(levels) || levels.length !== c.classes.length)
    throw Error("请用新版角色簿重新导出各职业等级。");
  const seen = new Set<string>();
  const careers = Array.from(c.classes, (entry: unknown, i) => {
    const key = typeof entry === "string" ? entry.trim().toLowerCase() : "";
    const option = options?.find(
      (o) => o.value === key || pickLabel(o.label, template.language) === key,
    );
    if (!option) throw Error("无法匹配桌卡职业，请核对职业名称，或手动建卡。");
    if (seen.has(option.value)) throw Error("同一职业不能重复，请合并等级。");
    seen.add(option.value);
    const level: unknown = levels[i];
    if (typeof level !== "number" || !Number.isInteger(level) || level < 1 || level > 20)
      throw Error("每个职业至少需要 1 级。");
    return { classId: option.value, level, name: pickLabel(option.label, template.language) };
  });
  if (careers.reduce((n, row) => n + row.level, 0) !== c.level)
    throw Error("各职业等级之和与总等级不符，请核对职业及规则来源。");
  const values: Record<string, unknown> = {
    classId: careers[0].classId,
    ...(careers.length > 1 && {
      multiclass: careers.slice(1).map(({ classId, level }) => ({ classId, level })),
    }),
    level: Number(c.level),
    scoreMethod: "manual",
    armor: "none",
    shield: false,
    mainWeapon: "unarmed",
    species: "custom",
    background: "custom",
    originNotes: "",
    toolTraining: "",
    languages: "",
  };
  if (c.edition === "2024") values.mainMastered = false;
  for (const key of ["str", "dex", "con", "int", "wis", "cha"]) {
    const n = (c.abilities as Record<string, unknown> | undefined)?.[key];
    if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > 30)
      throw Error("六项最终属性须为 1–30 的整数。");
    values[key] = n;
  }
  for (const f of fields.filter((f) => f.id.startsWith("skill_"))) {
    const rank = (c.skills as Record<string, unknown> | undefined)?.[f.id.slice(6)];
    if (rank !== "none" && rank !== "expert" && rank !== "trained")
      throw Error("技能资料不全，请重新导出。");
    values[f.id] = rank;
  }
  return { kind: kind.id, edition: kind.ruleSet, name: c.name.trim(), values, careers };
}
