import { isCurrentSession, sessionGeneration } from "../../api";
import { readCover, type Book } from "./contribution";

// Only the display copy of a listed cover is reusable. Never persist authenticated
// requests, API responses, private shelf entries or the project itself.
const name = "agencyos-store-covers-v1";
const limit = 24; // Up to 2 MiB per PNG, about 64 MiB total as base64.
const prefix = (user: string) => `${location.origin}/__store_covers__/${encodeURIComponent(user)}/`;

function key(user: string, book: Book) {
  const version = book.source === "repository" ? book.repository?.revision : book.updatedAt;
  if (!version || !book.hasCover || !book.publication) return;
  return `${prefix(user)}${book.source}/${encodeURIComponent(book.id)}/${encodeURIComponent(version)}`;
}

export async function pruneStoreCovers(user: string, books: Book[]) {
  const keep = new Set(books.map((b) => key(user, b)));
  const cache = await caches.open(name);
  const owner = prefix(user);
  const stale = (await cache.keys()).filter((r) => r.url.startsWith(owner) && !keep.has(r.url));
  await Promise.all(stale.map((r) => cache.delete(r)));
}

async function save(cache: Cache, id: string, png: string) {
  await cache.put(id, new Response(png));
  const entries = await cache.keys();
  const oldest = entries.slice(0, Math.max(0, entries.length - limit));
  await Promise.all(oldest.map((r) => cache.delete(r)));
}

async function load(id: string, book: Book, gen: number, signal: AbortSignal) {
  let cache: Cache | undefined;
  try {
    cache = await caches.open(name);
    const hit = await cache.match(id);
    if (hit) return await hit.text();
  } catch {
    // Storage may be disabled or unavailable outside secure contexts.
  }
  // Prefer an existing display copy on a metered connection, never the remote image.
  if (saveData()) return null;
  if (signal.aborted || !isCurrentSession(gen)) return null;
  const png = await readCover(book, signal);
  if (png && cache && !signal.aborted && isCurrentSession(gen)) {
    await save(cache, id, png).catch(() => {});
  }
  return png;
}

type Flight = { controller: AbortController; readers: number; result: Promise<string | null> };
const flights = new Map<string, Flight>();

function saveData() {
  return typeof document !== "undefined" && document.documentElement.dataset.agencySaveData === "1";
}

export async function displayCover(user: string | undefined, book: Book, signal: AbortSignal) {
  const id = user && key(user, book);
  if (!id) return saveData() ? null : readCover(book, signal);
  if (signal.aborted) return null;
  const gen = sessionGeneration();
  const request = `${gen}:${id}`;
  let flight = flights.get(request);
  if (!flight) {
    const controller = new AbortController();
    flight = { controller, readers: 0, result: load(id, book, gen, controller.signal) };
    flights.set(request, flight);
  }
  const current = flight;
  current.readers++;
  const release = () => {
    if (--current.readers === 0) {
      flights.delete(request);
      current.controller.abort();
    }
  };
  signal.addEventListener("abort", release, { once: true });
  try {
    const png = await current.result;
    return !signal.aborted && isCurrentSession(gen) ? png : null;
  } finally {
    signal.removeEventListener("abort", release);
    if (!signal.aborted) release();
  }
}
