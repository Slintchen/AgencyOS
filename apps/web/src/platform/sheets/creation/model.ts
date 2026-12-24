import type { SheetField, SheetGroup, SheetKind } from "../../types";
import { defaultForField, pickLabel, validateFieldValue } from "../helpers";

/** Only the current kind's declared, owner-editable scalars can enter a create request. */
export function creationFields(kind: SheetKind) {
  const byId = new Map<string, { field: SheetField; group: SheetGroup }>();
  for (const group of kind.groups) {
    for (const field of group.fields) {
      if (
        !field.computed &&
        field.see === "table" &&
        (field.edit === "owner" || field.edit === "both") &&
        ["integer", "number", "choice", "boolean", "text"].includes(field.type)
      ) {
        byId.set(field.id, { field, group });
      }
    }
  }
  const fields: SheetField[] = [];
  const groups = new Map<SheetGroup, SheetField[]>();
  for (const id of kind.creation?.fields ?? []) {
    const entry = byId.get(id);
    if (!entry) continue;
    byId.delete(id);
    fields.push(entry.field);
    const list = groups.get(entry.group) ?? [];
    list.push(entry.field);
    groups.set(entry.group, list);
  }
  return { fields, groups };
}

/** Switching preset or kind always starts from that template's defaults, never a previous patch. */
export function creationDraft(kind: SheetKind, preset = 0) {
  const values = kind.creation?.presets[preset]?.values;
  const { fields } = creationFields(kind);
  const draft = Object.fromEntries(
    fields.map((field) => [
      field.id,
      values && Object.hasOwn(values, field.id) ? values[field.id] : defaultForField(field),
    ]),
  );
  return { kind: kind.id, preset, draft, edited: false };
}

export function creationValues(kind: SheetKind, draft: Record<string, unknown>, language: string) {
  const { fields } = creationFields(kind);
  const values: Record<string, unknown> = {};
  for (const field of fields) {
    const checked = validateFieldValue(field, draft[field.id], language);
    if (!checked.ok) return { error: checked.error, invalidField: field.id };
    values[field.id] = checked.value;
  }
  return { values: fields.length ? values : undefined };
}

export function describeValue(field: SheetField, value: unknown, language: string) {
  if (field.type === "boolean") return value ? "是" : "否";
  if (field.type === "choice") {
    const option = field.options?.find((item) => item.value === value);
    return pickLabel(option?.label, language) || String(value ?? "");
  }
  return String(value ?? "");
}
