import {
  ApiError,
  en,
  hasChannel,
  obj,
  uuid,
  type ModuleContext,
  type ModuleRealtime,
  type ModuleScenes,
  type ChannelFields,
  type TableAudience,
  type TableStatus,
} from "../sdk/index.js";
import type { Scenario } from "./api.js";
import { isKeeper } from "./hosts.js";

// CoC7 tells clients what changed, never what it changed to: a notice names the scenario and
// the part of it that changed, and the client fetches the REST view, which applies every
// visibility rule (keeper notes, hidden rolls, whispers, card access). The audience only keeps
// players from learning that something they cannot read exists or changed.

/** The parts of a scenario a client may want to fetch again. */
export const coc7Topics = [
  "chat", // the scenario chat: messages, rolls, retractions, luck spends
  "room", // the investigators' cards at the table: resources, growth, backpack, portraits
  "scenario", // the scenario itself: participants, reviews, status, rules
  "whispers", // whispers and private rolls, to the two people involved
  "combat", // the combat under way
  "music", // the BGM queue and playback
  "npcs", // the keeper's NPCs, for those who may read the scenario's secrets
] as const;
export type Coc7Topic = (typeof coc7Topics)[number];

/** The events CoC7 pushes, as its contract declares them. */
export const coc7Events = {
  "coc7:changed": {
    ...obj({ tableId: uuid, topic: en(...coc7Topics) }, ["tableId", "topic"]),
    description:
      "Table channel of the CoC7 scenario tableId: its topic changed; fetch that view again (chat: GET /coc7/scenarios/{id}/messages and /messages/updates; room and scenario: GET /coc7/scenarios/{id}/room or /coc7/scenarios/{id}; whispers: /whispers/peers and the open thread; combat: /combat; music: /music; npcs: /npcs). Audience: table; secrets for keeper-only messages and NPCs; the two people of a whisper. Unknown topics may be added: ignore them.",
  },
  "coc7:scenarios": {
    ...obj({ tableId: uuid }, ["tableId"]),
    description:
      "The listed state of the CoC7 scenario tableId changed; fetch GET /coc7/scenarios (or that scenario) again. Public recruiting and active scenarios: every connected socket. Unlisted or closed: only the keeper and players in the table channel.",
  },
};

export type Coc7Push = ReturnType<typeof createCoc7Push>;

/** An operation receipt or ownership may allow a retry after leaving a scene, not across maps. */
export async function requireMessageMap(
  push: Coc7Push,
  s: Pick<Scenario, "_id" | "status" | "keeperId">,
  user: { id: string },
  message: ChannelFields,
) {
  if (s.status === "completed" || !hasChannel(message)) return;
  const reader = await push.scenes.reader(s._id, {
    id: user.id,
    secrets: isKeeper(s, user),
    ended: false,
  });
  if (message.mapInstanceId !== reader.mapInstanceId)
    throw new ApiError(404, "COC_MESSAGE", "消息不存在。");
}

/** Without a tactical map there are no scenes: everything is said to the whole table. */
const noScenes: ModuleScenes = {
  tag: async () => ({}),
  stamp: async () => ({}),
  ofCard: async () => ({}),
  reader: async (_, who) => ({ ...who, scenes: [], factions: [] }),
  audiences: async () => ["table"],
  speakIn: (_, __, task) => task(),
};

export function createCoc7Push(
  realtime: Pick<ModuleRealtime, "toTable" | "broadcast">,
  tactical?: Partial<NonNullable<ModuleContext["tactical"]>>,
) {
  const scenes = tactical?.scenes ?? noScenes;
  return {
    /** The channels of the scenario's map (ctx.tactical.scenes). */
    scenes,
    /** `topic` changed at the scenario; `audience` is who may know. */
    changed(scenarioId: string, topic: Coc7Topic, audience: TableAudience = "table") {
      // Private NPC edits and whispers must not generate a public table notice.
      if (audience === "table" && (topic === "room" || topic === "combat" || topic === "scenario"))
        tactical?.invalidate?.(scenarioId);
      void realtime.toTable(scenarioId, audience, "coc7:changed", { tableId: scenarioId, topic });
    },
    /** A chat message changed, told to those who may read it. */
    chat(
      scenarioId: string,
      message: { visibility?: "keeper" | "table"; _botPrivateTo?: string } & ChannelFields,
    ) {
      if (message._botPrivateTo)
        return this.changed(scenarioId, "chat", { users: [message._botPrivateTo] });
      const hidden = message.visibility === "keeper";
      if (!hasChannel(message))
        return this.changed(scenarioId, "chat", hidden ? "secrets" : "table");
      void scenes
        .audiences(scenarioId, message)
        // Another map, or no reliable answer: even the keeper catches up on the next read.
        .catch((): TableAudience[] => [])
        .then((list) => {
          if (!list.length) return;
          if (hidden) return this.changed(scenarioId, "chat", "secrets");
          list.forEach((audience) => this.changed(scenarioId, "chat", audience));
        });
    },
    /** Only open, public tables may advertise their id outside their own channel. */
    listed(
      scenarioId: string,
      status?: Scenario["status"] | TableStatus,
      visibility?: Scenario["visibility"],
    ) {
      const notice = { tableId: scenarioId };
      if (visibility !== "unlisted" && (status === "recruiting" || status === "active"))
        realtime.broadcast("coc7:scenarios", notice);
      else void realtime.toTable(scenarioId, "table", "coc7:scenarios", notice);
      this.changed(scenarioId, "scenario");
    },
  };
}

/** For code registered without a server to push through (some tests register parts alone). */
export const noPush: Coc7Push = { scenes: noScenes, changed() {}, chat() {}, listed() {} };
