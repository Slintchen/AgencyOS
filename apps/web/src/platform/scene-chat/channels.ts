import type { SceneTag, TableChannels } from "../types";

// Which channel of a table the chat shows and which one it speaks in. The server decides who
// reads what; these rules only keep the page from showing something its reader has left behind,
// and from ever sending words meant for one scene to the whole table.

export type { SceneTag };
/** "all": everything I may read; "table": the whole table's channel; otherwise a scene id. */
export type ChannelView = "all" | "table" | (string & {});
/** The channel a message goes to: "table", a scene id, or null until one is chosen again. */
export type ChannelTarget = "table" | (string & {}) | null;
/** How someone reads the table: every scene (`secrets`), or, once it ended, all they heard. */
export type ChannelRole = { secrets: boolean; ended: boolean };

export const noChannels: TableChannels = { sceneChat: false, scenes: [] };

/** Query parameters of a history that shows one view. */
export const viewQuery = (view: ChannelView): { channel?: "table"; scene?: string } =>
  view === "all" ? {} : view === "table" ? { channel: "table" } : { scene: view };

export const inView = (m: { scene?: SceneTag | null }, view: ChannelView) =>
  view === "all" || (view === "table" ? !m.scene : m.scene?.id === view);

/** Whether a message that arrived by push may still be shown to this reader. */
export const mayShow = (
  m: { scene?: SceneTag | null },
  channels: TableChannels | null,
  role: ChannelRole,
) => !m.scene || role.secrets || role.ended || !!channels?.scenes.some((s) => s.id === m.scene!.id);

/** Whether the scenes someone reads changed, so what is on the page must be fetched again. */
export function readableChanged(
  prev: TableChannels | null,
  next: TableChannels,
  role: ChannelRole,
): boolean {
  if (!prev || role.secrets || role.ended) return false;
  const ids = (c: TableChannels) => c.scenes.map((s) => s.id).sort();
  return ids(prev).join("\n") !== ids(next).join("\n");
}

/**
 * The channel to speak in after the channels changed. A player follows their token: into the
 * scene it entered, or to no channel at all when it left the map. What was aimed at a scene is
 * never aimed at the whole table instead; that takes a choice.
 */
export function nextTarget(
  target: ChannelTarget,
  prev: TableChannels | null,
  next: TableChannels,
): ChannelTarget {
  const here = next.sceneChat ? next.scenes : [];
  // Only those who read every scene are told who is in it; no scene is theirs to follow.
  const own = here.find((s) => !s.players)?.id;
  if (!prev) return own ?? "table";
  if (target === "table") {
    const had = prev.sceneChat && prev.scenes.length > 0;
    return had ? "table" : (own ?? "table");
  }
  if (target !== null && here.some((s) => s.id === target)) return target;
  return own ?? null;
}

/** The channels to offer as tabs: those open now, and, for a full reader, older ones seen. */
export function channelTabs(
  channels: TableChannels,
  seen: readonly SceneTag[],
  role: ChannelRole,
): SceneTag[] {
  const tabs = channels.scenes.map(({ id, name }) => ({ id, name }));
  if (role.secrets || role.ended)
    for (const s of seen) if (!tabs.some((t) => t.id === s.id)) tabs.push(s);
  return tabs;
}
