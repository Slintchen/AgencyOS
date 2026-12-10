// Pure helpers of the rulebook panel, kept free of the DOM so they can be tested in Node.

import { RULEBOOK_LIMITS } from "./api";

export function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** Whether the first kilobyte holds `%PDF-`, as the server checks. */
export function looksLikePdf(head: Uint8Array) {
  const limit = Math.min(head.length, 1024) - 4;
  for (let i = 0; i < limit; i++)
    if (
      head[i] === 0x25 &&
      head[i + 1] === 0x50 &&
      head[i + 2] === 0x44 &&
      head[i + 3] === 0x46 &&
      head[i + 4] === 0x2d
    )
      return true;
  return false;
}

/** A Markdown document as the server stores it: line ends as `\n`. */
export const normalizeMarkdown = (text: string) => text.replace(/\r\n?/g, "\n");

/** Bytes of a Markdown document as the server counts them (UTF-8, after normalising). */
export const markdownBytes = (text: string) =>
  new TextEncoder().encode(normalizeMarkdown(text)).length;

/** A title from an uploaded file's name: without `.pdf`, within the length limit. */
export const titleFromFilename = (name: string) =>
  name
    .trim()
    .replace(/\.pdf$/i, "")
    .trim()
    .slice(0, RULEBOOK_LIMITS.title);

/**
 * The URLs a rulebook's Markdown may use: links to http, https, mailto and anchors on the page;
 * images only over https (never plain http, data: or the server's own paths). Anything else is
 * dropped, so a document cannot run script or reach the API with the reader's session.
 */
export function safeMarkdownUrl(url: string, key: string) {
  const value = url.trim();
  if (key === "src") return /^https:\/\//i.test(value) ? value : "";
  if (value.startsWith("#")) return value;
  return /^(?:https?:\/\/|mailto:)/i.test(value) ? value : "";
}

export type CachedEntry = { bookId: string; sha256: string; size: number; usedAt: number };

/** The cached rulebooks of a table that the list no longer names at the same hash. */
export function staleEntries(
  entries: readonly Pick<CachedEntry, "bookId" | "sha256">[],
  books: readonly { id: string; sha256: string }[],
) {
  const current = new Map(books.map((b) => [b.id, b.sha256]));
  return entries.filter((e) => current.get(e.bookId) !== e.sha256).map((e) => e.bookId);
}

/** Which entries to drop, least recently used first, to keep the cache within `maxBytes`. */
export function evictionOrder(entries: readonly CachedEntry[], maxBytes: number) {
  let total = entries.reduce((sum, e) => sum + e.size, 0);
  const out: string[] = [];
  for (const e of [...entries].sort((a, b) => a.usedAt - b.usedAt)) {
    if (total <= maxBytes) break;
    out.push(e.bookId);
    total -= e.size;
  }
  return out;
}
