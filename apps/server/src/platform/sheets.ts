import { createHash, randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { MongoServerError, type Db } from "mongodb";
import { z, ZodError, type ZodType } from "zod";
import type { AnyModule, ModuleAccounts } from "../sdk/index.js";
import {
  fieldsOf,
  valueSchema,
  type ModuleSheet,
  type SheetActionCall,
  type SheetActionTemplate,
  type SheetFieldTemplate,
  type SheetKindTemplate,
  type SheetLabels,
  type SheetTemplate,
} from "../sdk/sheets.js";
import type { AuthUser } from "./accounts.js";
import {
  DiceExpressionError,
  diceRollView,
  type DiceRollDoc,
  type ModuleDice,
} from "./dice/index.js";
import { ApiError } from "./errors.js";
import type { GenericTable, GenericTables, SheetFence, SheetWork } from "./generic-tables.js";
import type { TableMessageView } from "./table-chat.js";
import type { TableAccess } from "./tables.js";

// Character sheets of the modules that declare them (`sheets` in the manifest). The platform
// keeps every sheet in `sheets`: an owner, a module and kind, stored values checked against the
// declared types, and the values the module computes from them. Who reads a field and who changes
// it follow the declaration, and decided for each reader:
// - the owner reads `table` and `owner` fields and edits `owner` and `both` ones;
// - at a generic table the sheet is seated at (not ended), everyone who may read that table
//   (hosts, players, observing platform GMs) reads `table` fields; those who may read its
//   secrets (hosts, platform GMs who never played there) read every field; hosts edit `host` and
//   `both` fields.
// A host's edit and every action are admitted on the table first (generic-tables.ts `_actions`),
// so the end, a leave and a hand-over wait for them. The owner's own edits need no table.

export type SheetDoc = {
  _id: string;
  module: string;
  kind: string;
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
  /**
   * Work admitted at a table that may write this sheet (its token), and work taken over that never
   * may again (generic-tables.ts `SheetFence`). Internal; never in a view.
   */
  works?: string[];
  revokedWorks?: string[];
  createdAt: Date;
  updatedAt: Date;
  /** The creator's operation id, for replays of the create request. */
  operationId?: string;
  requestHash?: string;
};

const name = z.string().trim().min(1).max(80);
const values = z.record(z.string(), z.unknown());
export const createSheetSchema = z
  .object({
    module: z.string().trim().min(1).max(40),
    kind: z.string().trim().min(1).max(32),
    name,
    // Stored fields to set; the others take their defaults.
    values: values.optional(),
    operationId: z.uuid().optional(),
  })
  .strict();
export const updateSheetSchema = z
  .object({
    name: name.optional(),
    // Stored fields to change; the others stay as they are.
    values: values.optional(),
    // The sheet's version the change was made on; another version is 409 SHEET_VERSION.
    version: z.number().int().min(0).optional(),
  })
  .strict();
export const runActionSchema = z
  .object({
    tableId: z.uuid(),
    item: z.uuid().optional(),
    params: values.optional(),
  })
  .strict();
export const sheetQuerySchema = z
  .object({ module: z.string().trim().min(1).max(40).optional() })
  .strict();
export const sheetRequestSchemas = {
  "POST /sheets": createSheetSchema,
  "PATCH /sheets/{id}": updateSheetSchema,
  "POST /sheets/{id}/actions/{action}": runActionSchema,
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
const unavailable = () => new ApiError(503, "SHEET_UNAVAILABLE", "这张卡所属的规则模块暂不可用。");
const forbidden = () => new ApiError(403, "SHEET_FIELD_FORBIDDEN", "你不能修改这张卡上的这一项。");
const busy = () => new ApiError(409, "SHEET_BUSY", "这张卡正在变化，请稍后重试。");
const computeFailed = () =>
  new ApiError(500, "SHEET_COMPUTE_FAILED", "规则模块未能计算这张卡的数值。");

/** How a reader relates to a sheet: as its owner, and through the tables it is at. */
type Relation = {
  owner: boolean;
  /** Hosts a table the sheet is at. */
  host: boolean;
  /** May read the secrets of a table the sheet is at. */
  secrets: boolean;
  /** May read a table the sheet is at. */
  viewer: boolean;
  tables: { table: GenericTable; access: TableAccess }[];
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
/** As whom the reader may run an action at a table, or null. */
const runsAs = (a: SheetActionTemplate, owner: boolean, access: TableAccess) =>
  a.run !== "host" && owner && access.member
    ? ("owner" as const)
    : a.run !== "owner" && access.host
      ? ("host" as const)
      : null;
const open = (a: SheetActionTemplate, table: GenericTable) =>
  a.activeOnly ? table.status === "active" : table.status !== "ended";

const own = (record: Record<string, unknown>, key: string) =>
  Object.hasOwn(record, key) ? record[key] : undefined;
const labelText = (label: SheetLabels, language: string) =>
  label[language] ?? Object.values(label)[0] ?? "";

export type SheetService = Awaited<ReturnType<typeof createSheetService>>;
export type SheetView = Awaited<ReturnType<SheetService["read"]>>;

export async function createSheetService(
  db: Db,
  deps: {
    /** A module the server has (running or not), by id. */
    manifest(id: string): AnyModule | undefined;
    ready(module: AnyModule): boolean;
    /** A running module's instance, for its hooks. */
    instance(module: AnyModule): unknown;
    /** The module's sheet declaration as served, or null when it declares none. */
    template(module: AnyModule): SheetTemplate | null;
    generic: GenericTables;
    accounts: ModuleAccounts;
    /** The dice handle of a module on the generic table flow. */
    dice(module: AnyModule): ModuleDice | undefined;
    /** A sheet changed: tell its owner, and the tables (not ended) it is at. */
    changed(sheet: SheetDoc, tableIds: string[]): void;
    log(err: unknown, message: string): void;
  },
) {
  const col = db.collection<SheetDoc>("sheets");
  await Promise.all([
    col.createIndex({ ownerId: 1, module: 1, kind: 1, slot: 1 }, { unique: true }),
    col.createIndex(
      { ownerId: 1, operationId: 1 },
      { unique: true, partialFilterExpression: { operationId: { $exists: true } } },
    ),
    col.createIndex({ ownerId: 1, createdAt: -1, _id: -1 }),
    col.createIndex({ module: 1, computedFor: 1 }),
  ]);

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

  /** The module's computed values for these stored ones; 500 when the module fails. */
  async function computeFor(
    module: AnyModule,
    kind: SheetKindTemplate,
    stored: Record<string, unknown>,
  ) {
    const fields = fieldsOf(kind).filter((f) => f.computed);
    if (!fields.length) return {};
    const instance = deps.instance(module);
    let out: unknown;
    try {
      out = await module.sheets!.compute!(instance, {
        kind: kind.id,
        values: structuredClone(stored),
      });
    } catch (err) {
      deps.log(err, `Rules module ${module.id} failed computing a ${kind.id} sheet`);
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
      deps.log(
        new Error(`compute ${problem}`),
        `Rules module ${module.id} computed values that do not fit its ${kind.id} sheet`,
      );
      throw computeFailed();
    }
    return structuredClone(
      Object.fromEntries(fields.map((f) => [f.id, (result as Record<string, unknown>)[f.id]])),
    );
  }

  /** A running module that declares sheets, with its declaration; 400 or 503 otherwise. */
  function moduleOf(id: string) {
    const module = deps.manifest(id);
    const template = module && deps.template(module);
    if (!module || !template)
      throw new ApiError(400, "SHEET_MODULE", "没有这个声明了角色卡的规则模块。");
    if (!deps.ready(module)) throw unavailable();
    return { module, template };
  }
  /** A sheet with its running module and kind; 404 or 503 otherwise. */
  async function load(id: string) {
    const doc = await col.findOne({ _id: id });
    if (!doc) throw notFound();
    const module = deps.manifest(doc.module);
    const template = module && deps.template(module);
    if (!module || !template || !deps.ready(module)) throw unavailable();
    const kind = template.kinds.find((k) => k.id === doc.kind);
    if (!kind) throw notFound();
    return { doc, module, template, kind };
  }
  const kindOf = (doc: SheetDoc) => {
    const module = deps.manifest(doc.module);
    const template = module && deps.ready(module) ? deps.template(module) : null;
    return template?.kinds.find((k) => k.id === doc.kind);
  };

  async function relations(user: AuthUser, docs: SheetDoc[]) {
    const seated = await deps.generic.seating(
      user,
      docs.map((d) => d._id),
    );
    return new Map(
      docs.map((d): [string, Relation] => {
        const tables = seated.filter((s) => s.table.seats.some((seat) => seat.sheetId === d._id));
        return [
          d._id,
          {
            owner: d.ownerId === user.id,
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
    doc: SheetDoc,
    kind: SheetKindTemplate,
    rel: Relation,
    names: Map<string, string>,
  ) {
    const stored = effective(kind, doc.values);
    const computed = computedOf(kind, doc.computed);
    const fields = fieldsOf(kind).filter((f) => sees(f, rel));
    const shown: Record<string, unknown> = {};
    for (const f of fields)
      if (f.computed ? Object.hasOwn(computed, f.id) : true)
        shown[f.id] = f.computed ? computed[f.id] : stored[f.id];
    return {
      id: doc._id,
      module: doc.module,
      kind: doc.kind,
      name: doc.name,
      owner: { id: doc.ownerId, displayName: names.get(doc.ownerId) ?? "" },
      version: doc.version,
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
      access: { owner: rel.owner, host: rel.host, secrets: rel.secrets },
      values: shown,
      editable: fields.filter((f) => editsAs(f, rel)).map((f) => f.id),
      tables: rel.tables.map(({ table, access }) => ({
        id: table.id,
        title: table.title,
        status: table.status,
        actions: kind.actions
          .filter((a) => runsAs(a, rel.owner, access) && open(a, table))
          .map((a) => a.id),
      })),
    };
  }
  /** The views of `docs` that `user` may read, in order. */
  async function views(user: AuthUser, docs: SheetDoc[]) {
    const known = docs.flatMap((doc) => {
      const kind = kindOf(doc);
      return kind ? [{ doc, kind }] : [];
    });
    const [rels, people] = await Promise.all([
      relations(
        user,
        known.map((k) => k.doc),
      ),
      deps.accounts.find([...new Set(known.map((k) => k.doc.ownerId))]),
    ]);
    const names = new Map(people.map((a) => [a.id, a.displayName]));
    return known.flatMap(({ doc, kind }) => {
      const rel = rels.get(doc._id)!;
      return readable(rel) ? [viewOf(doc, kind, rel, names)] : [];
    });
  }
  const moduleView = (doc: SheetDoc, kind: SheetKindTemplate): ModuleSheet => ({
    id: doc._id,
    module: doc.module,
    kind: doc.kind,
    name: doc.name,
    ownerId: doc.ownerId,
    values: effective(kind, doc.values),
    computed: structuredClone(computedOf(kind, doc.computed)),
    version: doc.version,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  });

  /** Tells the owner and the sheet's tables that it changed (best effort, never throws). */
  function notify(doc: SheetDoc) {
    void deps.generic
      .seatedAt(doc._id)
      .then((tables) => deps.changed(doc, tables))
      .catch((err) => deps.log(err, `Could not push a change of sheet ${doc._id}`));
  }

  /**
   * Runs `task` as sheet work admitted at a table (generic-tables.ts `withWork`); undefined when
   * it was not admitted (the table, its hosts or seats changed).
   */
  const asWork = <T>(
    tableId: string,
    work: Pick<SheetWork, "actorId" | "sheetId" | "role">,
    activeOnly: boolean,
    task: () => Promise<T>,
  ) => deps.generic.withWork(tableId, work, activeOnly, task);

  /**
   * Writes new stored values (and a new name) over the sheet as `doc` has it: recomputed, and
   * only if nobody changed it meanwhile (null then).
   */
  async function write(
    module: AnyModule,
    kind: SheetKindTemplate,
    doc: SheetDoc,
    patch: Record<string, unknown>,
    rename?: string,
  ) {
    const computed = await computeFor(module, kind, {
      ...effective(kind, doc.values),
      ...structuredClone(patch),
    });
    // Inside admitted work the write needs the work's token on this sheet: once the work has been
    // taken over (its process stopped, or seemed to), the token is gone and nothing lands.
    const work = deps.generic.currentWork();
    if (work) await deps.generic.extendWork(doc._id);
    const updated = await col.findOneAndUpdate(
      { _id: doc._id, version: doc.version, ...(work ? { works: work.workId } : {}) },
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
      throw new ApiError(409, "TABLE_BUSY", "这张桌正在变化，请稍后重试。");
    return updated;
  }

  return {
    collection: col,
    /** The tokens that fence the sheet writes of admitted work (generic-tables.ts). */
    fence: {
      async grant(workId: string, sheetId: string) {
        const granted = await col.updateOne(
          { _id: sheetId, revokedWorks: { $ne: workId } },
          { $addToSet: { works: workId } },
        );
        return granted.matchedCount > 0;
      },
      async revoke(workId: string, sheetIds: readonly string[]) {
        await col.updateMany(
          { _id: { $in: [...sheetIds] } },
          { $addToSet: { revokedWorks: workId }, $pull: { works: workId } },
        );
      },
      async release(workId: string, sheetIds: readonly string[]) {
        await col.updateMany({ _id: { $in: [...sheetIds] } }, { $pull: { works: workId } });
      },
    } satisfies SheetFence,
    /** The caller's own sheets, in one module or in every running module, newest first. */
    async list(user: AuthUser, query: z.infer<typeof sheetQuerySchema>) {
      // Sheets of modules that are not running (or no longer declare sheets) are left out.
      const docs = await col
        .find({
          ownerId: user.id,
          ...(query.module ? { module: moduleOf(query.module).module.id } : {}),
        })
        .sort({ createdAt: -1, _id: -1 })
        .limit(1000)
        .toArray();
      return views(user, docs);
    },
    async create(user: AuthUser, body: z.infer<typeof createSheetSchema>) {
      const { module, template } = moduleOf(body.module);
      const kind = template.kinds.find((k) => k.id === body.kind);
      if (!kind) throw new ApiError(400, "SHEET_KIND", "这个规则模块没有这种角色卡。");
      const { operationId, ...fields } = body;
      const requestHash = createHash("sha256")
        .update(canonical({ ...fields, values: fields.values ?? {} }))
        .digest("hex");
      const replay = async () => {
        const prior = operationId && (await col.findOne({ ownerId: user.id, operationId }));
        if (!prior) return null;
        if (prior.requestHash !== requestHash)
          throw new ApiError(409, "SHEET_OPERATION_CONFLICT", "该操作编号已用于另一项请求。");
        return { view: (await views(user, [prior]))[0], created: false };
      };
      const prior = await replay();
      if (prior) return prior;
      const patch = parsed(kind, body.values ?? {});
      // Only what the owner may change later: a host's or the module's field starts at its default.
      for (const field of fieldsOf(kind))
        if (Object.hasOwn(patch, field.id) && field.edit !== "owner" && field.edit !== "both")
          throw forbidden();
      const stored = { ...effective(kind, {}), ...patch };
      const computed = await computeFor(module, kind, stored);
      // Each sheet takes one of the owner's places for its kind (a unique index), so the limit
      // holds under concurrent creation: a place taken meanwhile sends this one to the next.
      for (let attempt = 0; attempt < kind.limit + attempts; attempt++) {
        const used = new Set(
          (
            await col
              .find(
                { ownerId: user.id, module: module.id, kind: kind.id },
                { projection: { slot: 1 } },
              )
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
        const doc: SheetDoc = {
          _id: randomUUID(),
          module: module.id,
          kind: kind.id,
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
        return { view: (await views(user, [doc]))[0], created: true };
      }
      throw busy();
    },
    async read(user: AuthUser, id: string) {
      const { doc } = await load(id);
      const [view] = await views(user, [doc]);
      if (!view) throw notFound();
      return view;
    },
    /**
     * Changes stored values (and the name) as the caller may: its owner the fields it edits and
     * the name; a host of a table it is at the fields hosts edit, admitted at that table.
     */
    async update(user: AuthUser, id: string, body: z.infer<typeof updateSheetSchema>) {
      for (let attempt = 0; attempt < attempts; attempt++) {
        const { doc, module, kind } = await load(id);
        const rel = (await relations(user, [doc])).get(doc._id)!;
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
          const [view] = await views(user, [doc]);
          if (!view) throw notFound();
          return view;
        }
        // The answer is the sheet as the write left it, read while the work still holds its place
        // at the table: an end, a leave or a hand-over right after the write cannot empty it.
        const change = async () => {
          const updated = await write(module, kind, doc, patch, body.name);
          return updated && { updated, view: (await views(user, [updated]))[0] };
        };
        let done: Awaited<ReturnType<typeof change>> | undefined;
        if (asHost) {
          // At a table the caller hosts: the end, a leave and a hand-over wait for it.
          const at = rel.tables.find((t) => t.access.host)!;
          done = await asWork(
            at.table.id,
            { actorId: user.id, sheetId: doc._id, role: "host" },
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
    /** The sheets seated at a generic table that has not ended, for those who may read it. */
    async atTable(user: AuthUser, tableId: string) {
      const { table, access } = await deps.generic.at(user, tableId);
      if (!access.viewer)
        throw new ApiError(
          403,
          "TABLE_READ_FORBIDDEN",
          "只有这张桌的主持人、玩家和旁观的平台 GM 可以查看它的记录。",
        );
      if (table.status === "ended" || !table.seats.length) return [];
      const ids = table.seats.map((s) => s.sheetId);
      const docs = await col.find({ _id: { $in: ids } }).toArray();
      const order = new Map(ids.map((id, i) => [id, i]));
      return views(
        user,
        docs.sort((a, b) => order.get(a._id)! - order.get(b._id)!),
      );
    },
    /**
     * Runs an action of a sheet at a table it is at: as its owner seated there or as a host there,
     * as the action allows, and while the table is open (started, when `activeOnly`). The module's
     * `run` hook decides what happens; its rolls and messages are returned.
     */
    async run(user: AuthUser, id: string, actionId: string, body: z.infer<typeof runActionSchema>) {
      for (let attempt = 0; attempt < attempts; attempt++) {
        const { doc, module, template, kind } = await load(id);
        const rel = (await relations(user, [doc])).get(doc._id)!;
        if (!readable(rel)) throw notFound();
        const action = kind.actions.find((a) => a.id === actionId);
        if (!action) throw new ApiError(404, "SHEET_ACTION_NOT_FOUND", "这张卡没有这个动作。");
        const at = rel.tables.find((t) => t.table.id === body.tableId);
        if (!at) throw new ApiError(409, "SHEET_NOT_AT_TABLE", "这张卡不在这张桌上。");
        const role = runsAs(action, rel.owner, at.access);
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
        const handle = deps.dice(module);
        if (!handle) throw unavailable();
        const rolls: DiceRollDoc[] = [];
        const messages: TableMessageView[] = [];
        const tableId = at.table.id;
        const done = await asWork(
          tableId,
          { actorId: user.id, sheetId: doc._id, role },
          action.activeOnly,
          async () => {
            // The sheet and the table as they are now that the action holds its place.
            const [sheet, now] = await Promise.all([
              col.findOne({ _id: doc._id }),
              deps.generic.at(user, tableId),
            ]);
            if (!sheet) throw notFound();
            const call: SheetActionCall = {
              action: action.id,
              sheet: moduleView(sheet, kind),
              table: now.table,
              user,
              role,
              item: structuredClone(itemOf(effective(kind, sheet.values))),
              params: structuredClone(params),
              async roll(expression, options = {}) {
                let draft: DiceRollDoc;
                try {
                  draft = handle.batch().roll({
                    tableId,
                    actorId: user.id,
                    expression,
                    purpose: options.purpose ?? labelText(action.label, template.language),
                    visibility: options.visibility ?? "table",
                  });
                } catch (error) {
                  if (error instanceof DiceExpressionError)
                    throw new ApiError(400, "DICE_EXPRESSION", error.message);
                  throw error;
                }
                // Admitted at the table while the action holds its place, then recorded.
                await deps.generic.admitWorkRoll(draft);
                rolls.push(draft);
                return structuredClone(draft);
              },
              async say(text) {
                const body = z.string().trim().min(1).max(2000).safeParse(text);
                if (!body.success) throw new Error("A system message has 1 to 2000 characters");
                const message = await deps.generic.admitWorkMessage(body.data);
                messages.push({
                  id: message._id,
                  tableId: message.tableId,
                  kind: "system",
                  authorId: null,
                  authorName: null,
                  text: message.text,
                  roll: null,
                  createdAt: message.createdAt,
                });
              },
            };
            try {
              await module.sheets!.run!(deps.instance(module), call);
            } catch (err) {
              if (err instanceof ApiError || err instanceof ZodError) throw err;
              deps.log(err, `Rules module ${module.id} failed running the action ${action.id}`);
              throw new ApiError(500, "SHEET_ACTION_FAILED", "规则模块未能完成这个动作。");
            }
            return true;
          },
        );
        // Not admitted: the table, its hosts or seats changed meanwhile; decide again.
        if (!done) continue;
        return { rolls: rolls.map((r) => diceRollView(r)), messages };
      }
      throw new ApiError(409, "TABLE_BUSY", "这张桌正在变化，请稍后重试。");
    },
    /**
     * The sheet a player brings to a table of `module` when joining (see generic-tables.ts
     * `seat`).
     */
    async seat(user: AuthUser, module: AnyModule, sheetId: string | undefined) {
      const kind = deps.template(module)?.kinds.find((k) => k.seat !== "none");
      if (!sheetId) {
        if (kind?.seat === "required")
          throw new ApiError(400, "TABLE_SHEET_REQUIRED", "加入这张桌需要选择一张角色卡。");
        return null;
      }
      const doc =
        kind &&
        (await col.findOne({ _id: sheetId, ownerId: user.id, module: module.id, kind: kind.id }));
      if (!kind || !doc)
        throw new ApiError(
          400,
          "TABLE_SHEET_INVALID",
          "只能带自己的、这张桌所属规则模块可以入座的角色卡。",
        );
      return moduleView(doc, kind);
    },
    /** One of the module's sheets (`ctx.sheets.get`). */
    async moduleGet(moduleId: string, id: string) {
      const doc = await col.findOne({ _id: id, module: moduleId });
      const kind = doc && kindOf(doc);
      return doc && kind ? moduleView(doc, kind) : null;
    },
    /** Changes stored values of one of the module's sheets as the module (`ctx.sheets.update`). */
    async moduleUpdate(
      moduleId: string,
      id: string,
      input: Record<string, unknown>,
      options: { version?: number } = {},
    ) {
      for (let attempt = 0; attempt < attempts; attempt++) {
        const { doc, module, kind } = await load(id);
        if (doc.module !== moduleId) throw notFound();
        const patch = parsed(kind, input);
        if (options.version !== undefined && options.version !== doc.version)
          throw new ApiError(409, "SHEET_VERSION", "这张卡已被修改，请刷新后再试。");
        const updated = await write(module, kind, doc, patch);
        if (!updated) continue;
        notify(updated);
        return moduleView(updated, kind);
      }
      throw busy();
    },
    /**
     * Recomputes the sheets another version of the module computed (run in the background once
     * the module is running). A sheet that changes meanwhile is left; its change recomputed it.
     */
    async recompute(module: AnyModule) {
      const template = deps.template(module);
      if (!template || !module.sheets?.compute) return;
      for await (const doc of col.find({
        module: module.id,
        computedFor: { $ne: module.version },
      })) {
        try {
          const kind = template.kinds.find((k) => k.id === doc.kind);
          if (!kind) continue;
          const computed = await computeFor(module, kind, effective(kind, doc.values));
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
          deps.log(err, `Could not recompute sheet ${doc._id}`);
        }
      }
    },
  };
}

const itemRefused = () => new ApiError(400, "SHEET_ACTION_ITEM", "请选择这张卡上该列表中的一行。");

const uuidParam = (params: unknown, key: string) => {
  const parsed = z.object({ [key]: z.uuid() }).safeParse(params);
  return parsed.success ? (parsed.data[key] as string) : null;
};

export function registerSheetRoutes(app: FastifyInstance, sheets: SheetService) {
  const sheetId = (params: unknown) => {
    const id = uuidParam(params, "id");
    if (!id) throw notFound();
    return id;
  };
  app.get("/api/v1/sheets", async (req) => ({
    data: await sheets.list(req.user, sheetQuerySchema.parse(req.query ?? {})),
  }));
  app.post("/api/v1/sheets", async (req, reply) => {
    const { view, created } = await sheets.create(req.user, createSheetSchema.parse(req.body));
    return reply.code(created ? 201 : 200).send({ data: view });
  });
  app.get("/api/v1/sheets/:id", async (req) => ({
    data: await sheets.read(req.user, sheetId(req.params)),
  }));
  app.patch("/api/v1/sheets/:id", async (req) => {
    const id = sheetId(req.params);
    return { data: await sheets.update(req.user, id, updateSheetSchema.parse(req.body ?? {})) };
  });
  app.post("/api/v1/sheets/:id/actions/:action", async (req, reply) => {
    const id = sheetId(req.params);
    const action = (req.params as { action?: string }).action ?? "";
    const body = runActionSchema.parse(req.body ?? {});
    return reply.code(201).send({ data: await sheets.run(req.user, id, action, body) });
  });
  app.get("/api/v1/tables/:id/sheets", async (req) => {
    const id = uuidParam(req.params, "id");
    if (!id) throw new ApiError(404, "TABLE_NOT_FOUND", "没有找到这张桌。");
    return { data: await sheets.atTable(req.user, id) };
  });
}
