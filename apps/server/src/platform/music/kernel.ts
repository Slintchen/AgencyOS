import { createHash, randomUUID } from "node:crypto";

export const musicQueueLimit = 30;
export const neteaseSongIdPattern = /^[1-9]\d{0,17}$/;

export type MusicReference = { provider: string; ref: string };
export type MusicTrack = MusicReference & {
  id: string;
  title: string;
  /** Seconds, only when known to the server. Never inferred from a listener's player. */
  duration?: number;
};
/** Private to the store. This is consent to look up metadata, never a playback grant. */
export type MusicBinding = {
  owner: string;
  provider: string;
  scope: "catalog";
  accountRevision: string;
};
export type MusicState = {
  module: string;
  tableId: string;
  version: number;
  queueVersion: number;
  tracks: MusicTrack[];
  currentId: string | null;
  playing: boolean;
  loop: boolean;
  position: number;
  startedAt: Date | null;
  updatedAt: Date;
  hostTerm?: number;
  /** A module can be removed between two starts, even with no account bound. */
  moduleRevision?: string | null;
  sourceRevision?: string;
  binding?: MusicBinding | null;
  closed?: boolean;
};
export type BindingCommand = { version: number; operationId: string } & (
  { action: "bind"; provider: string } | { action: "unbind" }
);
export type MusicCommand = {
  version: number;
  operationId: string;
  action: "add" | "import" | "remove" | "select" | "play" | "pause" | "loop";
  input?: string;
  ids?: string[];
  title?: string;
  trackId?: string;
  loop?: boolean;
};
/** Only public metadata crosses this boundary. The player and account service are separate. */
export type MusicCatalog = {
  /** Local catalogs supply duration even when the host overrides the title. */
  localMetadata?: boolean;
  parse(input: string): MusicReference | null;
  describe(song: MusicReference): Promise<{ title: string; duration?: number }>;
  /** One public metadata result per id, in request order. */
  importNetease?(ids: string[]): Promise<{ title: string; duration?: number }[]>;
};

export class MusicError extends Error {
  constructor(
    readonly reason:
      | "missing"
      | "unavailable"
      | "seat"
      | "host"
      | "recruiting"
      | "closed"
      | "reference"
      | "capacity"
      | "duplicate"
      | "track"
      | "selection"
      | "loop"
      | "conflict"
      | "unsupported"
      | "account"
      | "denied"
      | "current"
      | "rate"
      | "stale",
  ) {
    super(reason);
  }
}

export function emptyMusic(module: string, tableId: string, now = Date.now()): MusicState {
  return {
    module,
    tableId,
    version: 0,
    queueVersion: 0,
    hostTerm: 0,
    moduleRevision: null,
    binding: null,
    closed: false,
    tracks: [],
    currentId: null,
    playing: false,
    loop: true,
    position: 0,
    startedAt: null,
    updatedAt: new Date(now),
  };
}

/** Hash only the normalized request, never a generated track id or fetched metadata. */
export function musicReceipt(
  scope: Pick<MusicState, "module" | "tableId">,
  userId: string,
  command: MusicCommand | BindingCommand,
) {
  const { version, operationId, action } = command;
  const body =
    action === "bind" || action === "unbind"
      ? { version, operationId, action, provider: action === "bind" ? command.provider : undefined }
      : {
          version,
          operationId,
          action,
          input: command.input,
          title: command.title,
          trackId: command.trackId,
          loop: command.loop,
          ids: action === "import" ? command.ids : undefined,
        };
  const digest = createHash("sha256")
    .update(JSON.stringify([scope.module, scope.tableId, userId, body]))
    .digest("hex");
  return { operationId, digest: `v1:${digest}` };
}

export function musicPosition(
  state: Pick<MusicState, "position" | "playing" | "startedAt">,
  now = Date.now(),
) {
  const elapsed =
    state.playing && state.startedAt ? Math.max(0, now - state.startedAt.getTime()) / 1000 : 0;
  return Math.max(0, state.position) + elapsed;
}

/** Reads preserve the original time anchor. Only a command fixes elapsed time into position. */
export function musicAt(state: MusicState, now: number, active = true): MusicState {
  const current = state.tracks.find((t) => t.id === state.currentId);
  if (!current) return { ...state, currentId: null, playing: false, position: 0, startedAt: null };
  if (!active) return { ...state, playing: false, startedAt: null };
  if (!state.loop && current.duration && musicPosition(state, now) >= current.duration)
    return { ...state, playing: false, position: current.duration, startedAt: null };
  return state;
}

export function musicSummary(state: MusicState, sourceRevision: string, now = Date.now()) {
  const {
    module,
    tableId,
    version,
    queueVersion,
    currentId,
    tracks,
    playing,
    loop,
    position,
    startedAt,
  } = musicAt(state, now);
  return {
    tableId,
    module,
    version,
    queueVersion,
    currentId,
    title: tracks.find((t) => t.id === currentId)?.title ?? null,
    playing,
    loop,
    position,
    startedAt,
    serverTime: new Date(now),
    sourceRevision,
  };
}

/** Initial generation of old and empty tables. No user, provider or account identifier. */
export const revisionOf = (state: MusicState) =>
  state.sourceRevision ?? "00000000-0000-4000-8000-000000000000";

/** Freeze time and invalidate earlier listener results, without touching the queue or receipts. */
export function stopMusic(state: MusicState, hostTerm: number, now = Date.now()): MusicState {
  const current = musicAt(state, now);
  return {
    ...current,
    version: state.version + 1,
    hostTerm,
    moduleRevision: null,
    sourceRevision: randomUUID(),
    binding: null,
    position: musicPosition(current, now),
    playing: false,
    startedAt: null,
    updatedAt: new Date(now),
  };
}

export function musicQueue(state: MusicState) {
  return {
    queueVersion: state.queueVersion,
    tracks: state.tracks.map(({ id, title }) => ({ id, title })),
  };
}

function trackFromMetadata(song: MusicReference, title: string, duration?: number): MusicTrack {
  return {
    id: randomUUID(),
    provider: song.provider,
    ref: song.ref,
    title: title.slice(0, 100),
    ...(duration && Number.isFinite(duration) && duration > 0 ? { duration } : {}),
  };
}

async function newTrack(
  state: MusicState,
  command: MusicCommand,
  catalog: MusicCatalog,
): Promise<MusicTrack> {
  const song = catalog.parse(command.input ?? "");
  if (!song) throw new MusicError("reference");
  if (state.tracks.length >= musicQueueLimit) throw new MusicError("capacity");
  if (state.tracks.some((t) => t.provider === song.provider && t.ref === song.ref))
    throw new MusicError("duplicate");
  const { title, duration } =
    command.title && !catalog.localMetadata
      ? { title: command.title }
      : await catalog.describe(song);
  return trackFromMetadata(song, command.title || title, duration);
}

async function importTracks(state: MusicState, ids: string[] | undefined, catalog: MusicCatalog) {
  if (!catalog.importNetease) throw new MusicError("unsupported");
  if (!Array.isArray(ids) || !ids.length) throw new MusicError("reference");
  if (state.tracks.length + ids.length > musicQueueLimit) throw new MusicError("capacity");
  const seen = new Set(state.tracks.filter((t) => t.provider === "netease").map((t) => t.ref));
  for (const id of ids) {
    if (typeof id !== "string" || !neteaseSongIdPattern.test(id)) throw new MusicError("reference");
    if (seen.has(id)) throw new MusicError("duplicate");
    seen.add(id);
  }
  const metadata = await catalog.importNetease([...ids]);
  if (metadata.length !== ids.length) throw new MusicError("reference");
  return ids.map((ref, index) => {
    const item = metadata[index];
    if (!item?.title) throw new MusicError("reference");
    return trackFromMetadata({ provider: "netease", ref }, item.title, item.duration);
  });
}

/** Prepares a successor; only the repository's version check can make it visible. */
export async function nextMusic(
  state: MusicState,
  command: MusicCommand,
  catalog: MusicCatalog,
  clock = Date.now,
): Promise<MusicState> {
  if (state.version !== command.version) throw new MusicError("stale");
  let added: MusicTrack[] = [];
  if (command.action === "add") added = [await newTrack(state, command, catalog)];
  if (command.action === "import") added = await importTracks(state, command.ids, catalog);
  const now = clock();
  const next = { ...musicAt(state, now), updatedAt: new Date(now), version: state.version + 1 };
  const duration = next.tracks.find((t) => t.id === next.currentId)?.duration;
  next.position = musicPosition(next, now);
  if (next.loop && duration) next.position %= duration;

  if (added.length) {
    next.tracks = [...next.tracks, ...added];
    if (!state.tracks.length) next.currentId = added[0].id;
    next.queueVersion++;
  } else if (command.action === "remove" || command.action === "select") {
    const track = next.tracks.find((t) => t.id === command.trackId);
    if (!track) throw new MusicError("track");
    if (command.action === "select") {
      next.currentId = track.id;
      next.position = 0;
    } else {
      next.tracks = next.tracks.filter((t) => t.id !== track.id);
      next.queueVersion++;
      if (next.currentId === track.id) {
        next.currentId = next.tracks[0]?.id ?? null;
        next.position = 0;
      }
    }
  } else if (command.action === "play") {
    if (!next.currentId) throw new MusicError("selection");
    if (duration && next.position >= duration) next.position = 0;
    next.playing = true;
  } else if (command.action === "pause") {
    next.playing = false;
  } else if (command.action === "loop") {
    if (command.loop === undefined) throw new MusicError("loop");
    next.loop = command.loop;
  }
  if (!next.currentId) next.playing = false;
  next.startedAt = next.playing ? next.updatedAt : null;
  return next;
}
