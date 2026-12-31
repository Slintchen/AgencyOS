import { MongoServerError, type Db } from "mongodb";
import type { StudioTableAdapter } from "../sdk/studio.js";
import { isPlatformGm, type AuthUser } from "./accounts.js";

// A table is any activity a rules module runs with a host, participants, a start and an end:
// a Triangle Agency mission, a CoC7 scenario. The module keeps its own document under the same
// id; the platform keeps this record so that hosting, grants and dice share one notion of
// "who hosts and who plays here". Modules write it with `sync` after every change and again at
// startup. Hosts are the module's to report (its creator, or whoever a grant moved the table
// to); the record adds `participantHistory`, everyone who has ever played at the table.

/** In order: a table's status never moves back. */
export const tableStatuses = ["recruiting", "active", "settling", "ended"] as const;
export type TableStatus = (typeof tableStatuses)[number];

/** A module's current view of one of its tables. */
export type TableProjection = {
  /** Isolated or sealed tables allow only seats, including for platform administrators. */
  privateSeats?: boolean;
  /** Unlisted even before and after sealing. Set once at creation. */
  unlisted?: true;
  id: string;
  module: string;
  kind: string;
  title: string;
  status: TableStatus;
  hostIds: string[];
  /** Private to the live projection: advances atomically with each host hand-over. */
  musicHostTerm?: number;
  participantIds: string[];
  /** Everyone the module has seen join, including those who left; added to the history. */
  playedIds?: string[];
  createdBy: string;
  createdAt: Date;
  /**
   * The module's version of the table, if it keeps one that grows with every change. A sync
   * carrying an older version than the record's last one is ignored, so a view that arrives late
   * never replaces a newer one.
   */
  version?: number;
};
export type TableDoc = Omit<TableProjection, "id" | "playedIds" | "version" | "musicHostTerm"> & {
  _id: string;
  /** The version of the module's view the record was last synced from, when it has versions. */
  sourceVersion?: number;
  /** Everyone who has played here, including those who left. Never shrinks. */
  participantHistory: string[];
  updatedAt: Date;
};

/** How one user relates to one table. */
export type TableAccess = {
  /** Hosts the table (GM or keeper of this table). Only hosts act as GM here. */
  host: boolean;
  /** Plays at the table now. */
  member: boolean;
  /** Has played at the table at some point, now or before. */
  played: boolean;
  /**
   * May read everything at the table, host-only material included: its hosts, and platform GMs
   * who have never played there where observers are allowed. A platform GM who plays or played
   * here never reads host-only material as an observer.
   */
  secrets: boolean;
  /** May read the table's records: hosts, players, and platform GMs where observers are allowed. */
  viewer: boolean;
};

export type TableModuleOptions = {
  id: string;
  /**
   * Whether the module supports the optional open-hosting (multi-GM) mode. When a deployment
   * turns the mode on, every signed-in user may start tables in such a module and hosts only
   * the tables they start. Off by default.
   */
  openHosting?: boolean;
  /**
   * When true, every signed-in user (platform GM or player) may start tables in this module
   * regardless of deployment-wide `OPEN_HOSTING`, becoming the table-level host of tables they create.
   */
  peerHosting?: boolean;
  /** Opt-in access to frozen chapters for tables owned by this module. */
  studio?: StudioTableAdapter;
  /** The module's current view of a table, or null when it has no table with this id. */
  load(tableId: string): Promise<TableProjection | null>;
  /**
   * Makes `user` the host of the table, replacing its current host, in the module's own
   * documents (and whatever else the module keeps per host), then syncs the record. The write
   * that changes the host must itself require that `user` has never played at the table and
   * that it has not ended, and joining must require that the joiner does not host it, so the
   * two can never both succeed for one person. Must be idempotent: a replay or the next
   * startup runs it again, whatever state an interrupted run left, until it returns `moved`.
   */
  transferHost(tableId: string, user: { id: string; displayName: string }): Promise<TransferResult>;
};
/**
 * `moved`: the user hosts the table and everything that follows its host has followed.
 * `played`: refused, the user plays or played there. `ended`: refused, the table ended first.
 * `missing`: there is no such table (or user).
 */
export type TransferResult = "moved" | "played" | "ended" | "missing";

export type TableService = Awaited<ReturnType<typeof createTableService>>;

export async function createTableService(
  db: Db,
  options: {
    /**
     * Whether a module is running. A module that registered but is not running (it failed to
     * start) is treated like one that is not installed: its last records stand in for it.
     */
    ready?: (module: string) => boolean;
    /** Idempotent cleanup, also for a module-owned table syncing its final projection. */
    ended?: (tableId: string, module: string) => Promise<void>;
    /** Recheck live music permissions after a hand-over (including retries) or closing sync. */
    musicChanged?: (tableId: string, module: string) => Promise<void>;
  } = {},
) {
  const tables = db.collection<TableDoc>("tables");
  await Promise.all([
    tables.createIndex({ module: 1, status: 1 }),
    tables.createIndex({ hostIds: 1, status: 1 }),
  ]);
  const modules = new Map<string, TableModuleOptions>();
  const running = (id: string) => ((options.ready?.(id) ?? true) ? modules.get(id) : undefined);

  async function musicChanged(tableId: string, module: string) {
    if (!options.musicChanged || !running(module)) return;
    try {
      await options.musicChanged(tableId, module);
    } catch {
      // Music is best effort. The authoritative status/term already changed; a later read or
      // startup can retry cleanup without rolling back the table or failing the host grant.
    }
  }

  // A table's status only moves forward (recruiting, active, settling, ended), so a sync that
  // carries an older view, written after a newer one, never brings an ended table back. A view
  // with a version sets the table's current state (title, hosts, players, status) only over a
  // record from the same version or an older one; a later record keeps its state. Everyone a
  // view lists as having played is added to the history whatever its version: the history only
  // grows, and a late view may be the only one that saw someone. Both are decided in one write
  // matched by id, so concurrent syncs, a record's first ones included, cannot undo each other.
  // The record is a projection for listing and history; decisions read the module's documents.
  async function sync(t: TableProjection): Promise<TableDoc> {
    const literal = (value: unknown) => ({ $literal: value });
    const versioned = t.version !== undefined;
    // Whether this view may set the current state: no version to compare, a record without one
    // (or no record yet), or a record from this version or an older one.
    const current = versioned
      ? {
          $or: [
            { $eq: [{ $type: "$sourceVersion" }, "missing"] },
            { $lte: ["$sourceVersion", literal(t.version)] },
          ],
        }
      : true;
    const state = (field: string, value: unknown) => ({
      $cond: [current, literal(value), "$" + field],
    });
    const update = [
      {
        $set: {
          ...(t.privateSeats ? { privateSeats: true } : {}),
          ...(t.unlisted ? { unlisted: true } : {}),
          module: state("module", t.module),
          kind: state("kind", t.kind),
          title: state("title", t.title),
          status: {
            $cond: [
              {
                $and: [
                  current,
                  {
                    $gte: [
                      tableStatuses.indexOf(t.status),
                      { $indexOfArray: [literal(tableStatuses), "$status"] },
                    ],
                  },
                ],
              },
              literal(t.status),
              "$status",
            ],
          },
          hostIds: state("hostIds", t.hostIds),
          participantIds: state("participantIds", t.participantIds),
          participantHistory: {
            $setUnion: [
              { $ifNull: ["$participantHistory", []] },
              literal([...new Set([...t.participantIds, ...(t.playedIds ?? [])])]),
            ],
          },
          createdBy: { $ifNull: ["$createdBy", literal(t.createdBy)] },
          createdAt: { $ifNull: ["$createdAt", literal(t.createdAt)] },
          ...(versioned ? { sourceVersion: state("sourceVersion", t.version) } : {}),
          updatedAt: "$$NOW",
        },
      },
    ];
    const write = () =>
      tables.findOneAndUpdate({ _id: t.id }, update, {
        upsert: true,
        returnDocument: "after",
        projection: { _messages: 0 },
      });
    let record: TableDoc;
    try {
      record = (await write())!;
    } catch (error) {
      // Two first syncs inserting at once: the one that lost updates the record the other made.
      if (!(error instanceof MongoServerError && error.code === 11000)) throw error;
      record = (await write())!;
    }
    if (record.status === "settling" || record.status === "ended")
      await musicChanged(record._id, record.module);
    if (record.status === "ended") await options.ended?.(record._id, record.module);
    return record;
  }
  /** The record for a table, created from the module's document when it has none yet. */
  async function get(tableId: string) {
    const record = await tables.findOne({ _id: tableId }, { projection: { _messages: 0 } });
    if (record) return record;
    for (const module of modules.values()) {
      if (!running(module.id)) continue;
      const projection = await module.load(tableId);
      if (projection) return sync(projection);
    }
    return null;
  }
  // Having played counts from the module's document as well as the record: the module's own
  // history (`playedIds`) is current even when the record's lags behind.
  function accessFor(user: AuthUser, table: TableProjection, history: string[]): TableAccess {
    const host = table.hostIds.includes(user.id);
    const member = table.participantIds.includes(user.id);
    const played = member || !!table.playedIds?.includes(user.id) || history.includes(user.id);
    const observer = !table.privateSeats && isPlatformGm(user);
    return {
      host,
      member,
      played,
      secrets: host || (observer && !played),
      viewer: host || member || observer,
    };
  }
  /**
   * Access computed from the module's document in hand (hosts and players as it has them now)
   * and the record's participant history. The record is written when it does not exist yet.
   */
  async function access(user: AuthUser, table: TableProjection) {
    const record = (await tables.findOne({ _id: table.id })) ?? (await sync(table));
    return accessFor(user, table, record.participantHistory);
  }
  async function accessMany(user: AuthUser, list: TableProjection[]) {
    const records = await tables
      .find({ _id: { $in: list.map((t) => t.id) } }, { projection: { participantHistory: 1 } })
      .toArray();
    const history = new Map(records.map((r) => [r._id, r.participantHistory]));
    const result = new Map<string, TableAccess>();
    for (const table of list) {
      if (!history.has(table.id)) history.set(table.id, (await sync(table)).participantHistory);
      result.set(table.id, accessFor(user, table, history.get(table.id)!));
    }
    return result;
  }
  /**
   * How anyone relates to a table now: from its module's current document and the record's
   * participant history, both read once. Null when there is no such table or its module is not
   * running.
   */
  async function seats(tableId: string) {
    const record = await get(tableId);
    const adapter = record && running(record.module);
    const table = adapter ? await adapter.load(tableId) : null;
    if (!record || !table) return null;
    return {
      module: record.module,
      /** The module's current view of the table. */
      table,
      of: (user: AuthUser) => accessFor(user, table, record.participantHistory),
    };
  }
  return {
    registerModule(adapter: TableModuleOptions) {
      // A hand-over is rare. Do not turn every active table sync into a music read.
      modules.set(adapter.id, {
        ...adapter,
        async transferHost(tableId, user) {
          const result = await adapter.transferHost(tableId, user);
          if (result === "moved") await musicChanged(tableId, adapter.id);
          return result;
        },
      });
    },
    seats,
    /** The module's adapter while the module is running. */
    module: running,
    sync,
    get,
    access,
    accessMany,
    /** Hosts as the table's module has them now; the record only while the module is down. */
    async isHost(user: AuthUser, tableId: string) {
      const record = await get(tableId);
      const module = record && running(record.module);
      const current = module ? await module.load(tableId) : record;
      return current?.hostIds.includes(user.id) ?? false;
    },
    /** Re-reads the module's document and refreshes the record, then returns the record. */
    async refresh(module: string, tableId: string) {
      const projection = await running(module)?.load(tableId);
      return projection ? sync(projection) : null;
    },
    collection: tables,
  };
}
