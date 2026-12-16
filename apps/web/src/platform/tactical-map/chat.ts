import {
  factionKey,
  nextTarget,
  sceneKey,
  type ChannelKey,
  type ChannelRole,
  type ChannelTo,
  type Said,
} from "../scene-chat/channels";
import { adjustedResult, diceVisibilityLabels } from "../helpers";
import type { Channels } from "../scene-chat/useChannels";
import type { DiceRoll, GenericTable, SceneTag, TableChannels, TableMessage } from "../types";

// The chat box on the map: one stream of everything its reader may read, and a row that chooses
// where they speak. The room it belongs to keeps its own chat, with its own channel views.

/** One message as the box shows it. */
export type Line = Said & {
  id: string;
  /** When it was said, as the server wrote it: lines are ordered by this text. */
  at: string;
  /** Who said it; null for what the table itself announces. */
  who: string | null;
  text: string;
  /** `reply`: an answer to a command, for its sender alone. */
  kind: "text" | "roll" | "system" | "reply";
  mine?: boolean;
  botPrivate?: boolean;
};

/**
 * What a roll was for. Dice commands also write who rolls in front of it and the dice behind it;
 * a line has both already.
 */
function purposeOf({ purpose, expression }: DiceRoll, name: string): string {
  const own = purpose.startsWith(`${name} `)
    ? purpose.slice(name.length).replace(/^ (· )?/, "")
    : purpose;
  const dice = `（${expression}）`;
  return own.endsWith(dice) ? own.slice(0, -dice.length) : own;
}

/** A message of the platform's own table room as a line. */
export function tableLine(m: TableMessage, hosts: GenericTable["hosts"], me: string): Line {
  const { id, createdAt: at, scene, faction, kind, roll } = m;
  const name = m.authorName || "成员";
  const host = hosts.some((h) => h.id === m.authorId);
  const line = { id, at, scene, faction, kind, mine: m.authorId === me };
  if (m.botPrivate)
    return {
      ...line,
      botPrivate: true,
      who: kind === "system" ? "骰娘私回 · 仅自己" : "私聊骰娘 · 仅自己",
      text: m.text ?? "",
    };
  if (kind === "system") return { ...line, who: null, text: m.text ?? "" };
  const who = !host ? name : hosts.length > 1 ? `主持人 ${name}` : "主持人";
  if (!roll) return { ...line, who, text: m.text ?? "" };
  const purpose = purposeOf(roll, name);
  const result = `${roll.expression} = ${adjustedResult(roll) ?? roll.total}`;
  const secret = roll.visibility === "table" ? "" : `（${diceVisibilityLabels[roll.visibility]}）`;
  return { ...line, who, text: `${result}${purpose && ` · ${purpose}`}${secret}` };
}

/** What a room gives its map to chat with. */
export type RoomChat = {
  channels: Channels;
  role: ChannelRole;
  /** The longest message the room takes. */
  limit: number;
  /** Why nothing can be said here any more. */
  closed?: string;
  /** The newest lines, or those before one: all this reader may read. */
  load(before?: string): Promise<{ lines: Line[]; more: boolean }>;
  /** Those of these lines that were changed since they were said, where that can happen. */
  changed?(ids: string[]): Promise<Line[]>;
  /**
   * Sends what was typed. Throws when it did not go out; trying again passes the same operation
   * id. `line` is what it became, if that is known at once.
   */
  send(
    text: string,
    to: ChannelTo,
    operationId: string,
  ): Promise<{ line?: Line; reply?: string } | null>;
  /** Calls back with each line that arrives, or with none when there is something to load. */
  listen: Feed["listen"];
};

type Listener = (line?: Line) => void;
export type Feed = ReturnType<typeof createFeed>;
/** Passes on what the room hears, so the map needs no connection of its own. */
export function createFeed() {
  const listeners = new Set<Listener>();
  return {
    tell(line?: Line) {
      listeners.forEach((fn) => fn(line));
    },
    listen(fn: Listener): () => void {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
  };
}

const order = (a: Line, b: Line) =>
  a.at === b.at ? (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) : a.at < b.at ? -1 : 1;
/** Both together in order; of one line twice, the later copy. */
export const mergeLines = (lines: readonly Line[], more: readonly Line[]): Line[] =>
  [...new Map([...lines, ...more].map((l) => [l.id, l])).values()].sort(order);

/** An answer for the sender alone, right after the newest line, which was said `at` that time. */
export const replyLine = (at: string, text: string): Line => ({
  // "~" sorts after every character of a message's id.
  id: `~${Date.now()}`,
  at,
  who: null,
  text,
  kind: "reply",
});

/**
 * Those of `found` that are news: not here yet, and, when they were not pushed but loaded, later
 * than everything seen before (`since`). History that becomes readable is not news.
 */
export const newsIn = (
  found: readonly Line[],
  here: readonly Line[],
  since: string | undefined,
  pushed: boolean,
): Line[] =>
  found.filter(
    (l) => !here.some((o) => o.id === l.id) && (pushed || (since !== undefined && l.at > since)),
  );

/** Where the box speaks: the channels its row offers, the scene it calls 地点, and the choice. */
export type Aim = { offered: TableChannels | null; place?: SceneTag; target: ChannelKey };
export const noAim: Aim = { offered: null, target: "table" };

/**
 * The aim after the channels changed, or the map shows another scene. 地点 is the scene on the
 * map. While something is being written it stays the scene it was begun in, as long as its writer
 * may speak there: a host's map may jump after a pawn in the middle of a sentence.
 */
export function followMap(
  aim: Aim,
  channels: TableChannels,
  shown: string | undefined,
  writing: boolean,
): Aim {
  const open = (id: string | undefined) =>
    channels.sceneChat ? channels.scenes.find((s) => s.id === id) : undefined;
  const before = open(aim.place?.id);
  // A pawn that just walked through a portal is on the map before its channel is listed.
  const found = (writing && before) || open(shown) || before;
  const place = found && { id: found.id, name: found.name };
  // For the target rules the box's only scene is the one to follow, for a host as well.
  const offered = { ...channels, scenes: place ? [{ ...place, players: null }] : [] };
  return { offered, place, target: nextTarget(aim.target, aim.offered, offered) };
}

/** One choice in the row over the input. `place`: the scene on the map, whichever that is. */
export type Spot = { key: ChannelKey; label: string; name?: string; hint: string; place?: true };
export function spots({ offered, place }: Aim): Spot[] {
  const list: Spot[] = [{ key: "table", label: "全局", hint: "本桌所有人都能看到" }];
  if (place)
    list.push({
      key: sceneKey(place.id),
      label: "地点",
      name: place.name,
      hint: `只有在「${place.name}」的玩家和主持人能看到`,
      place: true,
    });
  if (offered?.factionChat)
    for (const { name } of offered.factions)
      list.push({
        key: factionKey(name),
        label: "阵营",
        name,
        hint: `只有「${name}」的玩家和主持人能看到，不受场景限制`,
      });
  return list;
}

const typing =
  'textarea, [contenteditable]:not([contenteditable="false"]), input:not([type="button"], [type="checkbox"], [type="color"], [type="file"], [type="radio"], [type="range"], [type="reset"], [type="submit"])';
const controls =
  'button, a[href], summary, select, input, [role="button"], [role="tab"], [role="link"]';
/**
 * Whether Enter or Escape belongs to what it was pressed on and not to the chat: a field one types
 * in, a dialog or a menu, or a control that was reached by the keyboard. A button clicked with the
 * mouse keeps the focus, but whoever then presses Enter means the chat.
 */
export function keepsEnter(target: Element | null, byKeys: boolean): boolean {
  // Not `instanceof`: in the map's own window the elements belong to another page.
  if (!target?.closest) return false;
  return (
    !!target.closest(`dialog, [role="dialog"], [role="menu"], ${typing}`) ||
    (byKeys && !!target.closest(controls))
  );
}
