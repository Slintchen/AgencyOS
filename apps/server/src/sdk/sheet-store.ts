// The SDK's implementation of a module's sheets (`SheetProvider`), which every module declaring
// sheets gets unless it serves them otherwise (`ctx.sheets.use`). It keeps the sheets in the
// module's own collection `{id}Sheets`, checks stored values against the declared types, and
// decides for each reader, with the declaration's rules:
// - the owner reads `table` and `owner` fields and edits `owner` and `both` ones;
// - at a generic table the sheet is seated at (not ended), everyone who may read that table
//   (hosts, players, observing platform GMs) reads `table` fields; those who may read its
//   secrets (hosts, platform GMs who never played there) read every field; hosts edit `host` and
//   `both` fields;
// - when a table ends, the sheets seated there are kept as they are then (`{id}SheetSnapshots`),
//   and the table's hosts at the end read what was kept, each field as `see` allows them.
// A host's edit and every action are admitted at the table first (`SheetPlatform.withWork`), so
// the end, a leave and a hand-over wait for them. The owner's own edits need no table.
import { createHash, randomUUID } from "node:crypto";
import { MongoServerError, type AnyBulkWriteOperation } from "mongodb";
import { z, ZodError, type ZodType } from "zod";
import { ApiError } from "../platform/errors.js";
import type { GenericTable } from "../platform/generic-tables.js";
import type {
  SheetActionOutcome,
  SheetPlatform,
  SheetProvider,
  SheetReader,
  SheetSeatKind,
  SheetSeating,
  SheetView,
} from "./sheet-provider.js";
import {
  fieldsOf,
  valueSchema,
  type ModuleSheet,
  type SheetActionCall,
  type SheetActionTemplate,
  type SheetDeclaration,
  type SheetFieldTemplate,
  type SheetKindTemplate,
  type SheetLabels,
  type SheetTemplate,
} from "./sheets.js";
import type { ModuleStorage } from "./index.js";

/** A sheet as the default implementation stores it (and as the platform stored it before 0.3.0). */
export type StoredSheet = {
  _id: string;
  module: string;
  kind: string;
  /** Immutable at creation. Never infer a missing marker from a new declaration. */
  ruleSet?: string;
  ownerId: string;
  name: string;
  /** Stored values by field id (fields the declaration no longer has are kept, never shown). */
  values: Record<string, unknown>;
  /** The module's computed values, by field id. */
  computed: Record<string, unknown>;
  /** The module version that computed them. */
  computedFor: string;
  /** Which of the owner's places for the kind it takes (0 to the kind's limit − 1). */
  slot: number;
  /** Bumped by every change. */
  version: number;
  /** Internal CAS for admissions at tables that disallow multiclassing. */
  seatEpoch?: number;
  /** Tokens of admitted work (`SheetFence`). Internal; never in a view. */
  works?: string[];
  revokedWorks?: string[];
  createdAt: Date;
  updatedAt: Date;
  /** The creator's operation id, for replays of the create request. */
  operationId?: string;
  requestHash?: string;
};

/** A sheet as it was when a table it was seated at ended. */
export type StoredSheetSnapshot = {
  /** `{tableId}:{sheetId}`. */
  _id: string;
  tableId: string;
  sheetId: string;
  kind: string;
  ruleSet?: string;
  ownerId: string;
  name: string;
  values: Record<string, unknown>;
  computed: Record<string, unknown>;
  version: number;
  seat: SheetSeatKind;
  sheetCreatedAt: Date;
  sheetUpdatedAt: Date;
  takenAt: Date;
};

/** What `adopt` did with sheets handed over from the platform's former collection. */
export type AdoptResult = {
  /** Copied now. */
  copied: number;
  /** Already here (copied by an earlier run), left as they are. */
  present: number;
  /** Copied with another place for their kind, or without their operation id, after a clash. */
  moved: number;
};

/** The default implementation for one module: what the platform serves, and the module's API. */
export type SheetStore = {
  provider: SheetProvider;
  /** Invalidate pending multiclass writes, provided the checked sheet is still current. */
  reserveSeat(id: string, version: number): Promise<boolean>;
  /** One of the module's sheets with every value (`ctx.sheets.get`). */
  get(id: string): Promise<ModuleSheet | null>;
  /** Changes stored values as the module (`ctx.sheets.update`). */
  update(
    id: string,
    values: Record<string, unknown>,
    options?: { version?: number },
  ): Promise<ModuleSheet>;
  /** Creates the collections' indexes; run before the module serves. */
  prepare(): Promise<void>;
  /**
   * Takes sheets the platform kept before 0.3.0 (collection `sheets`), as they were stored: each
   * is copied with its id, version and everything else unless a sheet with its id is here
   * already. Idempotent, so an interrupted run is finished by the next.
   */
  adopt(docs: readonly StoredSheet[]): Promise<AdoptResult>;
  /** How many of these ids are here already (a dry run of `adopt`; reads only). */
  present(ids: readonly string[]): Promise<number>;
};

export type SheetStoreOptions = {
  module: { id: string; version: string; sheets?: SheetDeclaration<any> };
  /** The declaration as served (`GET /modules`). */
  template: SheetTemplate;
  /** The module's collections. */
  storage: Pick<ModuleStorage, "collection">;
  platform: SheetPlatform;
  /** Only set for modules declaring multiclass-v1. Includes pending admissions. */
  assertMulticlassAllowed?(id: string): Promise<void>;
  /** The module's running instance, for its hooks. */
  instance(): unknown;
};

const rowId = z.uuid();
/**
 * JSON with every object's keys in order (arrays keep theirs), for request hashes: the same
 * request with its keys in another order is the same request.
 */
const canonical = (value: unknown) =>
  JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  );
/** How often a write that lost a race is tried again with the sheet as it is now. */
const attempts = 5;

const notFound = () => new ApiError(404, "SHEET_NOT_FOUND", "没有找到这张卡。");
const forbidden = () => new ApiError(403, "SHEET_FIELD_FORBIDDEN", "你不能修改这张卡上的这一项。");
const busy = () => new ApiError(409, "SHEET_BUSY", "这张卡正在变化，请稍后重试。");
const tableBusy = () => new ApiError(409, "TABLE_BUSY", "这张桌正在变化，请稍后重试。");
const computeFailed = () =>
  new ApiError(500, "SHEET_COMPUTE_FAILED", "规则模块未能计算这张卡的数值。");
const itemRefused = () => new ApiError(400, "SHEET_ACTION_ITEM", "请选择这张卡上该列表中的一行。");

/** How a reader relates to a sheet: as its owner, and through the tables it is at. */
type Relation = {
  owner: boolean;
  /** Hosts a table the sheet is at. */
  host: boolean;
  /** May read the secrets of a table the sheet is at. */
  secrets: boolean;
  /** May read a table the sheet is at. */
  viewer: boolean;
  tables: SheetSeating[];
};
const readable = (r: Relation) => r.owner || r.viewer;
const sees = (f: SheetFieldTemplate, r: Relation) =>
  f.see === "table" ? r.owner || r.viewer : f.see === "owner" ? r.owner || r.secrets : r.secrets;
/** Whether the reader may change a stored field, and as whom. */
const editsAs = (f: SheetFieldTemplate, r: Relation): "owner" | "host" | null => {
  if (f.computed) return null;
  if (r.owner && (f.edit === "owner" || f.edit === "both")) return "owner";
  if (r.host && (f.edit === "host" || f.edit === "both")) return "host";
  return null;
};
/**
 * As whom the reader may run an action at a table, or null: as the owner seated there (a player
 * with their sheet, or a host with their NPC), or as a host there.
 */
const runsAs = (a: SheetActionTemplate, owner: boolean, at: SheetSeating) =>
  a.run !== "host" && owner && (at.seat === "player" ? at.access.member : at.access.host)
    ? ("owner" as const)
    : a.run !== "owner" && at.access.host
      ? ("host" as const)
      : null;
const open = (a: SheetActionTemplate, table: GenericTable) =>
  a.activeOnly ? table.status === "active" : table.status !== "ended";

const own = (record: Record<string, unknown>, key: string) =>
  Object.hasOwn(record, key) ? record[key] : undefined;
const labelText = (label: SheetLabels, language: string) =>
  label[language] ?? Object.values(label)[0] ?? "";
/** The sheets seated at a table, players' first (in joining order), then hosts' (NPCs). */
const seatedAt = (table: GenericTable) => [
  ...table.seats.map((s) => ({ sheetId: s.sheetId, seat: "player" as const })),
  ...table.npcs.map((s) => ({ sheetId: s.sheetId, seat: "npc" as const })),
];

/** The SDK's default implementation of a module's sheets. */
export function createSheetStore(options: SheetStoreOptions): SheetStore {
  const { module, template, platform } = options;
  const col = options.storage.collection<StoredSheet>(`${module.id}Sheets`);
  const kept = options.storage.collection<StoredSheetSnapshot>(`${module.id}SheetSnapshots`);
  const declaration = module.sheets;

  const schemas = new WeakMap<object, ZodType>();
  const cached = (key: object, make: () => ZodType) => {
    let schema = schemas.get(key);
    if (!schema) schemas.set(key, (schema = make()));
    return schema;
  };
  const fits = (f: SheetFieldTemplate, v: unknown) =>
    v !== undefined && cached(f, () => valueSchema(f)).safeParse(v).success;
  /** The stored fields a request may set, each by its type; any other key is refused. */
  const storedSchema = (kind: SheetKindTemplate) =>
    cached(kind, () =>
      z.object({
        values: z
          .object(
            Object.fromEntries(
              fieldsOf(kind)
                .filter((f) => !f.computed)
                .map((f) => [f.id, cached(f, () => valueSchema(f))]),
            ),
          )
          .partial()
          .strict(),
      }),
    );
  const paramSchema = (action: SheetActionTemplate) =>
    cached(action, () =>
      z.object({
        params: z
          .object(
            Object.fromEntries(action.params.map((p) => [p.id, cached(p, () => valueSchema(p))])),
          )
          .partial()
          .strict(),
      }),
    );

  /**
   * A stored value as the field declares it now: the value where it fits; for a resource, its
   * `current` and `max` where they fit; for a list, each row with a valid `id` (the first of each
   * id, at most `maxItems`), its declared columns where they fit and their defaults where not, and
   * nothing else; the field's default otherwise. A module that adds, drops or narrows a column or
   * a bound keeps the rest of what was stored visible; what no longer fits is never shown.
   */
  function shown(f: SheetFieldTemplate, v: unknown): unknown {
    if (f.type === "resource" && v && typeof v === "object") {
      const { current, max } = v as Record<string, unknown>;
      return fits(f, { current, max }) ? { current, max } : structuredClone(f.default);
    }
    if (f.type === "list" && Array.isArray(v)) {
      const ids = new Set<string>();
      const rows: Record<string, unknown>[] = [];
      for (const row of v) {
        if (!row || typeof row !== "object" || Array.isArray(row)) continue;
        const id = (row as Record<string, unknown>).id;
        if (typeof id !== "string" || !rowId.safeParse(id).success || ids.has(id)) continue;
        ids.add(id);
        rows.push({
          id,
          ...Object.fromEntries(
            f.item!.map((c) => [c.id, shown(c, own(row as Record<string, unknown>, c.id))]),
          ),
        });
      }
      return rows.slice(0, f.maxItems ?? undefined);
    }
    return structuredClone(fits(f, v) ? v : f.default);
  }
  /** Every stored field of the kind, as `shown` makes it. */
  function effective(kind: SheetKindTemplate, stored: Record<string, unknown>) {
    const out: Record<string, unknown> = {};
    for (const f of fieldsOf(kind)) if (!f.computed) out[f.id] = shown(f, own(stored, f.id));
    return out;
  }
  /** The computed values that fit their fields. */
  function computedOf(kind: SheetKindTemplate, stored: Record<string, unknown>) {
    const out: Record<string, unknown> = {};
    for (const f of fieldsOf(kind))
      if (f.computed) {
        const v = own(stored, f.id);
        if (fits(f, v)) out[f.id] = v;
      }
    return out;
  }
  /** A request's values, checked by type; list rows without an id get one. */
  function parsed(kind: SheetKindTemplate, input: Record<string, unknown>) {
    const { values: patch } = storedSchema(kind).parse({ values: input }) as {
      values: Record<string, unknown>;
    };
    for (const f of fieldsOf(kind))
      if (f.type === "list" && Array.isArray(patch[f.id]))
        patch[f.id] = (patch[f.id] as Record<string, unknown>[]).map(({ id, ...row }) => ({
          id: id ?? randomUUID(),
          ...row,
        }));
    return patch;
  }

  // Validate the complete character (including fields untouched by a patch) before handing it
  // to compute. Never surface errors or private field values from a module's compute hook.
  function checkClasses(stored: Record<string, unknown>) {
    const rows = stored.multiclass;
    if (!options.assertMulticlassAllowed || !Array.isArray(rows) || !rows.length) return;
    const classes = new Set([stored.classId]);
    let levels = 0;
    for (const row of rows) {
      if (classes.has(row.classId))
        throw new ApiError(400, "TABLE_RULE_MISMATCH", "主职业与各兼职职业不能重复。");
      classes.add(row.classId);
      levels += row.level;
    }
    if (levels >= Number(stored.level))
      throw new ApiError(
        400,
        "TABLE_RULE_MISMATCH",
        "总等级必须大于各兼职等级之和，请为主职业至少保留一级。",
      );
  }

  /** The module's computed values for these stored ones; 500 when the module fails. */
  async function computeFor(kind: SheetKindTemplate, stored: Record<string, unknown>) {
    checkClasses(stored);
    const fields = fieldsOf(kind).filter((f) => f.computed);
    if (!fields.length) return {};
    let out: unknown;
    try {
      out = await declaration!.compute!(options.instance(), {
        kind: kind.id,
        values: structuredClone(stored),
      });
    } catch (err) {
      platform.log(err, `Rules module ${module.id} failed computing a ${kind.id} sheet`);
      throw computeFailed();
    }
    // What is wrong is described without serialising the result, which may hold anything.
    const result = out && typeof out === "object" && !Array.isArray(out) ? out : null;
    const ids = new Set(fields.map((f) => f.id));
    const problem = !result
      ? `returned ${out === null ? "null" : Array.isArray(out) ? "an array" : typeof out}`
      : [
          ...Object.keys(result)
            .filter((key) => !ids.has(key))
            .map((key) => `an undeclared ${key.slice(0, 40)}`),
          ...fields.filter((f) => !Object.hasOwn(result, f.id)).map((f) => `no ${f.id}`),
          ...fields
            .filter(
              (f) =>
                Object.hasOwn(result, f.id) && !fits(f, (result as Record<string, unknown>)[f.id]),
            )
            .map(
              (f) =>
                `a ${f.id} that does not fit (${typeof own(result as Record<string, unknown>, f.id)})`,
            ),
        ].join(", ");
    if (problem) {
      platform.log(
        new Error(`compute ${problem}`),
        `Rules module ${module.id} computed values that do not fit its ${kind.id} sheet`,
      );
      throw computeFailed();
    }
    return structuredClone(
      Object.fromEntries(fields.map((f) => [f.id, (result as Record<string, unknown>)[f.id]])),
    );
  }

  // A removed or reassigned kind is left in storage, never displayed or recomputed as another
  // edition. This also applies to seated sheets, their snapshots and older unmarked records.
  const kindOf = (doc: { kind: string; ruleSet?: string }) =>
    template.kinds.find((k) => k.id === doc.kind && k.ruleSet === doc.ruleSet);
  /** A sheet with its kind; 404 otherwise. */
  async function load(id: string) {
    const doc = await col.findOne({ _id: id });
    const kind = doc && kindOf(doc);
    if (!doc || !kind) throw notFound();
    return { doc, kind };
  }

  async function relations(reader: SheetReader, docs: StoredSheet[]) {
    const seated = await reader.seating(docs.map((d) => d._id));
    return new Map(
      docs.map((d): [string, Relation] => {
        const tables = seated.get(d._id) ?? [];
        return [
          d._id,
          {
            owner: d.ownerId === reader.user.id,
            host: tables.some((t) => t.access.host),
            secrets: tables.some((t) => t.access.secrets),
            viewer: tables.some((t) => t.access.viewer),
            tables,
          },
        ];
      }),
    );
  }
  function viewOf(
    doc: Pick<
      StoredSheet,
      "_id" | "kind" | "name" | "ownerId" | "version" | "values" | "computed"
    > & { createdAt: Date; updatedAt: Date },
    kind: SheetKindTemplate,
    rel: Relation,
    names: Map<string, string>,
    snapshot: SheetView["snapshot"] = null,
  ): SheetView {
    const stored = effective(kind, doc.values);
    const computed = computedOf(kind, doc.computed);
    const fields = fieldsOf(kind).filter((f) => sees(f, rel));
    const values: Record<string, unknown> = {};
    for (const f of fields)
      if (f.computed ? Object.hasOwn(computed, f.id) : true)
        values[f.id] = f.computed ? computed[f.id] : stored[f.id];
    return {
      id: doc._id,
      module: module.id,
      kind: doc.kind,
      name: doc.name,
      owner: { id: doc.ownerId, displayName: names.get(doc.ownerId) ?? "" },
      version: doc.version,
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
      access: { owner: rel.owner, host: rel.host, secrets: rel.secrets },
      values,
      // Nothing of a kept sheet changes.
      editable: snapshot ? [] : fields.filter((f) => editsAs(f, rel)).map((f) => f.id),
      tables: rel.tables.map((at) => ({
        id: at.table.id,
        title: at.table.title,
        status: at.table.status as "recruiting" | "active",
        seat: at.seat,
        actions: kind.actions
          .filter((a) => runsAs(a, rel.owner, at) && open(a, at.table))
          .map((a) => a.id),
      })),
      snapshot,
    };
  }
  /** The views of `docs` that the reader may read, in order. */
  async function views(reader: SheetReader, docs: StoredSheet[]) {
    const known = docs.flatMap((doc) => {
      const kind = kindOf(doc);
      return kind ? [{ doc, kind }] : [];
    });
    const [rels, names] = await Promise.all([
      relations(
        reader,
        known.map((k) => k.doc),
      ),
      platform.names([...new Set(known.map((k) => k.doc.ownerId))]),
    ]);
    return known.flatMap(({ doc, kind }) => {
      const rel = rels.get(doc._id)!;
      return readable(rel) ? [viewOf(doc, kind, rel, names)] : [];
    });
  }
  const moduleView = (doc: StoredSheet, kind: SheetKindTemplate): ModuleSheet => ({
    id: doc._id,
    module: module.id,
    kind: doc.kind,
    name: doc.name,
    ownerId: doc.ownerId,
    values: effective(kind, doc.values),
    computed: structuredClone(computedOf(kind, doc.computed)),
    version: doc.version,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  });
  const notify = (doc: StoredSheet) =>
    platform.changed({ id: doc._id, ownerId: doc.ownerId, version: doc.version });

  /**
   * Writes new stored values (and a new name) over the sheet as `doc` has it: recomputed, and
   * only if nobody changed it meanwhile (null then).
   */
  async function write(
    kind: SheetKindTemplate,
    doc: StoredSheet,
    patch: Record<string, unknown>,
    rename?: string,
  ) {
    const computed = await computeFor(kind, {
      ...effective(kind, doc.values),
      ...structuredClone(patch),
    });
    // Inside admitted work the write needs the work's token on this sheet: once the work has been
    // taken over (its process stopped, or seemed to), the token is gone and nothing lands.
    const work = platform.currentWork();
    if (work) await platform.extendWork(doc._id);
    const addingClass =
      options.assertMulticlassAllowed &&
      Array.isArray(patch.multiclass) &&
      patch.multiclass.length > 0;
    if (addingClass) await options.assertMulticlassAllowed!(doc._id);
    const updated = await col.findOneAndUpdate(
      {
        _id: doc._id,
        version: doc.version,
        ...(work ? { works: work.workId } : {}),
        ...(addingClass && { seatEpoch: doc.seatEpoch ?? { $exists: false } }),
      },
      {
        $set: {
          values: { ...doc.values, ...patch },
          computed,
          computedFor: module.version,
          ...(rename !== undefined ? { name: rename } : {}),
          updatedAt: new Date(),
        },
        $inc: { version: 1 },
      },
      { returnDocument: "after" },
    );
    if (!updated && work && !(await col.countDocuments({ _id: doc._id, works: work.workId })))
      throw tableBusy();
    return updated;
  }

  const fence: SheetProvider["fence"] = {
    async grant(workId, sheetId) {
      const granted = await col.updateOne(
        { _id: sheetId, revokedWorks: { $ne: workId } },
        { $addToSet: { works: workId } },
      );
      return granted.matchedCount > 0;
    },
    async revoke(workId, sheetIds) {
      await col.updateMany(
        { _id: { $in: [...sheetIds] } },
        { $addToSet: { revokedWorks: workId }, $pull: { works: workId } },
      );
    },
    async release(workId, sheetIds) {
      await col.updateMany({ _id: { $in: [...sheetIds] } }, { $pull: { works: workId } });
    },
  };

  const provider: SheetProvider = {
    async has(id) {
      return (await col.countDocuments({ _id: id }, { limit: 1 })) > 0;
    },
    async list(reader) {
      const docs = await col
        .find({ ownerId: reader.user.id })
        .sort({ createdAt: -1, _id: -1 })
        .limit(1000)
        .toArray();
      return views(reader, docs);
    },
    async create(reader, body) {
      const user = reader.user;
      const kind = template.kinds.find((k) => k.id === body.kind);
      if (!kind) throw new ApiError(400, "SHEET_KIND", "这个规则模块没有这种角色卡。");
      const { operationId, ...fields } = body;
      const requestHash = createHash("sha256")
        .update(canonical({ ...fields, values: fields.values ?? {} }))
        .digest("hex");
      const replay = async () => {
        const prior = operationId && (await col.findOne({ ownerId: user.id, operationId }));
        if (!prior) return null;
        if (prior.requestHash !== requestHash || kindOf(prior) !== kind)
          throw new ApiError(409, "SHEET_OPERATION_CONFLICT", "该操作编号已用于另一项请求。");
        return { view: (await views(reader, [prior]))[0], created: false };
      };
      const prior = await replay();
      if (prior) return prior;
      const patch = parsed(kind, body.values ?? {});
      // Only what the owner may change later: a host's or the module's field starts at its default.
      for (const field of fieldsOf(kind))
        if (Object.hasOwn(patch, field.id) && field.edit !== "owner" && field.edit !== "both")
          throw forbidden();
      const stored = { ...effective(kind, {}), ...patch };
      const computed = await computeFor(kind, stored);
      // Each sheet takes one of the owner's places for its kind (a unique index), so the limit
      // holds under concurrent creation: a place taken meanwhile sends this one to the next.
      for (let attempt = 0; attempt < kind.limit + attempts; attempt++) {
        const used = new Set(
          (
            await col
              .find({ ownerId: user.id, kind: kind.id }, { projection: { slot: 1 } })
              .toArray()
          ).map((d) => d.slot),
        );
        const slot = [...Array(kind.limit).keys()].find((s) => !used.has(s));
        if (slot === undefined) {
          const again = await replay();
          if (again) return again;
          throw new ApiError(409, "SHEET_LIMIT", "这种角色卡的数量已达上限。");
        }
        const now = new Date();
        const doc: StoredSheet = {
          _id: randomUUID(),
          module: module.id,
          kind: kind.id,
          ...(kind.ruleSet !== undefined && { ruleSet: kind.ruleSet }),
          ownerId: user.id,
          name: body.name,
          values: stored,
          computed,
          computedFor: module.version,
          slot,
          version: 0,
          createdAt: now,
          updatedAt: now,
          ...(operationId ? { operationId, requestHash } : {}),
        };
        try {
          await col.insertOne(doc);
        } catch (error) {
          if (!(error instanceof MongoServerError && error.code === 11000)) throw error;
          if (error.keyPattern?.operationId) {
            const again = await replay();
            if (again) return again;
          }
          continue;
        }
        notify(doc);
        return { view: (await views(reader, [doc]))[0], created: true };
      }
      throw busy();
    },
    async read(reader, id) {
      const { doc } = await load(id);
      const [view] = await views(reader, [doc]);
      if (!view) throw notFound();
      return view;
    },
    /**
     * Changes stored values (and the name) as the reader may: its owner the fields it edits and
     * the name; a host of a table it is at the fields hosts edit, admitted at that table.
     */
    async update(reader, id, body) {
      for (let attempt = 0; attempt < attempts; attempt++) {
        const { doc, kind } = await load(id);
        const rel = (await relations(reader, [doc])).get(doc._id)!;
        if (!readable(rel)) throw notFound();
        const patch = parsed(kind, body.values ?? {});
        const byId = new Map(fieldsOf(kind).map((f) => [f.id, f]));
        let asHost = false;
        for (const fieldId of Object.keys(patch)) {
          const as = editsAs(byId.get(fieldId)!, rel);
          if (!as) throw forbidden();
          if (as === "host") asHost = true;
        }
        if (body.name !== undefined && !rel.owner) throw forbidden();
        if (body.version !== undefined && body.version !== doc.version)
          throw new ApiError(409, "SHEET_VERSION", "这张卡已被修改，请刷新后再试。");
        if (!Object.keys(patch).length && body.name === undefined) {
          const [view] = await views(reader, [doc]);
          if (!view) throw notFound();
          return view;
        }
        // The answer is the sheet as the write left it, read while the work still holds its place
        // at the table: an end, a leave or a hand-over right after the write cannot empty it.
        const change = async () => {
          const updated = await write(kind, doc, patch, body.name);
          return updated && { updated, view: (await views(reader, [updated]))[0] };
        };
        let done: Awaited<ReturnType<typeof change>> | undefined;
        if (asHost) {
          // At a table the reader hosts: the end, a leave and a hand-over wait for it.
          const at = rel.tables.find((t) => t.access.host)!;
          done = await platform.withWork(
            at.table.id,
            { actorId: reader.user.id, sheetId: doc._id, role: "host", seat: at.seat },
            false,
            change,
          );
        } else done = await change();
        if (!done) continue;
        notify(done.updated);
        return done.view;
      }
      throw busy();
    },
    async atTable(reader, table) {
      const seats = seatedAt(table);
      if (!seats.length) return [];
      const ids = seats.map((s) => s.sheetId);
      const docs = await col.find({ _id: { $in: ids } }).toArray();
      const order = new Map(ids.map((id, i) => [id, i]));
      return views(
        reader,
        docs.sort((a, b) => order.get(a._id)! - order.get(b._id)!),
      );
    },
    /**
     * Runs an action of a sheet at a table it is at: as its owner seated there or as a host there,
     * as the action allows, and while the table is open (started, when `activeOnly`). The module's
     * `run` hook decides what happens; its rolls and messages are returned.
     */
    async run(reader, id, actionId, body): Promise<SheetActionOutcome> {
      const user = reader.user;
      for (let attempt = 0; attempt < attempts; attempt++) {
        const { doc, kind } = await load(id);
        const rel = (await relations(reader, [doc])).get(doc._id)!;
        if (!readable(rel)) throw notFound();
        const action = kind.actions.find((a) => a.id === actionId);
        if (!action) throw new ApiError(404, "SHEET_ACTION_NOT_FOUND", "这张卡没有这个动作。");
        const at = rel.tables.find((t) => t.table.id === body.tableId);
        if (!at) throw new ApiError(409, "SHEET_NOT_AT_TABLE", "这张卡不在这张桌上。");
        const role = runsAs(action, rel.owner, at);
        if (!role)
          throw new ApiError(
            403,
            "SHEET_ACTION_FORBIDDEN",
            "只有动作允许的人（卡的主人或这张桌的主持人）可以执行它。",
          );
        if (!open(action, at.table))
          throw new ApiError(409, "SHEET_ACTION_INACTIVE", "这张桌开始后才能执行这个动作。");
        const itemOf = (stored: Record<string, unknown>) => {
          if (!action.list) {
            if (body.item !== undefined) throw itemRefused();
            return null;
          }
          const rows = stored[action.list] as Record<string, unknown>[];
          const row = rows.find((r) => r.id === body.item);
          if (!row) throw itemRefused();
          return row;
        };
        itemOf(effective(kind, doc.values));
        const { params: given } = paramSchema(action).parse({ params: body.params ?? {} }) as {
          params: Record<string, unknown>;
        };
        const params = Object.fromEntries(
          action.params.map((p) => [
            p.id,
            Object.hasOwn(given, p.id) ? given[p.id] : structuredClone(p.default),
          ]),
        );
        const outcome: SheetActionOutcome = { rolls: [], messages: [] };
        const tableId = at.table.id;
        const done = await platform.withWork(
          tableId,
          { actorId: user.id, sheetId: doc._id, role, seat: at.seat },
          action.activeOnly,
          async () => {
            // The sheet and the table as they are now that the action holds its place.
            const [sheet, now] = await Promise.all([
              col.findOne({ _id: doc._id }),
              platform.table(user, tableId),
            ]);
            if (!sheet) throw notFound();
            const call: SheetActionCall = {
              action: action.id,
              sheet: moduleView(sheet, kind),
              table: now.table,
              user,
              role,
              seat: at.seat,
              item: structuredClone(itemOf(effective(kind, sheet.values))),
              params: structuredClone(params),
              async roll(expression, options = {}) {
                // Admitted at the table while the action holds its place, then recorded.
                const roll = await platform.roll(expression, {
                  purpose: options.purpose ?? labelText(action.label, template.language),
                  visibility: options.visibility ?? "table",
                });
                outcome.rolls.push(roll);
                return structuredClone(roll);
              },
              async say(text) {
                outcome.messages.push(await platform.say(text));
              },
            };
            try {
              await declaration!.run!(options.instance(), call);
            } catch (err) {
              if (err instanceof ApiError || err instanceof ZodError) throw err;
              platform.log(err, `Rules module ${module.id} failed running the action ${action.id}`);
              throw new ApiError(500, "SHEET_ACTION_FAILED", "规则模块未能完成这个动作。");
            }
            return true;
          },
        );
        // Not admitted: the table, its hosts or seats changed meanwhile; decide again.
        if (!done) continue;
        return outcome;
      }
      throw tableBusy();
    },
    async seat(user, sheetId, as) {
      if (as === "npc") {
        // A host's own sheet, of a kind hosts may seat.
        const doc = sheetId ? await col.findOne({ _id: sheetId, ownerId: user.id }) : null;
        const kind = doc && kindOf(doc);
        if (!doc || !kind?.hostSeat)
          throw new ApiError(
            400,
            "TABLE_NPC_INVALID",
            "只能放自己的、这个规则模块允许主持人放到桌上的角色卡。",
          );
        return moduleView(doc, kind);
      }
      if (!sheetId) {
        if (template.kinds.some((k) => k.seat === "required"))
          throw new ApiError(400, "TABLE_SHEET_REQUIRED", "加入这张桌需要选择一张角色卡。");
        return null;
      }
      const doc = await col.findOne({ _id: sheetId, ownerId: user.id });
      const kind = doc && kindOf(doc);
      if (!doc || !kind || kind.seat === "none")
        throw new ApiError(
          400,
          "TABLE_SHEET_INVALID",
          "只能带自己的、这张桌所属规则模块可以入座的角色卡。",
        );
      return moduleView(doc, kind);
    },
    async snapshot(table) {
      const seats = seatedAt(table);
      if (!seats.length) return;
      const docs = new Map(
        (await col.find({ _id: { $in: seats.map((s) => s.sheetId) } }).toArray()).map((d) => [
          d._id,
          d,
        ]),
      );
      const takenAt = new Date();
      const writes: AnyBulkWriteOperation<StoredSheetSnapshot>[] = seats.flatMap(
        ({ sheetId, seat }) => {
          const doc = docs.get(sheetId);
          if (!doc) return [];
          const keep: Omit<StoredSheetSnapshot, "_id"> = {
            tableId: table.id,
            sheetId,
            kind: doc.kind,
            ...(doc.ruleSet !== undefined && { ruleSet: doc.ruleSet }),
            ownerId: doc.ownerId,
            name: doc.name,
            values: doc.values,
            computed: doc.computed,
            version: doc.version,
            seat,
            sheetCreatedAt: doc.createdAt,
            sheetUpdatedAt: doc.updatedAt,
            takenAt,
          };
          // What was kept first stays: a second run (after a failure, or at a restart) never
          // replaces it with what the sheet became later.
          return [
            {
              updateOne: {
                filter: { _id: `${table.id}:${sheetId}` },
                update: { $setOnInsert: keep },
                upsert: true,
              },
            },
          ];
        },
      );
      if (writes.length) await kept.bulkWrite(writes, { ordered: false });
    },
    /**
     * What was kept of the sheets at an ended table, for its hosts at the end (the hosts of an
     * ended table never change), each field as `see` allows them; nobody else reads it.
     */
    async snapshots(reader, table, access) {
      if (!access.host) return [];
      const order = new Map(seatedAt(table).map((s, i) => [s.sheetId, i]));
      const docs = (await kept.find({ tableId: table.id }).toArray()).sort(
        (a, b) => (order.get(a.sheetId) ?? order.size) - (order.get(b.sheetId) ?? order.size),
      );
      const names = await platform.names([...new Set(docs.map((d) => d.ownerId))]);
      return docs.flatMap((doc) => {
        const kind = kindOf(doc);
        if (!kind) return [];
        const rel: Relation = {
          owner: doc.ownerId === reader.user.id,
          host: access.host,
          secrets: access.secrets,
          viewer: access.viewer,
          tables: [],
        };
        return [
          viewOf(
            {
              ...doc,
              _id: doc.sheetId,
              createdAt: doc.sheetCreatedAt,
              updatedAt: doc.sheetUpdatedAt,
            },
            kind,
            rel,
            names,
            { tableId: doc.tableId, takenAt: doc.takenAt },
          ),
        ];
      });
    },
    fence,
    /**
     * Recomputes the sheets another version of the module computed. A sheet that changes
     * meanwhile is left; its change recomputed it.
     */
    async started() {
      if (!declaration?.compute) return;
      for await (const doc of col.find({ computedFor: { $ne: module.version } })) {
        try {
          const kind = kindOf(doc);
          if (!kind) continue;
          const computed = await computeFor(kind, effective(kind, doc.values));
          const updated = await col.findOneAndUpdate(
            { _id: doc._id, version: doc.version },
            {
              $set: { computed, computedFor: module.version, updatedAt: new Date() },
              $inc: { version: 1 },
            },
            { returnDocument: "after" },
          );
          if (updated) notify(updated);
        } catch (err) {
          platform.log(err, `Could not recompute sheet ${doc._id}`);
        }
      }
    },
  };

  return {
    provider,
    async reserveSeat(id, version) {
      const fenced = await col.updateOne({ _id: id, version }, { $inc: { seatEpoch: 1 } });
      return fenced.matchedCount > 0;
    },
    async get(id) {
      const doc = await col.findOne({ _id: id });
      const kind = doc && kindOf(doc);
      return doc && kind ? moduleView(doc, kind) : null;
    },
    async update(id, input, opts = {}) {
      for (let attempt = 0; attempt < attempts; attempt++) {
        const { doc, kind } = await load(id);
        const patch = parsed(kind, input);
        if (opts.version !== undefined && opts.version !== doc.version)
          throw new ApiError(409, "SHEET_VERSION", "这张卡已被修改，请刷新后再试。");
        const updated = await write(kind, doc, patch);
        if (!updated) continue;
        notify(updated);
        return moduleView(updated, kind);
      }
      throw busy();
    },
    async prepare() {
      await Promise.all([
        col.createIndex({ ownerId: 1, kind: 1, slot: 1 }, { unique: true }),
        col.createIndex(
          { ownerId: 1, operationId: 1 },
          { unique: true, partialFilterExpression: { operationId: { $exists: true } } },
        ),
        col.createIndex({ ownerId: 1, createdAt: -1, _id: -1 }),
        col.createIndex({ computedFor: 1 }),
        kept.createIndex({ tableId: 1 }),
      ]);
    },
    async adopt(docs) {
      const result: AdoptResult = { copied: 0, present: 0, moved: 0 };
      if (!docs.length) return result;
      const here = new Set(
        (
          await col
            .find({ _id: { $in: docs.map((d) => d._id) } }, { projection: { _id: 1 } })
            .toArray()
        ).map((d) => d._id),
      );
      for (const doc of docs) {
        if (here.has(doc._id)) {
          result.present++;
          continue;
        }
        const { _id, ...rest } = doc;
        // Inserted only where absent: a sheet copied by an earlier run (and changed since) stays.
        const copy = async (fields: Omit<StoredSheet, "_id">) =>
          (await col.updateOne({ _id }, { $setOnInsert: fields }, { upsert: true })).upsertedCount >
          0;
        try {
          if (await copy(rest)) result.copied++;
          else result.present++;
        } catch (error) {
          if (!(error instanceof MongoServerError && error.code === 11000)) throw error;
          // A clash with a sheet created here since (after a rollback and a second upgrade): the
          // same place for its kind, or the same operation id. Copied with a free place and
          // without the operation id, so nothing is lost. Another server starting at once may
          // take that place first (with this sheet, or another): then the places are read again.
          const { operationId: _op, requestHash: _hash, ...without } = rest;
          let placed: boolean | undefined;
          for (let attempt = 0; placed === undefined && attempt < attempts; attempt++) {
            const used = new Set(
              (
                await col
                  .find({ ownerId: doc.ownerId, kind: doc.kind }, { projection: { slot: 1 } })
                  .toArray()
              ).map((d) => d.slot),
            );
            let slot = 0;
            while (used.has(slot)) slot++;
            try {
              placed = await copy({ ...without, slot });
            } catch (again) {
              if (!(again instanceof MongoServerError && again.code === 11000)) throw again;
            }
          }
          if (placed === undefined)
            throw new Error(`Could not find a free place for sheet ${_id} of ${doc.ownerId}`, {
              cause: error,
            });
          if (placed) result.moved++;
          else result.present++;
        }
      }
      return result;
    },
    async present(ids) {
      if (!ids.length) return 0;
      return col.countDocuments({ _id: { $in: [...ids] } });
    },
  };
}
