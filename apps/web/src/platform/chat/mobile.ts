import {
  channelOf,
  channelTo,
  type ChannelKey,
  type ChannelTo,
  type Said,
} from "../scene-chat/channels";

// Common fields of the three room transcripts. A quote is never stored in the draft.
export type ChatSource = Said & {
  id: string;
  kind: string;
  text?: string | null;
  content?: string;
  senderName?: string;
  authorName?: string | null;
  author?: string;
  botPrivate?: boolean;
  visibility?: string;
  retractedAt?: string;
};

export function copyBody(row: ChatSource) {
  if (row.retractedAt || (row.kind !== "text" && row.kind !== "system")) return "";
  return row.content ?? row.text ?? "";
}

function excerpt(text: string, limit: number) {
  const chars = Array.from(text.trim().replace(/\s+/gu, " "));
  return chars.length > limit ? chars.slice(0, limit).join("") + "…" : chars.join("");
}

export function quoteOf(row: ChatSource, target: ChannelKey | null) {
  if (
    !target ||
    row.kind !== "text" ||
    row.botPrivate ||
    (row.visibility !== undefined && row.visibility !== "table") ||
    channelOf(row) !== target ||
    !copyBody(row).trim()
  )
    return null;
  const who = excerpt(row.author ?? row.authorName ?? row.senderName ?? "成员", 32);
  return `「${who}：${excerpt(copyBody(row), 100)}」`;
}

/** Verify the destination returned by speakIn() now, not just the last rendered picker. */
export function withReply(
  text: string,
  limit: number,
  row: ChatSource | undefined,
  target: ChannelKey | null,
  to: ChannelTo,
) {
  if (!row) return text;
  const quote = quoteOf(row, target);
  const expected = target && channelTo(target);
  if (!quote || !expected || expected.scene !== to.scene || expected.faction !== to.faction)
    throw Error("发言频道已变更，请重新选择引用。");
  // A quote must never turn a private command (or a secret roll) into ordinary speech.
  if (/^\s*[/.\\]/u.test(text)) throw Error("发送指令前请先取消引用。");
  const body = `${quote}\n${text}`;
  if (body.length > limit) throw Error(`含引用不能超过 ${limit} 字，请缩短消息或取消引用。`);
  return body;
}

/** Only rows after the previous tail are new. Prepends and updates are not unread. */
export function unreadAfter<T>(rows: readonly T[], seen: T | undefined) {
  const index = seen === undefined ? -1 : rows.lastIndexOf(seen);
  return index < 0 ? 0 : rows.length - index - 1;
}
