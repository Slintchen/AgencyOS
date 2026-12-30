import { readFile, stat } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { z } from "zod";
import { MusicError, type MusicReference } from "./kernel.js";
import type { MusicCandidate } from "./runtime.js";

// Administrator-owned public files only. A public URL is not a revocable streaming grant.
const manifest = z.strictObject({
  version: z.literal(1),
  license: z.literal("public-direct-playback"),
  origin: z.string().max(512),
  tracks: z
    .array(
      z.strictObject({
        id: z.string().regex(/^[1-9]\d{0,17}$/),
        title: z.string().trim().min(1).max(100),
        duration: z.number().positive().max(86400),
        path: z
          .string()
          .max(2048)
          .regex(/^\/(?:[\w-]+\/)*[\w-][\w.-]*$/),
      }),
    )
    .min(1)
    .max(10000),
});

export function musicLibrary(input: unknown): MusicCandidate {
  const { origin, tracks } = manifest.parse(input);
  const base = new URL(origin);
  const index = new Map(tracks.map((track) => [track.id, track]));
  if (base.protocol !== "https:" || base.origin !== origin || index.size !== tracks.length)
    throw new MusicError("unavailable");
  const lookup = ({ provider, ref }: MusicReference) =>
    provider === "library" ? index.get(ref) : undefined;
  return {
    library: true,
    catalog: {
      localMetadata: true,
      parse(input) {
        const ref = /^library:([1-9]\d{0,17})$/.exec(input)?.[1];
        return ref && index.has(ref) ? { provider: "library", ref } : null;
      },
      async describe(song) {
        const track = lookup(song);
        if (!track) throw new MusicError("reference");
        return { title: track.title, duration: track.duration };
      },
    },
    source: {
      origins: [origin],
      async permission(listener) {
        return lookup(listener) ? "public-direct-playback" : null;
      },
      async resolve(listener) {
        const track = lookup(listener);
        return track ? { kind: "allowed", url: origin + track.path } : { kind: "denied" };
      },
    },
  };
}

export async function loadMusicLibrary(path: string): Promise<MusicCandidate> {
  try {
    if (!isAbsolute(path)) throw new MusicError("unavailable");
    const info = await stat(path);
    if (!info.isFile() || info.size > 4 * 1024 * 1024) throw new MusicError("unavailable");
    return musicLibrary(JSON.parse((await readFile(path, "utf8")).replace(/^\uFEFF/, "")));
  } catch {
    // Never log manifest contents or paths. Keep ordinary play and queue cleanup usable.
    const unavailable = () => {
      throw new MusicError("unavailable");
    };
    return { library: true, catalog: { parse: unavailable, describe: unavailable } };
  }
}
