import type { Message } from "./types";

export type MessagePage = { items: Message[]; hasMore: boolean };

// Match the server's (createdAt, _id) order, including messages written in the same millisecond.
function compare(a: Message, b: Message) {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function mergeRoomMessages(rows: Message[]) {
  const map = new Map<string, Message>();
  for (const m of rows) {
    const old = map.get(m.id);
    // A delayed send response must not undo a retraction or Luck spend, even at equal timestamps.
    if (!old || (m.updatedAt ?? "") >= (old.updatedAt ?? "")) map.set(m.id, m);
  }
  return [...map.values()].sort(compare);
}

/**
 * undefined: initial visit, only load the latest page. []: the reader saw an empty thread,
 * so everything since is new. Otherwise bridge to the last successful read, never to a local
 * echo. Commit the new anchor only after the whole read succeeds, not after each page.
 */
export async function catchUpMessages(
  fetchPage: (before?: string) => Promise<MessagePage>,
  previous: Message[] | undefined,
): Promise<MessagePage> {
  let page = await fetchPage();
  if (previous === undefined || !page.hasMore) return page;
  const pages = [page.items];
  const last = previous.at(-1);
  // Random UUIDs created at the same time can sort *before* the previous tail. If the latest
  // page changed, finish that timestamp too. An unchanged head needs no history reads.
  if (
    page.items.length &&
    page.items.every((m, i) => m.id === previous.at(i - page.items.length)?.id)
  )
    return page;
  while (page.hasMore) {
    const first = page.items[0];
    if (!first) throw new Error("调查记录分页为空，请重试。");
    if (last && first.createdAt < last.createdAt) break;
    page = await fetchPage(first.id);
    const end = page.items.at(-1);
    if (end && compare(end, first) >= 0) throw new Error("调查记录游标未前进，请重试。");
    pages.push(page.items);
  }
  return { items: pages.reverse().flat(), hasMore: page.hasMore };
}
