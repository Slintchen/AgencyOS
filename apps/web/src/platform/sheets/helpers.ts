import type { Sheet, SheetAction, SheetField, SheetKind, SheetLabels } from "../types";

export const KNOWN_SHEET_FIELD_TYPES = new Set([
  "text",
  "number",
  "integer",
  "choice",
  "boolean",
  "resource",
  "list",
]);

/**
 * Resolves a localized label map in order: UI language (`zh-CN`), primary subtag (`zh`),
 * template's declared language, then first available entry.
 */
export function pickLabel(
  labels: SheetLabels | null | undefined,
  templateLanguage: string,
  uiLanguage = "zh-CN",
): string {
  if (!labels) return "";
  if (Object.hasOwn(labels, uiLanguage)) return labels[uiLanguage];
  const primary = uiLanguage.split("-")[0];
  if (primary && Object.hasOwn(labels, primary)) return labels[primary];
  if (templateLanguage && Object.hasOwn(labels, templateLanguage)) return labels[templateLanguage];
  const first = Object.values(labels)[0];
  return typeof first === "string" ? first : "";
}

export function kindFields(kind: SheetKind): SheetField[] {
  return kind.groups.flatMap((g) => g.fields);
}

export function defaultForField(field: SheetField): unknown {
  if (field.default !== undefined && field.default !== null) {
    return structuredClone(field.default);
  }
  switch (field.type) {
    case "text":
      return "";
    case "number":
    case "integer":
      return field.min ?? 0;
    case "boolean":
      return false;
    case "choice":
      return field.options?.[0]?.value ?? "";
    case "resource": {
      const floor = field.min ?? 0;
      return { current: floor, max: floor };
    }
    case "list":
      return [];
    default:
      return null;
  }
}

export type ValidationResult = { ok: true; value: unknown } | { ok: false; error: string };

export function validateFieldValue(
  field: SheetField,
  raw: unknown,
  templateLanguage: string,
): ValidationResult {
  const name = pickLabel(field.label, templateLanguage) || field.id;
  switch (field.type) {
    case "text": {
      if (typeof raw !== "string") return { ok: false, error: `${name} 必须是文本。` };
      if (!field.multiline && /[\r\n]/.test(raw)) {
        return { ok: false, error: `${name} 只能为单行文本。` };
      }
      if (field.maxLength !== null && raw.length > field.maxLength) {
        return { ok: false, error: `${name} 不能超过 ${field.maxLength} 个字符。` };
      }
      return { ok: true, value: raw };
    }
    case "number":
    case "integer": {
      if (raw === "" || raw === null || raw === undefined) {
        return { ok: false, error: `请填写 ${name}。` };
      }
      const n = typeof raw === "number" ? raw : Number(raw);
      if (!Number.isFinite(n)) return { ok: false, error: `${name} 必须是有效数字。` };
      if (field.type === "integer" && !Number.isInteger(n)) {
        return { ok: false, error: `${name} 必须是整数。` };
      }
      if (field.min !== null && n < field.min) {
        return { ok: false, error: `${name} 不能小于 ${field.min}。` };
      }
      if (field.max !== null && n > field.max) {
        return { ok: false, error: `${name} 不能大于 ${field.max}。` };
      }
      return { ok: true, value: n };
    }
    case "choice": {
      if (typeof raw !== "string") return { ok: false, error: `请选择 ${name}。` };
      const valid = (field.options ?? []).some((o) => o.value === raw);
      if (!valid) return { ok: false, error: `${name} 的选项无效。` };
      return { ok: true, value: raw };
    }
    case "boolean": {
      if (typeof raw !== "boolean") return { ok: false, error: `${name} 必须是开关值。` };
      return { ok: true, value: raw };
    }
    case "resource": {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        return { ok: false, error: `${name} 格式无效。` };
      }
      const r = raw as Record<string, unknown>;
      if (r.current === "" || r.max === "" || r.current === undefined || r.max === undefined) {
        return { ok: false, error: `请完整填写 ${name} 的当前值与上限。` };
      }
      const cur = typeof r.current === "number" ? r.current : Number(r.current);
      const max = typeof r.max === "number" ? r.max : Number(r.max);
      if (!Number.isInteger(cur) || !Number.isInteger(max)) {
        return { ok: false, error: `${name} 的当前值和上限都必须是整数。` };
      }
      const floor = field.min ?? 0;
      if (cur < floor) return { ok: false, error: `${name} 当前值不能小于 ${floor}。` };
      if (cur > max) return { ok: false, error: `${name} 当前值不能大于上限。` };
      if (field.max !== null && max > field.max) {
        return { ok: false, error: `${name} 上限不能超过 ${field.max}。` };
      }
      return { ok: true, value: { current: cur, max } };
    }
    case "list": {
      if (!Array.isArray(raw)) return { ok: false, error: `${name} 必须是列表。` };
      const limit = field.maxItems ?? 50;
      if (raw.length > limit) {
        return { ok: false, error: `${name} 最多包含 ${limit} 行。` };
      }
      const cols = field.item ?? [];
      const out: Record<string, unknown>[] = [];
      for (let i = 0; i < raw.length; i++) {
        const row = raw[i];
        if (!row || typeof row !== "object" || Array.isArray(row)) {
          return { ok: false, error: `${name} 第 ${i + 1} 行格式无效。` };
        }
        const rec = row as Record<string, unknown>;
        const cleanRow: Record<string, unknown> = {};
        // Preserve existing row `id`; omit `id` for newly added rows.
        if (typeof rec.id === "string" && rec.id.length > 0) {
          cleanRow.id = rec.id;
        }
        for (const col of cols) {
          const res = validateFieldValue(col, rec[col.id], templateLanguage);
          if (!res.ok) {
            return { ok: false, error: `${name} 第 ${i + 1} 行：${res.error}` };
          }
          cleanRow[col.id] = res.value;
        }
        out.push(cleanRow);
      }
      return { ok: true, value: out };
    }
    default:
      return { ok: false, error: `${name} 为未知字段类型，无法编辑。` };
  }
}

/** Strips client-only `_key` markers before comparing list rows to server values. */
export function stripLocalKeys(value: unknown): unknown {
  if (!Array.isArray(value)) return value;
  return value.map((row) => {
    if (!row || typeof row !== "object" || Array.isArray(row)) return row;
    const copy = { ...(row as Record<string, unknown>) };
    delete copy._key;
    return copy;
  });
}

export function valuesEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(stripLocalKeys(a)) === JSON.stringify(stripLocalKeys(b));
}

export type SheetPatchBuild = {
  dirty: boolean;
  dirtyFields: string[];
  payload: { name?: string; values?: Record<string, unknown>; version: number };
  errors: Record<string, string>;
};

/**
 * Builds a minimal dirty-only `PATCH /sheets/{id}` payload:
 * - Only fields listed in `sheet.editable` AND present in `sheet.values` AND known non-computed types.
 * - `name` only when `sheet.access.owner` is true.
 * - Lists are submitted whole (existing row ids preserved, new rows without id).
 */
export function buildSheetPatch(
  sheet: Sheet,
  kind: SheetKind,
  draftName: string,
  draftValues: Record<string, unknown>,
  templateLanguage: string,
): SheetPatchBuild {
  const editableSet = new Set(sheet.editable);
  const errors: Record<string, string> = {};
  const dirtyValues: Record<string, unknown> = {};
  const dirtyFields: string[] = [];
  let namePatch: string | undefined;

  if (sheet.access.owner) {
    const trimmed = draftName.trim();
    if (trimmed !== sheet.name) {
      if (!trimmed || trimmed.length > 80) {
        errors.__name = "角色卡名称需为 1–80 个字符。";
      } else {
        namePatch = trimmed;
        dirtyFields.push("__name");
      }
    }
  }

  for (const field of kindFields(kind)) {
    if (field.computed) continue;
    if (!KNOWN_SHEET_FIELD_TYPES.has(field.type)) continue;
    if (!editableSet.has(field.id)) continue;
    if (!Object.hasOwn(sheet.values, field.id)) continue;

    const current = draftValues[field.id];
    const original = sheet.values[field.id];
    if (valuesEqual(current, original)) continue;

    const checked = validateFieldValue(field, current, templateLanguage);
    if (!checked.ok) {
      errors[field.id] = checked.error;
      continue;
    }
    if (!valuesEqual(checked.value, original)) {
      dirtyValues[field.id] = checked.value;
      dirtyFields.push(field.id);
    }
  }

  const hasValues = Object.keys(dirtyValues).length > 0;
  const payload: { name?: string; values?: Record<string, unknown>; version: number } = {
    version: sheet.version,
  };
  if (namePatch !== undefined) payload.name = namePatch;
  if (hasValues) payload.values = dirtyValues;

  return {
    dirty: dirtyFields.length > 0 || Object.keys(errors).length > 0,
    dirtyFields,
    payload,
    errors,
  };
}

export function buildActionParams(
  action: SheetAction,
  rawParams: Record<string, unknown>,
  templateLanguage: string,
): { params: Record<string, unknown>; errors: Record<string, string> } {
  const params: Record<string, unknown> = {};
  const errors: Record<string, string> = {};
  for (const p of action.params) {
    const checked = validateFieldValue(p, rawParams[p.id], templateLanguage);
    if (!checked.ok) errors[p.id] = checked.error;
    else params[p.id] = checked.value;
  }
  return { params, errors };
}

export type SheetSyncDecision =
  | { action: "ignore" }
  | { action: "reset"; base: Sheet }
  | {
      action: "preserve-draft";
      base: Sheet;
      draftName: string;
      draftValues: Record<string, unknown>;
    }
  | {
      action: "conflict";
      base: Sheet;
      latest: Sheet;
      draftName: string;
      draftValues: Record<string, unknown>;
    };

/**
 * Reconciles an incoming server `Sheet` snapshot against the editor's committed `base` snapshot
 * and current local draft:
 * - Different sheet id: always reset to the new sheet.
 * - Older version for the same sheet: ignore stale out-of-order response.
 * - Always applies `incoming`'s latest visibility (`values` keys) and edit rights (`editable`,
 *   `access`) immediately — including on version conflicts — and prunes local draft values for
 *   any fields that became hidden or read-only.
 * - If no editable local edits remain after pruning (or editor was clean): reset cleanly to `incoming`.
 * - Same version with remaining editable edits: preserve those edits and refresh metadata/visibility.
 * - Newer version with remaining editable edits: preserve only still-editable edits while applying
 *   latest visibility/edit rights on `base`, and surface `latest` for conflict resolution.
 */
export function reconcileIncomingSheet(
  base: Sheet,
  incoming: Sheet,
  kind: SheetKind | null,
  draftName: string,
  draftValues: Record<string, unknown>,
  templateLanguage: string,
): SheetSyncDecision {
  if (incoming.id !== base.id) {
    return { action: "reset", base: incoming };
  }
  if (incoming.version < base.version) {
    return { action: "ignore" };
  }
  if (!kind) {
    return { action: "reset", base: incoming };
  }

  const nextEditable = new Set(incoming.editable);
  const nextBaseValues: Record<string, unknown> = {};
  const nextDraftValues: Record<string, unknown> = {};

  for (const key of Object.keys(incoming.values)) {
    const canKeepDraft = nextEditable.has(key) && Object.hasOwn(base.values, key);
    nextBaseValues[key] = canKeepDraft ? base.values[key] : structuredClone(incoming.values[key]);
    nextDraftValues[key] =
      canKeepDraft && Object.hasOwn(draftValues, key)
        ? draftValues[key]
        : structuredClone(incoming.values[key]);
  }

  const nextBase: Sheet = {
    ...base,
    name: incoming.access.owner ? base.name : incoming.name,
    owner: incoming.owner,
    access: incoming.access,
    editable: incoming.editable,
    tables: incoming.tables,
    updatedAt: incoming.updatedAt,
    values: nextBaseValues,
  };
  const nextDraftName = incoming.access.owner ? draftName : incoming.name;

  const stillDirty = buildSheetPatch(
    nextBase,
    kind,
    nextDraftName,
    nextDraftValues,
    templateLanguage,
  ).dirty;

  if (!stillDirty) {
    return { action: "reset", base: incoming };
  }
  if (incoming.version > base.version) {
    return {
      action: "conflict",
      base: nextBase,
      latest: incoming,
      draftName: nextDraftName,
      draftValues: nextDraftValues,
    };
  }
  return {
    action: "preserve-draft",
    base: nextBase,
    draftName: nextDraftName,
    draftValues: nextDraftValues,
  };
}

/**
 * Constrains `candidate` by `authority`'s visibility, editability, access flags, and table actions.
 * Used when a late save/refresh response arrives after a permission-narrowing snapshot so old
 * responses can never resurrect hidden fields or revoked edit rights.
 */
export function constrainSheetByPermissions(candidate: Sheet, authority: Sheet): Sheet {
  const allowedEditable = new Set(authority.editable);
  const constrainedValues: Record<string, unknown> = {};
  for (const key of Object.keys(candidate.values)) {
    if (Object.hasOwn(authority.values, key)) {
      constrainedValues[key] = candidate.values[key];
    }
  }
  const authorityTables = new Map(authority.tables.map((t) => [t.id, new Set(t.actions)]));
  const constrainedTables = candidate.tables
    .filter((t) => authorityTables.has(t.id))
    .map((t) => {
      const allowed = authorityTables.get(t.id)!;
      return { ...t, actions: t.actions.filter((a) => allowed.has(a)) };
    });
  return {
    ...candidate,
    access: {
      owner: candidate.access.owner && authority.access.owner,
      host: candidate.access.host && authority.access.host,
      secrets: candidate.access.secrets && authority.access.secrets,
    },
    editable: candidate.editable.filter((k) => allowedEditable.has(k)),
    tables: constrainedTables,
    values: constrainedValues,
  };
}

/**
 * Reconciles a save response (`saved`) against the currently committed sheet snapshot (`current`)
 * when an external permission/sheet refresh may have arrived while the save was in flight.
 */
export function resolveLateSaveResponse(
  saved: Sheet,
  current: Sheet,
  refreshArrivedDuringSave: boolean,
): { sheet: Sheet; needsRefetch: boolean } {
  if (current.id !== saved.id) {
    return { sheet: current, needsRefetch: false };
  }
  if (current.version > saved.version) {
    return { sheet: current, needsRefetch: false };
  }
  if (current.version === saved.version) {
    // A snapshot at the saved version already arrived (e.g. after a permission change): never let
    // the late save response restore hidden fields or revoked edit rights.
    return { sheet: constrainSheetByPermissions(saved, current), needsRefetch: false };
  }
  if (refreshArrivedDuringSave) {
    return { sheet: constrainSheetByPermissions(saved, current), needsRefetch: true };
  }
  return { sheet: saved, needsRefetch: false };
}

/** Returns true iff `action` (and optional `rowId`) is currently permitted on `tableId` for `sheet`. */
export function isSheetActionAvailable(
  sheet: Sheet,
  tableId: string,
  action: SheetAction,
  rowId?: string,
): boolean {
  const entry = sheet.tables.find((t) => t.id === tableId);
  if (!entry || !entry.actions.includes(action.id)) return false;
  if (action.list) {
    if (!rowId) return false;
    const rows = sheet.values[action.list];
    if (!Array.isArray(rows)) return false;
    return rows.some(
      (r) => !!r && typeof r === "object" && (r as Record<string, unknown>).id === rowId,
    );
  }
  return true;
}

export function formatValuePreview(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "boolean") return value ? "是" : "否";
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (
    typeof value === "object" &&
    !Array.isArray(value) &&
    "current" in (value as Record<string, unknown>) &&
    "max" in (value as Record<string, unknown>)
  ) {
    const r = value as { current: unknown; max: unknown };
    return `${String(r.current)} / ${String(r.max)}`;
  }
  return JSON.stringify(stripLocalKeys(value));
}
