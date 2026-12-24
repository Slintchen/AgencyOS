import type { Sheet, SheetField } from "../../types";
import type { visibleSheetGroups } from "../SheetNavigation";
import { formatValuePreview, pickLabel } from "../helpers";

export type VisibleGroups = ReturnType<typeof visibleSheetGroups>;

const tabs = [
  ["主要", "overview", "career", "health", "dying", "effects", "rest", "readiness", "turn"],
  ["特性", "scores", "skills", "savingThrows", "classPools"],
  ["背景", "heritage", "portrait", "journal"],
  ["法术", "spellcasting", "spellbook", "spellSlots"],
  ["背包", "defense", "arsenal", "pack"],
];

/** Keep future and action-only groups reachable even on an older Web client. */
export function paperPages(groups: VisibleGroups, errors: Record<string, string>) {
  const pages = tabs.map(([title]) => ({ title, groups: [] as VisibleGroups, invalid: false }));
  for (const group of groups) {
    const index = tabs.findIndex(([, ...ids]) => ids.includes(group.id));
    const page = pages[index] ?? pages[0];
    page.groups.push(group);
    if (group.visibleFields.some((field) => Object.hasOwn(errors, field.id))) page.invalid = true;
  }
  return pages.filter((p, i) => !i || p.groups.length);
}

export function displayValue(field: SheetField, value: unknown, language: string) {
  if (value === "" || value == null) return "—";
  const option = field.options?.find((o) => o.value === value);
  if (option) return pickLabel(option.label, language) || option.value;
  return formatValuePreview(value);
}

export function listRows(raw: unknown): Record<string, unknown>[] {
  return Array.isArray(raw)
    ? raw.filter((r) => r && typeof r === "object" && !Array.isArray(r))
    : [];
}

// The module supplies the resolved bonuses (including overrides). Only split the known
// presentation into cells; the complete server text remains available in the detail groups.
function bonuses(raw: unknown) {
  const byName = new Map<string, string>();
  if (typeof raw === "string") {
    for (const item of raw.split("·")) {
      const match = /^([^+\-−\s]+)\s*([+\-−]\d+)$/.exec(item.trim());
      if (match) byName.set(match[1], match[2]);
    }
  }
  return byName;
}

export function paperModel(groups: VisibleGroups, values: Sheet["values"], language: string) {
  // Never resolve a template default or an arbitrary draft property outside the authorized projection.
  const fields = new Map(groups.flatMap((g) => g.visibleFields).map((f) => [f.id, f]));
  const raw = (id: string) => (fields.has(id) ? values[id] : undefined);
  function text(id: string) {
    const field = fields.get(id);
    return field ? displayValue(field, values[id], language) : "—";
  }
  function signed(id: string) {
    const n = raw(id);
    return typeof n === "number" && n >= 0 ? `+${n}` : text(id);
  }
  function names(id: string) {
    if (!fields.get(id)?.item?.some((col) => col.id === "name")) return [];
    return listRows(raw(id)).flatMap((r) => (typeof r.name === "string" && r.name ? [r.name] : []));
  }
  const classes = listRows(raw("multiclass"));
  const total = raw("level");
  const classField = fields.get("multiclass")?.item?.find((f) => f.id === "classId");
  const primary =
    typeof total === "number" ? total - classes.reduce((sum, r) => sum + Number(r.level), 0) : NaN;
  const career = [
    text("classId") + (Number.isInteger(primary) && primary > 0 ? ` Lv.${primary}` : ""),
    ...classes.map((r) => {
      const field = classField ?? fields.get("classId");
      const label = field ? displayValue(field, r.classId, language) : "—";
      return `${label} Lv.${typeof r.level === "number" ? r.level : "—"}`;
    }),
  ].join(" / ");
  return {
    text,
    raw,
    signed,
    names,
    career,
    skills: bonuses(raw("skillTotals")),
    saves: bonuses(raw("saveTotals")),
    modifiers: bonuses(raw("scoreModifiers")),
  };
}

export type PaperModel = ReturnType<typeof paperModel>;
