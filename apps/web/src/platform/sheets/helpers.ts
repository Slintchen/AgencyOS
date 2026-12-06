import type {
  GenericTable,
  Sheet,
  SheetAction,
  SheetField,
  SheetKind,
  SheetLabels,
  SheetTemplate,
} from "../types";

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
 * Constrains `candidate` (a higher-or-equal content-version snapshot) by `authority` (a fresher
 * permission, visibility & table snapshot): keeps `candidate`'s values for fields visible in
 * `authority` (adding any newly visible field from `authority`), drops fields hidden by
 * `authority`, and adopts `authority`'s fresher `owner`, `access`, `editable`, and `tables`.
 */
export function constrainSheetByPermissions(candidate: Sheet, authority: Sheet): Sheet {
  const constrainedValues: Record<string, unknown> = {};
  for (const key of Object.keys(authority.values)) {
    if (Object.hasOwn(candidate.values, key)) {
      constrainedValues[key] = candidate.values[key];
    } else {
      constrainedValues[key] = structuredClone(authority.values[key]);
    }
  }
  return {
    ...candidate,
    owner: authority.owner,
    access: authority.access,
    editable: authority.editable.filter((k) => Object.hasOwn(constrainedValues, k)),
    tables: authority.tables,
    values: constrainedValues,
  };
}

export type SheetAuthorityState = {
  sheet: Sheet | null;
  /** Monotonic counter incremented on every accepted authoritative read (GET) or revocation/reset. */
  authoritySeq: number;
};

export type SheetRefreshOutcome =
  | { status: "ok"; sheet: Sheet }
  | { status: "revoked" }
  | { status: "superseded" }
  | { status: "error"; message: string };

/**
 * Merges an ordered authoritative sheet read (`incoming`) into the host page's synchronous
 * authority state:
 * - Always advances `authoritySeq` and applies `incoming`'s latest visibility, permissions, and
 *   table actions immediately.
 * - Evaluates content `version` independently: if `incoming.version < state.sheet.version`, keeps
 *   the higher-version content for visible fields while immediately applying `incoming`'s fresher
 *   permissions/visibility/tables instead of discarding the read.
 */
export function mergeAuthoritativeSheetRead(
  state: SheetAuthorityState,
  incoming: Sheet,
): { state: SheetAuthorityState; sheet: Sheet } {
  const nextSeq = state.authoritySeq + 1;
  if (!state.sheet || state.sheet.id !== incoming.id || incoming.version >= state.sheet.version) {
    return {
      state: { sheet: incoming, authoritySeq: nextSeq },
      sheet: incoming,
    };
  }
  const merged = constrainSheetByPermissions(state.sheet, incoming);
  return {
    state: { sheet: merged, authoritySeq: nextSeq },
    sheet: merged,
  };
}

/**
 * Reconciles a save/adopt response (`saved`) synchronously against the host page's latest accepted
 * `SheetAuthorityState`, eliminating the race window where an authoritative refresh already landed
 * on the page before the editor's React effect processed it.
 */
export function mergeSheetSaveResponse(
  state: SheetAuthorityState,
  saved: Sheet,
  saveStartAuthoritySeq: number,
): { state: SheetAuthorityState; sheet: Sheet; needsRefetch: boolean } {
  if (!state.sheet || state.sheet.id !== saved.id) {
    return {
      state: { sheet: saved, authoritySeq: state.authoritySeq },
      sheet: saved,
      needsRefetch: false,
    };
  }
  const authorityChanged = state.authoritySeq !== saveStartAuthoritySeq;
  const resolved = resolveLateSaveResponse(saved, state.sheet, authorityChanged);
  return {
    state: { sheet: resolved.sheet, authoritySeq: state.authoritySeq },
    sheet: resolved.sheet,
    needsRefetch: resolved.needsRefetch,
  };
}

export type UserEditedFields = {
  nameEdited: boolean;
  editedFields: ReadonlySet<string>;
};

/**
 * Merges a committed post-save / post-action `nextBase` sheet with the current local draft,
 * preserving ONLY fields explicitly modified by user input after the operation began (never
 * mistaking programmatic UI syncs like whitespace trimming or row-id assignment for new edits).
 */
export function reconcileSavedSheetWithDraft(
  nextBase: Sheet,
  kind: SheetKind | null,
  currentDraftName: string,
  currentDraftValues: Record<string, unknown>,
  templateLanguage: string,
  userEdits: UserEditedFields,
): {
  base: Sheet;
  draftName: string;
  draftValues: Record<string, unknown>;
  hasRemainingDraft: boolean;
} {
  const nextEditable = new Set(nextBase.editable);
  const draftName =
    userEdits.nameEdited && nextBase.access.owner ? currentDraftName : nextBase.name;

  const draftValues: Record<string, unknown> = {};
  for (const key of Object.keys(nextBase.values)) {
    const keepUserEdit =
      userEdits.editedFields.has(key) &&
      nextEditable.has(key) &&
      Object.hasOwn(currentDraftValues, key);
    draftValues[key] = keepUserEdit
      ? currentDraftValues[key]
      : structuredClone(nextBase.values[key]);
  }

  const hasRemainingDraft = kind
    ? buildSheetPatch(nextBase, kind, draftName, draftValues, templateLanguage).dirty
    : false;

  return {
    base: nextBase,
    draftName,
    draftValues,
    hasRemainingDraft,
  };
}

/**
 * Reconciles a save or conflict-refetch response (`saved`) against the currently committed sheet
 * snapshot (`current`) when an external permission/sheet refresh may have arrived while the
 * request was in flight.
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
    // When a fresher snapshot at the exact same version already arrived, prefer `current`
    // directly so neither hidden fields are resurrected nor newly available table actions dropped.
    return {
      sheet: refreshArrivedDuringSave ? current : saved,
      needsRefetch: false,
    };
  }
  if (refreshArrivedDuringSave) {
    return { sheet: constrainSheetByPermissions(saved, current), needsRefetch: true };
  }
  return { sheet: saved, needsRefetch: false };
}

export type SheetActionNotice = { kind: "ok" | "warn" | "error"; text: string };

const inFlightSheetActions = new Map<string, { actionId: string; sessionGen: number }>();
const sheetActionNotices = new Map<string, { notice: SheetActionNotice; sessionGen: number }>();
const sheetActionLockListeners = new Map<string, Set<() => void>>();

function notifySheetActionLock(sheetId: string) {
  const listeners = sheetActionLockListeners.get(sheetId);
  if (!listeners) return;
  for (const fn of Array.from(listeners)) fn();
}

/** Returns the action id currently in flight for `sheetId` in `sessionGen`, or `null`. */
export function getInFlightSheetAction(sheetId: string, sessionGen: number): string | null {
  const entry = inFlightSheetActions.get(sheetId);
  if (!entry || entry.sessionGen !== sessionGen) return null;
  return entry.actionId;
}

/** Returns any persisted action outcome notice (e.g. uncertain 500 warning) for `sheetId`. */
export function getSheetActionNotice(
  sheetId: string,
  sessionGen: number,
): SheetActionNotice | null {
  const entry = sheetActionNotices.get(sheetId);
  if (!entry || entry.sessionGen !== sessionGen) return null;
  return entry.notice;
}

/** Sets or clears the persisted action outcome notice for `sheetId` and notifies subscribers. */
export function setSheetActionNotice(
  sheetId: string,
  notice: SheetActionNotice | null,
  sessionGen: number,
): void {
  if (notice === null) {
    const existing = sheetActionNotices.get(sheetId);
    if (!existing || existing.sessionGen !== sessionGen) return;
    sheetActionNotices.delete(sheetId);
  } else {
    sheetActionNotices.set(sheetId, { notice, sessionGen });
  }
  notifySheetActionLock(sheetId);
}

/**
 * Acquires the per-sheet, per-session action lock atomically so unmounting/remounting
 * `SheetRenderer` (e.g. switching table tabs or seated sheets) cannot issue duplicate
 * non-idempotent sheet actions while a previous request is still in flight.
 */
export function tryBeginSheetAction(
  sheetId: string,
  actionId: string,
  sessionGen: number,
): boolean {
  const existing = inFlightSheetActions.get(sheetId);
  if (existing && existing.sessionGen === sessionGen) return false;
  inFlightSheetActions.set(sheetId, { actionId, sessionGen });
  const existingNotice = sheetActionNotices.get(sheetId);
  if (existingNotice && existingNotice.sessionGen === sessionGen) {
    sheetActionNotices.delete(sheetId);
  }
  notifySheetActionLock(sheetId);
  return true;
}

/** Releases the per-sheet action lock only if still owned by `sessionGen`. */
export function endSheetAction(sheetId: string, sessionGen: number): void {
  const existing = inFlightSheetActions.get(sheetId);
  if (!existing || existing.sessionGen !== sessionGen) return;
  inFlightSheetActions.delete(sheetId);
  notifySheetActionLock(sheetId);
}

/** Subscribes to lock state transitions for `sheetId`. */
export function subscribeSheetActionLock(sheetId: string, listener: () => void): () => void {
  let set = sheetActionLockListeners.get(sheetId);
  if (!set) {
    set = new Set();
    sheetActionLockListeners.set(sheetId, set);
  }
  set.add(listener);
  return () => {
    const cur = sheetActionLockListeners.get(sheetId);
    if (!cur) return;
    cur.delete(listener);
    if (cur.size === 0) sheetActionLockListeners.delete(sheetId);
  };
}

/** Formats a persistent warning when an action succeeded on the server but post-action refresh failed/skipped. */
export function formatActionPostRefreshWarning(
  tableTitle: string,
  actionLabel: string,
  refreshOutcome: Exclude<SheetRefreshOutcome, { status: "ok" }>,
): SheetActionNotice | null {
  if (refreshOutcome.status === "error") {
    return {
      kind: "warn",
      text: `「${tableTitle}」动作「${actionLabel}」已在服务端执行完成，但重新读取角色卡失败（${refreshOutcome.message}）。当前界面可能仍为旧值，请先手动刷新核对，切勿重复执行。`,
    };
  }
  if (refreshOutcome.status === "revoked") {
    return {
      kind: "warn",
      text: `「${tableTitle}」动作「${actionLabel}」已在服务端执行完成；因已离开原桌或访问状态变更，未能自动同步最新卡面，请先刷新核对后再操作。`,
    };
  }
  return null;
}

/** Formats an uncertain-outcome action notice that names the origin table and reflects actual refresh status. */
export function formatUncertainActionNotice(
  tableTitle: string,
  actionLabel: string,
  errMessage: string,
  refreshOutcome: SheetRefreshOutcome,
): SheetActionNotice {
  const prefix = `${errMessage} 「${tableTitle}」动作「${actionLabel}」结果待核对：`;
  switch (refreshOutcome.status) {
    case "ok":
      return {
        kind: "warn",
        text: `${prefix}已重新拉取卡面，请核对最新卡面与该桌记录后再决定是否操作（系统不会自动重试）。`,
      };
    case "error":
      return {
        kind: "warn",
        text: `${prefix}重新读取卡面失败（${refreshOutcome.message}），当前显示可能仍为旧值；请先手动刷新并核对「${tableTitle}」记录后再决定是否操作（系统不会自动重试）。`,
      };
    case "revoked":
      return {
        kind: "warn",
        text: `${prefix}因已离开原桌或访问状态变更，未自动补读原桌卡面；请手动刷新并核对「${tableTitle}」记录后再决定是否操作（系统不会自动重试）。`,
      };
    case "superseded":
      return {
        kind: "warn",
        text: `${prefix}已有更新的刷新请求正在同步卡面，请核对最新卡面与「${tableTitle}」记录后再决定是否操作（系统不会自动重试）。`,
      };
  }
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

/** Kinds whose sheets hosts may seat at their tables as NPCs (`hostSeat`, contract 1.15.0). */
export function hostSeatKinds(template: SheetTemplate | null | undefined): SheetKind[] {
  return template?.kinds.filter((k) => k.hostSeat === true) ?? [];
}

/**
 * The caller's own sheets they could seat at `table` as NPCs now: of a kind hosts may seat, not
 * seated there already. Newest first, as `GET /sheets` lists them.
 */
export function npcSeatCandidates(
  own: readonly Sheet[],
  template: SheetTemplate | null | undefined,
  table: Pick<GenericTable, "npcs">,
): Sheet[] {
  const kinds = new Set(hostSeatKinds(template).map((k) => k.id));
  const seated = new Set((table.npcs ?? []).map((n) => n.sheetId));
  return own.filter((s) => s.access.owner && kinds.has(s.kind) && !seated.has(s.id));
}

/** How a sheet sits at a table: an NPC a host seated, or a player's (also once it ended). */
export function seatAtTable(table: Pick<GenericTable, "npcs">, sheetId: string): "npc" | "player" {
  return (table.npcs ?? []).some((n) => n.sheetId === sheetId) ? "npc" : "player";
}

/** Whether a sheet is the read-only copy a table kept when it ended. */
export function isSheetSnapshot(sheet: Pick<Sheet, "snapshot">): boolean {
  return !!sheet.snapshot;
}

/** The note shown above a kept copy; `formatTime` renders the moment it was kept. */
export function formatSnapshotNotice(
  sheet: Pick<Sheet, "snapshot">,
  formatTime: (iso: string) => string = (iso) => new Date(iso).toLocaleString(),
): string | null {
  if (!sheet.snapshot) return null;
  return `这是本桌结束时留下的角色卡（${formatTime(sheet.snapshot.takenAt)}），只读；之后对这张卡的修改不会出现在这里。`;
}

/** What the sheets tab of an ended table says when it lists no sheet. */
export function endedTableSheetsNotice(table: Pick<GenericTable, "access">): string {
  return table.access.host
    ? "本桌已结束。结束时桌上没有角色卡，或这张桌在服务器开始保留结束时的角色卡之前就已结束。"
    : "本桌已结束，桌上角色卡只留给结束时的主持人查看。";
}
