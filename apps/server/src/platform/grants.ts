import type { FastifyInstance } from "fastify";
import { MongoServerError, MongoWriteConcernError, type Db } from "mongodb";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { ApiError } from "./errors.js";
import { isPlatformGm, type AuthUser, type UserDoc } from "./accounts.js";
import type { TableService, TransferResult } from "./tables.js";

// A platform GM can let another user host: either one existing table ("host this table"), or
// one new table in a module ("start one table"). A grant never makes anyone a platform GM; the
// grantee is GM or keeper only at that one table. While a grant is in effect its holder may also
// read the module's GM-only rules material.
//
// Lifetime: a "start one" grant can be revoked, or expire, until it is used. Once a grant is
// used on a table (a "host this table" grant is used when it is given) it lasts until that table
// ends: it cannot be revoked and does not expire, so a table is never left without its host.
// Every check reads the grants as they are now; nothing is cached.

export type GrantDoc = {
  _id: string;
  userId: string;
  module: string;
  /** The table to host; null for a grant to start one new table. */
  tableId: string | null;
  grantedBy: string;
  createdAt: Date;
  /** Only for unused "start one" grants. */
  expiresAt?: Date;
  revokedAt?: Date;
  revokedBy?: string;
  /** The table the grant was used on; for a "host this table" grant, that table. */
  usedTableId?: string;
  usedAt?: Date;
  /**
   * A "start one" grant taken for a table whose write is not confirmed. It counts as used. It
   * is confirmed when the table turns up and given back only when the database refused the
   * write; an unclear outcome keeps it pending.
   */
  pending?: true;
  /**
   * The attempt that took the pending grant last (a retry of the same table takes it over). Only
   * that attempt may give it back, and only while it is pending: a give-back that arrives late,
   * after another attempt took the grant over or the table was confirmed, matches nothing.
   */
  attempt?: string;
  /** A "host this table" grant: when the table, and everything the module moves with it, moved. */
  movedAt?: Date;
  /** Why the platform voided a grant (the move was refused); set with `revokedAt`. */
  voidReason?: Exclude<TransferResult, "moved">;
  requestHash: string;
};
export const grantStates = [
  "available",
  "pending",
  "active",
  "ended",
  "expired",
  "revoked",
] as const;
export type GrantState = (typeof grantStates)[number];

export const grantSchema = z
  .object({
    userId: z.uuid(),
    module: z.string().trim().min(1).max(40),
    tableId: z.uuid().nullable().default(null),
    expiresAt: z.iso.datetime({ offset: true }).optional(),
    operationId: z.uuid().optional(),
  })
  .strict();
export const grantQuerySchema = z
  .object({
    userId: z.uuid().optional(),
    module: z.string().trim().min(1).max(40).optional(),
    state: z.enum(grantStates).optional(),
  })
  .strict();
export const grantRequestSchemas = { "POST /grants": grantSchema };

export type GrantService = Awaited<ReturnType<typeof createGrantService>>;

export async function createGrantService(
  db: Db,
  tables: TableService,
  options: {
    openHosting?: boolean;
    policy?: (module: string) => Promise<boolean | undefined>;
    policies?: () => Promise<ReadonlyMap<string, boolean>>;
  } = {},
) {
  const grants = db.collection<GrantDoc>("hostGrants");
  const users = db.collection<UserDoc>("users");
  await Promise.all([
    grants.createIndex({ userId: 1, module: 1 }),
    // A table is moved to a grantee at most once; the grant then lasts until the table ends.
    grants.createIndex({ usedTableId: 1 }, { unique: true, sparse: true }),
  ]);
  const unused = (now: Date) => ({
    tableId: null,
    usedTableId: { $exists: false },
    revokedAt: { $exists: false },
    $or: [{ expiresAt: { $exists: false } }, { expiresAt: { $gt: now } }],
  });

  /**
   * The tables used grants are on, as their modules have them now. Whether a grant has ended is
   * read from the module's own document, never from the platform record: a module writes the
   * record after its own change, so the record can lag behind or miss an end. Only while a
   * module is not running is its last record used instead.
   */
  async function statusOf(list: GrantDoc[], viewerId?: string) {
    // A voided transfer retains the original tableId after usedTableId is cleared.
    const used = new Map<string, string>();
    for (const grant of list) {
      const id = grant.usedTableId ?? grant.tableId;
      if (id) used.set(id, grant.module);
    }
    const found = await Promise.all(
      [...used].map(async ([id, moduleId]) => {
        const module = tables.module(moduleId);
        const table = module
          ? await module.load(id)
          : await tables.collection.findOne(
              { _id: id },
              {
                projection: {
                  status: 1,
                  title: 1,
                  privateSeats: 1,
                  unlisted: 1,
                  hostIds: 1,
                  participantIds: 1,
                },
              },
            );
        if (!table) return null;
        // Managing grants is not a seat. Keep isolated and sealed tables' references and title out of
        // the grant view (including on replay) without suppressing the grant's lifecycle.
        const hidden =
          (table.unlisted || table.status === "ended") &&
          table.privateSeats &&
          (!viewerId ||
            (!table.hostIds.includes(viewerId) && !table.participantIds.includes(viewerId)));
        return [id, { status: table.status, title: table.title, hidden }] as const;
      }),
    );
    return new Map(found.filter((entry) => entry !== null));
  }
  /**
   * Using up a grant and having rights from it are told apart. A grant taken for a table is used
   * whether or not the table exists, so it can never start a second one. It gives rights (GM
   * material, a keeper's own music login) only as `available`, or as `active`: its table exists
   * and has not ended. `pending`, used for a table that is not there (an unclear write), gives
   * none until the table turns up.
   */
  function state(g: GrantDoc, tableStatus: string | undefined, now = new Date()): GrantState {
    if (g.revokedAt) return "revoked";
    if (!g.usedTableId) return g.expiresAt && g.expiresAt <= now ? "expired" : "available";
    if (tableStatus === undefined) return "pending";
    return tableStatus === "ended" ? "ended" : "active";
  }
  async function views(list: GrantDoc[], viewerId?: string) {
    const [records, names] = await Promise.all([
      statusOf(list, viewerId),
      users
        .find(
          { _id: { $in: [...new Set(list.map((g) => g.userId))] } },
          { projection: { displayName: 1 } },
        )
        .toArray(),
    ]);
    const now = new Date();
    return list.map((g) => {
      const id = g.usedTableId ?? g.tableId;
      const table = id ? records.get(id) : undefined;
      return {
        id: g._id,
        userId: g.userId,
        userName: names.find((u) => u._id === g.userId)?.displayName ?? "",
        module: g.module,
        tableId: table?.hidden ? null : g.tableId,
        grantedBy: g.grantedBy,
        createdAt: g.createdAt,
        expiresAt: g.expiresAt ?? null,
        revokedAt: g.revokedAt ?? null,
        usedTableId: table?.hidden ? null : (g.usedTableId ?? null),
        usedAt: g.usedAt ?? null,
        ...(g.usedTableId && table && !table.hidden ? { tableTitle: table.title } : {}),
        state: state(g, table?.status, now),
      };
    });
  }
  /**
   * Grants of this user in effect now: unused and still valid, or used on a table that exists
   * and has not ended.
   */
  async function effective(userId: string, module?: string) {
    const now = new Date();
    const list = await grants
      .find({ userId, ...(module ? { module } : {}), revokedAt: { $exists: false } })
      .toArray();
    const records = await statusOf(list);
    return list.filter((g) => {
      const s = state(g, g.usedTableId ? records.get(g.usedTableId)?.status : undefined, now);
      return s === "available" || s === "active";
    });
  }
  /** Open hosting is on for this module (either peerHosting or deployment-wide openHosting). */
  const defaultOpen = (module: string) => {
    const mod = tables.module(module);
    return !!mod?.peerHosting || (!!options.openHosting && !!mod?.openHosting);
  };
  function moduleOf(id: string) {
    const module = tables.module(id);
    if (!module) throw new ApiError(400, "GRANT_MODULE", "没有这个规则模块，或它暂不可用。");
    return module;
  }

  async function create(actor: AuthUser, input: z.infer<typeof grantSchema>) {
    const { operationId, ...body } = input;
    const requestHash = JSON.stringify(body);
    const id = operationId ?? randomUUID();
    const prior = await grants.findOne({ _id: id });
    if (prior) {
      if (prior.requestHash !== requestHash || prior.grantedBy !== actor.id)
        throw new ApiError(409, "GRANT_CONFLICT", "该操作编号已用于另一项授权。");
      // A replay finishes moving the table if the first request stopped before it did.
      return { grant: await finishMove(prior), replayed: true };
    }
    const module = moduleOf(body.module);
    const user = await users.findOne({ _id: body.userId });
    if (!user) throw new ApiError(404, "GRANT_USER_NOT_FOUND", "没有找到这位用户。");
    const now = new Date();
    const grant: GrantDoc = {
      _id: id,
      userId: user._id,
      module: module.id,
      tableId: body.tableId,
      grantedBy: actor.id,
      createdAt: now,
      requestHash,
    };
    if (!body.tableId) {
      if ((await options.policy?.(module.id)) === false)
        throw new ApiError(409, "HOSTING_GM_ONLY", "该模块仅允许平台 GM 开桌，不能发放新桌授权。");
      if (isPlatformGm(user))
        throw new ApiError(409, "GRANT_NOT_NEEDED", "平台 GM 可以直接发起新桌，无需授权。");
      if (body.expiresAt) {
        const expiresAt = new Date(body.expiresAt);
        if (expiresAt <= now) throw new ApiError(400, "GRANT_EXPIRY", "到期时间必须晚于现在。");
        grant.expiresAt = expiresAt;
      }
      await grants.insertOne(grant);
      return { grant, replayed: false };
    }
    if (body.expiresAt)
      throw new ApiError(
        400,
        "GRANT_EXPIRY",
        "主持已有桌的授权持续到这张桌结束，不能设置到期时间。",
      );
    const table = await tables.refresh(module.id, body.tableId);
    if (!table || table.privateSeats)
      throw new ApiError(404, "GRANT_TABLE_NOT_FOUND", "这个模块里没有这张桌。");
    if (table.status === "ended")
      throw new ApiError(409, "GRANT_TABLE_ENDED", "这张桌已经结束，不能再授权主持。");
    if (table.participantHistory.includes(user._id))
      throw new ApiError(409, "GRANT_TABLE_PLAYER", "这位用户以玩家身份参加过这张桌，不能主持它。");
    if (table.hostIds.includes(user._id))
      throw new ApiError(409, "GRANT_TABLE_HOSTED", "这位用户已经是这张桌的主持人。");
    grant.usedTableId = table._id;
    grant.usedAt = now;
    try {
      await grants.insertOne(grant);
    } catch (error: any) {
      if (error?.code !== 11000) throw error;
      const replay = await grants.findOne({ _id: id });
      if (replay) return create(actor, input);
      throw new ApiError(
        409,
        "GRANT_TABLE_HOSTED",
        "这张桌已经由授权的主持人主持，授权持续到桌结束。",
      );
    }
    const moved = await finishMove(grant);
    // The checks above read the table before the grant existed. The module's move checks again
    // in the same write that moves the table, so a player who joined meanwhile is never made its
    // host as well; the grant is then void.
    if (moved.voidReason === "played")
      throw new ApiError(409, "GRANT_TABLE_PLAYER", "这位用户以玩家身份参加过这张桌，不能主持它。");
    if (moved.voidReason === "ended")
      throw new ApiError(409, "GRANT_TABLE_ENDED", "这张桌已经结束，不能再授权主持。");
    if (moved.voidReason)
      throw new ApiError(404, "GRANT_TABLE_NOT_FOUND", "这个模块里没有这张桌。");
    return { grant: moved, replayed: false };
  }
  /**
   * Moves a "host this table" grant's table to its grantee and records when the move is done.
   * The module's move is idempotent and is run until it reports `moved`, so a move cut short
   * part way (a scenario moved but not yet its NPCs) is completed by a replay or at startup,
   * whatever the table record already says. A move the module refuses voids the grant, which
   * frees the table for another grant.
   */
  async function finishMove(g: GrantDoc): Promise<GrantDoc> {
    if (!g.tableId || g.movedAt || g.revokedAt) return g;
    const module = tables.module(g.module);
    // The module is not running; its next start finishes the move.
    if (!module) return g;
    const user = await users.findOne({ _id: g.userId });
    const result: TransferResult = user
      ? await module.transferHost(g.tableId, { id: user._id, displayName: user.displayName })
      : "missing";
    if (result === "moved")
      return (
        (await grants.findOneAndUpdate(
          { _id: g._id },
          { $set: { movedAt: new Date() } },
          { returnDocument: "after" },
        )) ?? g
      );
    return (
      (await grants.findOneAndUpdate(
        { _id: g._id, movedAt: { $exists: false } },
        {
          $set: { revokedAt: new Date(), revokedBy: "platform", voidReason: result },
          $unset: { usedTableId: "", usedAt: "" },
        },
        { returnDocument: "after" },
      )) ?? g
    );
  }
  /** Takes one unused "start one" grant for a table about to be written, marked pending. */
  async function takeLaunchGrant(user: AuthUser, module: string, tableId: string, attempt: string) {
    const now = new Date();
    return grants.findOneAndUpdate(
      { userId: user.id, module, ...unused(now) },
      { $set: { usedTableId: tableId, usedAt: now, pending: true, attempt } },
      { sort: { createdAt: 1 }, returnDocument: "after" },
    );
  }
  async function confirmLaunchGrant(grantId: string, tableId: string) {
    await grants.updateOne(
      { _id: grantId, usedTableId: tableId },
      { $unset: { pending: "", attempt: "" } },
    );
  }
  async function releaseLaunchGrant(grantId: string, tableId: string, attempt: string) {
    await grants.updateOne(
      { _id: grantId, tableId: null, usedTableId: tableId, pending: true, attempt },
      { $unset: { usedTableId: "", usedAt: "", pending: "", attempt: "" } },
    );
  }

  return {
    collection: grants,
    views,
    effective,
    /**
     * An explicit per-module policy supersedes launch grants and the deployment default.
     * Neither policy grants platform-wide GM rights or changes existing table hosts.
     */
    async canLaunch(user: AuthUser, module: string, defaultForNewRoom = false) {
      if (isPlatformGm(user)) return true;
      const override = await options.policy?.(module);
      if (override !== undefined) return override;
      if (defaultForNewRoom || defaultOpen(module)) return true;
      return !!(await grants.findOne({ userId: user.id, module, ...unused(new Date()) }));
    },
    async launchModules(user: AuthUser, modules: readonly string[]) {
      const registered = modules.filter((id) => tables.module(id));
      if (isPlatformGm(user)) return registered;
      if (!options.policies) {
        const allowed = await Promise.all(registered.map((id) => this.canLaunch(user, id)));
        return registered.filter((_id, i) => allowed[i]);
      }
      const [overrides, available] = await Promise.all([
        options.policies(),
        grants.distinct("module", { userId: user.id, ...unused(new Date()) }),
      ]);
      return registered.filter(
        (id) => overrides.get(id) ?? (defaultOpen(id) || available.includes(id)),
      );
    },
    /**
     * Starts a table for `user`: `write` stores it under `tableId`, chosen by the module in
     * advance; `written` tells whether a document with that id exists. Returns false, writing
     * nothing, when the user may not start a table in this module. Platform GMs, and everyone
     * under open hosting, need no grant. Anyone else uses one unused "start one" grant, taken
     * before the write. If the write fails, the grant is given back only when the outcome is
     * certain: the database answered the write with a refusal (so it will never apply) and no
     * table with the id exists. When the outcome is unclear (a dropped connection, a timeout,
     * an unconfirmed write) the grant stays taken and pending for good, and is confirmed if the
     * table turns up. A write that failed although the table exists counts as done. A retry that
     * writes the same table id takes over the grant the earlier attempt took and never gives it
     * back (the earlier write may still land); the earlier attempt then cannot give it back
     * either (see `GrantDoc.attempt`).
     */
    async startTable(
      user: AuthUser,
      module: string,
      tableId: string,
      write: () => Promise<unknown>,
      written: () => Promise<boolean>,
    ) {
      const override = await options.policy?.(module);
      if (!isPlatformGm(user) && override === false) return false;
      const needed = !(isPlatformGm(user) || (override ?? defaultOpen(module)));
      const attempt = randomUUID();
      // A grant an earlier attempt took for this very table, whose write had an unclear
      // outcome: a retry writing the same table takes it over (in the grant record itself)
      // instead of a second grant. (Table ids are made by the server, so only a retry can name
      // one a grant is used on.)
      const reused = needed
        ? await grants.findOneAndUpdate(
            {
              userId: user.id,
              module,
              tableId: null,
              usedTableId: tableId,
              revokedAt: { $exists: false },
            },
            { $set: { attempt } },
            { returnDocument: "after" },
          )
        : null;
      const grant =
        reused ?? (needed ? await takeLaunchGrant(user, module, tableId, attempt) : null);
      if (needed && !grant) return false;
      try {
        await write();
      } catch (error) {
        if (!grant) throw error;
        const present = await written().catch(() => undefined);
        if (!present) {
          const refused =
            error instanceof MongoServerError && !(error instanceof MongoWriteConcernError);
          // A grant an earlier attempt took is never given back here: that attempt's write of the
          // same table may still land. One this attempt took goes back only while the grant record
          // still names this attempt and is pending (see `attempt`).
          if (present === false && refused && !reused)
            await releaseLaunchGrant(grant._id, tableId, attempt);
          throw error;
        }
      }
      // A table is written. Its grant stays pending if this fails; startup confirms it then.
      if (grant) await confirmLaunchGrant(grant._id, tableId).catch(() => {});
      return true;
    },
    /** Platform GMs, and holders of a grant in effect in this module. */
    async canReadGmMaterial(user: AuthUser, module: string) {
      return isPlatformGm(user) || (await effective(user.id, module)).length > 0;
    },
    /** May act as a host somewhere in this module (e.g. keep a keeper's own music login). */
    async canHostIn(user: AuthUser, module: string) {
      return (
        isPlatformGm(user) ||
        ((await options.policy?.(module)) ?? defaultOpen(module)) ||
        (await effective(user.id, module)).length > 0
      );
    },
    create,
    async list(query: z.infer<typeof grantQuerySchema>, viewerId?: string) {
      const list = await grants
        .find({
          ...(query.userId ? { userId: query.userId } : {}),
          ...(query.module ? { module: query.module } : {}),
        })
        .sort({ createdAt: -1, _id: -1 })
        .limit(500)
        .toArray();
      const all = await views(list, viewerId);
      return query.state ? all.filter((g) => g.state === query.state) : all;
    },
    async revoke(actor: AuthUser, id: string) {
      const revoked = await grants.findOneAndUpdate(
        { _id: id, tableId: null, usedTableId: { $exists: false }, revokedAt: { $exists: false } },
        { $set: { revokedAt: new Date(), revokedBy: actor.id } },
        { returnDocument: "after" },
      );
      const grant = revoked ?? (await grants.findOne({ _id: id }));
      if (!grant) throw new ApiError(404, "GRANT_NOT_FOUND", "没有找到这项授权。");
      if (!revoked && !grant.revokedAt)
        throw new ApiError(
          409,
          "GRANT_IN_USE",
          "这项授权已经用于一张桌，持续到这张桌结束，不能撤销。",
        );
      return grant;
    },
    /**
     * After the modules start, before requests are served: finishes moving tables to grantees
     * where a move did not complete, and confirms pending "start one" grants whose table now
     * exists. A pending grant whose table is still missing stays pending: not finding the table
     * does not prove that the write which went missing will never land, so the grant is never
     * given back on that evidence. It keeps counting as used; a platform GM can grant again.
     */
    async reconcile(log: (err: unknown, message: string) => void) {
      for await (const g of grants.find({
        usedTableId: { $exists: true },
        revokedAt: { $exists: false },
        $or: [{ tableId: { $ne: null }, movedAt: { $exists: false } }, { pending: true }],
      })) {
        if (!tables.module(g.module)) continue;
        try {
          if (g.tableId) await finishMove(g);
          else if (await tables.refresh(g.module, g.usedTableId!))
            await confirmLaunchGrant(g._id, g.usedTableId!);
        } catch (err) {
          log(err, `Could not reconcile host grant ${g._id}`);
        }
      }
    },
  };
}

export function registerGrantRoutes(app: FastifyInstance, grants: GrantService) {
  const platformGm = (user: AuthUser) => {
    if (!isPlatformGm(user))
      throw new ApiError(403, "GM_REQUIRED", "只有平台 GM 可以管理主持授权。");
  };
  app.post("/api/v1/grants", async (req, reply) => {
    platformGm(req.user);
    const body = grantSchema.parse(req.body);
    const { grant, replayed } = await grants.create(req.user, body);
    const [view] = await grants.views([grant], req.user.id);
    return reply.code(replayed ? 200 : 201).send({ data: view });
  });
  app.get("/api/v1/grants", async (req) => {
    platformGm(req.user);
    return { data: await grants.list(grantQuerySchema.parse(req.query ?? {}), req.user.id) };
  });
  app.delete("/api/v1/grants/:id", async (req) => {
    platformGm(req.user);
    const { id } = z.object({ id: z.string().min(1).max(100) }).parse(req.params);
    const [view] = await grants.views([await grants.revoke(req.user, id)], req.user.id);
    return { data: view };
  });
}
