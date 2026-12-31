import type { AuthUser } from "../accounts.js";
import type { TableAccess, TableProjection } from "../tables.js";
import {
  MusicError,
  musicAt,
  musicReceipt,
  nextMusic,
  stopMusic,
  type BindingCommand,
  type MusicBinding,
  type MusicCatalog,
  type MusicCommand,
  type MusicState,
} from "./kernel.js";
import type { MusicStore } from "./store.js";

export type MusicSeats = (tableId: string) => Promise<{
  module: string;
  table: Pick<
    TableProjection,
    "id" | "module" | "status" | "hostIds" | "musicHostTerm" | "unlisted"
  >;
  of(user: AuthUser): Pick<TableAccess, "host" | "member">;
} | null>;
type LiveSeats = NonNullable<Awaited<ReturnType<MusicSeats>>>;
type MusicTable = LiveSeats["table"];

export type AccountStatus = "unconfigured" | "available" | "connected" | "expired" | "cleanup-only";
export type MusicAccount = {
  provider: string;
  /** Local metadata only: no upstream refresh and no credentials. */
  inspect(owner: string): Promise<{ status: AccountStatus; revision?: string }>;
  remove(owner: string): Promise<void>;
};
export type MusicPolicy = {
  libraryConfigured?: boolean;
  publicNetease?: boolean;
  generation(): Promise<string>;
  valid(moduleRevision: string, binding?: MusicBinding | null): Promise<boolean>;
  bind(userId: string, provider: string): Promise<MusicBinding>;
  changed(state: MusicState): void;
  /** For a candidate client on the old path, check listener permission even before play. */
  queuedSource?(tableId: string, user: AuthUser, trackId: string): Promise<string>;
};

export type MusicAdapter = {
  store: MusicStore;
  catalog: MusicCatalog;
  cleanup?: MusicAccount;
  legacyDigest?(command: MusicCommand): string;
  changed?(tableId: string): void;
};
export type MusicControls = ReturnType<typeof createMusicControls>;
export type RegisterMusic = (adapter: MusicAdapter) => MusicControls;

/** One server, one approved legacy owner. Never select compatibility storage by id alone. */
export function legacyMusicContext(
  owner: { id: string },
  running: (id: string) => object | undefined,
  seats: MusicSeats,
  attach: typeof createMusicControls = createMusicControls,
) {
  let registered = false;
  const register: RegisterMusic = (adapter) => {
    if (registered) throw new MusicError("unavailable");
    registered = true;
    return attach(
      owner.id,
      async (tableId) => {
        if (running(owner.id) !== owner) throw new MusicError("unavailable");
        const live = await seats(tableId);
        if (running(owner.id) !== owner) throw new MusicError("unavailable");
        return live;
      },
      adapter,
    );
  };
  return (module: object) => (module === owner ? { legacyMusic: register } : {});
}

/** Trusted, module-scoped controls. These results are internal: project before responding. */
export function createMusicControls(
  module: string,
  seats: MusicSeats,
  adapter: MusicAdapter,
  policy?: MusicPolicy,
) {
  const { store, catalog } = adapter;
  async function access(tableId: string, user?: AuthUser, control = false) {
    const current = await seats(tableId);
    if (
      !current ||
      current.module !== module ||
      current.table.module !== module ||
      current.table.id !== tableId
    )
      throw new MusicError("missing");
    if (!user) return current.table;
    const { host, member } = current.of(user);
    if (!host && !member) throw new MusicError(current.table.unlisted ? "missing" : "seat");
    if (current.table.status === "recruiting") throw new MusicError("recruiting");
    if (control && !host) throw new MusicError("host");
    return current.table;
  }
  function changed(state: MusicState) {
    policy?.changed(state);
    adapter.changed?.(state.tableId);
  }

  async function valid(state: MusicState) {
    // Pre-candidate tracks have no generation or consent. Keep their original time anchor.
    if (!state.moduleRevision) return !state.binding;
    return !!policy && policy.valid(state.moduleRevision, state.binding);
  }

  // The projection is read *after* the music row. A late callback from an old tenure must not
  // invalidate a newer consent. A racing music write forces a fresh read of both documents.
  async function load(tableId: string, user?: AuthUser, host = false, operationId?: string) {
    for (let attempt = 0; attempt < 4; attempt++) {
      const { state, receipt } = await store.read(tableId, operationId);
      const table = await access(tableId, user, host);
      const now = Date.now();
      const active = table.status === "active";
      const term = table.musicHostTerm ?? 0;
      const moved = (state.hostTerm ?? 0) !== term;
      const revoked =
        (state.binding &&
          (!table.hostIds.includes(state.binding.owner) || table.musicHostTerm === undefined)) ||
        !(await valid(state));
      const playback = musicAt(state, now);
      const finished = state.playing && !playback.playing;
      if (
        state.version &&
        (moved ||
          revoked ||
          (state.binding && !active) ||
          (policy && (finished || (!active && (!state.closed || state.playing)))))
      ) {
        const stopped =
          moved || revoked || !active
            ? { ...stopMusic(state, term, now), closed: !active }
            : {
                ...playback,
                moduleRevision: state.binding ? state.moduleRevision : null,
                version: state.version + 1,
                updatedAt: new Date(now),
              };
        if (!(await store.commit(stopped))) continue;
        changed(stopped);
        return { table, state: stopped, receipt };
      }
      return { table, state: musicAt(state, now, active), receipt };
    }
    throw new MusicError("stale");
  }

  async function read(tableId: string, user: AuthUser, host = false) {
    const { table, state } = await load(tableId, user, host);
    return { table, state };
  }

  async function prepare(
    state: MusicState,
    command: MusicCommand | BindingCommand,
    user: AuthUser,
    table: MusicTable,
  ) {
    if (command.version !== state.version) throw new MusicError("stale");
    const hostTerm = table.musicHostTerm ?? 0;
    if (command.action === "bind" || command.action === "unbind") {
      if (!policy || (state.binding && state.binding.owner !== user.id))
        throw new MusicError("account");
      if (command.action === "bind" && table.musicHostTerm === undefined)
        throw new MusicError("account");
      const binding =
        command.action === "bind" ? await policy.bind(user.id, command.provider) : null;
      return { ...stopMusic(state, hostTerm), binding };
    }
    return { ...(await nextMusic(state, command, catalog)), hostTerm };
  }

  async function control(
    tableId: string,
    user: AuthUser,
    parse: () => MusicCommand | BindingCommand,
  ) {
    await access(tableId, user, true);
    const command = parse();
    const receipt = musicReceipt({ module, tableId }, user.id, command);
    function replay(saved: string | undefined) {
      if (saved === undefined) return false;
      if (
        saved !== receipt.digest &&
        (command.action === "bind" ||
          command.action === "unbind" ||
          saved !== adapter.legacyDigest?.(command))
      )
        throw new MusicError("conflict");
      return true;
    }
    const current = await load(tableId, user, true, command.operationId);
    const { table, state } = current;
    if (replay(current.receipt)) return { table, state };
    if (table.status !== "active") throw new MusicError("closed");
    const next = await prepare(state, command, user, table);
    if (policy && (next.playing || next.binding)) next.moduleRevision ??= await policy.generation();
    else next.moduleRevision = null;
    // Metadata can be slow. Never keep a table lock or rely on stale host permissions across it.
    const live = await access(tableId, user, true);
    if (live.status !== "active") throw new MusicError("closed");
    if (live.musicHostTerm !== table.musicHostTerm) throw new MusicError("stale");
    if (!(await valid(next))) throw new MusicError(next.binding ? "account" : "stale");
    if (!(await store.commit(next, receipt))) {
      const latest = await load(tableId, user, true, command.operationId);
      if (replay(latest.receipt)) return { table: latest.table, state: latest.state };
      throw new MusicError("stale");
    }
    // A handoff may have committed just before our CAS, including A → B → A. Never publish
    // playback from that term: reconcile first, even when the original caller lost their seat.
    const after = await access(tableId);
    if (
      after.status !== "active" ||
      after.musicHostTerm !== live.musicHostTerm ||
      !after.hostIds.includes(user.id) ||
      !(await valid(next))
    ) {
      await load(tableId);
      throw new MusicError("stale");
    }
    changed(next);
    return { table: live, state: next };
  }
  return {
    read,
    control,
    reconcile: (tableId: string) => load(tableId),
    libraryConfigured: policy?.libraryConfigured,
    publicNetease: policy?.publicNetease,
    queuedSource: policy?.queuedSource,
  };
}
