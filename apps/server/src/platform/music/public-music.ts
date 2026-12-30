import { MusicError, neteaseSongIdPattern } from "./kernel.js";
import { createNetease, neteaseId } from "./netease.js";
import type { MusicCandidate } from "./runtime.js";

const origin = "https://music.163.com";

/** Public metadata only. Playback is a direct request to the provider by each listener. */
export function withNetease(library?: MusicCandidate, api = createNetease()): MusicCandidate {
  const files = library?.source;
  async function describe(ids: string[]) {
    const tracks = await api.details(ids);
    if (tracks.length !== ids.length || tracks.some((track, i) => track.id !== ids[i]))
      throw new MusicError("reference");
    return tracks.map(({ title, duration }) => ({ title, duration: duration ?? undefined }));
  }
  return {
    library: library?.library && !!files,
    netease: api.browse,
    catalog: {
      localMetadata: true,
      parse(input) {
        if (input.startsWith("library:")) return library?.catalog?.parse(input) ?? null;
        const ref = neteaseId(input, "song");
        return ref ? { provider: "netease", ref } : null;
      },
      async describe(song) {
        if (song.provider === "library" && library?.catalog) return library.catalog.describe(song);
        if (song.provider !== "netease") throw new MusicError("reference");
        return (await describe([song.ref]))[0];
      },
      importNetease: describe,
    },
    source: {
      origins: [origin, ...(files?.origins ?? [])],
      async permission(listener) {
        if (listener.provider === "library" && files) return files.permission(listener);
        return listener.provider === "netease" && neteaseSongIdPattern.test(listener.ref)
          ? "netease-public"
          : null;
      },
      async resolve(listener, signal) {
        if (listener.provider === "library" && files) return files.resolve(listener, signal);
        if (listener.provider !== "netease" || !neteaseSongIdPattern.test(listener.ref))
          return { kind: "denied" };
        return { kind: "allowed", url: `${origin}/song/media/outer/url?id=${listener.ref}.mp3` };
      },
    },
  };
}
