import type { SceneTag, TableChannels } from "../types";

// Which channel of a table the chat shows and which one it speaks in. The server decides who
// reads what; these rules only keep the page from showing something its reader has left behind,
// and from ever sending words meant for some to more than those.

export type { SceneTag };
/** One channel: the whole table's, a scene's (`#id`) or a faction's (`@name`). */
export type ChannelKey = "table" | `#${string}` | `@${string}`;
/** What the chat shows: one channel, or everything its reader may read. */
export type ChannelView = "all" | ChannelKey;
/** How someone reads the table: every channel (`secrets`), or, once it ended, all they heard. */
export type ChannelRole = { secrets: boolean; ended: boolean };
/** The request fields that name a channel; neither for the whole table. */
export type ChannelTo = { scene?: string; faction?: string };
/** Anything that was said in a channel. */
export type Said = { scene?: SceneTag | null; faction?: string | null };
/** A channel to choose. `players` only for those who read every channel. */
export type Channel = { key: ChannelKey; name: string; players: string[] | null };

export const noChannels: TableChannels = {
  sceneChat: false,
  scenes: [],
  factionChat: false,
  factions: [],
};

export const sceneKey = (id: string): ChannelKey => `#${id}`;
export const factionKey = (name: string): ChannelKey => `@${name}`;
export const isFaction = (key: ChannelView) => key.startsWith("@");
export const channelOf = (m: Said): ChannelKey =>
  m.scene ? sceneKey(m.scene.id) : m.faction ? factionKey(m.faction) : "table";
export const channelTo = (key: ChannelKey): ChannelTo =>
  key === "table" ? {} : isFaction(key) ? { faction: key.slice(1) } : { scene: key.slice(1) };

/** Query parameters of a history that shows one view. */
export const viewQuery = (view: ChannelView): { channel?: "table" } & ChannelTo =>
  view === "all" ? {} : view === "table" ? { channel: "table" } : channelTo(view);

export const inView = (m: Said, view: ChannelView) => view === "all" || channelOf(m) === view;

const scenesOf = (c: TableChannels): Channel[] =>
  c.scenes.map((s) => ({ key: sceneKey(s.id), name: s.name, players: s.players }));
const factionsOf = (c: TableChannels): Channel[] =>
  c.factions.map((f) => ({ key: factionKey(f.name), name: f.name, players: f.players }));

/** The channels beside the whole table's that can be spoken in now. */
export const openChannels = (c: TableChannels): Channel[] => [
  ...(c.sceneChat ? scenesOf(c) : []),
  ...(c.factionChat ? factionsOf(c) : []),
];
/** The scenes and factions someone is in now, as one text to compare. */
export const readable = (c: TableChannels | null): string =>
  c
    ? [...scenesOf(c), ...factionsOf(c)]
        .map((one) => one.key)
        .sort()
        .join("\n")
    : "";

/** Whether a message that arrived by push may still be shown to this reader. */
export function mayShow(m: Said, channels: TableChannels | null, role: ChannelRole): boolean {
  const key = channelOf(m);
  return (
    key === "table" ||
    role.secrets ||
    role.ended ||
    (!!channels && [...scenesOf(channels), ...factionsOf(channels)].some((c) => c.key === key))
  );
}

/** Whether what someone reads changed, so what is on the page must be fetched again. */
export const readableChanged = (
  prev: TableChannels | null,
  next: TableChannels,
  role: ChannelRole,
): boolean => !!prev && !role.secrets && !role.ended && readable(prev) !== readable(next);

/**
 * The channel to speak in after the channels changed. A player follows their token into the scene
 * it entered. What was aimed at a scene or a faction is never aimed at the whole table instead,
 * nor a faction's words at a scene: the channel stays aimed at while it is closed, and nothing is
 * sent until it opens again or another is chosen (`aimed`).
 */
export function nextTarget(
  target: ChannelKey,
  prev: TableChannels | null,
  next: TableChannels,
): ChannelKey {
  // Only those who read every scene are told who is in it; no scene is theirs to follow.
  const own = next.sceneChat ? scenesOf(next).find((s) => !s.players)?.key : undefined;
  if (!prev) return own ?? "table";
  if (target === "table") {
    const had = prev.sceneChat && prev.scenes.length > 0;
    return had ? "table" : (own ?? "table");
  }
  if (isFaction(target) || openChannels(next).some((c) => c.key === target)) return target;
  return own ?? target;
}

/** The channel the next message goes to, or null while the one aimed at is closed. */
export const aimed = (target: ChannelKey, channels: TableChannels | null): ChannelKey | null =>
  target === "table" || (channels && openChannels(channels).some((c) => c.key === target))
    ? target
    : null;

/**
 * The channels to offer as tabs beside the whole table's: those one is in now, and older ones
 * that were seen, for a reader who may still read them. A faction has none while its channel is
 * closed; what was said there before stays in the view of everything.
 */
export function channelTabs(
  channels: TableChannels,
  seen: readonly Channel[],
  role: ChannelRole,
): Channel[] {
  const factions = channels.factionChat || role.ended;
  const tabs = [...scenesOf(channels), ...(factions ? factionsOf(channels) : [])];
  if (role.secrets || role.ended)
    for (const c of seen)
      if ((factions || !isFaction(c.key)) && !tabs.some((t) => t.key === c.key)) tabs.push(c);
  return tabs.sort((a, b) => Number(isFaction(a.key)) - Number(isFaction(b.key)));
}
