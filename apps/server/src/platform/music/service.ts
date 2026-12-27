import type { AuthUser } from "../accounts.js";
import type { TableAccess, TableProjection } from "../tables.js";
import {
  MusicError,
  musicAt,
  musicReceipt,
  nextMusic,
  type MusicCatalog,
  type MusicCommand,
  type MusicState,
} from "./kernel.js";
import type { MusicStore } from "./store.js";

export type MusicSeats = (tableId: string) => Promise<{
  module: string;
  table: Pick<TableProjection, "id" | "module" | "status" | "hostIds" | "musicHostTerm">;
  of(user: AuthUser): Pick<TableAccess, "host" | "member">;
} | null>;

export type MusicAdapter = {
  store: MusicStore;
  catalog: MusicCatalog;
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
) {
  let registered = false;
  const register: RegisterMusic = (adapter) => {
    if (registered) throw new MusicError("unavailable");
    registered = true;
    return createMusicControls(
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
export function createMusicControls(module: string, seats: MusicSeats, adapter: MusicAdapter) {
  const { store, catalog } = adapter;
  async function access(tableId: string, user: AuthUser, control = false) {
    const current = await seats(tableId);
    if (
      !current ||
      current.module !== module ||
      current.table.module !== module ||
      current.table.id !== tableId
    )
      throw new MusicError("missing");
    const { host, member } = current.of(user);
    if (!host && !member) throw new MusicError("seat");
    if (current.table.status === "recruiting") throw new MusicError("recruiting");
    if (control && !host) throw new MusicError("host");
    return current.table;
  }
  function view(table: Awaited<ReturnType<typeof access>>, state: MusicState) {
    return { table, state: musicAt(state, Date.now(), table.status === "active") };
  }
  async function read(tableId: string, user: AuthUser) {
    const table = await access(tableId, user);
    return view(table, (await store.read(tableId)).state);
  }
  async function control(tableId: string, user: AuthUser, parse: () => MusicCommand) {
    const table = await access(tableId, user, true);
    const command = parse();
    const receipt = musicReceipt({ module, tableId }, user.id, command);
    function replay(saved: string | undefined) {
      if (saved === undefined) return false;
      if (saved !== receipt.digest && saved !== adapter.legacyDigest?.(command))
        throw new MusicError("conflict");
      return true;
    }
    const current = await store.read(tableId, command.operationId);
    if (replay(current.receipt)) return view(table, current.state);
    if (table.status !== "active") throw new MusicError("closed");
    const next = await nextMusic(current.state, command, catalog);
    // Metadata can be slow. Never keep a table lock or rely on stale host permissions across it.
    const live = await access(tableId, user, true);
    if (live.status !== "active") throw new MusicError("closed");
    if (!(await store.commit(next, receipt))) {
      const latest = await store.read(tableId, command.operationId);
      if (replay(latest.receipt)) return view(live, latest.state);
      throw new MusicError("stale");
    }
    adapter.changed?.(tableId);
    return view(live, next);
  }
  return { read, control };
}
