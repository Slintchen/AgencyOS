import type { FastifyInstance } from "fastify";
import type { Db } from "mongodb";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { ApiError } from "./errors.js";
import { isPlatformGm, type AuthUser, type UserDoc } from "./accounts.js";
import type { TableService } from "./tables.js";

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
  requestHash: string;
};
export const grantStates = ["available", "active", "ended", "expired", "revoked"] as const;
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
  options: { openHosting?: boolean } = {},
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

  async function statusOf(list: GrantDoc[]) {
    const ids = list.flatMap((g) => (g.usedTableId ? [g.usedTableId] : []));
    const records = ids.length
      ? await tables.collection
          .find({ _id: { $in: ids } }, { projection: { status: 1, title: 1 } })
          .toArray()
      : [];
    return new Map(records.map((r) => [r._id, r]));
  }
  function state(g: GrantDoc, tableStatus: string | undefined, now = new Date()): GrantState {
    if (g.revokedAt) return "revoked";
    if (!g.usedTableId) return g.expiresAt && g.expiresAt <= now ? "expired" : "available";
    return tableStatus === "ended" ? "ended" : "active";
  }
  async function views(list: GrantDoc[]) {
    const [records, names] = await Promise.all([
      statusOf(list),
      users
        .find(
          { _id: { $in: [...new Set(list.map((g) => g.userId))] } },
          { projection: { displayName: 1 } },
        )
        .toArray(),
    ]);
    const now = new Date();
    return list.map((g) => {
      const table = g.usedTableId ? records.get(g.usedTableId) : undefined;
      return {
        id: g._id,
        userId: g.userId,
        userName: names.find((u) => u._id === g.userId)?.displayName ?? "",
        module: g.module,
        tableId: g.tableId,
        grantedBy: g.grantedBy,
        createdAt: g.createdAt,
        expiresAt: g.expiresAt ?? null,
        revokedAt: g.revokedAt ?? null,
        usedTableId: g.usedTableId ?? null,
        usedAt: g.usedAt ?? null,
        ...(table ? { tableTitle: table.title } : {}),
        state: state(g, table?.status, now),
      };
    });
  }
  /** Grants of this user in effect now: unused and still valid, or used on a table not ended. */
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
  /** Open hosting is on for this deployment and the module supports it. */
  const openIn = (module: string) => !!options.openHosting && !!tables.module(module)?.openHosting;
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
      if (prior.tableId) await finishMove(prior);
      return { grant: prior, replayed: true };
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
    if (!table) throw new ApiError(404, "GRANT_TABLE_NOT_FOUND", "这个模块里没有这张桌。");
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
    await module.transferHost(table._id, { id: user._id, displayName: user.displayName });
    return { grant, replayed: false };
  }
  /** Moves a "host this table" grant's table to its grantee unless that is done or moot. */
  async function finishMove(g: GrantDoc) {
    const module = tables.module(g.module);
    if (!module || !g.usedTableId) return;
    const table = await tables.refresh(g.module, g.usedTableId);
    if (!table || table.status === "ended" || table.hostIds.includes(g.userId)) return;
    const user = await users.findOne({ _id: g.userId });
    if (user) await module.transferHost(table._id, { id: user._id, displayName: user.displayName });
  }

  return {
    collection: grants,
    views,
    effective,
    /**
     * Platform GMs; holders of an unused "start one" grant in this module; and, with open
     * hosting on, everyone in a module that supports it.
     */
    async canLaunch(user: AuthUser, module: string) {
      if (isPlatformGm(user) || openIn(module)) return true;
      return !!(await grants.findOne({ userId: user.id, module, ...unused(new Date()) }));
    },
    async launchModules(user: AuthUser, modules: readonly string[]) {
      const result: string[] = [];
      for (const module of modules)
        if (tables.module(module) && (await this.canLaunch(user, module))) result.push(module);
      return result;
    },
    /**
     * How a non-GM starts a table: takes one unused "start one" grant for the new table's id
     * before the table is written. Returns null when the user holds none. Platform GMs, and
     * everyone under open hosting, need no grant and use none.
     */
    async useLaunchGrant(user: AuthUser, module: string, tableId: string) {
      if (isPlatformGm(user) || openIn(module)) return { needed: false as const };
      const now = new Date();
      const used = await grants.findOneAndUpdate(
        { userId: user.id, module, ...unused(now) },
        { $set: { usedTableId: tableId, usedAt: now } },
        { sort: { createdAt: 1 }, returnDocument: "after" },
      );
      return used ? { needed: true as const, grant: used } : null;
    },
    /** Gives back a grant whose table could not be written. */
    async releaseLaunchGrant(grantId: string, tableId: string) {
      await grants.updateOne(
        { _id: grantId, tableId: null, usedTableId: tableId },
        { $unset: { usedTableId: "", usedAt: "" } },
      );
    },
    /** Platform GMs, and holders of a grant in effect in this module. */
    async canReadGmMaterial(user: AuthUser, module: string) {
      return isPlatformGm(user) || (await effective(user.id, module)).length > 0;
    },
    /** May act as a host somewhere in this module (e.g. keep a keeper's own music login). */
    async canHostIn(user: AuthUser, module: string) {
      return isPlatformGm(user) || openIn(module) || (await effective(user.id, module)).length > 0;
    },
    create,
    async list(query: z.infer<typeof grantQuerySchema>) {
      const list = await grants
        .find({
          ...(query.userId ? { userId: query.userId } : {}),
          ...(query.module ? { module: query.module } : {}),
        })
        .sort({ createdAt: -1, _id: -1 })
        .limit(500)
        .toArray();
      const all = await views(list);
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
     * After the modules start: gives back "start one" grants whose table was never written, and
     * finishes moving tables to grantees where a restart interrupted the move.
     */
    async reconcile(log: (err: unknown, message: string) => void) {
      for await (const g of grants.find({ usedTableId: { $exists: true } })) {
        const module = tables.module(g.module);
        if (!module) continue;
        try {
          if (g.tableId) await finishMove(g);
          else if (!(await tables.refresh(g.module, g.usedTableId!)))
            await this.releaseLaunchGrant(g._id, g.usedTableId!);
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
    const [view] = await grants.views([grant]);
    return reply.code(replayed ? 200 : 201).send({ data: view });
  });
  app.get("/api/v1/grants", async (req) => {
    platformGm(req.user);
    return { data: await grants.list(grantQuerySchema.parse(req.query ?? {})) };
  });
  app.delete("/api/v1/grants/:id", async (req) => {
    platformGm(req.user);
    const { id } = z.object({ id: z.string().min(1).max(100) }).parse(req.params);
    const [view] = await grants.views([await grants.revoke(req.user, id)]);
    return { data: view };
  });
}
