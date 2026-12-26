import { randomUUID } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { BSON, MongoServerError, type Collection, type Db } from "mongodb";
import { z } from "zod";
import { ApiError } from "./errors.js";
import type { ScenarioStudio } from "./scenario-studio.js";
import type { StoredMap } from "./table-tactical.js";
import {
  normalizeStoredTacticalEvents,
  remapEventTracking,
  setEventTracking,
  type StoredTacticalEvents,
  type TacticalEventStep,
} from "./tactical-events.js";
import { requireRule, sceneKey, type Context, type Game } from "./tactical-model.js";
import { compileSetup } from "./tactical-setup.js";
import { explore } from "./tactical-view.js";

const counter = z.number().int().nonnegative();
export const chapterMapRequest = z.strictObject({
  progress: counter,
  version: counter,
  revision: counter,
  resourceId: z.string().min(1).max(256).nullable(),
  bindings: z.array(z.strictObject({ slotId: sceneKey, cardId: sceneKey })).max(128),
  confirm: z.literal(true),
});

type Request = z.infer<typeof chapterMapRequest>;
type Chapter = Awaited<ReturnType<ScenarioStudio["chapterMaps"]>>;
type Slot = { id: string; name: string };
type Bookmark = {
  _id: string;
  version: number;
  revision: number;
  paused: number;
  occupants: (Slot & { user: string })[];
  deployed: string[];
};
type Archive = Bookmark & { data: Buffer; events: StoredTacticalEvents; instanceId?: string };
type Board = { game: Game; saved: StoredMap | null };
type Encoder = (game: Game) => Pick<StoredMap, "version" | "data" | "chat">;

const conflict = () => new ApiError(409, "TACTICAL_VERSION", "地图或章节已变化，请重新预览。");
const original = "原桌沙盘";
const count = (events: StoredTacticalEvents | undefined, status: "paused" | "running") =>
  events?.runs.filter((r) => r.status === status).length ?? 0;

// A saved performance resumes from its cursor, never from its trigger. Retain the
// remainder of an in-flight delay, but not the old wall clock or one-shot animations.
function pause(events?: StoredTacticalEvents) {
  const state = normalizeStoredTacticalEvents(events);
  const now = Date.now();
  for (const run of state.runs) {
    if (run.status !== "running") continue;
    if (run.waitUntil) {
      run.pausedWaitMs = Math.max(0, Date.parse(run.waitUntil) - now);
      delete run.waitUntil;
    }
    run.status = "paused";
  }
  return state;
}

function remapActors(events: StoredTacticalEvents, ids: Map<string, string>) {
  const map = (id: string) => ids.get(id) ?? id;
  function visit(steps: TacticalEventStep[]) {
    for (const step of steps) {
      if (step.kind === "condition") {
        for (const branch of step.branches) visit(branch.steps);
        if (step.else) visit(step.else.steps);
      } else if (step.kind === "tactical_action") {
        const action = step.action;
        if ("id" in action) action.id = map(action.id);
        if ("ids" in action) action.ids = action.ids.map(map);
      }
    }
  }
  for (const event of events.definitions) {
    for (const trigger of event.triggers)
      if (trigger.type === "enter_scene" && trigger.ids) trigger.ids = trigger.ids.map(map);
    visit(event.steps);
  }
}

function missingSlots(archive: Bookmark, c: Context): Slot[] {
  return archive.occupants
    .filter(
      (old) =>
        archive.deployed.includes(old.id) &&
        !c.cards.some((card) => card.id === old.id && card.owner === old.user),
    )
    .map(({ id, name }) => ({ id, name }));
}

function restore(archive: Archive, c: Context, bindings: Request["bindings"]) {
  const game: Game = JSON.parse(gunzipSync(archive.data).toString());
  const events = normalizeStoredTacticalEvents(archive.events);
  const ids = new Map(bindings.map((b) => [b.slotId, b.cardId]));
  const missing = missingSlots(archive, c);
  requireRule(
    bindings.length === missing.length && missing.every((slot) => ids.has(slot.id)),
    "请逐一修复存档中已失效的角色位。",
  );
  const cards = new Map(c.cards.map((card) => [card.id, card]));
  const unchanged = new Set(
    archive.occupants.filter((old) => cards.get(old.id)?.owner === old.user).map((old) => old.user),
  );
  // Map positions are restorable, but discovery, a lent pawn, a private reveal
  // or an old audience must never migrate to another card on the same account.
  const retained = (user: string) => unchanged.has(user) && c.players.includes(user);
  game.memory = game.memory.filter((entry) => retained(entry.user));
  game.designs = game.designs.filter((d) => !ids.has(d.id) && cards.has(d.id));
  for (const room of game.scenes) {
    delete room.effectId;
    delete room.effectViewers;
    for (const item of room.privateItems ?? []) item.users = item.users.filter(retained);
  }
  for (const run of events.runs) run.visibleTo = run.visibleTo.filter(retained);
  for (const token of game.tokens) {
    delete token.from;
    delete token.walkViewers;
    delete token.moveSpeed;
    delete token.jumpId;
    delete token.jumpViewers;
    if (token.controller && !retained(token.controller)) delete token.controller;
    if (token.manual) continue;
    const replacement = ids.get(token.id);
    if (replacement) {
      const owner = cards.get(replacement)?.owner;
      requireRule(owner && c.players.includes(owner), "只能绑定当前在席的玩家卡。");
      token.id = replacement;
      delete token.controller;
    }
    const card = cards.get(token.id);
    if (card) token.name = card.name;
    delete token.override;
    delete token.down;
  }
  game.tokens = game.tokens.filter((token) => token.manual || cards.has(token.id));
  requireRule(
    new Set(game.tokens.map((t) => t.id)).size === game.tokens.length,
    "每个角色位必须绑定不同的本桌玩家卡。",
  );
  if (game.turnId) {
    game.turnId = ids.get(game.turnId) ?? game.turnId;
    if (!game.tokens.some((token) => token.id === game.turnId)) game.turnId = game.tokens[0]?.id;
  }
  if (ids.size) {
    remapActors(events, ids);
    remapEventTracking(events, ids);
  }
  return { game, events };
}

/** One durable slot per table/edition/chapter/resource. The active document is
 * always authoritative. An interrupted save can only leave a redundant copy of
 * the still-active slot; it cannot make a partially deployed board visible. */
export function chapterMapService(db: Db, maps: Collection<StoredMap>, encode: Encoder) {
  const archives = db.collection<Archive>("tableChapterMaps");
  return async function chapterMap(
    table: { id: string; module: string; version?: number },
    c: Context,
    chapter: Chapter,
    board: Board,
    body?: Request,
  ) {
    const { id, module } = table;
    const { progress, title } = chapter;
    const { saved, game } = board;
    const key = (resourceId: string | null) =>
      JSON.stringify([
        id,
        progress.releaseId,
        resourceId === null ? null : progress.chapterId,
        resourceId,
      ]);
    const hand = key(null);
    const source = saved?.place?.key ?? hand;
    const refs = new Map(chapter.maps.map((item) => [key(item.id), item]));
    const cards = c.cards.filter((card) => card.owner && c.players.includes(card.owner));
    const roster = cards.map(({ id, name, owner }) => ({ id, name, user: owner! }));
    const revision = saved?.events?.revision ?? 0;
    async function preview(active: StoredMap | null) {
      const slots = await archives
        .find(
          { _id: { $in: [hand, ...refs.keys()] } },
          { projection: { _id: 1, occupants: 1, deployed: 1, paused: 1 } },
        )
        .toArray();
      const byKey = new Map(slots.map((m) => [m._id, m]));
      return {
        progress: progress.version,
        version: active?.version ?? 0,
        revision: active?.events?.revision ?? 0,
        active: active?.place?.name ?? original,
        running: count(active?.events, "running"),
        choices: [hand, ...refs.keys()].map((slot) => {
          const asset = refs.get(slot);
          const here = slot === (active?.place?.key ?? hand);
          const record = byKey.get(slot);
          return {
            resourceId: asset?.id ?? null,
            name: asset?.name ?? original,
            mode: here ? "active" : record ? "restore" : "new",
            paused: here ? count(active?.events, "paused") : (record?.paused ?? 0),
            slots: here
              ? []
              : record
                ? missingSlots(record, c)
                : (asset?.setup.slots.map(({ id, name }) => ({ id, name })) ?? []),
          };
        }),
        cards: roster.map(({ id, name }) => ({ id, name })),
      };
    }
    if (!body) return preview(saved);
    if (
      body.progress !== progress.version ||
      body.version !== game.version ||
      body.revision !== revision
    )
      throw conflict();
    const dest = key(body.resourceId);
    if (dest === source) throw conflict();
    const asset = refs.get(dest);
    requireRule(dest === hand || asset, "请选择阅读章中带部署模板的地图。");
    const record = await archives.findOne({ _id: dest }, { promoteBuffers: true });
    if (!record && !asset) throw conflict();
    // Compile in isolation using the same portable setup rules as recruitment.
    // No live publish/settings operation is opened to a running table.
    const next = record
      ? restore(record, c, body.bindings)
      : compileSetup(asset!.setup, body.bindings, game, { ...c, active: false }, revision);
    if (!record && asset?.eventIds.length)
      setEventTracking(next.events, body.bindings, asset.eventIds);
    next.game.version = game.version + 1;
    next.events.revision = revision + 1;
    explore(next.game, c);
    const updated: StoredMap = {
      _id: id,
      module,
      ...encode(next.game),
      events: next.events,
      activation: next.game.version,
      eventFloor: next.events.revision,
      ...(asset && {
        instanceId: record?.instanceId ?? randomUUID(),
        place: { key: dest, name: `${title} · ${asset.name}` },
      }),
    };
    const events = pause(saved?.events);
    const backup: Archive = {
      _id: source,
      version: game.version,
      revision,
      events,
      paused: count(events, "paused"),
      data: saved?.data ?? encode(game).data,
      occupants: roster,
      deployed: game.tokens.filter((token) => !token.manual).map((token) => token.id),
      ...(saved?.instanceId && { instanceId: saved.instanceId }),
    };
    for (const doc of [updated, backup])
      if (BSON.calculateObjectSize(doc) > 16 * 1024 * 1024 - 65536)
        throw new ApiError(413, "TACTICAL_FULL", "地图存档过大，请先精简。");
    const ok = await chapter.reserve(
      { ...progress, tableId: id, hostId: c.user, tableVersion: table.version },
      async (until) => {
        const expected = {
          _id: id,
          module,
          version: game.version,
          ...(saved?.events ? { "events.revision": revision } : { events: { $exists: false } }),
          $expr: { $lt: ["$$NOW", until] },
        };
        try {
          // Seed an absent map without $expr in the upsert (MongoDB disallows it).
          if (!saved)
            await maps.updateOne(
              { _id: id, module },
              { $setOnInsert: encode(game) },
              { upsert: true },
            );
          if (!(await maps.findOne(expected, { projection: { _id: 1 } }))) throw conflict();
          // Never let a delayed writer replace a newer bookmark after a round trip.
          await archives.replaceOne(
            {
              _id: source,
              $or: [
                { version: { $lt: game.version } },
                { version: game.version, revision: { $lte: revision } },
              ],
            },
            backup,
            { upsert: true },
          );
          const result = await maps.replaceOne(expected, updated);
          if (!result.matchedCount) throw conflict();
        } catch (error) {
          if (error instanceof MongoServerError && error.code === 11000) throw conflict();
          throw error;
        }
      },
    );
    if (!ok)
      throw new ApiError(
        409,
        "TACTICAL_VERSION",
        "战斗或切图进行中，或主持与章节已变更，请重新预览。",
      );
    return preview(updated);
  };
}
