import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type {
  AnyModule,
  SheetFence,
  SheetProvider,
  SheetReader,
  SheetSeatKind,
  SheetStore,
  SheetTemplate,
} from "../sdk/index.js";
import type { AuthUser } from "./accounts.js";
import { diceRollView } from "./dice/index.js";
import { ApiError } from "./errors.js";
import type { GenericTable, GenericTables } from "./generic-tables.js";
import { inChannel, sceneIdSchema, type SceneChat } from "./scene-chat.js";

// The generic routes of character sheets (SDK 0.3.0). The rules modules keep their sheets: each
// module's sheet provider (by default the SDK's implementation, sdk/sheet-store.ts, over the
// module's collection `{id}Sheets`) stores them, checks them and decides what each reader sees
// and may change. The platform finds the module a request is for, tells it how the reader relates
// to the tables the sheet is at (it keeps the seats), admits sheet work at those tables, and
// pushes changes. It reads no module's collection.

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
    // Its rolls and messages go to the channel of this scene of the table's map.
    scene: sceneIdSchema.optional(),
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

const notFound = () => new ApiError(404, "SHEET_NOT_FOUND", "没有找到这张卡。");
const unavailable = () => new ApiError(503, "SHEET_UNAVAILABLE", "这张卡所属的规则模块暂不可用。");

/** A module's sheets: the SDK's implementation for it, and the provider that serves them. */
export type ModuleSheetsEntry = { store: SheetStore; provider: SheetProvider };

export type SheetRouter = ReturnType<typeof createSheetRouter>;
export type SheetView = Awaited<ReturnType<SheetRouter["read"]>>;

export function createSheetRouter(deps: {
  /** Every module the server runs or tried to run, in registry order. */
  modules(): readonly AnyModule[];
  /** A module the server has (running or not), by id. */
  manifest(id: string): AnyModule | undefined;
  ready(module: AnyModule): boolean;
  /** The module's sheet declaration as served, or null when it declares none. */
  template(module: AnyModule): SheetTemplate | null;
  /** The module's sheets, once its start began; undefined before, or when it declares none. */
  sheets(module: AnyModule): ModuleSheetsEntry | undefined;
  /** The module of a sheet still in the platform's collection of before SDK 0.3.0, if any. */
  legacyModuleOf(id: string): Promise<string | null>;
  generic: GenericTables;
  scenes: Pick<SceneChat, "tag">;
}) {
  const reader = (user: AuthUser, module: AnyModule): SheetReader => ({
    user,
    seating: (ids) => deps.generic.seating(user, module.id, ids),
  });
  const declaring = () => deps.modules().filter((m) => deps.template(m));
  /** A running module that declares sheets, with its provider; 400 or 503 otherwise. */
  function moduleOf(id: string) {
    const module = deps.manifest(id);
    if (!module || !deps.template(module))
      throw new ApiError(400, "SHEET_MODULE", "没有这个声明了角色卡的规则模块。");
    const sheets = deps.sheets(module);
    if (!deps.ready(module) || !sheets) throw unavailable();
    return { module, provider: sheets.provider };
  }
  /**
   * The running module that has the sheet `id`. A sheet of a module that is installed but not
   * running is 503 (its own store knows it, or it is still to be copied there from `sheets`);
   * any other id is 404, including sheets of modules no longer installed, which nothing reads.
   */
  async function locate(id: string) {
    const running = declaring().filter((m) => deps.ready(m) && deps.sheets(m));
    const found = await Promise.all(running.map((m) => deps.sheets(m)!.provider.has(id)));
    const at = found.indexOf(true);
    if (at >= 0) return { module: running[at], provider: deps.sheets(running[at])!.provider };
    for (const module of declaring())
      if (!deps.ready(module) && (await deps.sheets(module)?.store.provider.has(id)))
        throw unavailable();
    const legacy = await deps.legacyModuleOf(id);
    const owner = legacy === null ? undefined : deps.manifest(legacy);
    if (owner && deps.template(owner) && !deps.ready(owner)) throw unavailable();
    throw notFound();
  }

  return {
    /** The caller's own sheets, in one module or in every running module, newest first. */
    async list(user: AuthUser, query: z.infer<typeof sheetQuerySchema>) {
      // Sheets of modules that are not running are left out.
      const modules = query.module
        ? [moduleOf(query.module)]
        : declaring()
            .filter((m) => deps.ready(m) && deps.sheets(m))
            .map((module) => ({ module, provider: deps.sheets(module)!.provider }));
      const lists = await Promise.all(
        modules.map(({ module, provider }) => provider.list(reader(user, module))),
      );
      return lists
        .flat()
        .sort((a, b) =>
          a.createdAt > b.createdAt
            ? -1
            : a.createdAt < b.createdAt
              ? 1
              : a.id > b.id
                ? -1
                : a.id < b.id
                  ? 1
                  : 0,
        )
        .slice(0, 1000);
    },
    async create(user: AuthUser, body: z.infer<typeof createSheetSchema>) {
      const { module, provider } = moduleOf(body.module);
      return provider.create(reader(user, module), body);
    },
    async read(user: AuthUser, id: string) {
      const { module, provider } = await locate(id);
      return provider.read(reader(user, module), id);
    },
    async update(user: AuthUser, id: string, body: z.infer<typeof updateSheetSchema>) {
      const { module, provider } = await locate(id);
      return provider.update(reader(user, module), id, body);
    },
    async run(
      user: AuthUser,
      id: string,
      actionId: string,
      { scene, ...body }: z.infer<typeof runActionSchema>,
    ) {
      const { module, provider } = await locate(id);
      const run = () => provider.run(reader(user, module), id, actionId, body);
      const outcome = scene
        ? await inChannel(body.tableId, await deps.scenes.tag(body.tableId, user, scene), run)
        : await run();
      return { rolls: outcome.rolls.map((r) => diceRollView(r)), messages: outcome.messages };
    },
    /**
     * The sheets seated at a generic table, for those who may read it. Once it ended: what its
     * module kept of them at the end, for the hosts it had then (others get none, as do the
     * hosts of a table that ended before tables kept their sheets).
     */
    async atTable(user: AuthUser, tableId: string) {
      const { table, module, access, snapshot } = await deps.generic.at(user, tableId);
      if (!access.viewer)
        throw new ApiError(
          403,
          "TABLE_READ_FORBIDDEN",
          "只有这张桌的主持人、玩家和旁观的平台 GM 可以查看它的记录。",
        );
      const sheets = deps.template(module) ? deps.sheets(module) : undefined;
      if (!sheets) return [];
      if (table.status !== "ended")
        return table.seats.length || table.npcs.length
          ? sheets.provider.atTable(reader(user, module), table, access)
          : [];
      if (snapshot === "none") return [];
      // Kept late (the keep at the end failed): if that fails again, the copies are not there
      // yet, which is not the same as no sheets having sat there. A module's own refusal stands.
      if (snapshot === "due")
        await deps.generic.keepSheets(module, table.id).catch((err: unknown) => {
          throw err instanceof ApiError ? err : unavailable();
        });
      return sheets.provider.snapshots(reader(user, module), table, access);
    },
    /**
     * The sheet `user` seats at a table of `module` (generic-tables.ts `seat`): as a player
     * joining, or as a host seating their own.
     */
    async seat(user: AuthUser, module: AnyModule, sheetId: string | undefined, as: SheetSeatKind) {
      const sheets = deps.template(module) ? deps.sheets(module) : undefined;
      if (sheets) return sheets.provider.seat(user, sheetId, as);
      if (as === "player" && !sheetId) return null;
      throw as === "player"
        ? new ApiError(
            400,
            "TABLE_SHEET_INVALID",
            "只能带自己的、这张桌所属规则模块可以入座的角色卡。",
          )
        : new ApiError(
            400,
            "TABLE_NPC_INVALID",
            "只能放自己的、这个规则模块允许主持人放到桌上的角色卡。",
          );
    },
    /**
     * The sheet tokens of a module's admitted work (its provider keeps them); null for a module
     * that keeps no sheets (any more).
     */
    fence(moduleId: string): SheetFence | null {
      const module = deps.manifest(moduleId);
      const sheets = module && deps.sheets(module);
      return sheets ? sheets.provider.fence : null;
    },
    /** Has the module keep the sheets seated at an ended table. */
    async snapshot(module: AnyModule, table: GenericTable) {
      const sheets = deps.sheets(module);
      if (sheets) await sheets.provider.snapshot(table);
    },
  };
}

const uuidParam = (params: unknown, key: string) => {
  const parsed = z.object({ [key]: z.uuid() }).safeParse(params);
  return parsed.success ? (parsed.data[key] as string) : null;
};

export function registerSheetRoutes(app: FastifyInstance, sheets: SheetRouter) {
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
