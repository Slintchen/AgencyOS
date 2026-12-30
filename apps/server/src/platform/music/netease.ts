import { MusicError } from "./kernel.js";

export type NeteaseTrack = {
  id: string;
  title: string;
  artist: string;
  album: string;
  duration: number | null;
};

type Page = { name: string; tracks: NeteaseTrack[]; truncated: boolean };
type Query = { kind: "song" | "playlist" | "search"; input: string };
const idPattern = /^[1-9]\d{0,17}$/;
const maxBytes = 4 * 1024 * 1024;

/** Extract only a public identifier. Never resolve, follow or forward a shared URL. */
export function neteaseId(input: string, kind: "song" | "playlist"): string | null {
  const value = input.trim();
  if (idPattern.test(value)) return value;
  if (value.length > 500 || !/^https?:\/\/(?:y\.)?music\.163\.com\//i.test(value)) return null;
  const link = URL.parse(value);
  if (!link) return null;
  const route = link.hash.startsWith("#/") ? link.hash.slice(1) : link.pathname + link.search;
  const match = /^\/(?:m\/)?(song|playlist)(?:\/(\d+))?\/?(?:\?(.*))?$/.exec(route);
  if (!match || match[1] !== kind) return null;
  const ids = new URLSearchParams(match[3]).getAll("id");
  if (match[2]) ids.push(match[2]);
  return ids.length === 1 && idPattern.test(ids[0]) ? ids[0] : null;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function text(value: unknown) {
  return typeof value === "string" ? value.trim().slice(0, 100).trimEnd() : "";
}

function tracksOf(rows: unknown, limit: number) {
  if (!Array.isArray(rows)) throw new MusicError("unavailable");
  const tracks = new Map<string, NeteaseTrack>();
  for (const row of rows.slice(0, limit)) {
    const song = record(row);
    const id = typeof song.id === "string" || Number.isSafeInteger(song.id) ? String(song.id) : "";
    const title = text(song.name);
    if (!idPattern.test(id) || !title || tracks.has(id)) continue;
    const artists = song.artists ?? song.ar;
    const ms = song.duration ?? song.dt;
    tracks.set(id, {
      id,
      title,
      artist: Array.isArray(artists)
        ? text(
            artists
              .map((artist) => text(record(artist).name))
              .filter(Boolean)
              .join(" / "),
          )
        : "",
      album: text(record(song.album ?? song.al).name),
      duration: typeof ms === "number" && ms > 0 && ms <= 86400000 ? ms / 1000 : null,
    });
  }
  return tracks;
}

async function readBody(response: Response) {
  if (!response.body || Number(response.headers.get("content-length")) > maxBytes)
    throw new MusicError("unavailable");
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let body = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > maxBytes) {
      void reader.cancel().catch(() => {});
      throw new MusicError("unavailable");
    }
    body += decoder.decode(value, { stream: true });
  }
  return record(JSON.parse(body + decoder.decode()));
}

function cache<T>(capacity: number) {
  const entries = new Map<string, { value: T; until: number }>();
  return {
    get(key: string) {
      const entry = entries.get(key);
      if (entry && entry.until > Date.now()) return entry.value;
      entries.delete(key);
    },
    set(key: string, value: T) {
      entries.delete(key);
      if (entries.size >= capacity) entries.delete(entries.keys().next().value!);
      entries.set(key, { value, until: Date.now() + 60_000 });
    },
  };
}

export function createNetease(fetcher: typeof fetch = fetch) {
  const previews = cache<Page>(32);
  const songs = cache<NeteaseTrack>(512);
  const pending = new Map<string, Promise<Page>>();

  async function request(url: URL, parse: (data: Record<string, unknown>) => Page) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const responsePromise = fetcher(url, {
        method: "GET",
        credentials: "omit",
        redirect: "error",
        signal: controller.signal,
      });
      const timeout = new Promise<never>((_, reject) => {
        controller.signal.addEventListener("abort", () => reject(new MusicError("unavailable")), {
          once: true,
        });
      });
      const response = await Promise.race([responsePromise, timeout]);
      if (response.status === 429) throw new MusicError("rate");
      if (!response.ok || response.redirected) throw new MusicError("unavailable");
      const data = await Promise.race([readBody(response), timeout]);
      if (data.code === 429) throw new MusicError("rate");
      if (data.code !== undefined && data.code !== 200) throw new MusicError("unavailable");
      const page = parse(data);
      for (const track of page.tracks) songs.set(track.id, track);
      return page;
    } catch (error) {
      // Never expose upstream URLs, search terms, response bodies or exception details.
      throw new MusicError(error instanceof MusicError ? error.reason : "unavailable");
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  }

  function load(url: URL, parse: (data: Record<string, unknown>) => Page) {
    const key = url.href;
    const active = pending.get(key);
    if (active) return active;
    if (pending.size >= 4) throw new MusicError("rate");
    const result = request(url, parse).finally(() => pending.delete(key));
    pending.set(key, result);
    return result;
  }

  async function details(ids: string[]): Promise<NeteaseTrack[]> {
    if (ids.length > 30) throw new MusicError("capacity");
    if (!ids.length || ids.some((id) => typeof id !== "string" || !idPattern.test(id)))
      throw new MusicError("reference");
    const unique = [...new Set(ids)];
    const found = new Map(unique.map((id) => [id, songs.get(id)]));
    const missing = unique.filter((id) => !found.get(id));
    if (missing.length) {
      const url = new URL("https://music.163.com/api/song/detail/");
      url.searchParams.set("ids", `[${missing.join(",")}]`);
      const page = await load(url, (data) => {
        const tracks = tracksOf(data.songs, 30);
        const selected = missing.map((id) => {
          const track = tracks.get(id);
          if (!track) throw new MusicError("reference");
          return track;
        });
        return { name: selected[0].title, tracks: selected, truncated: false };
      });
      for (const track of page.tracks) found.set(track.id, track);
    }
    return unique.map((id) => ({ ...found.get(id)! }));
  }

  async function browse({ kind, input }: Query): Promise<Page> {
    const value = kind === "search" ? input.trim() : neteaseId(input, kind);
    if (!value || value.length > 100) throw new MusicError("reference");
    if (kind === "song") {
      const tracks = await details([value]);
      return { name: tracks[0].title, tracks, truncated: false };
    }
    const search = kind === "search";
    const url = new URL(
      search ? "/api/search/get/" : "/api/playlist/detail",
      "https://music.163.com",
    );
    url.search = search
      ? new URLSearchParams({ s: value, type: "1", limit: "30", offset: "0" }).toString()
      : `id=${value}`;
    const cached = previews.get(url.href);
    if (cached) return structuredClone(cached);
    const page = await load(url, (data) => {
      const result = record(data.result);
      const limit = search ? 30 : 100;
      const count = search ? result.songCount : result.trackCount;
      const rows = search ? (result.songs ?? (count === 0 ? [] : undefined)) : result.tracks;
      if (!Array.isArray(rows)) throw new MusicError("unavailable");
      return {
        name: search ? value : text(result.name) || value,
        tracks: [...tracksOf(rows, limit).values()],
        truncated: rows.length > limit || (typeof count === "number" && count > rows.length),
      };
    });
    previews.set(url.href, page);
    return structuredClone(page);
  }

  return { browse, details };
}
