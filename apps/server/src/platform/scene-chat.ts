import { AsyncLocalStorage } from "node:async_hooks";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { TacticalCard } from "../sdk/tactical.js";
import type { AuthUser } from "./accounts.js";
import { ApiError } from "./errors.js";
import type { TableAudience } from "./realtime.js";
import type { TableProjection, TableService } from "./tables.js";
import { controller, sceneKey, type Context, type Game, type Token } from "./tactical-model.js";

// Scene channels: on a table whose tactical map turned them on, a message or roll may belong to
// one scene of the map instead of the whole table. It then carries the scene and, decided once
// when it was made, its audience: the players with a visible token in that scene at that moment.
// Who may read it, everywhere it can be read (history, cursors, images, exports, push):
// - those who may read the table's secrets (its hosts, platform GMs who never played there): all;
// - a player in its audience, while the table runs, only while they have a token in that scene;
//   once the table has ended, whatever they were in the audience of;
// - nobody else. A player who arrives later does not read what was said before, and one who was
//   disconnected still does: being there is the token's place, not the connection.
// Turning the setting off stops new scene messages; those already there keep their readers.

export type SceneTag = { id: string; name: string };
/** What a message or roll of a scene carries; nothing on one for the whole table. */
export type ChannelFields = {
  scene?: SceneTag;
  /** Players it was said to. Never returned. */
  audience?: string[];
};
/** How one person reads the scene messages of one table. */
export type ChannelReader = {
  id: string;
  secrets: boolean;
  ended: boolean;
  /** The scenes they have a visible token in now. */
  scenes: readonly string[];
};
export const sceneIdSchema = sceneKey;
/** Query parameters narrowing a history to one channel. */
export const channelQuery = {
  channel: z.literal("table").optional(),
  scene: sceneIdSchema.optional(),
};
export type ChannelQuery = { channel?: "table"; scene?: string };

export const channelFields = (m: ChannelFields): ChannelFields =>
  m.scene ? { scene: m.scene, audience: m.audience ?? [] } : {};
/** The rule above as a query. */
export const readerFilter = (reader: ChannelReader): Record<string, unknown> =>
  reader.secrets
    ? {}
    : {
        $or: [
          { scene: { $exists: false } },
          {
            audience: reader.id,
            ...(reader.ended ? {} : { "scene.id": { $in: [...reader.scenes] } }),
          },
        ],
      };
/** The rule above for a message or roll in hand. */
export const seesChannel = (m: ChannelFields, reader: ChannelReader) =>
  !m.scene ||
  reader.secrets ||
  (!!m.audience?.includes(reader.id) && (reader.ended || reader.scenes.includes(m.scene.id)));
export const channelFilter = (query: ChannelQuery): Record<string, unknown> =>
  query.scene
    ? { "scene.id": query.scene }
    : query.channel === "table"
      ? { scene: { $exists: false } }
      : {};

/**
 * The scene the current request speaks in. Rolls drafted and system messages posted for that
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
  tokens: Pick<Token, "id" | "scene" | "hidden" | "manual" | "controller">[];
};
export const sceneDigest = (g: Game): SceneDigest => ({
  enabled: g.settings.enabled,
  on: !!g.settings.sceneChat,
  scenes: g.scenes.map(({ id, name }) => ({ id, name })),
  tokens: g.tokens.map(({ id, scene, hidden, manual, controller }) => ({
    id,
    scene,
    hidden,
    ...(manual ? { manual } : {}),
    ...(controller ? { controller } : {}),
  })),
});

export type SceneChat = ReturnType<typeof createSceneChat>;

export function createSceneChat(deps: {
  tables: TableService;
  /** What the table's saved map keeps for chat. */
  map(tableId: string): Promise<{ module: string; chat?: SceneDigest } | null>;
  /** Whether a running module takes part (tables.features.sceneChat). */
  supports(module: string): boolean;
  cards(module: string, table: TableProjection): Promise<TacticalCard[]>;
}) {
  /** The table's scenes and the players in each now; null when it has no scenes to speak in. */
  async function at(tableId: string) {
    const saved = await deps.map(tableId);
    if (!saved?.chat?.enabled) return null;
    const seats = await deps.tables.seats(tableId);
    if (!seats || seats.module !== saved.module || !deps.supports(seats.module)) return null;
    const { table } = seats;
    if (table.status === "recruiting") return null;
    const cards = await deps.cards(seats.module, table);
    const context = { cards, players: table.participantIds } as Context;
    const present = new Map<string, Set<string>>();
    for (const token of saved.chat.tokens) {
      // The token of a card that left the table no longer stands anywhere (as the map loads it).
      if (token.hidden || (!token.manual && !cards.some((c) => c.id === token.id))) continue;
      const user = controller(token as Token, context);
      if (!user || !table.participantIds.includes(user)) continue;
      if (!present.has(token.scene)) present.set(token.scene, new Set());
      present.get(token.scene)!.add(user);
    }
    const ended = table.status === "ended";
    return {
      seats,
      ended,
      on: saved.chat.on && !ended,
      scenes: saved.chat.scenes,
      tokens: saved.chat.tokens,
      players: (scene: string) => [...(present.get(scene) ?? [])],
      of: (user: string) =>
        saved.chat!.scenes.filter((s) => present.get(s.id)?.has(user)).map((s) => s.id),
    };
  }
  type Place = NonNullable<Awaited<ReturnType<typeof at>>>;
  const fieldsIn = (place: Place, scene: SceneTag): ChannelFields => ({
    scene: { id: scene.id, name: scene.name },
    audience: place.players(scene.id),
  });

  async function reader(
    tableId: string,
    who: { id: string; secrets: boolean; ended: boolean },
  ): Promise<ChannelReader> {
    if (who.secrets || who.ended) return { ...who, scenes: [] };
    return { ...who, scenes: (await at(tableId))?.of(who.id) ?? [] };
  }

  return {
    /** How someone reads this table's scene messages now. */
    reader,
    /** The same for one who does not know whether the table has ended. */
    async readerAt(tableId: string, who: { id: string; secrets: boolean }): Promise<ChannelReader> {
      const ended = (await deps.tables.seats(tableId))?.table.status === "ended";
      return reader(tableId, { ...who, ended });
    },
    /**
     * What something `user` says in the scene carries: a host in any scene, a player only where
     * they have a visible token now. Refused, never sent to the whole table instead. Nothing
     * when no scene is named.
     */
    async tag(tableId: string, user: AuthUser, sceneId?: string): Promise<ChannelFields> {
      if (sceneId === undefined) return {};
      const place = await at(tableId);
      if (!place?.on)
        throw new ApiError(409, "SCENE_CHAT_OFF", "本桌当前没有开启场景频道，请改发全桌频道。");
      const access = place.seats.of(user);
      const scene = place.scenes.find((s) => s.id === sceneId);
      if (!access.host && (!scene || !place.of(user.id).includes(sceneId)))
        throw new ApiError(403, "SCENE_CHAT_FORBIDDEN", "你的棋子已不在这个场景，消息没有发出。");
      if (!scene) throw new ApiError(404, "SCENE_NOT_FOUND", "没有找到这个场景。");
      return fieldsIn(place, scene);
    },
    /** The same for something a module does in a scene chosen before, whoever acts now. */
    async stamp(tableId: string, scene?: SceneTag): Promise<ChannelFields> {
      if (!scene) return {};
      // With the map out of reach only the hosts read it; it never widens to the whole table.
      return { scene, audience: (await at(tableId))?.players(scene.id) ?? [] };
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
      if (!m.scene) return ["table"];
      const place = await at(tableId);
      const here = new Set(place?.players(m.scene.id));
      const users = (m.audience ?? []).filter((id) => place?.ended || here.has(id));
      return users.length ? ["secrets", { users }] : ["secrets"];
    },
    /** The channels `user` may use at the table now. */
    async channels(tableId: string, user: AuthUser) {
      const seats = await deps.tables.seats(tableId);
      if (!seats) throw new ApiError(404, "TABLE_NOT_FOUND", "没有找到这张桌。");
      const access = seats.of(user);
      if (!access.viewer)
        throw new ApiError(
          403,
          "TABLE_READ_FORBIDDEN",
          "只有这张桌的主持人、玩家和旁观的平台 GM 可以查看它的记录。",
        );
      const place = await at(tableId);
      const mine = new Set(place?.of(user.id));
      return {
        sceneChat: !!place?.on,
        scenes: (place?.scenes ?? [])
          .filter((s) => access.secrets || mine.has(s.id))
          .map((s) => ({
            id: s.id,
            name: s.name,
            players: access.secrets ? place!.players(s.id) : null,
          })),
      };
    },
  };
}

export function registerSceneChatRoutes(app: FastifyInstance, scenes: SceneChat) {
  app.get("/api/v1/tables/:id/channels", async (req) => {
    const params = z.object({ id: z.uuid() }).safeParse(req.params);
    if (!params.success) throw new ApiError(404, "TABLE_NOT_FOUND", "没有找到这张桌。");
    return { data: await scenes.channels(params.data.id, req.user) };
  });
}
