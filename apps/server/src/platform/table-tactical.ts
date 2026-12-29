import type { FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { BSON, MongoServerError, type Db } from "mongodb";
import { gzipSync, gunzipSync } from "node:zlib";
import { z } from "zod";
import { resolveTableFeatures } from "../sdk/table-features.js";
import type { TableProjection, TableService } from "./tables.js";
import type { GenericTable, GenericTables } from "./generic-tables.js";
import type { AnyModule } from "../sdk/index.js";
import type { AuthUser } from "./accounts.js";
import { ApiError } from "./errors.js";
import { chapterMapRequest, chapterMapService } from "./chapter-maps.js";
import { apply } from "./tactical-actions.js";
import { compileSetup, tacticalSetupRequest } from "./tactical-setup.js";
import type { ScenarioStudio } from "./scenario-studio.js";
import { project } from "./tactical-view.js";
import { sceneDigest, type SceneDigest } from "./scene-chat.js";
import {
  completePendingAction,
  controlEvent,
  hasPendingExhaust,
  hasPendingToken,
  initializeAddedSceneVariables,
  isMovementLocked,
  moveAnimationDurationMs,
  nextWaitDelayMs,
  normalizeStoredTacticalEvents,
  nextPendingAction,
  projectTacticalEvents,
  projectTacticalVariables,
  resetTacticalVariableValues,
  settleNextLocalEventStep,
  settleAutomaticTriggers,
  settleManualTrigger,
  tacticalEventControlRequest,
  tacticalEventDefinitionRequest,
  tacticalEventPreviewRequest,
  tacticalEventTriggerRequest,
  tacticalEventTriggerKey,
  tacticalVariableDefinitionRequest,
  validateTacticalEventActions,
  validateTacticalEventConfiguration,
  type StoredTacticalEvents,
  type TacticalEventAudience,
  type TacticalEventRun,
} from "./tactical-events.js";
import {
  blankGame,
  cell,
  actions,
  permitted,
  requireRule,
  tacticalRequest,
  type Action,
  type Context,
  type Game,
} from "./tactical-model.js";

export type StoredMap = {
  _id: string;
  module: string;
  version: number;
  data: Buffer;
  /** Stable for a chapter map across visits. No instance denotes the original board. */
  instanceId?: string;
  place?: { key: string; name: string };
  /** Versions at entry. Timers and idempotent event replays cannot cross visits. */
  activation?: number;
  eventFloor?: number;
  /** Written with every version; maps saved before scene channels have none (and none on). */
  chat?: SceneDigest;
  /** Event and variable definitions plus their transactional progress belong to this table's map record. */
  events?: StoredTacticalEvents;
};
const changed = () => new ApiError(409, "TACTICAL_VERSION", "战棋已更新，已重新读取，请重试。");
type Deps = {
  studio: Pick<ScenarioStudio, "enabled" | "loadChapterSetup" | "chapterMaps">;
  tables: TableService;
  generic: GenericTables;
  /** A running module, by id. */
  module: (id: string) => AnyModule | undefined;
  instance: (m: AnyModule) => unknown;
  notify: (module: string, id: string) => Promise<void>;
};
export const tacticalMaps = (db: Db) => db.collection<StoredMap>("tableTacticalMaps");

function encodeGame(game: Game) {
  const json = JSON.stringify(game);
  if (Buffer.byteLength(json) > 32 * 1024 * 1024)
    throw new ApiError(413, "TACTICAL_FULL", "本桌地图与探索记录超过 32 MB。");
  const data = gzipSync(json, { level: 1 });
  if (data.length > 14 * 1024 * 1024)
    throw new ApiError(413, "TACTICAL_FULL", "战棋素材过大，请精简地图或棋子。");
  return { data, version: game.version, chat: sceneDigest(game) };
}

// Only transient cues are scoped to the audience. The actual move, pose, weather and map
// edits are committed even when the host skips the performance; sight still filters them.
function applyEventAction(
  game: Game,
  action: Action,
  c: Context,
  run: TacticalEventRun,
  audience: TacticalEventAudience,
) {
  const skip = run.skipPresentation;
  const viewers = { audience, visibleTo: skip ? [] : run.visibleTo };
  const effectBefore =
    action.op === "cell" ? game.scenes.find((s) => s.id === action.scene)?.effectId : undefined;
  apply(game, action, c);
  if (action.op === "weather" || action.op === "cell") {
    const scene = game.scenes.find((s) => s.id === action.scene)!;
    if (action.op === "weather" && action.effect !== "none" && !skip) scene.effectId = randomUUID();
    if (action.op === "cell" && scene.effectId === effectBefore) return;
    if (skip) delete scene.effectId;
    scene.effectViewers = viewers;
  } else if (action.op === "move") {
    const token = game.tokens.find((t) => t.id === action.id)!;
    if (skip) {
      delete token.from;
      delete token.moveSpeed;
    } else if (token.from) token.walkViewers = viewers;
  } else if (action.op === "emotion" && action.jump) {
    const token = game.tokens.find((t) => t.id === action.id)!;
    if (skip) delete token.jumpId;
    else token.jumpViewers = viewers;
  }
}
/** The tactical cards at a table, as its module gives them. */
export async function tacticalCards(
  deps: Pick<Deps, "generic" | "instance">,
  module: AnyModule,
  table: TableProjection,
) {
  const generic = module.tables.generic ? await deps.generic.table(table.id) : undefined;
  return cardsFor(module, deps.instance, table, generic);
}
async function cardsFor(
  module: AnyModule,
  instance: Deps["instance"],
  table: TableProjection,
  generic?: GenericTable,
) {
  return (
    (await module.tables.tacticalCards?.(instance(module), table, generic)) ??
    table.participantIds.map((owner) => ({ id: `player:${owner}`, name: "玩家", owner }))
  );
}

function seatedGame(saved: StoredMap, cards: Context["cards"]): Game {
  const game: Game = JSON.parse(gunzipSync(saved.data).toString());
  // A withdrawn seat no longer grants control, vision or a place in the initiative list.
  game.tokens = game.tokens.filter((t) => t.manual || cards.some((v) => v.id === t.id));
  game.settings.sceneChat ??= false;
  game.designs = game.designs.filter((d) => cards.some((card) => card.id === d.id));
  for (const d of game.designs) {
    const card = cards.find((v) => v.id === d.id);
    if (d.fromInventory && d.lamp && !card?.equipment?.includes(d.lamp.name)) {
      d.approved = false;
      d.on = false;
    }
  }
  if (game.turnId && !game.tokens.some((t) => t.id === game.turnId))
    game.turnId = game.tokens[0]?.id;
  return game;
}

function viewerContext(
  module: AnyModule,
  table: TableProjection,
  cards: Context["cards"],
  user: string,
  host: boolean,
): Context {
  return {
    user,
    host,
    active: table.status === "active",
    ended: table.status === "ended",
    players: table.participantIds,
    cards,
    policy: module.tables.tactical ?? {},
    sceneChat: resolveTableFeatures(module.tables).sceneChat,
  };
}

type BoardDeps = Pick<Deps, "tables" | "generic" | "instance">;

async function moduleGame(db: Db, deps: BoardDeps, module: AnyModule, id: string, viewer?: string) {
  if (typeof id !== "string" || !id || !module.tables.features?.tacticalMap) return null;
  const saved = await tacticalMaps(db).findOne(
    { _id: id, module: module.id },
    { promoteBuffers: true, projection: { data: 1, version: 1 } },
  );
  if (!saved) return null;
  const seat = await deps.tables.seats(id);
  if (!seat || seat.module !== module.id || seat.table.module !== module.id || seat.table.id !== id)
    return null;
  const { table } = seat;
  const host = viewer !== undefined && table.hostIds.includes(viewer);
  if (viewer !== undefined && !host && !table.participantIds.includes(viewer)) return null;
  const cards = await tacticalCards(deps, module, table);
  const game = seatedGame(saved, cards);
  if (!game.settings.enabled || !game.scenes.length) return null;
  return { game, table, cards, host, version: saved.version };
}

/** A module can consult its own card positions, never the map or another module's table. */
export async function moduleBoard(db: Db, deps: BoardDeps, module: AnyModule, id: string) {
  const board = await moduleGame(db, deps, module, id);
  if (!board) return null;
  return {
    version: board.version,
    tokens: board.game.tokens
      .filter((t) => !t.manual)
      .map((t) => ({
        id: t.id,
        scene: t.scene,
        ...cell(t),
        hidden: !!t.hidden,
      })),
  };
}

/** Manual pawns can grant sight but are not card targets. Apply the same view as the map route. */
export async function moduleVisibleTokens(
  db: Db,
  deps: BoardDeps,
  module: AnyModule,
  id: string,
  userId: string,
) {
  if (typeof userId !== "string" || !userId) return null;
  const board = await moduleGame(db, deps, module, id, userId);
  if (!board) return null;
  const { game, table, cards, host, version } = board;
  const view = project(game, viewerContext(module, table, cards, userId, host));
  const visible = new Set(view.scenes.flatMap((scene) => scene.pawns.map((pawn) => pawn.id)));
  return {
    version,
    ids: game.tokens.filter((t) => !t.manual && visible.has(t.id)).map((t) => t.id),
  };
}

/** Check the exact roster the generic table is about to freeze, while the host can still rebind. */
export async function validateTacticalStart(
  db: Db,
  module: AnyModule,
  instance: Deps["instance"],
  table: TableProjection,
  generic: GenericTable,
) {
  if (!module.tables.features?.tacticalMap) return;
  const saved = await tacticalMaps(db).findOne(
    { _id: table.id, module: table.module, "events.definitions.0": { $exists: true } },
    { promoteBuffers: true },
  );
  if (!saved?.events) return;
  const game = seatedGame(saved, await cardsFor(module, instance, table, generic));
  const events = normalizeStoredTacticalEvents(saved.events);
  try {
    validateTacticalEventConfiguration(
      events.definitions,
      events.variableDefinitions,
      game,
      module.tables.tactical,
    );
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    throw new ApiError(
      409,
      error.code,
      "桌内角色、地图或规则已变化。请核对角色位，重新发布地图与事件后再开团。",
    );
  }
}

function settlePreviewEvents(
  current: StoredTacticalEvents | undefined,
  game: Game,
  context: Context,
  tableId: string,
  at: string,
) {
  let state = normalizeStoredTacticalEvents(current);

  for (let attempt = 0; attempt < 4096; attempt++) {
    for (const run of state.runs) if (run.status === "running") run.skipPresentation = true;
    const localStep = settleNextLocalEventStep(state, game, context, at);
    if (localStep) {
      state = localStep;
      continue;
    }

    const pending = nextPendingAction(state, tableId);
    if (!pending) return state;
    const before = structuredClone(game);
    if (pending.step.kind === "tactical_action") apply(game, pending.step.action, context);
    const completed = completePendingAction(state, pending.event.id, pending.step.id);
    if (!completed) continue;
    state =
      pending.step.kind === "tactical_action"
        ? settleAutomaticTriggers(completed, before, game, pending.step.action, context, at).state
        : completed;
  }

  throw new ApiError(409, "TACTICAL_EVENT_LIMIT", "预演超过单次事件执行步数上限。");
}

export function registerTactical(app: FastifyInstance, db: Db, deps: Deps) {
  const maps = tacticalMaps(db);
  const chapterMap = chapterMapService(db, maps, encodeGame);
  const scheduledPumps = new Map<string, ReturnType<typeof setTimeout>>();
  function schedulePump(
    id: string,
    moduleId: string,
    state: StoredTacticalEvents | undefined,
    activation?: number,
  ) {
    const key = `${moduleId}:${id}`;
    const existing = scheduledPumps.get(key);
    if (existing) {
      clearTimeout(existing);
      scheduledPumps.delete(key);
    }
    const delay = nextWaitDelayMs(state);
    if (delay === undefined) return;
    const timer = setTimeout(
      () => {
        scheduledPumps.delete(key);
        void pumpEventActions(id, moduleId, activation).catch((error) =>
          app.log.error({ error, tableId: id, module: moduleId }, "Scheduled event pump failed"),
        );
      },
      Math.max(20, delay),
    );
    timer.unref();
    scheduledPumps.set(key, timer);
  }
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
    const c = viewerContext(module, table, cards, user.id, access.host);
    return { table, c, module };
  }
  async function loadStored(id: string, module: string, c: Context) {
    const saved = await maps.findOne({ _id: id, module }, { promoteBuffers: true });
    const g = saved ? seatedGame(saved, c.cards) : blankGame(c.policy);
    return { saved, game: g };
  }
  // The map, scene chat and event cursor share one document. A simultaneous change to
  // either revision must invalidate the whole write, including the first installation.
  async function saveGame(
    user: AuthUser,
    table: TableProjection,
    c: Context,
    saved: StoredMap | null,
    game: Game,
    events?: StoredTacticalEvents,
  ) {
    const { id, module } = table;
    const update = { ...encodeGame(game), ...(events ? { events } : {}) };
    if (
      BSON.calculateObjectSize({ ...update, events: events ?? saved?.events }) >
      16 * 1024 * 1024 - 65536
    )
      throw new ApiError(413, "TACTICAL_FULL", "战棋素材过大，请精简地图或棋子。");
    const latest = await deps.tables.seats(id);
    if (
      !latest ||
      latest.module !== module ||
      latest.table.status !== table.status ||
      latest.table.version !== table.version ||
      latest.of(user).host !== c.host ||
      (!c.host && !latest.of(user).member)
    )
      throw changed();
    const filter = {
      _id: id,
      module,
      version: saved?.version ?? 0,
      ...(saved?.events
        ? { "events.revision": saved.events.revision }
        : { events: { $exists: false } }),
    };
    try {
      const result = await maps.updateOne(filter, { $set: update }, { upsert: !saved });
      if (!result.matchedCount && !result.upsertedCount) throw changed();
    } catch (error) {
      if (error instanceof MongoServerError && error.code === 11000) throw changed();
      throw error;
    }
  }
  async function pumpEventActions(id: string, moduleId: string, activation?: number) {
    for (let attempt = 0; attempt < 512; attempt++) {
      const seat = await deps.tables.seats(id);
      const module = seat && deps.module(seat.module);
      if (!seat || seat.module !== moduleId || seat.table.status !== "active" || !module) return;
      const c: Context = {
        user: "",
        host: true,
        active: true,
        players: seat.table.participantIds,
        cards: await tacticalCards(deps, module, seat.table),
        policy: module.tables.tactical ?? {},
        sceneChat: resolveTableFeatures(module.tables).sceneChat,
      };
      const { saved, game } = await loadStored(id, moduleId, c);
      if (!saved?.events || saved.activation !== activation) return;
      const current = normalizeStoredTacticalEvents(saved.events);
      const localStep = settleNextLocalEventStep(current, game, c, undefined, (error, run) => {
        app.log.warn(
          { error, tableId: id, eventId: run.eventId, stepId: run.plan[run.cursor] },
          "Paused tactical event after a deterministic local step error",
        );
      });
      if (localStep) {
        const result = await maps.updateOne(
          {
            _id: id,
            module: moduleId,
            version: saved.version,
            "events.revision": current.revision,
          },
          { $set: { events: localStep } },
        );
        if (result.matchedCount) await deps.notify(moduleId, id);
        continue;
      }
      const pending = nextPendingAction(current, id);
      if (!pending) {
        schedulePump(id, moduleId, current, activation);
        return;
      }
      if (pending.step.kind === "tactical_action") {
        const before = structuredClone(game);
        try {
          applyEventAction(game, pending.step.action, c, pending.run, pending.event.audience);
        } catch (error) {
          if (!(error instanceof ApiError)) throw error;
          const paused = controlEvent(current, pending.event.id, "pause");
          const result = await maps.updateOne(
            {
              _id: id,
              module: moduleId,
              version: saved.version,
              "events.revision": current.revision,
            },
            { $set: { events: paused } },
          );
          if (result.matchedCount) {
            app.log.warn(
              { error, tableId: id, eventId: pending.event.id, stepId: pending.step.id },
              "Paused tactical event after a deterministic action error",
            );
            await deps.notify(moduleId, id);
          }
          continue;
        }
        const moveDelayMs = pending.run.skipPresentation
          ? 0
          : moveAnimationDurationMs(before, game, pending.step.action);
        const waitUntil =
          moveDelayMs > 0 ? new Date(Date.now() + moveDelayMs).toISOString() : undefined;
        const completed = completePendingAction(
          current,
          pending.event.id,
          pending.step.id,
          waitUntil,
        );
        if (!completed) continue;
        const automatic = settleAutomaticTriggers(completed, before, game, pending.step.action, c);
        const result = await maps.updateOne(
          {
            _id: id,
            module: moduleId,
            version: saved.version,
            "events.revision": current.revision,
          },
          {
            $set: {
              ...encodeGame(game),
              events: automatic.state,
            },
          },
        );
        if (result.matchedCount) {
          await deps.notify(moduleId, id);
          schedulePump(id, moduleId, automatic.state, activation);
        }
        continue;
      }
      const actionHandler = module.tables.tacticalEventAction;
      if (!actionHandler) return;
      await actionHandler(deps.instance(module), seat.table, {
        eventId: pending.event.id,
        stepId: pending.step.id,
        action: pending.step.action,
        payload: pending.step.payload,
        idempotencyKey: pending.idempotencyKey,
      });
      const next = completePendingAction(current, pending.event.id, pending.step.id);
      if (!next) continue;
      const updated = await maps.updateOne(
        { _id: id, module: moduleId, "events.revision": current.revision },
        { $set: { events: next } },
      );
      if (updated.matchedCount) await deps.notify(moduleId, id);
    }
  }
  const idOf = (p: unknown) => z.object({ id: z.string().min(1).max(64) }).parse(p).id;
  app.route({
    method: ["GET", "POST"],
    url: "/api/v1/tables/:id/chapter-maps",
    bodyLimit: 64 * 1024,
    async handler(req, reply) {
      reply.header("Cache-Control", "private, no-store");
      const id = idOf(req.params);
      const { table, c, module } = await context(id, req.user);
      permitted(
        c.host && c.active && module.capabilities.includes(`${table.module}.chapter-maps-v1`),
      );
      const body = req.method === "POST" ? chapterMapRequest.parse(req.body) : undefined;
      const chapter = await deps.studio.chapterMaps(req.user.id, id, table.module);
      const data = await chapterMap(table, c, chapter, await loadStored(id, table.module, c), body);
      if (body) {
        schedulePump(id, table.module, undefined);
        void deps.notify(table.module, id).catch((e) => app.log.error(e));
      }
      return { data };
    },
  });
  app.get("/api/v1/tables/:id/tactical", async (req) => {
    const id = idOf(req.params);
    const { table, c } = await context(id, req.user);
    const { saved, game } = await loadStored(id, table.module, c);
    return {
      data: project(game, { ...c, movementLocked: isMovementLocked(saved?.events) }),
    };
  });
  app.get("/api/v1/tables/:id/tactical-events", async (req) => {
    const id = idOf(req.params);
    const { table, c } = await context(id, req.user);
    const { saved, game } = await loadStored(id, table.module, c);
    return { data: projectTacticalEvents(normalizeStoredTacticalEvents(saved?.events), c, game) };
  });
  app.get("/api/v1/tables/:id/tactical-variables", async (req) => {
    const id = idOf(req.params);
    const { table, c } = await context(id, req.user);
    permitted(c.host);
    const { saved, game } = await loadStored(id, table.module, c);
    const variables = projectTacticalVariables(normalizeStoredTacticalEvents(saved?.events), game);
    return { data: variables };
  });
  app.put("/api/v1/tables/:id/tactical-setup", { bodyLimit: 12 * 1024 * 1024 }, async (req) => {
    const id = idOf(req.params);
    const { table, c } = await context(id, req.user);
    permitted(c.host && table.status === "recruiting");
    const body = tacticalSetupRequest.parse(req.body);
    const { saved, game } = await loadStored(id, table.module, c);
    if (game.version !== body.version) throw changed();
    if ((saved?.events?.revision ?? 0) !== body.revision)
      throw new ApiError(409, "TACTICAL_EVENT_VERSION", "事件配置已更新，请重新读取。");
    if (saved?.events?.runs.length)
      throw new ApiError(409, "TACTICAL_EVENT_LOCKED", "已有事件触发，不能再替换本桌事件配置。");
    if ("resourceId" in body && !deps.studio.enabled(table.module))
      throw new ApiError(409, "STUDIO_MODULE", "该模块未启用剧本工作室。");
    const setup =
      "setup" in body
        ? body.setup
        : await deps.studio.loadChapterSetup(req.user.id, id, table.module, body.resourceId);
    const next = compileSetup(setup, body.bindings, game, c, body.revision);
    await saveGame(req.user, table, c, saved, next.game, next.events);
    void deps.notify(table.module, id).catch((error) => app.log.error(error));
    return { data: project(next.game, c) };
  });
  app.put("/api/v1/tables/:id/tactical-events", { bodyLimit: 1024 * 1024 }, async (req) => {
    const id = idOf(req.params);
    const { table, c, module } = await context(id, req.user);
    permitted(c.host);
    permitted(table.status === "recruiting");
    const body = tacticalEventDefinitionRequest.parse(req.body);
    validateTacticalEventActions(body.events, !!module.tables.tacticalEventAction);
    const { saved, game } = await loadStored(id, table.module, c);
    const current = normalizeStoredTacticalEvents(saved?.events);
    if (body.revision !== current.revision)
      throw new ApiError(409, "TACTICAL_EVENT_VERSION", "事件配置已更新，请重新读取。");
    if (current.runs.length)
      throw new ApiError(409, "TACTICAL_EVENT_LOCKED", "已有事件触发，不能再替换本桌事件配置。");
    validateTacticalEventConfiguration(body.events, current.variableDefinitions, game, c.policy);
    const latest = await deps.tables.seats(id);
    if (
      !latest ||
      latest.module !== table.module ||
      latest.table.status !== "recruiting" ||
      latest.table.version !== table.version ||
      !latest.of(req.user).host
    )
      throw changed();
    const next: StoredTacticalEvents = {
      ...current,
      revision: current.revision + 1,
      definitions: body.events,
      consumed: [],
      branches: {},
      runs: [],
    };
    const filter: Record<string, unknown> = {
      _id: id,
      module: table.module,
      version: saved?.version ?? 0,
    };
    if (saved?.events) filter["events.revision"] = saved.events.revision;
    else filter.events = { $exists: false };
    try {
      const result = await maps.updateOne(
        filter,
        {
          $set: { events: next },
          $setOnInsert: {
            data: gzipSync(JSON.stringify(game), { level: 1 }),
            version: 0,
            chat: sceneDigest(game),
          },
        },
        { upsert: !saved },
      );
      if (!result.matchedCount && !result.upsertedCount) throw changed();
    } catch (error) {
      if (error instanceof MongoServerError && error.code === 11000) throw changed();
      throw error;
    }
    void deps.notify(table.module, id).catch((error) => app.log.error(error));
    return { data: projectTacticalEvents(next, c) };
  });
  app.put("/api/v1/tables/:id/tactical-variables", { bodyLimit: 256 * 1024 }, async (req) => {
    const id = idOf(req.params);
    const { table, c } = await context(id, req.user);
    permitted(c.host);
    permitted(table.status === "recruiting");
    const body = tacticalVariableDefinitionRequest.parse(req.body);
    const { saved, game } = await loadStored(id, table.module, c);
    const current = normalizeStoredTacticalEvents(saved?.events);
    if (body.revision !== current.revision)
      throw new ApiError(409, "TACTICAL_EVENT_VERSION", "变量配置已更新，请重新读取。");
    if (current.runs.length)
      throw new ApiError(409, "TACTICAL_EVENT_LOCKED", "已有事件触发，不能再替换本桌变量配置。");
    validateTacticalEventConfiguration(current.definitions, body.variables, game, c.policy);
    const latest = await deps.tables.seats(id);
    if (
      !latest ||
      latest.module !== table.module ||
      latest.table.status !== "recruiting" ||
      latest.table.version !== table.version ||
      !latest.of(req.user).host
    )
      throw changed();
    const next = structuredClone(current);
    next.revision++;
    next.utcOffsetMinutes = body.utcOffsetMinutes;
    resetTacticalVariableValues(next, body.variables, game);
    const filter: Record<string, unknown> = {
      _id: id,
      module: table.module,
      version: saved?.version ?? 0,
    };
    if (saved?.events) filter["events.revision"] = current.revision;
    else filter.events = { $exists: false };
    try {
      const result = await maps.updateOne(
        filter,
        {
          $set: { events: next },
          $setOnInsert: {
            data: gzipSync(JSON.stringify(game), { level: 1 }),
            version: 0,
            chat: sceneDigest(game),
          },
        },
        { upsert: !saved },
      );
      if (!result.matchedCount && !result.upsertedCount) throw changed();
    } catch (error) {
      if (error instanceof MongoServerError && error.code === 11000) throw changed();
      throw error;
    }
    void deps.notify(table.module, id).catch((error) => app.log.error(error));
    return { data: projectTacticalVariables(next, game) };
  });
  app.post(
    "/api/v1/tables/:id/tactical-events/preview",
    { bodyLimit: 12 * 1024 * 1024 },
    async (req) => {
      const id = idOf(req.params);
      const { table, c } = await context(id, req.user);
      permitted(c.host);
      const body = tacticalEventPreviewRequest.parse(req.body);
      const { saved, game } = await loadStored(id, table.module, c);
      if (body.version !== game.version) throw changed();
      const action = actions.parse(body.action);
      const before = structuredClone(game);
      apply(game, action, c);
      const at = new Date().toISOString();
      const previewContext = { ...c, active: true };
      const triggered = settleAutomaticTriggers(
        saved?.events,
        before,
        game,
        action,
        previewContext,
        at,
      );
      const preview = settlePreviewEvents(triggered.state, game, previewContext, id, at);
      return {
        data: {
          preview: true,
          tactical: project(game, c),
          events: projectTacticalEvents(preview, c),
        },
      };
    },
  );
  app.post(
    "/api/v1/tables/:id/tactical-events/:eventId/trigger",
    { bodyLimit: 16 * 1024 },
    async (req) => {
      const id = idOf(req.params);
      const { table, c } = await context(id, req.user);
      permitted(c.host && table.status === "active");
      const eventId = z.object({ eventId: z.string().min(1).max(64) }).parse(req.params).eventId;
      const body = tacticalEventTriggerRequest.parse(req.body);
      const { saved, game } = await loadStored(id, table.module, c);
      if (body.revision < (saved?.eventFloor ?? 0)) throw changed();
      const current = saved?.events ? normalizeStoredTacticalEvents(saved.events) : undefined;
      if (!current) throw new ApiError(404, "TACTICAL_EVENT_NOT_FOUND", "没有找到这个事件。");
      const event = current.definitions.find((item) => item.id === eventId);
      if (!event?.triggers.some((item) => item.id === body.triggerId && item.type === "manual"))
        throw new ApiError(404, "TACTICAL_EVENT_NOT_FOUND", "没有找到这个手动触发条件。");
      const alreadySettled =
        current.consumed.includes(tacticalEventTriggerKey(eventId, body.triggerId)) ||
        current.runs.some((run) => run.eventId === eventId);
      if (alreadySettled) return { data: projectTacticalEvents(current, c) };
      if (body.revision !== current.revision)
        throw new ApiError(409, "TACTICAL_EVENT_VERSION", "事件状态已更新，请重新读取。");
      const result = settleManualTrigger(current, eventId, body.triggerId, c, game);
      if (!result.changed) return { data: projectTacticalEvents(result.state, c) };
      const savedResult = await maps.updateOne(
        {
          _id: id,
          module: table.module,
          version: saved?.version ?? 0,
          "events.revision": current.revision,
        },
        { $set: { events: result.state } },
      );
      if (!savedResult.matchedCount)
        throw new ApiError(409, "TACTICAL_EVENT_VERSION", "事件状态已更新，请重新读取。");
      await pumpEventActions(id, table.module, saved?.activation);
      void deps.notify(table.module, id).catch((error) => app.log.error(error));
      const latest = await maps.findOne({ _id: id, module: table.module });
      return { data: projectTacticalEvents(latest?.events, c) };
    },
  );
  app.post(
    "/api/v1/tables/:id/tactical-events/:eventId/control",
    { bodyLimit: 16 * 1024 },
    async (req) => {
      const id = idOf(req.params);
      const { table, c } = await context(id, req.user);
      permitted(c.host && table.status === "active");
      const eventId = z.object({ eventId: z.string().min(1).max(64) }).parse(req.params).eventId;
      const body = tacticalEventControlRequest.parse(req.body);
      const saved = await maps.findOne({ _id: id, module: table.module });
      const current = saved?.events ? normalizeStoredTacticalEvents(saved.events) : undefined;
      if (!current) throw new ApiError(404, "TACTICAL_EVENT_NOT_FOUND", "没有找到这个事件。");
      if (body.revision !== current.revision)
        throw new ApiError(409, "TACTICAL_EVENT_VERSION", "事件状态已更新，请重新读取。");
      const next = controlEvent(current, eventId, body.action);
      const result = await maps.updateOne(
        { _id: id, module: table.module, "events.revision": current.revision },
        { $set: { events: next } },
      );
      if (!result.matchedCount)
        throw new ApiError(409, "TACTICAL_EVENT_VERSION", "事件状态已更新，请重新读取。");
      await pumpEventActions(id, table.module, saved?.activation);
      void deps.notify(table.module, id).catch((error) => app.log.error(error));
      const latest = await maps.findOne({ _id: id, module: table.module });
      return { data: projectTacticalEvents(latest?.events, c) };
    },
  );
  app.post("/api/v1/tables/:id/tactical", { bodyLimit: 12 * 1024 * 1024 }, async (req) => {
    const id = idOf(req.params);
    const { table, c } = await context(id, req.user);
    permitted(table.status === "recruiting" || c.active);
    const { version, action } = tacticalRequest.parse(req.body);
    const { saved, game: g } = await loadStored(id, table.module, c);
    if (g.version !== version) throw changed();
    const locked = isMovementLocked(saved?.events);
    if (
      !c.host &&
      locked &&
      (action.op === "move" || action.op === "portal" || action.op === "face")
    )
      throw new ApiError(409, "TACTICAL_EVENT_LOCKED", "剧情演出进行中，暂时无法移动。");
    const before = structuredClone(g);
    apply(g, action, { ...c, movementLocked: locked });
    if (action.op === "manage" && action.remove)
      requireRule(!hasPendingToken(saved?.events, action.id), "尚有剧情需要这枚棋子，不能移除。");
    if (action.op === "settings" && g.settings.turn === "free")
      requireRule(
        !hasPendingExhaust(saved?.events),
        "尚有剧情需要耗尽本回合移动额度，不能切换为自由回合。",
      );
    const automatic = settleAutomaticTriggers(saved?.events, before, g, action, c);
    let eventsChanged = automatic.changed;
    let eventState = automatic.state;
    if (action.op === "publish" && saved?.events) {
      const currentEvents = normalizeStoredTacticalEvents(saved.events);
      validateTacticalEventConfiguration(
        currentEvents.definitions,
        currentEvents.variableDefinitions,
        g,
        c.policy,
      );
      eventState = structuredClone(automatic.state);
      eventsChanged = initializeAddedSceneVariables(eventState, g) || eventsChanged;
      if (eventsChanged && !automatic.changed) eventState.revision++;
    }
    await saveGame(req.user, table, c, saved, g, eventsChanged ? eventState : undefined);
    if (eventsChanged) await pumpEventActions(id, table.module, saved?.activation);
    void deps.notify(table.module, id).catch((e) => app.log.error(e));
    if (eventsChanged) {
      const latestMap = await loadStored(id, table.module, c);
      return {
        data: project(latestMap.game, {
          ...c,
          movementLocked: isMovementLocked(latestMap.saved?.events),
        }),
      };
    }
    return { data: project(g, { ...c, movementLocked: locked }) };
  });
  let recovering = false;
  const recoverPendingActions = async () => {
    if (recovering) return;
    recovering = true;
    try {
      const pending = maps.find(
        { "events.runs.status": "running" },
        { projection: { _id: 1, module: 1, activation: 1 } },
      );
      for await (const item of pending) {
        try {
          await pumpEventActions(item._id, item.module, item.activation);
        } catch (error) {
          app.log.error(
            { error, tableId: item._id, module: item.module },
            "Failed to recover table events",
          );
        }
      }
    } finally {
      recovering = false;
    }
  };
  const recoveryTimer = setInterval(() => {
    void recoverPendingActions().catch((error) => app.log.error(error));
  }, 2_000);
  recoveryTimer.unref();
  app.addHook("onClose", async () => {
    clearInterval(recoveryTimer);
    for (const timer of scheduledPumps.values()) clearTimeout(timer);
    scheduledPumps.clear();
  });
  void recoverPendingActions().catch((error) => app.log.error(error));
}
