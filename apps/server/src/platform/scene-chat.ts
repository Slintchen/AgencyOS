import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { TacticalCard } from "../sdk/tactical.js";
import type { AuthUser } from "./accounts.js";
import { ApiError } from "./errors.js";
import type { TableAudience } from "./realtime.js";
import type { TableProjection, TableService } from "./tables.js";
import {
  cardOf,
  controller,
  factionName,
  sceneKey,
  type Context,
  type Game,
  type Token,
} from "./tactical-model.js";

// Channels beside the whole table's, on a table whose tactical map turned scene chat on. A message
// or roll may belong to one scene of the map, or to one faction of its tokens. It then carries that
// channel and, decided once when it was made, its audience: the players who were in the scene or
// the faction at that moment. Who may read it, everywhere it can be read (history, cursors, images,
// exports, push):
// - while running, only the active map's channels, even for hosts. Missing instance = manual map;
// - those who may read the table's secrets (its hosts, platform GMs who never played there): all
//   channels of that map, or all maps after the table ends;
// - a player in its audience, while the table runs, only while they are in that scene or faction;
//   once the table has ended, whatever they were in the audience of;
// - nobody else. A player who arrives later does not read what was said before, and one who was
//   disconnected still does: being there is the token's place, not the connection.
// A player is in the scenes where they have a visible token. Their faction is that of the tokens of
// their own characters, hidden or not; a player who only plays tokens handed to them has theirs.
// Factions have channels only while players are in at least two of them: with one faction its
// channel would be the whole table's.
// Turning the setting off stops new messages in either; those already there keep their readers.

export type SceneTag = { id: string; name: string };
/** What a message or roll of a channel carries; nothing on one for the whole table. */
export type ChannelFields = {
  /** Internal only. The original, hand-edited map and its legacy messages have no id. */
  mapInstanceId?: string;
  scene?: SceneTag;
  /** Instead of a scene: the faction it was said to. */
  faction?: string;
  /** Players it was said to. Never returned. */
  audience?: string[];
};
/** How one person reads the channels of one table. */
export type ChannelReader = {
  id: string;
  secrets: boolean;
  ended: boolean;
  mapInstanceId?: string;
  /** The scenes they have a visible token in now. */
  scenes: readonly string[];
  /** The factions they are in now. */
  factions: readonly string[];
};
export const sceneIdSchema = sceneKey;
/** Body fields naming the channel something goes to: one of them, or neither for the whole table. */
export const channelBody = {
  scene: sceneIdSchema.optional(),
  faction: factionName.optional(),
};
export type ChannelBody = { scene?: string; faction?: string };
/** Query parameters narrowing a history to one channel. */
export const channelQuery = { channel: z.literal("table").optional(), ...channelBody };
export type ChannelQuery = { channel?: "table" } & ChannelBody;

/** Whether it was said in a scene or to a faction, not to the whole table. */
export const hasChannel = (m: ChannelFields) => !!m.scene || m.faction !== undefined;
const mapScope = (mapInstanceId?: string) => (mapInstanceId ? { mapInstanceId } : {});
export const channelFields = (m: ChannelFields): ChannelFields =>
  m.scene
    ? { scene: m.scene, audience: m.audience ?? [], ...mapScope(m.mapInstanceId) }
    : m.faction !== undefined
      ? { faction: m.faction, audience: m.audience ?? [], ...mapScope(m.mapInstanceId) }
      : {};
/** The channel as every view of a message or roll shows it. */
export const channelView = (m: ChannelFields) => ({
  scene: m.scene ? { id: m.scene.id, name: m.scene.name } : null,
  faction: m.faction ?? null,
});
const wholeTable = { scene: { $exists: false }, faction: { $exists: false } };
/** The rule above as a query. */
export function readerFilter(reader: ChannelReader): Record<string, unknown> {
  if (reader.ended) return reader.secrets ? {} : { $or: [wholeTable, { audience: reader.id }] };
  const current = { mapInstanceId: reader.mapInstanceId ?? { $exists: false } };
  if (reader.secrets) return { $or: [wholeTable, current] };
  return {
    $or: [
      wholeTable,
      {
        ...current,
        audience: reader.id,
        $or: [
          { "scene.id": { $in: [...reader.scenes] } },
          { faction: { $in: [...reader.factions] } },
        ],
      },
    ],
  };
}
/** The rule above for a message or roll in hand. */
export function seesChannel(m: ChannelFields, reader: ChannelReader) {
  if (!hasChannel(m)) return true;
  if (!reader.ended && m.mapInstanceId !== reader.mapInstanceId) return false;
  return (
    reader.secrets ||
    (!!m.audience?.includes(reader.id) &&
      (reader.ended ||
        (m.scene ? reader.scenes.includes(m.scene.id) : reader.factions.includes(m.faction!))))
  );
}
export const channelFilter = (query: ChannelQuery): Record<string, unknown> =>
  query.scene
    ? { "scene.id": query.scene }
    : query.faction
      ? { faction: query.faction }
      : query.channel === "table"
        ? wholeTable
        : {};

/**
 * The channel the current request speaks in. Rolls drafted and system messages posted for that
 * table while it runs are stamped with it, so a module's command answers where it was typed.
 */
const speaking = new AsyncLocalStorage<{ tableId: string; fields: ChannelFields }>();
export const inChannel = <T>(tableId: string, fields: ChannelFields, task: () => Promise<T>) =>
  speaking.run({ tableId, fields }, task);
export function currentChannel(tableId: string | null): ChannelFields {
  const at = speaking.getStore();
  return at && at.tableId === tableId ? channelFields(at.fields) : {};
}

/** What the tactical map keeps beside its compressed data, so chat never has to unpack it. */
export type SceneDigest = {
  enabled: boolean;
  on: boolean;
  scenes: SceneTag[];
  tokens: (Pick<Token, "id" | "scene" | "hidden" | "manual" | "controller"> & {
    faction?: string;
  })[];
};
export const sceneDigest = (g: Game): SceneDigest => ({
  enabled: g.settings.enabled,
  on: !!g.settings.sceneChat,
  scenes: g.scenes.map(({ id, name }) => ({ id, name })),
  tokens: g.tokens.map(({ id, scene, hidden, manual, controller, faction }) => ({
    id,
    scene,
    hidden,
    faction,
    ...(manual ? { manual } : {}),
    ...(controller ? { controller } : {}),
  })),
});

export type SceneChat = ReturnType<typeof createSceneChat>;
type ChatMap = { module: string; instanceId?: string; chat?: SceneDigest };

export function createSceneChat(deps: {
  tables: TableService;
  /** What the table's saved map keeps for chat. */
  map(tableId: string): Promise<ChatMap | null>;
  /** Whether a running module takes part (tables.features.sceneChat). */
  supports(module: string): boolean;
  cards(module: string, table: TableProjection): Promise<TacticalCard[]>;
}) {
  /** The table's scenes and factions with the players in each now; null when it has no map. */
  async function at(tableId: string, snapshot?: ChatMap | null) {
    const saved = snapshot === undefined ? await deps.map(tableId) : snapshot;
    if (!saved?.chat?.enabled) return null;
    const seats = await deps.tables.seats(tableId);
    if (!seats || seats.module !== saved.module || !deps.supports(seats.module)) return null;
    const { table } = seats;
    if (table.status === "recruiting") return null;
    const cards = await deps.cards(seats.module, table);
    const context = { cards, players: table.participantIds } as Context;
    type Groups = Map<string, Set<string>>;
    const put = (groups: Groups, key: string, value: string) =>
      groups.set(key, (groups.get(key) ?? new Set()).add(value));
    const present: Groups = new Map();
    // By player: the factions of their own characters, and of tokens only handed to them.
    const own: Groups = new Map(),
      lent: Groups = new Map();
    for (const token of saved.chat.tokens) {
      const card = cardOf(token as Token, context);
      // The token of a card that left the table no longer stands anywhere (as the map loads it).
      if (!token.manual && !card) continue;
      const user = controller(token as Token, context);
      if (!user || !table.participantIds.includes(user)) continue;
      // Maps saved by an earlier build of this feature name no factions until the next change.
      if (token.faction) put(card?.owner ? own : lent, user, token.faction);
      if (!token.hidden) put(present, token.scene, user);
    }
    const factionsOf = (user: string) => [...(own.get(user) ?? lent.get(user) ?? [])];
    const members: Groups = new Map();
    for (const user of table.participantIds)
      for (const faction of factionsOf(user)) put(members, faction, user);
    const ended = table.status === "ended";
    return {
      seats,
      ended,
      instanceId: saved.instanceId,
      on: saved.chat.on && !ended,
      scenes: saved.chat.scenes,
      tokens: saved.chat.tokens,
      players: (scene: string) => [...(present.get(scene) ?? [])],
      of: (user: string) =>
        saved.chat!.scenes.filter((s) => present.get(s.id)?.has(user)).map((s) => s.id),
      /** Factions that have players. */
      factions: [...members.keys()],
      /** Whether they have channels: with one, its channel would be the whole table's. */
      split: members.size > 1,
      members: (faction: string) => [...(members.get(faction) ?? [])],
      factionsOf,
    };
  }
  type Place = NonNullable<Awaited<ReturnType<typeof at>>>;
  const fieldsIn = (place: Place, scene: SceneTag): ChannelFields => ({
    scene: { id: scene.id, name: scene.name },
    audience: place.players(scene.id),
    ...mapScope(place.instanceId),
  });

  async function reader(
    tableId: string,
    who: { id: string; secrets: boolean; ended: boolean },
  ): Promise<ChannelReader> {
    if (who.ended) return { ...who, scenes: [], factions: [] };
    const saved = await deps.map(tableId);
    const place = who.secrets ? null : await at(tableId, saved);
    return {
      ...who,
      ...mapScope(saved?.instanceId),
      scenes: place?.of(who.id) ?? [],
      factions: place?.factionsOf(who.id) ?? [],
    };
  }

  return {
    /** How someone reads this table's channels now. */
    reader,
    /** The same for one who does not know whether the table has ended. */
    async readerAt(tableId: string, who: { id: string; secrets: boolean }): Promise<ChannelReader> {
      const ended = (await deps.tables.seats(tableId))?.table.status === "ended";
      return reader(tableId, { ...who, ended });
    },
    /**
     * What something `user` says in that channel carries. A host speaks in any scene and to any
     * faction with players, a player only where they are now. Refused, never sent to the whole
     * table instead. Nothing when neither is named.
     */
    async tag(tableId: string, user: AuthUser, to: ChannelBody): Promise<ChannelFields> {
      const { scene: sceneId, faction } = to;
      if (sceneId === undefined && faction === undefined) return {};
      if (sceneId !== undefined && faction !== undefined)
        throw new ApiError(400, "CHANNEL_AMBIGUOUS", "scene 和 faction 只能指定一个。");
      const place = await at(tableId);
      if (!place?.on)
        throw new ApiError(409, "SCENE_CHAT_OFF", "本桌当前没有开启场景频道，请改发全桌频道。");
      const { host } = place.seats.of(user);
      if (faction !== undefined) {
        if (!host && !place.factionsOf(user.id).includes(faction))
          throw new ApiError(
            403,
            "FACTION_CHAT_FORBIDDEN",
            "你的棋子不属于这个阵营，消息没有发出。",
          );
        if (!place.split || !place.factions.includes(faction))
          throw new ApiError(
            409,
            "FACTION_CHAT_OFF",
            place.split
              ? "这个阵营现在没有玩家，消息没有发出。"
              : "其他阵营没有玩家，阵营频道没有开放，消息没有发出。",
          );
        return { faction, audience: place.members(faction), ...mapScope(place.instanceId) };
      }
      const scene = place.scenes.find((s) => s.id === sceneId);
      if (!host && (!scene || !place.of(user.id).includes(scene.id)))
        throw new ApiError(403, "SCENE_CHAT_FORBIDDEN", "你的棋子已不在这个场景，消息没有发出。");
      if (!scene) throw new ApiError(404, "SCENE_NOT_FOUND", "没有找到这个场景。");
      return fieldsIn(place, scene);
    },
    /** The same for something a module does in a scene chosen before, whoever acts now. */
    async stamp(tableId: string, scene?: SceneTag): Promise<ChannelFields> {
      if (!scene) return {};
      // With the map out of reach only the hosts read it; it never widens to the whole table.
      const saved = await deps.map(tableId);
      const place = await at(tableId, saved);
      return { scene, audience: place?.players(scene.id) ?? [], ...mapScope(saved?.instanceId) };
    },
    /** For a notice about one tactical card: the scene its token is in, if any. */
    async ofCard(tableId: string, cardId: string): Promise<ChannelFields> {
      const place = await at(tableId);
      const token = place?.on && place.tokens.find((t) => t.id === cardId);
      const scene = token && place.scenes.find((s) => s.id === token.scene);
      return scene ? fieldsIn(place, scene) : {};
    },
    /** Who may read it at this moment, as audiences of the table's channel. */
    async audiences(tableId: string, m: ChannelFields): Promise<TableAudience[]> {
      if (!hasChannel(m)) return ["table"];
      const saved = await deps.map(tableId);
      const place = await at(tableId, saved);
      const ended = place?.ended ?? (await deps.tables.seats(tableId))?.table.status === "ended";
      if (!ended && m.mapInstanceId !== saved?.instanceId) return [];
      const here = new Set(m.scene ? place?.players(m.scene.id) : place?.members(m.faction!));
      const users = (m.audience ?? []).filter((id) => ended || here.has(id));
      return users.length ? ["secrets", { users }] : ["secrets"];
    },
    /** The channels `user` may use at the table now. */
    async channels(tableId: string, user: AuthUser, onScope?: (scope: string) => void) {
      const seats = await deps.tables.seats(tableId);
      if (!seats) throw new ApiError(404, "TABLE_NOT_FOUND", "没有找到这张桌。");
      const access = seats.of(user);
      if (!access.viewer)
        throw new ApiError(
          403,
          "TABLE_READ_FORBIDDEN",
          "只有这张桌的主持人、玩家和旁观的平台 GM 可以查看它的记录。",
        );
      const saved = await deps.map(tableId);
      const place = await at(tableId, saved);
      // The channel list can be identical across maps. Invalidate client history without
      // exposing an instance id in the DTO, even when this map has scene chat turned off.
      if (saved?.instanceId && seats.table.status !== "ended")
        onScope?.(createHash("sha256").update(`${tableId}:${saved.instanceId}`).digest("hex"));
      const mine = new Set(place?.of(user.id));
      // The names are the host's alone until scene chat is on.
      const factions = !place?.on
        ? []
        : access.secrets
          ? place.factions
          : place.factionsOf(user.id);
      return {
        sceneChat: !!place?.on,
        scenes: (place?.scenes ?? [])
          .filter((s) => access.secrets || mine.has(s.id))
          .map((s) => ({
            id: s.id,
            name: s.name,
            players: access.secrets ? place!.players(s.id) : null,
          })),
        factionChat: !!place?.split && factions.length > 0,
        factions: factions.map((name) => ({
          name,
          players: access.secrets ? place!.members(name) : null,
        })),
      };
    },
  };
}

export function registerSceneChatRoutes(app: FastifyInstance, scenes: SceneChat) {
  app.get("/api/v1/tables/:id/channels", async (req, reply) => {
    const params = z.object({ id: z.uuid() }).safeParse(req.params);
    if (!params.success) throw new ApiError(404, "TABLE_NOT_FOUND", "没有找到这张桌。");
    const data = await scenes.channels(params.data.id, req.user, (scope) => {
      reply.header("X-Channel-Scope", scope);
    });
    return { data };
  });
}
