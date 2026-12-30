import { randomUUID } from "node:crypto";
import type { Db } from "mongodb";
import type { AuthUser } from "../accounts.js";
import type { TableService } from "../tables.js";
import type { createNetease } from "./netease.js";
import { MusicError, musicSummary, revisionOf, type MusicCatalog } from "./kernel.js";
import {
  createMusicControls,
  legacyMusicContext,
  type MusicAccount,
  type MusicAdapter,
  type MusicControls,
  type MusicPolicy,
  type MusicSeats,
} from "./service.js";
import { listenerSource, type MusicSource } from "./source.js";
import { defaultMusicStore, type MusicStore } from "./store.js";

/** Server-managed only. No installed module can register a source through its SDK. */
export type MusicCandidate = {
  /** A misconfigured public service must not fall back to legacy personal playback. */
  disabled?: boolean;
  library?: boolean;
  netease?: ReturnType<typeof createNetease>["browse"];
  catalog?: MusicCatalog;
  accounts?: readonly MusicAccount[];
  source?: MusicSource;
};
type Options = {
  tables: Pick<TableService, "seats" | "get">;
  owner: { id: string };
  running(id: string): object | undefined;
  available(id: string): "on" | "down" | "off";
  candidate?: MusicCandidate;
  push(summary: ReturnType<typeof musicSummary>, hostTerm: number): Promise<void>;
  failed(): void;
};
type Entry = { store: MusicStore; controls: MusicControls };
export type TableMusic = ReturnType<typeof createTableMusic>;

export function createTableMusic(db: Db, options: Options) {
  const { owner, candidate, tables, failed } = options;
  const modules = new Map<string, Entry>();
  const accounts = new Map(candidate?.accounts?.map((account) => [account.provider, account]));
  // These markers live outside module storage so a failed or absent module cannot resurrect
  // playback or a consent by coming back later. Normal restarts keep the same generation.
  const epochs = db.collection<{ _id: string; revision: string }>("tableMusicEpochs");
  const enabled = (id: string) =>
    !!candidate &&
    options.available(id) === "on" &&
    (id !== owner.id || options.running(id) === owner);

  function attach(id: string, seats: MusicSeats, adapter: MusicAdapter) {
    const policy: MusicPolicy = {
      libraryConfigured: candidate?.library ? !!candidate.source : undefined,
      publicNetease: !!candidate?.netease,
      async generation() {
        if (!enabled(id)) throw new MusicError("unavailable");
        const epoch = await epochs.findOneAndUpdate(
          { _id: id },
          { $setOnInsert: { revision: randomUUID() } },
          { upsert: true, returnDocument: "after" },
        );
        return epoch!.revision;
      },
      async valid(revision, binding) {
        if (!enabled(id)) return false;
        if (binding) {
          if (binding.scope !== "catalog") return false;
          const account = await accounts.get(binding.provider)?.inspect(binding.owner);
          if (
            account?.status !== "connected" ||
            !account.revision ||
            account.revision !== binding.accountRevision
          )
            return false;
        }
        return !!(await epochs.findOne({ _id: id, revision }));
      },
      async bind(userId, provider) {
        if (!enabled(id)) throw new MusicError("unavailable");
        const account = await accounts.get(provider)?.inspect(userId);
        if (account?.status !== "connected" || !account.revision) throw new MusicError("account");
        return {
          owner: userId,
          provider,
          scope: "catalog",
          accountRevision: account.revision,
        };
      },
      changed(state) {
        if (!enabled(id)) return;
        void options
          .push(musicSummary(state, revisionOf(state)), state.hostTerm ?? 0)
          .catch(failed);
      },
      async queuedSource(tableId, user, trackId) {
        const entry = requireModule(id);
        return (
          await listenerSource(entry.controls, candidate?.source, user, tableId, trackId, "queued")
        ).url;
      },
    };
    const controls = createMusicControls(
      id,
      async (tableId) => {
        if (candidate && !enabled(id)) throw new MusicError("unavailable");
        const current = await seats(tableId);
        if (candidate && !enabled(id)) throw new MusicError("unavailable");
        return current;
      },
      candidate?.disabled
        ? { ...adapter, catalog: unavailableCatalog }
        : (candidate?.library || candidate?.netease) && candidate.catalog
          ? { ...adapter, catalog: candidate.catalog }
          : adapter,
      candidate ? policy : undefined,
    );
    if (adapter.cleanup) accounts.set(adapter.cleanup.provider, adapter.cleanup);
    modules.set(id, { store: adapter.store, controls });
    return controls;
  }
  const context = legacyMusicContext(owner, options.running, tables.seats, attach);

  const unavailableCatalog: MusicCatalog = {
    parse() {
      throw new MusicError("unavailable");
    },
    async describe() {
      throw new MusicError("unavailable");
    },
  };
  function requireModule(id: string) {
    if (options.available(id) === "off") throw new MusicError("unsupported");
    if (!enabled(id)) throw new MusicError("unavailable");
    if (!modules.has(id)) {
      if (id === owner.id) throw new MusicError("unavailable");
      attach(id, tables.seats, {
        store: defaultMusicStore(db, id),
        catalog: candidate?.catalog ?? unavailableCatalog,
      });
    }
    return modules.get(id)!;
  }

  async function forTable(tableId: string) {
    const table = await tables.get(tableId);
    if (!table) throw new MusicError("missing");
    return requireModule(table.module).controls;
  }

  async function changed(tableId: string, id: string) {
    if (!enabled(id)) return;
    try {
      await requireModule(id).controls.reconcile(tableId);
    } catch {
      // The table operation already succeeded. Retry on the next read and at startup.
      failed();
    }
  }

  async function recover(ids: readonly string[]) {
    const active = ids.filter(enabled);
    try {
      await epochs.deleteMany({ _id: { $nin: active } });
    } catch {
      failed();
    }
    // A failed adapter must not prevent other modules from resuming their own tables.
    for (const id of active) {
      try {
        const entry = requireModule(id);
        for await (const tableId of entry.store.pending()) await changed(tableId, id);
      } catch {
        failed();
      }
    }
  }

  async function linked(owner: string, provider: string) {
    const ids: string[] = [];
    for (const [id, entry] of modules) {
      if (!enabled(id)) continue;
      for await (const tableId of entry.store.pending({ owner, provider })) {
        const { state } = await entry.controls.reconcile(tableId);
        if (state.binding?.owner === owner && state.binding.provider === provider)
          ids.push(tableId);
      }
    }
    return ids.sort();
  }

  return {
    context,
    changed,
    recover,
    forTable,
    netease: candidate?.netease,
    async source(user: AuthUser, tableId: string, trackId: string) {
      return listenerSource(
        await forTable(tableId),
        candidate?.source,
        user,
        tableId,
        trackId,
        "current",
      );
    },
    async list(user: AuthUser) {
      return {
        accounts: await Promise.all(
          [...accounts.values()].map(async (account) => {
            const { provider } = account;
            const { status } = await account.inspect(user.id);
            const tableIds = await linked(user.id, provider);
            return { provider, status, tableIds };
          }),
        ),
      };
    },
    async remove(user: AuthUser, provider: string) {
      const account = accounts.get(provider);
      if (!account) throw new MusicError("unavailable");
      // Revoke locally first. Concurrent lookups recheck this revision even if the sweep fails.
      await account.remove(user.id);
      await linked(user.id, provider);
      return { removed: true };
    },
  };
}
