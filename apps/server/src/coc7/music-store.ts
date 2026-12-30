import { createHash } from "node:crypto";
import {
  musicCollection,
  MusicError,
  type ModuleStorage,
  type MusicCommand,
  type MusicDocument,
  type MusicTrack,
} from "../sdk/index.js";
import { cocRequestSchemas } from "./request-schemas.js";

type StoredTrack = { id: string; songId: string; title: string; duration?: number };

export const musicCommand = cocRequestSchemas["PATCH /coc7/scenarios/{id}/music"];

/** Existing receipts predate actor scoping. Compare only the exact old, parsed request. */
export function legacyMusicDigest(command: MusicCommand) {
  // Import has no legacy equivalent. A mismatched receipt is always a conflict.
  if (command.action === "import") throw new MusicError("conflict");
  return createHash("sha256")
    .update(JSON.stringify(musicCommand.parse(command)))
    .digest("hex");
}

export function storedTrack({ id, provider, ref, title, duration }: MusicTrack): StoredTrack {
  if (provider === "library" && /^[1-9]\d{0,17}$/.test(ref))
    return { id, songId: `library:${ref}`, title, ...(duration && { duration }) };
  if (provider !== "netease" || !/^\d{1,18}$/.test(ref)) throw new MusicError("reference");
  return { id, songId: ref, title, ...(duration && { duration }) };
}

export function cocMusicStore(storage: ModuleStorage) {
  return musicCollection("coc7", storage.collection<MusicDocument<StoredTrack>>("coc7Music"), {
    decode: ({ id, songId, title, duration }) =>
      songId.startsWith("library:")
        ? { id, provider: "library", ref: songId.slice(8), title, ...(duration && { duration }) }
        : { id, provider: "netease", ref: songId, title, ...(duration && { duration }) },
    encode: storedTrack,
  });
}
