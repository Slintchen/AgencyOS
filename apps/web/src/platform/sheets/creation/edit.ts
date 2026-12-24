import type { Sheet, SheetTemplate } from "../../types";
import { buildSheetPatch, pickLabel } from "../helpers";
import { reviewCard } from "./bridge";
import { applySync, classCounters, projectSync, syncChanges, type Change } from "./sync";

const scores = ["str", "dex", "con", "int", "wis", "cha"];
type Reviewed = ReturnType<typeof reviewCard>;
type Career = { id?: string; classId: string; level: number };

// Only the local character identifier is retained here. Neither it nor the complete
// character (notes, artwork and rule entries) goes into the sheet request.
function linkKey(user: string, sheet: Sheet) {
  return `agency.cardLink:${JSON.stringify([user, sheet.module, sheet.kind, sheet.id])}`;
}

export function characterId(value: unknown) {
  if (!value || typeof value !== "object" || !("localId" in value)) return;
  const id = value.localId;
  return typeof id === "string" && id.length > 0 && id.length <= 256 ? id : undefined;
}

export function localCharacter(user: string, sheet: Sheet, localId?: string) {
  try {
    const key = linkKey(user, sheet);
    if (localId) localStorage.setItem(key, localId);
    return localStorage.getItem(key) ?? undefined;
  } catch {
    return undefined;
  }
}

export function sheetSeed(sheet: Sheet, template: SheetTemplate, sync = false) {
  const kind = template.kinds.find((k) => k.id === sheet.kind);
  if (!sheet.access.owner || sheet.snapshot || !kind?.ruleSet)
    throw Error("请打开本人的现用角色卡。");
  const v = sheet.values;
  const extra = (v.multiclass ?? []) as Career[];
  const level = Number(v.level);
  const skills = kind.groups.flatMap((g) => g.fields).filter((f) => f.id.startsWith("skill_"));
  const seed = {
    format: "agencyos-table-v1",
    edition: kind.ruleSet,
    name: sheet.name,
    level,
    classes: [v.classId, ...extra.map((r) => r.classId)],
    classLevels: [level - extra.reduce((n, r) => n + r.level, 0), ...extra.map((r) => r.level)],
    abilities: Object.fromEntries(scores.map((key) => [key, v[key]])),
    skills: Object.fromEntries(skills.map(({ id }) => [id.slice(6), v[id]])),
    ...(sync && { sync: projectSync(v, kind, template.language, sheet.editable).values }),
  };
  if (reviewCard(seed, template, kind.ruleSet).kind !== sheet.kind)
    throw Error("角色卡版本不匹配。");
  return seed;
}

const careers = (card: Reviewed) => card.careers.map((r) => `${r.name} ${r.level} 级`).join(" / ");

// A linked local original may have changed independently. Make pre-existing
// differences opt-in, and treat all levels as one inseparable change.
export function compareCard(
  sheet: Sheet,
  template: SheetTemplate,
  opened: Reviewed,
  next: Reviewed,
) {
  const seed = sheetSeed(sheet, template);
  const original = reviewCard(seed, template, seed.edition);
  if (next.kind !== sheet.kind || opened.kind !== sheet.kind) throw Error("不能更换规则版本。");
  const changes: Change[] = [];
  function add(key: string, label: string, before: string, initial: string, after: string) {
    if (before !== after) changes.push({ key, label, before, after, existing: initial !== before });
  }
  add("name", "姓名", sheet.name, opened.name, next.name);
  add("careers", "职业与等级", careers(original), careers(opened), careers(next));
  const kind = template.kinds.find((k) => k.id === sheet.kind)!;
  const fields = kind.groups.flatMap((g) => g.fields);
  for (const f of fields) {
    if (!scores.includes(f.id) && !f.id.startsWith("skill_")) continue;
    const display = (v: unknown) => {
      const option = f.options?.find((o) => o.value === v);
      return option ? pickLabel(option.label, template.language) : String(v);
    };
    add(
      f.id,
      pickLabel(f.label, template.language),
      display(sheet.values[f.id]),
      display(opened.values[f.id]),
      display(next.values[f.id]),
    );
  }
  if (next.sync)
    changes.push(...syncChanges(kind, template.language, next.sync, sheet, opened.sync));
  return changes;
}

export function editPatch(
  sheet: Sheet,
  template: SheetTemplate,
  card: Reviewed,
  selected: Set<string>,
) {
  const kind = template.kinds.find((k) => k.id === sheet.kind);
  if (!kind || !sheet.access.owner || sheet.snapshot || card.kind !== sheet.kind)
    throw Error("这张角色卡已不可编辑。");
  const values = { ...sheet.values };
  if (selected.has("careers")) {
    values.level = card.values.level;
    values.classId = card.values.classId;
    const original = (sheet.values.multiclass ?? []) as Career[];
    values.multiclass = card.careers.slice(1).map(({ classId, level }) => {
      const row = original.find((r) => r.classId === classId);
      return row ? { ...row, level } : { classId, level };
    });
  }
  for (const key of selected) {
    if (scores.includes(key)) values.scoreMethod = "manual";
    if (scores.includes(key) || key.startsWith("skill_")) values[key] = card.values[key];
  }
  if (card.sync) {
    const sync = applySync(kind, template.language, card.sync, selected, sheet);
    // A counter slot has a different meaning for each starting class.
    if (values.classId !== card.values.classId && classCounters.some((k) => Object.hasOwn(sync, k)))
      throw Error("职业资源与主职不符，请同时勾选职业与等级，或取消勾选职业消耗。");
    Object.assign(values, sync);
  }
  for (const key of Object.keys(values)) {
    if (
      JSON.stringify(values[key]) !== JSON.stringify(sheet.values[key]) &&
      (!sheet.editable.includes(key) || !Object.hasOwn(sheet.values, key))
    )
      throw Error("部分字段已不可修改，请重新读取角色卡。");
  }
  const built = buildSheetPatch(
    sheet,
    kind,
    selected.has("name") ? card.name : sheet.name,
    values,
    template.language,
  );
  if (Object.keys(built.errors).length) throw Error(Object.values(built.errors)[0]);
  return built.dirty ? built.payload : null;
}
