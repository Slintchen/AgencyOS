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

type StoredTrack = { id: string; songId: string; title: string };

export const musicCommand = cocRequestSchemas["PATCH /coc7/scenarios/{id}/music"];

/** Existing receipts predate actor scoping. Compare only the exact old, parsed request. */
export function legacyMusicDigest(command: MusicCommand) {
  return createHash("sha256")
    .update(JSON.stringify(musicCommand.parse(command)))
    .digest("hex");
}

export function storedTrack({ id, provider, ref, title }: MusicTrack): StoredTrack {
  if (provider !== "netease" || !/^\d{1,18}$/.test(ref)) throw new MusicError("reference");
  return { id, songId: ref, title };
}

export function cocMusicStore(storage: ModuleStorage) {
  return musicCollection("coc7", storage.collection<MusicDocument<StoredTrack>>("coc7Music"), {
    decode: ({ id, songId, title }) => ({ id, provider: "netease", ref: songId, title }),
    encode: storedTrack,
  });
}
