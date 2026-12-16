import type { FastifyInstance } from "fastify";
import { MongoServerError, type Db } from "mongodb";
import { gzipSync, gunzipSync } from "node:zlib";
import { z } from "zod";
import { resolveTableFeatures } from "../sdk/table-features.js";
import type { TableProjection, TableService } from "./tables.js";
import type { GenericTables } from "./generic-tables.js";
import type { AnyModule } from "../sdk/index.js";
import type { AuthUser } from "./accounts.js";
import { ApiError } from "./errors.js";
import { apply } from "./tactical-actions.js";
import { project } from "./tactical-view.js";
import { sceneDigest, type SceneDigest } from "./scene-chat.js";
import {
  blankGame,
  permitted,
  tacticalRequest,
  type Context,
  type Game,
} from "./tactical-model.js";

export type StoredMap = {
  _id: string;
  module: string;
  version: number;
  data: Buffer;
  /** Written with every version; maps saved before scene channels have none (and none on). */
  chat?: SceneDigest;
};
const changed = () => new ApiError(409, "TACTICAL_VERSION", "战棋已更新，已重新读取，请重试。");
type Deps = {
  tables: TableService;
  generic: GenericTables;
  /** A running module, by id. */
  module: (id: string) => AnyModule | undefined;
  instance: (m: AnyModule) => unknown;
  notify: (module: string, id: string) => Promise<void>;
};
export const tacticalMaps = (db: Db) => db.collection<StoredMap>("tableTacticalMaps");
/** The tactical cards at a table, as its module gives them. */
export async function tacticalCards(
  deps: Pick<Deps, "generic" | "instance">,
  module: AnyModule,
  table: TableProjection,
) {
  const generic = module.tables.generic ? await deps.generic.table(table.id) : undefined;
  return (
    (await module.tables.tacticalCards?.(deps.instance(module), table, generic)) ??
    table.participantIds.map((owner) => ({ id: `player:${owner}`, name: "玩家", owner }))
  );
}
export function registerTactical(app: FastifyInstance, db: Db, deps: Deps) {
  const maps = tacticalMaps(db);
  async function context(id: string, user: AuthUser) {
    const seat = await deps.tables.seats(id);
    if (!seat) throw new ApiError(404, "TABLE_NOT_FOUND", "没有找到这张桌。");
    const module = deps.module(seat.module);
    if (!module?.tables.features?.tacticalMap)
      throw new ApiError(404, "TACTICAL_DISABLED", "该模块没有启用战棋。");
    const access = seat.of(user);
    permitted(access.host || access.member);
    const { table } = seat;
    const cards = await tacticalCards(deps, module, table);
    const c: Context = {
      user: user.id,
      host: access.host,
      active: table.status === "active",
      ended: table.status === "ended",
      players: table.participantIds,
      cards,
      policy: module.tables.tactical ?? {},
      sceneChat: resolveTableFeatures(module.tables).sceneChat,
    };
    return { table, c };
  }
  async function load(id: string, module: string, c: Context) {
    const saved = await maps.findOne({ _id: id, module }, { promoteBuffers: true });
    const g: Game = saved ? JSON.parse(gunzipSync(saved.data).toString()) : blankGame(c.policy);
    g.settings.sceneChat ??= false;
    // A withdrawn seat no longer grants control, vision or a place in the initiative list.
    g.tokens = g.tokens.filter((t) => t.manual || c.cards.some((v) => v.id === t.id));
    g.designs = g.designs.filter((d) => c.cards.some((card) => card.id === d.id));
    for (const d of g.designs) {
      const card = c.cards.find((v) => v.id === d.id);
      if (d.fromInventory && d.lamp && !card?.equipment?.includes(d.lamp.name)) {
        d.approved = false;
        d.on = false;
      }
    }
    if (g.turnId && !g.tokens.some((t) => t.id === g.turnId)) g.turnId = g.tokens[0]?.id;
    return g;
  }
  const idOf = (p: unknown) => z.object({ id: z.string().min(1).max(64) }).parse(p).id;
  app.get("/api/v1/tables/:id/tactical", async (req) => {
    const id = idOf(req.params);
    const { table, c } = await context(id, req.user);
    return { data: project(await load(id, table.module, c), c) };
  });
  app.post("/api/v1/tables/:id/tactical", { bodyLimit: 12 * 1024 * 1024 }, async (req) => {
    const id = idOf(req.params);
    const { table, c } = await context(id, req.user);
    permitted(table.status === "recruiting" || c.active);
    const { version, action } = tacticalRequest.parse(req.body);
    const g = await load(id, table.module, c);
    if (g.version !== version) throw changed();
    apply(g, action, c);
    const json = JSON.stringify(g);
    if (Buffer.byteLength(json) > 32 * 1024 * 1024)
      throw new ApiError(413, "TACTICAL_FULL", "本桌地图与探索记录超过 32 MB。");
    const data = gzipSync(json, { level: 1 });
    if (data.length > 14 * 1024 * 1024)
      throw new ApiError(413, "TACTICAL_FULL", "战棋素材过大，请精简地图或棋子。");
    const latest = await deps.tables.seats(id);
    if (
      !latest ||
      latest.module !== table.module ||
      latest.table.status !== table.status ||
      latest.table.version !== table.version ||
      latest.of(req.user).host !== c.host ||
      (!c.host && !latest.of(req.user).member)
    )
      throw changed();
    try {
      const saved = await maps.updateOne(
        { _id: id, module: table.module, version },
        { $set: { data, version: g.version, chat: sceneDigest(g) } },
        { upsert: version === 0 },
      );
      if (!saved.matchedCount && !saved.upsertedCount) throw changed();
    } catch (e) {
      if (e instanceof MongoServerError && e.code === 11000) throw changed();
      throw e;
    }
    void deps.notify(table.module, id).catch((e) => app.log.error(e));
    return { data: project(g, c) };
  });
}
