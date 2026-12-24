// Sheet declarations: the character sheets a rules module declares in its manifest (`sheets`).
// The module keeps its sheets (SDK 0.3.0): it stores them in its own collections, checks them and
// decides who reads and changes which field, by default with the SDK's implementation
// (sheet-store.ts) and the rules below. The platform serves one generic API for every module, so
// every client draws any module's sheet with one renderer, and hands each request to the module
// with how the reader relates to the tables the sheet is at. Nothing interprets a sheet but the
// module: values the rules derive (a modifier, a total) come from its `compute` hook, and what an
// action means (which dice, what the result is) from its `run` hook.
import { z, type ZodType } from "zod";
import type { AuthUser } from "../platform/accounts.js";
import type { DiceRollDoc, DiceVisibility } from "../platform/dice/service.js";
import type { GenericTable } from "../platform/generic-tables.js";

/**
 * The declaration format this platform reads and serves (`SheetTemplate.format`). A change that a
 * renderer written for one format could not draw correctly gets a new format number; clients
 * refuse a format they do not know.
 */
export const sheetFormat = 1;

export const sheetFieldTypes = [
  "text",
  "number",
  "integer",
  "choice",
  "boolean",
  "resource",
  "list",
] as const;
export type SheetFieldType = (typeof sheetFieldTypes)[number];
/**
 * Who reads a field: `table` its owner and everyone who may read a table the sheet is at (hosts,
 * players, platform GMs observing); `owner` its owner and those who may read such a table's
 * secrets (hosts, platform GMs who never played there); `hosts` only those readers of secrets.
 */
export const sheetSeeLevels = ["table", "owner", "hosts"] as const;
export type SheetSee = (typeof sheetSeeLevels)[number];
/**
 * Who changes a stored field through the API: its `owner`; a `host` of a table the sheet is at;
 * `both`; or `none` (only the module, through `ctx.sheets.update`). Computed values are `none`.
 */
export const sheetEditors = ["owner", "host", "both", "none"] as const;
export type SheetEdit = (typeof sheetEditors)[number];
/**
 * Whether a player brings a sheet of this kind to a generic table when joining: `required`,
 * `optional`, or `none`. At most one player kind per module, or one per declared rule set.
 */
export const sheetSeats = ["required", "optional", "none"] as const;
export type SheetSeat = (typeof sheetSeats)[number];
/**
 * Who runs an action: the sheet's `owner` (seated at the table as a player, or for a sheet a host
 * seated there, hosting it), a `host` of the table, `both`.
 */
export const sheetRunners = ["owner", "host", "both"] as const;
export type SheetRunner = (typeof sheetRunners)[number];

/**
 * A label: one text in the declaration's `language`, or texts by language tag (`{"zh-CN": "力量",
 * "en": "Might"}`), which must include that language. Served as the second form.
 */
export type SheetLabel = string | Readonly<Record<string, string>>;

type FieldBase = { id: string; label: SheetLabel; hint?: SheetLabel };
/** Text; one line unless `multiline`; at most `maxLength` characters (default 200). */
export type SheetTextField = FieldBase & {
  type: "text";
  maxLength?: number;
  multiline?: boolean;
  default?: string;
};
/** A finite number (`number`) or a whole one (`integer`), between `min` and `max` when given. */
export type SheetNumberField = FieldBase & {
  type: "number" | "integer";
  min?: number;
  max?: number;
  default?: number;
};
/** One of `options`, by value. */
export type SheetChoiceField = FieldBase & {
  type: "choice";
  options: readonly { value: string; label: SheetLabel }[];
  default?: string;
};
export type SheetBooleanField = FieldBase & { type: "boolean"; default?: boolean };
/**
 * A pool with a current amount and a maximum, both whole numbers: `min` ≤ current ≤ the value's
 * own max ≤ `max` (the field's ceiling, when given). `min` defaults to 0.
 */
export type SheetResourceField = FieldBase & {
  type: "resource";
  min?: number;
  max?: number;
  default?: { current: number; max: number };
};
/** A field that can be a list item's column or an action's parameter. */
export type SheetScalarField =
  SheetTextField | SheetNumberField | SheetChoiceField | SheetBooleanField;
/**
 * Repeated rows, each with the columns `item` declares (no lists inside, no `see` or `edit`: the
 * list's apply). Every row has an `id` the platform keeps (a UUID; given for a new row, or made).
 */
export type SheetListField = FieldBase & {
  type: "list";
  item: readonly (SheetScalarField | SheetResourceField)[];
  maxItems?: number;
};
type Access = { see?: SheetSee; edit?: SheetEdit };
/** A value the sheet stores. `see` defaults to `table`, `edit` to `owner`. */
export type SheetValueField = (SheetScalarField | SheetResourceField | SheetListField) & Access;
/** A value the module computes from the stored ones (`compute`); never edited. */
export type SheetComputedField = FieldBase & {
  type: "text" | "number" | "integer" | "boolean";
  computed: true;
  see?: SheetSee;
  maxLength?: number;
};
export type SheetField = SheetValueField | SheetComputedField;
export type SheetGroup = {
  id: string;
  label: SheetLabel;
  hint?: SheetLabel;
  fields: readonly SheetField[];
};
/**
 * A button on the sheet. Running it calls the module's `run` hook at one of the tables the sheet
 * is at, which rolls and posts to that table's chat. `run` defaults to `owner`; `activeOnly`
 * (default true) refuses it before the table starts. With `list` it runs on one row of that list
 * field; `group` places it beside a group. `params` are asked for before it runs.
 */
export type SheetAction = {
  id: string;
  label: SheetLabel;
  hint?: SheetLabel;
  run?: SheetRunner;
  activeOnly?: boolean;
  group?: string;
  list?: string;
  params?: readonly SheetScalarField[];
};
export type SheetKind = {
  id: string;
  label: SheetLabel;
  hint?: SheetLabel;
  seat: SheetSeat;
  /**
   * Immutable rules edition of this kind. When used, every seatable kind must name one;
   * each edition needs exactly one required player kind. Never reassign an existing kind.
   */
  ruleSet?: string;
  /** Optional editable shortlist and suggested values for the standard creation form. */
  creation?: {
    fields: readonly string[];
    presets: readonly {
      label: SheetLabel;
      values: Readonly<Record<string, string | number | boolean>>;
    }[];
  };
  /**
   * Hosts may seat their own sheets of this kind at the tables they host (NPCs and the like:
   * `POST /tables/{id}/sheets`), besides any seat players have (`seat`). Needs the generic table
   * flow. Defaults to false.
   */
  hostSeat?: boolean;
  /** How many sheets of this kind one account may have (1–100, default 20). */
  limit?: number;
  groups: readonly SheetGroup[];
  actions?: readonly SheetAction[];
};

/** A sheet as a module sees it: every stored value and every computed one. */
export type ModuleSheet = {
  id: string;
  module: string;
  kind: string;
  name: string;
  ownerId: string;
  /** Every stored field of the kind (its default where none is stored). */
  values: Record<string, unknown>;
  /** Every computed value, as `compute` last returned it. */
  computed: Record<string, unknown>;
  version: number;
  createdAt: Date;
  updatedAt: Date;
};

/** What `compute` is given: the sheet's kind and its stored values (defaults filled in). */
export type SheetComputeInput = { kind: string; values: Readonly<Record<string, unknown>> };

/** One run of an action, as the module's `run` hook is given it. */
export type SheetActionCall = {
  action: string;
  sheet: ModuleSheet;
  table: GenericTable;
  user: AuthUser;
  /**
   * How the runner relates to the sheet: its owner (seated at the table as a player, or hosting
   * the table a sheet of theirs is seated at by a host), or a host there.
   */
  role: "owner" | "host";
  /** How the sheet is seated at the table: brought by a player, or seated by a host (an NPC). */
  seat: "player" | "npc";
  /** For an action on a list's rows, the row (with its `id`); null otherwise. */
  item: Record<string, unknown> | null;
  /** The declared parameters, checked by type, defaults filled in. */
  params: Record<string, unknown>;
  /**
   * Rolls at the table for the runner and records the roll (it appears in the table's chat and
   * roll log at once, for its readers). `visibility` defaults to `table`. Throws a 400
   * `DICE_EXPRESSION` for an expression the dice service does not read.
   */
  roll(
    expression: string,
    options?: { purpose?: string; visibility?: DiceVisibility },
  ): Promise<DiceRollDoc>;
  /** Posts a system message (1–2000 characters) to the table's chat, read by everyone there. */
  say(text: string): Promise<void>;
};

/**
 * A module's sheets: the kinds it declares, and the hooks that compute derived values and run
 * actions. The module keeps them: by default the SDK's implementation stores them in the module's
 * collection `{id}Sheets`, checks values by type and decides who reads and changes which field as
 * the declaration says (a module may serve them otherwise, `ctx.sheets.use`). The platform serves
 * `/sheets` for every module. A module with generic tables (`tables.generic`) may seat sheets at
 * its tables and declare actions.
 */
export type SheetDeclaration<Instance = unknown> = {
  format: typeof sheetFormat;
  /** The language plain-text labels are in (a BCP 47 tag). Defaults to `zh-CN`. */
  language?: string;
  kinds: readonly SheetKind[];
  /**
   * The computed values of a sheet from its stored ones: an object with exactly the kind's
   * computed fields, each of its declared type. Called on every change, before it is written, and
   * at startup for sheets computed by another module version. Required when a kind declares a
   * computed value. A failure refuses the change (500 `SHEET_COMPUTE_FAILED`).
   */
  compute?(
    instance: Instance,
    sheet: SheetComputeInput,
  ): Record<string, unknown> | Promise<Record<string, unknown>>;
  /**
   * Runs an action: decides what to roll (`call.roll`) and what it means (`call.say`), and may
   * change sheets (`ctx.sheets.update`). Throw an ApiError to refuse. The table's end, the
   * player's leave and a hand-over wait for an action that has started, however long it takes
   * (until a stop), so keep it short. These three writes are fenced: if the action's server is
   * taken for stopped and its work taken over meanwhile, they are refused (`409 TABLE_BUSY`) and
   * nothing lands after the table moved on. Writes a module makes otherwise (its own collections,
   * `ctx.chat.system`, its own dice handle) are not; inside an action use the three above.
   * Required when a kind declares actions.
   */
  run?(instance: Instance, call: SheetActionCall): Promise<void>;
};

// ——— The served form ———

export type SheetLabels = Record<string, string>;
/** A field, a list's column or an action's parameter, with every property present. */
export type SheetFieldTemplate = {
  id: string;
  type: SheetFieldType;
  label: SheetLabels;
  hint: SheetLabels | null;
  computed: boolean;
  see: SheetSee;
  edit: SheetEdit;
  min: number | null;
  max: number | null;
  maxLength: number | null;
  multiline: boolean;
  options: { value: string; label: SheetLabels }[] | null;
  maxItems: number | null;
  item: SheetFieldTemplate[] | null;
  default: unknown;
};
export type SheetActionTemplate = {
  id: string;
  label: SheetLabels;
  hint: SheetLabels | null;
  run: SheetRunner;
  activeOnly: boolean;
  group: string | null;
  list: string | null;
  params: SheetFieldTemplate[];
};
export type SheetKindTemplate = {
  id: string;
  label: SheetLabels;
  hint: SheetLabels | null;
  seat: SheetSeat;
  ruleSet?: string;
  creation?: {
    fields: string[];
    presets: { label: SheetLabels; values: Record<string, string | number | boolean> }[];
  };
  hostSeat: boolean;
  limit: number;
  groups: {
    id: string;
    label: SheetLabels;
    hint: SheetLabels | null;
    fields: SheetFieldTemplate[];
  }[];
  actions: SheetActionTemplate[];
};
/** A module's sheet declaration as `GET /modules` serves it. */
export type SheetTemplate = { format: number; language: string; kinds: SheetKindTemplate[] };

/** Limits of a declaration. */
export const sheetLimits = {
  kinds: 10,
  groups: 50,
  fields: 200,
  columns: 20,
  actions: 100,
  params: 10,
  options: 100,
  limit: 100,
  defaultLimit: 20,
  maxItems: 200,
  defaultMaxItems: 50,
  maxLength: 10000,
  defaultMaxLength: 200,
  label: 80,
  hint: 500,
};

class SheetDeclarationError extends Error {}
function bad(message: string): never {
  throw new SheetDeclarationError(message);
}
const isObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const kindId = /^[a-z][a-z0-9-]{0,31}$/;
export const ruleSetId = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;
const fieldId = /^[a-z][A-Za-z0-9_-]{0,39}$/;
const optionValue = /^[A-Za-z0-9_.-]{1,40}$/;
const languageTag = /^[a-z]{2,3}(?:-[A-Za-z0-9]{1,8})*$/;
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
/**
 * A declared list's items, each place filled: a hole (`[, x]`) becomes undefined and is refused
 * as no object, instead of being skipped by `map` and served as null.
 */
const filled = (list: unknown) => Array.from(list as unknown[]);

function creationOf(
  value: unknown,
  fields: Map<string, SheetFieldTemplate>,
  language: string,
  where: string,
): NonNullable<SheetKindTemplate["creation"]> {
  if (
    !isObject(value) ||
    Object.keys(value).some((k) => k !== "fields" && k !== "presets") ||
    !Array.isArray(value.fields) ||
    !value.fields.length ||
    value.fields.length > 40 ||
    !Array.isArray(value.presets) ||
    value.presets.length > 32
  )
    bad(`${where} has an invalid creation form`);
  const selected = new Map<string, SheetFieldTemplate>();
  for (const id of filled(value.fields)) {
    const field = typeof id === "string" ? fields.get(id) : undefined;
    if (
      !field ||
      selected.has(field.id) ||
      field.computed ||
      field.see !== "table" ||
      !["owner", "both"].includes(field.edit) ||
      ["list", "resource"].includes(field.type)
    )
      bad(`${where} has a duplicate or ineligible creation field`);
    selected.set(field.id, field);
  }
  const presets = filled(value.presets).map((preset, i) => {
    const at = `${where} creation preset ${i + 1}`;
    if (
      !isObject(preset) ||
      Object.keys(preset).some((key) => key !== "label" && key !== "values") ||
      !isObject(preset.values) ||
      !Object.keys(preset.values).length
    )
      bad(`${at} is invalid`);
    const values: Record<string, string | number | boolean> = {};
    for (const [id, raw] of Object.entries(preset.values)) {
      const field = selected.get(id);
      if (
        !field ||
        (typeof raw !== "string" && typeof raw !== "number" && typeof raw !== "boolean") ||
        !valueSchema(field).safeParse(raw).success
      )
        bad(`${at} has an invalid value for ${id}`);
      values[id] = raw;
    }
    return { label: labelOf(preset.label, language, at, sheetLimits.label), values };
  });
  const form = { fields: [...selected.keys()], presets };
  if (Buffer.byteLength(JSON.stringify(form)) > 65536) bad(`${where} creation form exceeds 64 KiB`);
  return form;
}

function labelOf(value: unknown, language: string, where: string, max: number): SheetLabels {
  const text = (v: unknown) => typeof v === "string" && v.trim().length > 0 && v.length <= max;
  if (typeof value === "string") {
    if (!text(value)) bad(`${where} has a text that is empty or longer than ${max}`);
    return { [language]: value };
  }
  if (!isObject(value) || !Object.keys(value).length) return bad(`${where} has no text`);
  for (const [tag, v] of Object.entries(value)) {
    if (!languageTag.test(tag)) bad(`${where} names the invalid language ${tag}`);
    if (!text(v)) bad(`${where} has a ${tag} text that is empty or longer than ${max}`);
  }
  if (!Object.hasOwn(value, language)) bad(`${where} has no ${language} text`);
  return { ...(value as SheetLabels) };
}
const hintOf = (value: unknown, language: string, where: string) =>
  value === undefined ? null : labelOf(value, language, where + " hint", sheetLimits.hint);

function oneOf<T extends string>(value: unknown, values: readonly T[], fallback: T, where: string) {
  if (value === undefined) return fallback;
  if (typeof value !== "string" || !values.includes(value as T))
    return bad(`${where} must be one of ${values.join(", ")}`);
  return value as T;
}
function wholeIn(value: unknown, low: number, high: number, fallback: number, where: string) {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || (value as number) < low || (value as number) > high)
    return bad(`${where} must be a whole number from ${low} to ${high}`);
  return value as number;
}
const clamp = (v: number, low: number | null, high: number | null) =>
  Math.min(Math.max(v, low ?? -Infinity), high ?? Infinity);

/**
 * A field from its declaration. `place` says what it is: a sheet's field, a list's column, or an
 * action's parameter; columns and parameters have no access of their own.
 */
function fieldOf(
  f: unknown,
  language: string,
  where: string,
  place: "field" | "column" | "param",
  access: { see: SheetSee; edit: SheetEdit } = { see: "table", edit: "both" },
): SheetFieldTemplate {
  if (!isObject(f)) return bad(`${where} is no object`);
  if (typeof f.id !== "string" || !fieldId.test(f.id) || (place === "column" && f.id === "id"))
    bad(`${where} has an invalid id`);
  // Values are keyed by these ids in plain objects: a name every object inherits would read as
  // given where it is not.
  if (f.id in Object.prototype) bad(`${where} has the reserved id ${f.id}`);
  where = `${where} ${f.id as string}`;
  const types: readonly string[] =
    place === "field"
      ? sheetFieldTypes
      : place === "column"
        ? sheetFieldTypes.filter((t) => t !== "list")
        : ["text", "number", "integer", "choice", "boolean"];
  if (typeof f.type !== "string" || !types.includes(f.type))
    bad(`${where} must have a type of ${types.join(", ")}`);
  const type = f.type as SheetFieldType;
  const computed = f.computed === true;
  if (f.computed !== undefined && (typeof f.computed !== "boolean" || place !== "field"))
    bad(`${where} has an invalid computed`);
  if (computed && !["text", "number", "integer", "boolean"].includes(type))
    bad(`${where} is computed but its type is ${type}`);
  let see = access.see;
  let edit = access.edit;
  if (place === "field") {
    see = oneOf(f.see, sheetSeeLevels, "table", `${where} see`);
    if (computed) {
      if (f.edit !== undefined) bad(`${where} is computed and has an edit`);
      edit = "none";
    } else edit = oneOf(f.edit, sheetEditors, "owner", `${where} edit`);
    // Whoever may change a field can read it: hosts read every field, the owner not `hosts` ones.
    if (see === "hosts" && (edit === "owner" || edit === "both"))
      bad(`${where} is edited by its owner, who cannot see it`);
  } else if (f.see !== undefined || f.edit !== undefined)
    bad(`${where} has a see or edit of its own`);
  const allowed = new Set(["id", "type", "label", "hint", "default"]);
  if (place === "field") for (const k of ["computed", "see", "edit"]) allowed.add(k);
  const template: SheetFieldTemplate = {
    id: f.id as string,
    type,
    label: labelOf(f.label, language, where, sheetLimits.label),
    hint: hintOf(f.hint, language, where),
    computed,
    see,
    edit,
    min: null,
    max: null,
    maxLength: null,
    multiline: false,
    options: null,
    maxItems: null,
    item: null,
    default: null,
  };
  switch (type) {
    case "text":
      allowed.add("maxLength");
      allowed.add("multiline");
      template.maxLength = wholeIn(
        f.maxLength,
        1,
        sheetLimits.maxLength,
        sheetLimits.defaultMaxLength,
        `${where} maxLength`,
      );
      if (f.multiline !== undefined && typeof f.multiline !== "boolean")
        bad(`${where} multiline must be a boolean`);
      if (computed && f.multiline !== undefined) bad(`${where} is computed and has multiline`);
      template.multiline = f.multiline === true;
      template.default = "";
      break;
    case "number":
    case "integer":
    case "resource": {
      allowed.add("min");
      allowed.add("max");
      const whole = type !== "number";
      for (const bound of ["min", "max"] as const) {
        const v = f[bound];
        if (v === undefined) continue;
        if (!finite(v) || (whole && !Number.isSafeInteger(v)))
          bad(`${where} ${bound} must be a ${whole ? "whole" : "finite"} number`);
        template[bound] = v as number;
      }
      if (type === "resource") template.min ??= 0;
      if (template.min !== null && template.max !== null && template.min > template.max)
        bad(`${where} has a min above its max`);
      const start = clamp(0, template.min, template.max);
      template.default = type === "resource" ? { current: start, max: start } : start;
      break;
    }
    case "choice": {
      allowed.add("options");
      const options = f.options;
      if (!Array.isArray(options) || !options.length || options.length > sheetLimits.options)
        bad(`${where} must have 1 to ${sheetLimits.options} options`);
      const seen = new Set<string>();
      template.options = filled(options).map((o, i) => {
        if (!isObject(o) || typeof o.value !== "string" || !optionValue.test(o.value))
          return bad(`${where} option ${i + 1} has an invalid value`);
        if (seen.has(o.value)) bad(`${where} has the option ${o.value} twice`);
        seen.add(o.value);
        for (const k of Object.keys(o))
          if (k !== "value" && k !== "label") bad(`${where} option ${o.value} has a field ${k}`);
        return {
          value: o.value,
          label: labelOf(o.label, language, `${where} option ${o.value}`, sheetLimits.label),
        };
      });
      template.default = template.options[0].value;
      break;
    }
    case "boolean":
      template.default = false;
      break;
    case "list": {
      allowed.add("item");
      allowed.add("maxItems");
      if (f.default !== undefined) bad(`${where} is a list and has a default`);
      template.maxItems = wholeIn(
        f.maxItems,
        1,
        sheetLimits.maxItems,
        sheetLimits.defaultMaxItems,
        `${where} maxItems`,
      );
      const item = f.item;
      if (!Array.isArray(item) || !item.length || item.length > sheetLimits.columns)
        bad(`${where} must have 1 to ${sheetLimits.columns} columns`);
      const ids = new Set<string>();
      template.item = filled(item).map((c, i) => {
        const column = fieldOf(c, language, `${where} column ${i + 1}`, "column", { see, edit });
        if (ids.has(column.id)) bad(`${where} has the column ${column.id} twice`);
        ids.add(column.id);
        return column;
      });
      template.default = [];
      break;
    }
  }
  for (const key of Object.keys(f)) if (!allowed.has(key)) bad(`${where} has a field ${key}`);
  if (computed) {
    if (f.default !== undefined) bad(`${where} is computed and has a default`);
    template.default = null;
  } else if (f.default !== undefined) {
    if (!valueSchema(template).safeParse(f.default).success)
      bad(`${where} has a default that does not fit it`);
    template.default = structuredClone(f.default);
  }
  return template;
}

function actionOf(
  a: unknown,
  language: string,
  where: string,
  fields: Map<string, SheetFieldTemplate>,
  groups: Set<string>,
): SheetActionTemplate {
  if (!isObject(a)) return bad(`${where} is no object`);
  if (typeof a.id !== "string" || !fieldId.test(a.id)) bad(`${where} has an invalid id`);
  where = `${where} ${a.id as string}`;
  const allowed = new Set(["id", "label", "hint", "run", "activeOnly", "group", "list", "params"]);
  for (const key of Object.keys(a)) if (!allowed.has(key)) bad(`${where} has a field ${key}`);
  if (a.activeOnly !== undefined && typeof a.activeOnly !== "boolean")
    bad(`${where} activeOnly must be a boolean`);
  if (a.group !== undefined && (typeof a.group !== "string" || !groups.has(a.group)))
    bad(`${where} names no group of its kind`);
  if (a.list !== undefined && (typeof a.list !== "string" || fields.get(a.list)?.type !== "list"))
    bad(`${where} names no list field of its kind`);
  const params = a.params ?? [];
  if (!Array.isArray(params) || params.length > sheetLimits.params)
    bad(`${where} must have at most ${sheetLimits.params} params`);
  const ids = new Set<string>();
  return {
    id: a.id as string,
    label: labelOf(a.label, language, where, sheetLimits.label),
    hint: hintOf(a.hint, language, where),
    run: oneOf(a.run, sheetRunners, "owner", `${where} run`),
    activeOnly: a.activeOnly !== false,
    group: (a.group as string | undefined) ?? null,
    list: (a.list as string | undefined) ?? null,
    params: filled(params).map((p, i) => {
      const param = fieldOf(p, language, `${where} param ${i + 1}`, "param");
      if (ids.has(param.id)) bad(`${where} has the param ${param.id} twice`);
      ids.add(param.id);
      return param;
    }),
  };
}

/**
 * Checks a manifest's `sheets` and returns the form `GET /modules` serves; throws an Error that
 * says what is wrong. `generic`: the module uses the generic table flow (needed to seat sheets
 * and for actions).
 */
export function sheetTemplateOf(value: unknown, generic: boolean): SheetTemplate {
  try {
    if (!isObject(value)) return bad("is no object");
    for (const key of Object.keys(value))
      if (!["format", "language", "kinds", "compute", "run"].includes(key))
        bad(`has a field ${key}`);
    if (value.format !== sheetFormat)
      bad(`declares format ${String(value.format)}; this server reads format ${sheetFormat}`);
    const language = value.language === undefined ? "zh-CN" : value.language;
    if (typeof language !== "string" || !languageTag.test(language)) bad("has an invalid language");
    for (const hook of ["compute", "run"])
      if (value[hook] !== undefined && typeof value[hook] !== "function")
        bad(`has a ${hook} that is no function`);
    const kinds = value.kinds;
    if (!Array.isArray(kinds) || !kinds.length || kinds.length > sheetLimits.kinds)
      bad(`must declare 1 to ${sheetLimits.kinds} kinds`);
    const kindIds = new Set<string>();
    const templates = filled(kinds).map((k, i): SheetKindTemplate => {
      if (!isObject(k)) return bad(`kind ${i + 1} is no object`);
      if (typeof k.id !== "string" || !kindId.test(k.id)) bad(`kind ${i + 1} has an invalid id`);
      const where = `kind ${k.id as string}`;
      if (kindIds.has(k.id as string)) bad(`declares the ${where} twice`);
      kindIds.add(k.id as string);
      for (const key of Object.keys(k))
        if (
          ![
            "id",
            "label",
            "hint",
            "seat",
            "ruleSet",
            "creation",
            "hostSeat",
            "limit",
            "groups",
            "actions",
          ].includes(key)
        )
          bad(`${where} has a field ${key}`);
      if (k.seat === undefined) bad(`${where} has no seat`);
      const seat = oneOf(k.seat, sheetSeats, "none", `${where} seat`);
      if (k.hostSeat !== undefined && typeof k.hostSeat !== "boolean")
        bad(`${where} hostSeat must be a boolean`);
      const hostSeat = k.hostSeat === true;
      const ruleSet = k.ruleSet;
      if (ruleSet !== undefined) {
        if (typeof ruleSet !== "string" || !ruleSetId.test(ruleSet))
          bad(`${where} has an invalid ruleSet`);
        if (seat === "none" && !hostSeat) bad(`${where} declares a ruleSet but has no seat`);
        if (seat === "optional") bad(`${where} declares a ruleSet but its seat is optional`);
      }
      const groups = k.groups;
      if (!Array.isArray(groups) || !groups.length || groups.length > sheetLimits.groups)
        bad(`${where} must have 1 to ${sheetLimits.groups} groups`);
      const groupIds = new Set<string>();
      const fields = new Map<string, SheetFieldTemplate>();
      const groupTemplates = filled(groups).map((g, j) => {
        if (!isObject(g)) return bad(`${where} group ${j + 1} is no object`);
        if (typeof g.id !== "string" || !fieldId.test(g.id))
          bad(`${where} group ${j + 1} has an invalid id`);
        const at = `${where} group ${g.id as string}`;
        if (groupIds.has(g.id as string)) bad(`${where} has the group ${g.id as string} twice`);
        groupIds.add(g.id as string);
        for (const key of Object.keys(g))
          if (!["id", "label", "hint", "fields"].includes(key)) bad(`${at} has a field ${key}`);
        if (!Array.isArray(g.fields) || !g.fields.length) bad(`${at} has no fields`);
        return {
          id: g.id as string,
          label: labelOf(g.label, language, at, sheetLimits.label),
          hint: hintOf(g.hint, language, at),
          fields: filled(g.fields).map((f, n) => {
            const field = fieldOf(f, language, `${at} field ${n + 1}`, "field");
            if (fields.has(field.id)) bad(`${where} has the field ${field.id} twice`);
            fields.set(field.id, field);
            if (fields.size > sheetLimits.fields)
              bad(`${where} has more than ${sheetLimits.fields} fields`);
            return field;
          }),
        };
      });
      const actions = k.actions ?? [];
      if (!Array.isArray(actions) || actions.length > sheetLimits.actions)
        bad(`${where} must have at most ${sheetLimits.actions} actions`);
      const actionIds = new Set<string>();
      const actionTemplates = filled(actions).map((a, j) => {
        const action = actionOf(a, language, `${where} action ${j + 1}`, fields, groupIds);
        if (actionIds.has(action.id)) bad(`${where} has the action ${action.id} twice`);
        actionIds.add(action.id);
        return action;
      });
      if ((seat !== "none" || hostSeat) && !generic)
        bad(`${where} has a seat, but the module does not use the generic table flow`);
      if (actionTemplates.length && seat === "none" && !hostSeat)
        bad(`${where} declares actions but is never at a table (seat none)`);
      if ([...fields.values()].some((f) => f.computed) && typeof value.compute !== "function")
        bad(`${where} declares computed values, but there is no compute hook`);
      if (actionTemplates.length && typeof value.run !== "function")
        bad(`${where} declares actions, but there is no run hook`);
      return {
        id: k.id as string,
        label: labelOf(k.label, language, where, sheetLimits.label),
        hint: hintOf(k.hint, language, where),
        seat,
        ...(ruleSet !== undefined && { ruleSet }),
        ...(k.creation !== undefined && {
          creation: creationOf(k.creation, fields, language, where),
        }),
        hostSeat,
        limit: wholeIn(k.limit, 1, sheetLimits.limit, sheetLimits.defaultLimit, `${where} limit`),
        groups: groupTemplates,
        actions: actionTemplates,
      };
    });
    const players = templates.filter((k) => k.seat !== "none");
    if (templates.some((k) => k.ruleSet !== undefined)) {
      const editions = new Set(players.map((k) => k.ruleSet));
      if (editions.size !== players.length) bad("declares multiple player kinds for one ruleSet");
      for (const k of templates) {
        if (k.seat === "none" && !k.hostSeat) continue;
        if (!k.ruleSet) bad(`kind ${k.id} has no ruleSet`);
        if (!editions.has(k.ruleSet)) bad(`kind ${k.id} has no player kind for its ruleSet`);
      }
    } else if (players.length > 1)
      bad("seats more than one kind; at most one kind is brought to a table");
    return { format: sheetFormat, language, kinds: templates };
  } catch (error) {
    if (error instanceof SheetDeclarationError)
      throw new Error(`has an invalid sheet declaration: ${error.message}`, { cause: error });
    throw error;
  }
}

/** Every field of a kind, groups flattened, in order. */
export const fieldsOf = (kind: SheetKindTemplate) => kind.groups.flatMap((g) => g.fields);

/** The schema a value of `field` must fit (a list row's `id` included). */
export function valueSchema(field: SheetFieldTemplate): ZodType {
  switch (field.type) {
    case "text": {
      const text = z.string().max(field.maxLength ?? sheetLimits.defaultMaxLength);
      return field.multiline ? text : text.regex(/^[^\r\n]*$/, "只能填写一行。");
    }
    case "number":
    case "integer": {
      let n = field.type === "integer" ? z.number().int() : z.number();
      if (field.min !== null) n = n.min(field.min);
      if (field.max !== null) n = n.max(field.max);
      return n;
    }
    case "choice":
      return z.enum(field.options!.map((o) => o.value) as [string, ...string[]]);
    case "boolean":
      return z.boolean();
    case "resource":
      return z
        .object({ current: z.number().int(), max: z.number().int() })
        .strict()
        .superRefine((v, ctx) => {
          const min = field.min ?? 0;
          if (v.current < min)
            ctx.addIssue({ code: "custom", path: ["current"], message: `不能小于 ${min}。` });
          if (v.current > v.max)
            ctx.addIssue({ code: "custom", path: ["current"], message: "不能超过上限。" });
          if (v.max < min)
            ctx.addIssue({ code: "custom", path: ["max"], message: `不能小于 ${min}。` });
          if (field.max !== null && v.max > field.max)
            ctx.addIssue({ code: "custom", path: ["max"], message: `不能超过 ${field.max}。` });
        });
    case "list":
      return z
        .array(
          z
            .object({
              id: z.uuid().optional(),
              ...Object.fromEntries(field.item!.map((c) => [c.id, valueSchema(c)])),
            })
            .strict(),
        )
        .max(field.maxItems ?? sheetLimits.defaultMaxItems)
        .superRefine((rows, ctx) => {
          const seen = new Set<string>();
          rows.forEach((row, i) => {
            const id = (row as { id?: string }).id;
            if (!id) return;
            if (seen.has(id))
              ctx.addIssue({ code: "custom", path: [i, "id"], message: "行的 id 重复。" });
            seen.add(id);
          });
        });
  }
}
