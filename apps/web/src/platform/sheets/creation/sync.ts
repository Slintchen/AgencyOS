import type { Sheet, SheetField, SheetKind } from "../../types";
import {
  defaultForField,
  formatValuePreview,
  kindFields,
  pickLabel,
  validateFieldValue,
} from "../helpers";
import { describeValue } from "./model";

type Values = Record<string, unknown>;
export const classCounters = ["classSpent", "secondarySpent", "thirdSpent", "fourthSpent"];
// The projection is deliberately narrower than the sheet. Neither the card tool nor a
// template update may opt private text, artwork or rule entries into this channel.
const running = new Set([
  "cp",
  "sp",
  "ep",
  "gp",
  "pp",
  "damage",
  "tempHp",
  "deathSuccesses",
  "deathFailures",
  "inspiration",
  "hitDiceSpent",
  ...classCounters,
  "pactUsed",
  ...Array.from({ length: 9 }, (_, i) => `slotUsed${i + 1}`),
]);
const scalars = new Set([
  ...running,
  "species",
  "background",
  "size",
  "speedOverride",
  "toolTraining",
  "languages",
  "subclass",
  "armor",
  "shield",
  "acBonus",
  "mainWeapon",
  "mainMagic",
  "spellAbility",
  "spellAttackAdjustment",
  "spellDCAdjustment",
  "hpAdjustment",
  "initiativeAdjustment",
  "passiveAdjustment",
  "save_str",
  "save_dex",
  "save_con",
  "save_int",
  "save_wis",
  "save_cha",
]);
const lists = new Map([
  [
    "weapons",
    ["weapon", "name", "ability", "lb", "dice", "die", "damageType", "hitBonus", "damageBonus"],
  ],
  ["inventory", ["name", "quantity", "lb", "attuned"]],
  [
    "spells",
    ["name", "level", "prepared", "source", "ability", "concentration", "ritual", "target"],
  ],
  ["features", ["name", "pool", "refresh"]],
]);

function isRecord(value: unknown): value is Values {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function scalar(field: SheetField, input: unknown, language: string) {
  // UI validators accept e.g. numeric strings from <input>. The bridge must not.
  if ((field.type === "number" || field.type === "integer") && typeof input !== "number") return;
  if (
    field.type === "resource" &&
    (!isRecord(input) || typeof input.current !== "number" || typeof input.max !== "number")
  )
    return;
  if (field.type === "list" || field.computed) return;
  const result = validateFieldValue(field, input, language);
  if (result.ok) return result.value;
}

function rowName(row: Values) {
  return typeof row.name === "string" && row.name.trim()
    ? `name:${row.name.trim()}`
    : typeof row.weapon === "string" && row.weapon !== "custom"
      ? `weapon:${row.weapon}`
      : "";
}

/** Validate both directions. Keep sparse rows sparse until matched to a real table row. */
export function projectSync(
  input: unknown,
  kind: SheetKind,
  language: string,
  editable?: string[],
) {
  const values: Values = {};
  const warnings: string[] = [];
  if (!isRecord(input)) return { values, warnings: ["未收到扩展资料，仅核对基础字段。"] };
  for (const field of kindFields(kind)) {
    const { id } = field;
    if (
      field.computed ||
      field.see !== "table" ||
      !["both", "owner"].includes(field.edit) ||
      (editable && !editable.includes(id)) ||
      !Object.hasOwn(input, id)
    )
      continue;
    const label = pickLabel(field.label, language) || id;
    const raw = input[id];
    const columns = lists.get(id);
    if (columns && field.type === "list" && field.item) {
      if (!Array.isArray(raw) || raw.length > (field.maxItems ?? 50)) {
        warnings.push(`${label}格式或行数超限，未同步此列表。`);
        continue;
      }
      const rows: Values[] = [];
      const allowed = field.item.filter(
        (col) =>
          columns.includes(col.id) && col.see === "table" && ["both", "owner"].includes(col.edit),
      );
      for (const item of raw) {
        const row: Values = {};
        if (isRecord(item)) {
          for (const col of allowed) {
            if (!Object.hasOwn(item, col.id)) continue;
            row[col.id] = scalar(col, item[col.id], language);
          }
        }
        // Do not shift duplicate-name matches by silently dropping a bad row.
        if (!rowName(row) || Object.values(row).includes(undefined)) break;
        rows.push(row);
      }
      if (rows.length === raw.length) values[id] = rows;
      else warnings.push(`${label}第 ${rows.length + 1} 行资料无效，未同步此列表。`);
    } else if (scalars.has(id)) {
      const value = scalar(field, raw, language);
      if (value === undefined) warnings.push(`${label}不符合本版桌卡要求，未同步。`);
      else values[id] = value;
    }
  }
  return { values, warnings };
}

export type Change = {
  key: string;
  label: string;
  before: string;
  after: string;
  existing: boolean;
  protected?: boolean;
};

type SyncChange = Change & { field: string; index?: number; value: unknown };
// Projected cells are either scalars or resources. JSON key order is immaterial.
const equal = (a: unknown, b: unknown) =>
  a === b || (isRecord(a) && isRecord(b) && a.current === b.current && a.max === b.max);
const show = (f: SheetField, v: unknown, language: string) =>
  f.type === "resource" ? formatValuePreview(v) : describeValue(f, v, language) || "（空白）";

/** Match the nth occurrence of each name. A rename is an addition, never a deletion.
 * Existing rows are reviewed column by column so a small edit cannot refill a pool. */
export function syncChanges(
  kind: SheetKind,
  language: string,
  sync: Values,
  sheet?: Sheet,
  opened?: Values,
) {
  const changes: SyncChange[] = [];
  for (const field of kindFields(kind)) {
    const { id, item } = field;
    if (
      !Object.hasOwn(sync, id) ||
      (sheet && (!sheet.editable.includes(id) || !Object.hasOwn(sheet.values, id)))
    )
      continue;
    const label = pickLabel(field.label, language) || id;
    const before = sheet?.values[id];
    const initial = opened?.[id];
    const value = sync[id];
    if (field.type !== "list" || !item) {
      if (sheet && equal(before, value)) continue;
      changes.push({
        key: id,
        field: id,
        label,
        value,
        before: sheet ? show(field, before, language) : "",
        after: show(field, value, language),
        existing: !!sheet && !equal(initial, before),
        protected: !!sheet && running.has(id),
      });
      continue;
    }
    const tableRows = (before ?? []) as Values[];
    const localRows = (initial ?? []) as Values[];
    const rows = value as Values[];
    const seen = new Map<string, number>();
    const duplicate = new Set<string>();
    const names = new Set<string>();
    for (const row of rows) {
      const name = rowName(row);
      if (names.has(name)) duplicate.add(name);
      names.add(name);
    }
    rows.forEach((row, i) => {
      const name = rowName(row);
      const n = seen.get(name) ?? 0;
      seen.set(name, n + 1);
      const matches = tableRows.filter((r) => rowName(r) === name);
      const current = matches[n];
      const local = localRows.filter((r) => rowName(r) === name)[n];
      const key = `${id}:${i}`;
      const repeated = duplicate.has(name) || matches.length > 1;
      const weapon = item.find((col) => col.id === "weapon");
      const rowLabel = row.name || (weapon && show(weapon, row.weapon, language));
      const title = `${label} · ${rowLabel}${repeated ? `（同名第 ${n + 1} 项）` : ""}`;
      const cols = item.filter((col) => Object.hasOwn(row, col.id));
      const text = (col: SheetField) => pickLabel(col.label, language) || col.id;
      if (!current) {
        changes.push({
          key,
          field: id,
          label: title,
          before: sheet ? "新增" : "",
          after:
            cols
              .filter((c) => c.id !== "name")
              .map((c) => `${text(c)} ${show(c, row[c.id], language)}`)
              .join(" · ") || "仅名称",
          existing: !!sheet && !!local,
          protected: !!sheet && (repeated || "pool" in row || "quantity" in row),
          value: { ...Object.fromEntries(item.map((c) => [c.id, defaultForField(c)])), ...row },
        });
        return;
      }
      for (const col of cols) {
        const k = col.id;
        if (equal(row[k], current[k])) continue;
        changes.push({
          key: `${key}:${k}`,
          field: id,
          index: tableRows.indexOf(current),
          label: `${title} · ${text(col)}`,
          value: { [k]: row[k] },
          before: show(col, current[k], language),
          after: show(col, row[k], language),
          existing: !equal(local?.[k], current[k]),
          protected: repeated || k === "pool" || k === "quantity",
        });
      }
    });
  }
  return changes;
}

/** Rebuild selected edits against the original version; never trust ids from the iframe. */
export function applySync(
  kind: SheetKind,
  language: string,
  sync: Values,
  selected: Set<string>,
  sheet?: Sheet,
) {
  const values: Values = {};
  for (const change of syncChanges(kind, language, sync, sheet)) {
    if (!selected.has(change.key)) continue;
    const { field, value, index } = change;
    if (!lists.has(field)) {
      values[field] = value;
      continue;
    }
    const rows = (values[field] ??= [...((sheet?.values[field] ?? []) as Values[])]) as Values[];
    if (index === undefined) rows.push(value as Values);
    else rows[index] = { ...rows[index], ...(value as Values) };
  }
  for (const field of kindFields(kind)) {
    if (!Object.hasOwn(values, field.id)) continue;
    const checked = validateFieldValue(field, values[field.id], language);
    if (!checked.ok) throw Error(checked.error);
    values[field.id] = checked.value;
  }
  return values;
}
