import type { AuthUser } from "../accounts.js";
import { MusicError, revisionOf, type MusicReference } from "./kernel.js";
import type { MusicControls } from "./service.js";

type Listener = MusicReference & { module: string; tableId: string; listenerId: string };
/** A trusted source must explicitly permit the listener. Neither this port nor the caller
 * ever receives the host's account, request headers, an audio stream or a player-supplied URL. */
export type MusicSource = {
  origins: readonly string[];
  /** Local permission generation; null denies access. */
  permission(listener: Listener): Promise<string | null>;
  resolve(
    listener: Listener,
    signal: AbortSignal,
  ): Promise<
    | { kind: "allowed"; url: string; expiresAt?: Date }
    | { kind: "denied" | "trial" | "expired" | "rate" | "unavailable" }
  >;
};

async function permissionOf(source: MusicSource, listener: Listener) {
  try {
    return await source.permission(listener);
  } catch {
    throw new MusicError("unavailable");
  }
}

async function request(source: MusicSource, listener: Listener) {
  const signal = AbortSignal.timeout(8000);
  try {
    return await Promise.race([
      source.resolve(listener, signal),
      new Promise<never>((_, reject) => {
        signal.addEventListener("abort", () => reject(new MusicError("unavailable")), {
          once: true,
        });
      }),
    ]);
  } catch {
    // Never pass through upstream bodies or URLs via the platform error handler.
    throw new MusicError("unavailable");
  }
}

export async function listenerSource(
  controls: MusicControls,
  source: MusicSource | undefined,
  user: AuthUser,
  tableId: string,
  trackId: string,
  mode: "current" | "queued",
) {
  const { table, state } = await controls.read(tableId, user);
  if (table.status !== "active") throw new MusicError("closed");
  const track = state.tracks.find((t) => t.id === trackId);
  if (!track) throw new MusicError("track");
  if (mode === "current" && (!state.playing || state.currentId !== trackId))
    throw new MusicError("current");
  if (!source) throw new MusicError("unavailable");
  const listener = {
    module: state.module,
    tableId,
    listenerId: user.id,
    provider: track.provider,
    ref: track.ref,
  };
  const permission = await permissionOf(source, listener);
  if (!permission) throw new MusicError("denied");
  const answer = await request(source, listener);
  if (answer.kind === "rate" || answer.kind === "unavailable") throw new MusicError(answer.kind);
  if (answer.kind !== "allowed") throw new MusicError("denied");
  const url = URL.parse(answer.url);
  if (
    !url ||
    url.protocol !== "https:" ||
    !source.origins.includes(url.origin) ||
    url.username ||
    url.password ||
    url.hash ||
    answer.url.length > 8192
  )
    throw new MusicError("denied");

  // Finish all provider callbacks before the final live seat and playback check.
  if ((await permissionOf(source, listener)) !== permission) throw new MusicError("denied");
  const live = await controls.read(tableId, user);
  if (live.table.status !== "active") throw new MusicError("closed");
  if (
    live.state.version !== state.version ||
    live.table.musicHostTerm !== table.musicHostTerm ||
    revisionOf(live.state) !== revisionOf(state) ||
    (mode === "current" && (!live.state.playing || live.state.currentId !== trackId))
  )
    throw new MusicError("stale");
  if (answer.expiresAt !== undefined && !(answer.expiresAt.getTime() > Date.now()))
    throw new MusicError("denied");
  return {
    url: url.href,
    sourceRevision: revisionOf(state),
    ...(answer.expiresAt && { expiresAt: answer.expiresAt }),
  };
}
