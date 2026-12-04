import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { MongoServerError, type Db } from "mongodb";
import { z } from "zod";
import type { AnyModule, ModuleAccounts, ModuleSheet } from "../sdk/index.js";
import { hashPassword, verifyPassword, type AuthUser } from "./accounts.js";
import type { DiceRollDoc, DiceService, ModuleDice } from "./dice/index.js";
import { ApiError } from "./errors.js";
import type { GrantService } from "./grants.js";
import type { TableAccess, TableProjection, TableService, TransferResult } from "./tables.js";

// The platform's generic table flow, for rules modules that do not run their own tables
// (`tables.generic` in the manifest). The platform keeps these tables in `genericTables` and is
// their module's table adapter and dice adapter: hosting, grants, open hosting, the table
// channel and free rolls work as for any module's tables. A table is created by whoever may start
// one (platform GMs, holders of a "start one" grant, everyone under open hosting), is joined and
// left while it recruits, and is started and ended by its hosts. The module only hooks in
// (validate a join, react to start and end); it never sees the platform's collection.

export const genericTableStatuses = ["recruiting", "active", "ended"] as const;
export type GenericTableStatus = (typeof genericTableStatuses)[number];

export type GenericTableDoc = {
  _id: string;
  module: string;
  kind: string;
  title: string;
  summary: string;
  status: GenericTableStatus;
  hostIds: string[];
  participantIds: string[];
  /** Everyone who has ever joined, including those who left. Never shrinks. */
  playedBy: string[];
  /** A private table's join password (scrypt). Never returned. */
  passwordHash?: string;
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
  startedAt?: Date;
  endedAt?: Date;
  /** Bumped by every change of hosts, players or status. */
  version: number;
  /** The creator's operation id, for replays of the create request. */
  operationId?: string;
  requestHash?: string;
  /** Free rolls admitted while the table was active and not yet recorded. */
  _freeRolls?: DiceRollDoc[];
  /**
   * Chat messages admitted while the table was open and their author seated, not yet in the
   * chat. Admitting them here, in the table's own document, makes admission and the end one
   * atomic state: the end publishes what was admitted before it takes effect.
   */
  _messages?: AdmittedMessage[];
  /** Hosts, players and version as the start left them, for the `started` hook. */
  startedAs?: { hostIds: string[]; participantIds: string[]; playedBy: string[]; version: number };
  /** The lifecycle steps whose module hook has been claimed (run at most once each). */
  reacted?: LifecycleStep[];
  /** The creation attempt that wrote the table (attempts of one operation share its id). */
  attempt?: string;
  /**
   * The sheet each player brought when joining (pulled when they leave). A sheet counts as at
   * the table while the table has not ended.
   */
  seats?: TableSeat[];
  /**
   * Sheet work in progress at the table (a host's edit of a seated sheet, an action), admitted in
   * one write while the table is open and the worker seated. The end, a leave of that sheet's
   * player and a hand-over of a host's work wait until it is done, however long it takes, so none
   * of it lands after them. Only a stop ends work early: the next start clears what it left.
   */
  _actions?: SheetWork[];
};

/** A server process that runs sheet work (`workRunners`); see `stoppedRunners`. */
type RunnerDoc = { _id: string; startedAt: Date; beatAt: Date; stoppedAt?: Date };
/** How often a process refreshes its record, and how long without it counts as stopped. */
const beatMs = 5_000;
const silentMs = 60_000;
/** How long a closing server waits for its running sheet work before it gives up marking. */
const drainMs = 30_000;

/** A player's seat: the sheet they brought. */
export type TableSeat = { userId: string; sheetId: string };

/** Sheet work admitted at a table (see `_actions`). */
export type SheetWork = {
  _id: string;
  actorId: string;
  sheetId: string;
  /** Whether the worker acts as the sheet's owner (a player there) or as a host. */
  role: "owner" | "host";
  startedAt: Date;
  /** The server process that runs it, and its place in that process's order of work. */
  runner: string;
  seq: number;
  /** The sheets it may write: its own, and any the module's action writes (`extendWork`). */
  sheetIds: string[];
  /** Taken over (its process stopped): it may write nothing more and is about to be removed. */
  revoked?: boolean;
};

/**
 * The sheet writes of admitted work are fenced: a sheet takes a write of work only while it holds
 * that work's token. These are kept on the sheets (sheets.ts).
 */
export type SheetFence = {
  /** Gives the work a token on the sheet, unless the work was taken over there. False if not. */
  grant(workId: string, sheetId: string): Promise<boolean>;
  /** Takes the work's tokens back and marks it taken over on these sheets, for good. */
  revoke(workId: string, sheetIds: readonly string[]): Promise<void>;
  /** Takes the work's tokens back (the work is done). */
  release(workId: string, sheetIds: readonly string[]): Promise<void>;
};

/** The work a call runs in, if any (`withWork`): where it may write. */
export type WorkContext = {
  tableId: string;
  workId: string;
  module: string;
  sheetIds: Set<string>;
};

/** A player's or host's chat message, as the table admits it (see `_messages`). */
export type AdmittedMessage = {
  _id: string;
  tableId: string;
  module: string;
  /** Null for a module's system message, admitted by sheet work (`admitWorkMessage`). */
  authorId: string | null;
  kind: "text" | "system";
  text: string;
  operationId?: string;
  createdAt: Date;
  /** The post that admitted it: copies of one post share the id, never this. Never returned. */
  attempt: string;
};

/** What reads of a table leave out: the journals, sheet work, and the start's snapshot. */
const hidden = { _freeRolls: 0, _messages: 0, _actions: 0, startedAs: 0 } as const;

/**
 * How long one end, leave or hand-over waits in all for sheet work in progress before answering
 * `TABLE_BUSY` (the work goes on; a later request succeeds once it is done).
 */
const workWaitMs = 10_000;
const workPollMs = 50;
/**
 * A condition: no sheet work at the table matching `match` (any work when `match` is empty).
 * Work has no time limit: one that outlived a deadline could still write after the change it was
 * meant to come before.
 */
const noWork = (match?: Record<string, unknown>) =>
  match ? { _actions: { $not: { $elemMatch: match } } } : { "_actions.0": { $exists: false } };

const lifecycleSteps = ["started", "ended"] as const;
type LifecycleStep = (typeof lifecycleSteps)[number];

/**
 * An operation of `POST /tables` (one creator's `operationId`), claimed by its first attempt
 * before it takes a grant, with the table id it creates. An attempt holds the claim for a lease;
 * copies arriving meanwhile wait for its table instead of competing for a grant. The claim goes
 * when the outcome is certain (the table exists, or nothing was taken). When it is unclear (a
 * write that may or may not have landed) the claim stays with its table id, and the next attempt
 * takes it over: it writes the same table, with the grant the first attempt took for it.
 */
type TableLaunchDoc = {
  _id: string;
  tableId: string;
  requestHash: string;
  /** The attempt holding the claim, and until when. */
  owner: string;
  lease: Date;
  expiresAt: Date;
  /** The salted hash of the operation's password: a retry must bring the same one. */
  passwordHash?: string;
};

/** A generic table as a module's hooks see it. */
export type GenericTable = {
  id: string;
  module: string;
  kind: string;
  title: string;
  summary: string;
  status: GenericTableStatus;
  hostIds: string[];
  participantIds: string[];
  /** Everyone who has ever joined, including those who left. */
  playedIds: string[];
  /** Joining needs a password. */
  private: boolean;
  /** The sheet each player brought, for modules that seat sheets. */
  seats: TableSeat[];
  createdBy: string;
  createdAt: Date;
  startedAt: Date | null;
  endedAt: Date | null;
  version: number;
};

export const createTableSchema = z
  .object({
    module: z.string().trim().min(1).max(40),
    title: z.string().trim().min(1).max(80),
    summary: z.string().trim().max(2000).default(""),
    // A private table asks players for this password when they join.
    password: z.string().min(4).max(64).optional(),
    operationId: z.uuid().optional(),
  })
  .strict();
export const joinTableSchema = z
  .object({
    password: z.string().max(64).optional(),
    // The player's sheet of the module's seated kind (GET /modules: sheets).
    sheetId: z.uuid().optional(),
  })
  .strict();
export const tableQuerySchema = z
  .object({
    module: z.string().trim().min(1).max(40).optional(),
    status: z.enum(genericTableStatuses).optional(),
  })
  .strict();
export const genericTableRequestSchemas = {
  "POST /tables": createTableSchema,
  "POST /tables/{id}/join": joinTableSchema,
};

/** The most tables `GET /tables` lists, newest first. */
export const tableListLimit = 200;
/** How often a write that lost a race is tried again with the table as it is now. */
const attempts = 5;
/** How long a copy of a table creation waits for the first copy: 50 × 100 ms. */
const claimWaitSteps = 50;
const claimWaitMs = 100;
/** How long an attempt holds its claim; a claim left with an unclear outcome is kept 30 days. */
const claimLeaseMs = 30_000;
const claimKeepMs = 30 * 86_400_000;

const projection = (t: GenericTableDoc): TableProjection => ({
  id: t._id,
  module: t.module,
  kind: t.kind,
  title: t.title,
  status: t.status,
  hostIds: t.hostIds,
  participantIds: t.participantIds,
  playedIds: t.playedBy,
  createdBy: t.createdBy,
  createdAt: t.createdAt,
  version: t.version,
});
const hookView = (t: GenericTableDoc): GenericTable => ({
  id: t._id,
  module: t.module,
  kind: t.kind,
  title: t.title,
  summary: t.summary,
  status: t.status,
  hostIds: [...t.hostIds],
  participantIds: [...t.participantIds],
  playedIds: [...t.playedBy],
  private: !!t.passwordHash,
  seats: (t.seats ?? []).map((s) => ({ userId: s.userId, sheetId: s.sheetId })),
  createdBy: t.createdBy,
  createdAt: t.createdAt,
  startedAt: t.startedAt ?? null,
  endedAt: t.endedAt ?? null,
  version: t.version,
});
/**
 * The table a lifecycle hook is told about: for `started`, the table as the start left it, also
 * when the hook runs only after an end overtook it; for `ended`, the table as it is (an ended
 * table no longer changes).
 */
const stepView = (t: GenericTableDoc, step: LifecycleStep): GenericTable => {
  const view = hookView(t);
  if (step === "ended" || !t.startedAs) return view;
  return {
    ...view,
    status: "active",
    endedAt: null,
    hostIds: [...t.startedAs.hostIds],
    participantIds: [...t.startedAs.participantIds],
    playedIds: [...t.startedAs.playedBy],
    version: t.startedAs.version,
  };
};
const person = (names: Map<string, string>) => (id: string) => ({
  id,
  displayName: names.get(id) ?? "",
});
/** The public view of a table, with how the reader relates to it. */
function tableView(t: GenericTableDoc, access: TableAccess, names: Map<string, string>) {
  const seat = new Map((t.seats ?? []).map((s) => [s.userId, s.sheetId]));
  return {
    id: t._id,
    module: t.module,
    kind: t.kind,
    title: t.title,
    summary: t.summary,
    status: t.status,
    private: !!t.passwordHash,
    hosts: t.hostIds.map(person(names)),
    players: t.participantIds.map((id) => ({
      ...person(names)(id),
      sheetId: seat.get(id) ?? null,
    })),
    createdBy: t.createdBy,
    createdAt: t.createdAt,
    startedAt: t.startedAt ?? null,
    endedAt: t.endedAt ?? null,
    version: t.version,
    access: {
      host: access.host,
      member: access.member,
      played: access.played,
      secrets: access.secrets,
      viewer: access.viewer,
    },
  };
}

const notFound = () => new ApiError(404, "TABLE_NOT_FOUND", "没有找到这张桌。");
const unavailable = () => new ApiError(503, "TABLE_UNAVAILABLE", "这张桌所属的规则模块暂不可用。");
const hostRequired = () =>
  new ApiError(403, "TABLE_HOST_REQUIRED", "只有这张桌的主持人可以这样做。");
const wrongStatus = () => new ApiError(409, "TABLE_STATUS", "这张桌当前的状态不能这样操作。");
const busy = () => new ApiError(409, "TABLE_BUSY", "这张桌正在变化，请稍后重试。");

export type GenericTables = Awaited<ReturnType<typeof createGenericTables>>;

export async function createGenericTables(
  db: Db,
  deps: {
    tables: TableService;
    dice: DiceService;
    grants: GrantService;
    accounts: ModuleAccounts;
    /** A module the server has (running or not), by id. */
    manifest(id: string): AnyModule | undefined;
    /** Whether a module is running. */
    ready(module: AnyModule): boolean;
    /** A running module's instance, for its hooks; a 503 when it is not running. */
    instance(module: AnyModule): unknown;
    /** A generic table changed (created, joined, left, started, ended, handed over). */
    changed(table: { id: string; module: string }): void;
    /** Puts an admitted message into the table's chat; idempotent (the chat's `publish`). */
    publish(message: AdmittedMessage): Promise<void>;
    /**
     * The sheet `user` brings to a table of `module` (`sheetId` from the join request), as the
     * module's hooks see it: null when the module seats no sheet and none was given; throws when
     * one is required but missing, or the sheet is not the user's or not of the seated kind.
     */
    seat(
      user: AuthUser,
      module: AnyModule,
      sheetId: string | undefined,
    ): Promise<ModuleSheet | null>;
    /** The sheet tokens of admitted work (sheets.ts). */
    fence: SheetFence;
    log(err: unknown, message: string): void;
  },
) {
  const col = db.collection<GenericTableDoc>("genericTables");
  const launches = db.collection<TableLaunchDoc>("tableLaunches");
  await Promise.all([
    launches.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    col.createIndex({ "_messages._id": 1 }, { sparse: true }),
    col.createIndex({ "seats.sheetId": 1 }, { sparse: true }),
    col.createIndex({ module: 1, status: 1, createdAt: -1 }),
    col.createIndex({ createdAt: -1, _id: -1 }),
    col.createIndex(
      { createdBy: 1, operationId: 1 },
      { unique: true, partialFilterExpression: { operationId: { $exists: true } } },
    ),
    col.createIndex({ "_freeRolls._id": 1 }, { sparse: true }),
  ]);
  /** Each generic module's dice handle, once registered. */
  const handles = new Map<string, ModuleDice>();
  const genericModule = (id: string) => {
    const module = deps.manifest(id);
    return module?.tables.generic ? module : undefined;
  };

  async function sync(t: GenericTableDoc) {
    await deps.tables.sync(projection(t));
    deps.changed({ id: t._id, module: t.module });
  }
  async function names(list: GenericTableDoc[]) {
    const ids = [...new Set(list.flatMap((t) => [...t.hostIds, ...t.participantIds]))];
    const accounts = ids.length ? await deps.accounts.find(ids) : [];
    return new Map(accounts.map((a) => [a.id, a.displayName]));
  }
  async function views(user: AuthUser, list: GenericTableDoc[]) {
    const [access, people] = await Promise.all([
      deps.tables.accessMany(user, list.map(projection)),
      names(list),
    ]);
    return list.map((t) => tableView(t, access.get(t._id)!, people));
  }

  /** A table and its running module; 404 or 503 otherwise. */
  async function load(id: string) {
    const doc = await col.findOne({ _id: id }, { projection: hidden });
    if (!doc) throw notFound();
    const module = genericModule(doc.module);
    if (!module || !deps.ready(module)) throw unavailable();
    return { doc, module };
  }

  /**
   * Records the free rolls admitted at the table and takes them off it. Admitted rolls are
   * final; each is recorded before it leaves the table, so it is always in one place or the other.
   */
  async function finishFreeRolls(tableId: string) {
    const doc = await col.findOne({ _id: tableId }, { projection: { _freeRolls: 1, module: 1 } });
    const pending = doc?._freeRolls ?? [];
    const handle = doc && handles.get(doc.module);
    if (!pending.length || !handle) return;
    await handle.record(pending);
    await col.updateOne(
      { _id: tableId },
      { $pull: { _freeRolls: { _id: { $in: pending.map((r) => r._id) } } } },
    );
  }

  /**
   * Publishes the chat messages the table admitted and takes them off it; each is in the chat
   * before it leaves the table, so it is always in one place or the other.
   */
  async function settleMessages(tableId: string) {
    const doc = await col.findOne({ _id: tableId }, { projection: { _messages: 1 } });
    const admitted = doc?._messages ?? [];
    if (!admitted.length) return;
    for (const message of admitted) await deps.publish(message);
    await col.updateOne(
      { _id: tableId },
      { $pull: { _messages: { _id: { $in: admitted.map((m) => m._id) } } } },
    );
  }

  // Sheet work this process runs. An entry whose work is no longer running here is a leftover: its
  // release failed, or its admission landed although the write reported a failure. Each wait for
  // work removes this process's leftovers first, so a passing database fault never holds a table
  // until the next start. An entry gets its `seq` and its place in `running` in one synchronous
  // step before its admission is written; a purge only takes entries older than every work it saw
  // running, so an admission in flight while the purge is built is never taken for a leftover.
  //
  // Entries of other server processes (`runner`) are removed only once that process is known to
  // have stopped: its record in `workRunners` says so (a clean close), or the record was not
  // refreshed for `silentMs` by the database's clock (a crash). A second server started on the same
  // database, or one that fails to start, never takes the work of one that runs. Each process
  // writes its record before it admits anything, and a stopped process never comes back (each
  // start has a new id), so a list of stopped processes read a moment ago is still right.
  const runner = randomUUID();
  let nextSeq = 0;
  const running = new Set<string>();
  const runners = db.collection<RunnerDoc>("workRunners");
  await runners.updateOne({ _id: runner }, [{ $set: { startedAt: "$$NOW", beatAt: "$$NOW" } }], {
    upsert: true,
  });
  const beat = setInterval(() => {
    void runners
      .updateOne({ _id: runner, stoppedAt: { $exists: false } }, [{ $set: { beatAt: "$$NOW" } }])
      .catch((err) => deps.log(err, "Could not refresh this server's sheet work record"));
  }, beatMs);
  beat.unref();
  let stopping: Promise<void> | undefined;
  /** The other server processes known to have stopped. */
  async function stoppedRunners() {
    const docs = await runners
      .find(
        {
          _id: { $ne: runner },
          $or: [
            { stoppedAt: { $exists: true } },
            { $expr: { $lt: ["$beatAt", { $subtract: ["$$NOW", silentMs] }] } },
          ],
        },
        { projection: { _id: 1 } },
      )
      .toArray();
    return docs.map((d) => d._id);
  }
  /** The work running in the current call (`withWork`), with where it may write. */
  type ActiveWork = WorkContext & {
    granted: Set<string>;
    /** In-flight `extendWork` promises by sheet id so parallel updates share one grant. */
    extending: Map<string, Promise<void>>;
    uncertain: boolean;
  };
  const workContext = new AsyncLocalStorage<ActiveWork>();
  /** While the server closes, no new work is admitted (`stop`). */
  let closing = false;
  const validEntry = (work: WorkContext) => ({
    _id: work.tableId,
    _actions: { $elemMatch: { _id: work.workId, revoked: { $ne: true } } },
  });
  const inWork = () => {
    const work = workContext.getStore();
    if (!work) throw new Error("Sheet work is admitted only inside withWork");
    return work;
  };
  /**
   * Takes over leftover work at a table (work of stopped processes, or this process's own
   * finished work whose release failed): each entry is first marked revoked (it can no longer
   * admit a roll or a message, nor reach another sheet), then its tokens on every sheet it may
   * write are taken back for good, and only then is it removed. So once a table no longer waits
   * for it, nothing it does can land, even a delayed write from a failed cleanup or a stalled
   * process.
   */
  async function takeOver(tableId: string, entries: SheetWork[]) {
    for (const entry of entries) {
      await col.updateOne(
        { _id: tableId, "_actions._id": entry._id },
        { $set: { "_actions.$.revoked": true } },
      );
      const now = await col.findOne(
        { _id: tableId, "_actions._id": entry._id },
        { projection: { _actions: { $elemMatch: { _id: entry._id } } } },
      );
      const sheetIds = now?._actions?.[0]?.sheetIds ?? entry.sheetIds ?? [entry.sheetId];
      await deps.fence.revoke(entry._id, sheetIds);
      await col.updateOne({ _id: tableId }, { $pull: { _actions: { _id: entry._id } } });
    }
  }
  /** Whether an entry belongs to a process known to have stopped (or predates the records). */
  const isStopped = (entry: SheetWork, stopped: ReadonlySet<string>) =>
    entry.runner === undefined || (entry.runner !== runner && stopped.has(entry.runner));
  async function purgeLeftovers(tableId: string) {
    const before = nextSeq;
    const live = new Set(running);
    const doc = await col.findOne(
      { _id: tableId, "_actions.0": { $exists: true } },
      { projection: { _actions: 1 } },
    );
    if (!doc) return;
    const stopped = new Set(await stoppedRunners());
    // This process's finished leftovers go through `takeOver` too: if releasing their sheet tokens
    // failed, every token must be revoked before the table entry is removed.
    await takeOver(
      tableId,
      (doc._actions ?? []).filter(
        (e) => (e.runner === runner && e.seq < before && !live.has(e._id)) || isStopped(e, stopped),
      ),
    );
  }

  /**
   * Waits until the table has no sheet work matching `match` (see `_actions`), until `until` at
   * most (one deadline for all the attempts of a request); the caller's write requires it all the
   * same and tries again when it is refused.
   */
  async function workDone(tableId: string, until: number, match?: Record<string, unknown>) {
    while (Date.now() < until) {
      await purgeLeftovers(tableId);
      const busy = await col.countDocuments(
        {
          _id: tableId,
          ...(match ? { _actions: { $elemMatch: match } } : { "_actions.0": { $exists: true } }),
        },
        { limit: 1 },
      );
      if (!busy) return;
      await new Promise((resolve) => setTimeout(resolve, workPollMs));
    }
  }

  /**
   * Makes `user` the only host of one of the module's tables, for a host grant. The write
   * requires that `user` has never played there and that the table has not ended, and joining
   * requires the joiner not to host it, so the two never both succeed for one person. It also
   * requires no host's sheet work in progress there, so an edit or action the old host started
   * finishes first.
   */
  async function transferHost(
    moduleId: string,
    tableId: string,
    user: { id: string },
  ): Promise<TransferResult> {
    const until = Date.now() + workWaitMs;
    for (let attempt = 0; attempt < attempts; attempt++) {
      const doc = await col.findOne({ _id: tableId, module: moduleId });
      if (!doc) return "missing";
      if (doc.hostIds.includes(user.id)) {
        // Already moved (a replay, or the next startup): only the record may lag behind.
        await sync(doc);
        return "moved";
      }
      if (doc.status === "ended") return "ended";
      if (doc.participantIds.includes(user.id) || doc.playedBy.includes(user.id)) return "played";
      await workDone(tableId, until, { role: "host" });
      const moved = await col.findOneAndUpdate(
        {
          _id: tableId,
          version: doc.version,
          status: { $ne: "ended" },
          participantIds: { $ne: user.id },
          playedBy: { $ne: user.id },
          ...noWork({ role: "host" }),
        },
        { $set: { hostIds: [user.id], updatedAt: new Date() }, $inc: { version: 1 } },
        { returnDocument: "after" },
      );
      if (moved) {
        await sync(moved);
        return "moved";
      }
    }
    throw busy();
  }

  /**
   * Starts the table `tableId` for `user`, using up a grant where one is needed. `replay` finds
   * the table an earlier copy of the same operation created, for the copy that loses a race the
   * claim did not prevent (the claim had just been given back).
   */
  async function launchTable(
    user: AuthUser,
    module: AnyModule,
    tableId: string,
    body: z.infer<typeof createTableSchema>,
    requestHash: string,
    replay: () => Promise<{
      view: Awaited<ReturnType<typeof views>>[number];
      created: boolean;
    } | null>,
    claim: {
      /** The password's hash as the operation's claim keeps it. */
      passwordHash?: string;
    } = {},
  ) {
    const { operationId, password } = body;
    const passwordHash =
      claim.passwordHash ?? (password ? await hashPassword(password) : undefined);
    const now = new Date();
    const doc: GenericTableDoc = {
      _id: tableId,
      module: module.id,
      kind: module.tables.generic?.kind ?? "table",
      title: body.title,
      summary: body.summary,
      status: "recruiting",
      hostIds: [user.id],
      participantIds: [],
      playedBy: [],
      ...(passwordHash ? { passwordHash } : {}),
      createdBy: user.id,
      createdAt: now,
      updatedAt: now,
      version: 0,
      ...(operationId ? { operationId, requestHash } : {}),
      attempt: randomUUID(),
    };
    let inserted = false;
    let started: boolean;
    try {
      started = await deps.grants.startTable(
        user,
        module.id,
        doc._id,
        async () => {
          await col.insertOne(doc);
          inserted = true;
        },
        async () => (await col.countDocuments({ _id: doc._id }, { limit: 1 })) > 0,
      );
    } catch (error) {
      if (operationId && error instanceof MongoServerError && error.code === 11000) {
        const replayed = await replay();
        if (replayed) return replayed;
      }
      throw error;
    }
    if (!started) {
      const replayed = await replay();
      if (replayed) return replayed;
      throw new ApiError(
        403,
        "TABLE_LAUNCH_FORBIDDEN",
        "发起新桌需要平台 GM 权限、平台 GM 授予的发起授权，或部署开启了多 GM 模式。",
      );
    }
    if (!inserted) {
      // The table exists, but this attempt's write did not report it: another attempt of the
      // operation wrote it (a takeover), or this write landed with an unclear answer. The answer,
      // and the platform record, come from the table as stored, never from this attempt's draft.
      const stored = await col.findOne({ _id: tableId }, { projection: hidden });
      if (!stored) throw busy();
      if (stored.attempt !== doc.attempt) {
        const replayed = await replay();
        if (replayed) return replayed;
        return { view: (await views(user, [stored]))[0], created: false };
      }
      await sync(stored);
      return { view: (await views(user, [stored]))[0], created: true };
    }
    await sync(doc);
    return { view: (await views(user, [doc]))[0], created: true };
  }

  /**
   * Runs the module's `started` and `ended` hooks for the table, in that order and each once:
   * a step is claimed in the table document (`reacted`) before its hook runs. Runs one at a time
   * per table, so an end that overtakes a slow start still has the `started` hook run first.
   */
  const reactions = new Map<string, Promise<void>>();
  function react(module: AnyModule, tableId: string) {
    const next = (reactions.get(tableId) ?? Promise.resolve())
      .then(async () => {
        for (const step of lifecycleSteps) {
          const due = await col.findOne(
            {
              _id: tableId,
              reacted: { $ne: step },
              ...(step === "started" ? { startedAt: { $exists: true } } : { status: "ended" }),
            },
            { projection: { _id: 1 } },
          );
          if (!due) continue;
          const claimed = await col.findOneAndUpdate(
            { _id: tableId, reacted: { $ne: step } },
            { $addToSet: { reacted: step } },
            { returnDocument: "after", projection: { _freeRolls: 0, _messages: 0, _actions: 0 } },
          );
          const hook = module.tables.generic?.[step];
          if (!claimed || !hook) continue;
          try {
            await hook(deps.instance(module), stepView(claimed, step));
          } catch (err) {
            deps.log(err, `Rules module ${module.id} failed reacting to a table being ${step}`);
          }
        }
      })
      .catch((err) => deps.log(err, `Could not run the hooks of table ${tableId}`));
    reactions.set(tableId, next);
    void next.then(() => {
      if (reactions.get(tableId) === next) reactions.delete(tableId);
    });
    return next;
  }

  return {
    collection: col,
    /**
     * Registers a module that uses the generic flow with the table and dice services, before it
     * starts, and returns its dice handle (the module's `ctx.dice.registerModule()`).
     */
    register(module: AnyModule): ModuleDice {
      deps.tables.registerModule({
        id: module.id,
        openHosting: module.tables.openHosting,
        peerHosting: !!module.tables.peerHosting,
        async load(tableId) {
          const doc = await col.findOne(
            { _id: tableId, module: module.id },
            { projection: hidden },
          );
          return doc ? projection(doc) : null;
        },
        transferHost: (tableId, user) => transferHost(module.id, tableId, user),
      });
      const handle = deps.dice.registerModule({
        id: module.id,
        freeRolls: module.dice.freeRolls,
        async table(tableId, user) {
          const doc = await col.findOne(
            { _id: tableId, module: module.id },
            { projection: hidden },
          );
          if (!doc) return null;
          const access = await deps.tables.access(user, projection(doc));
          return {
            member: access.member,
            host: access.host,
            active: doc.status === "active",
            viewer: access.viewer,
            secrets: access.secrets,
          };
        },
        // Admitted onto the table only while it is active and the roller still hosts or plays
        // there, in one write: a table that ended, or a seat lost to a host grant, after the
        // access check takes no more rolls. Ending records what was admitted first.
        async admitFreeRoll(roll) {
          const admitted = await col.updateOne(
            {
              _id: roll.tableId!,
              module: module.id,
              status: "active",
              $or: [{ hostIds: roll.actorId }, { participantIds: roll.actorId }],
            },
            { $push: { _freeRolls: roll } },
          );
          if (!admitted.matchedCount) return false;
          await handle.retryCommitted(`finishing free rolls of table ${roll.tableId}`, () =>
            finishFreeRolls(roll.tableId!),
          );
          return true;
        },
        async admittedRoll(rollId) {
          const doc = await col.findOne(
            { "_freeRolls._id": rollId, module: module.id },
            { projection: { _freeRolls: 1 } },
          );
          return doc?._freeRolls?.find((roll) => roll._id === rollId) ?? null;
        },
      });
      handles.set(module.id, handle);
      return handle;
    },
    /**
     * Clears the sheet work of stopped server processes on the module's tables: nothing will
     * finish it. Run at startup before anything waits for work (host grants are reconciled after
     * it). Work of a process that still runs (another server on the same database) is kept.
     */
    async clearWork(module: AnyModule) {
      const stopped = new Set(await stoppedRunners());
      for await (const doc of col.find(
        { module: module.id, "_actions.0": { $exists: true } },
        { projection: { _actions: 1 } },
      ))
        await takeOver(
          doc._id,
          (doc._actions ?? []).filter((e) => isStopped(e, stopped)),
        );
    },
    /**
     * Stops admitting work, waits until the work this process runs has ended (requests whose
     * client went away may still be running when the server closes), and only then marks this
     * process's record stopped. Work still running after `drainMs` keeps the record unmarked: other
     * servers take it over only once the record goes silent, and its fenced writes cannot land.
     */
    async stop() {
      if (stopping) return stopping;
      closing = true;
      stopping = (async () => {
        const until = Date.now() + drainMs;
        while (running.size && Date.now() < until)
          await new Promise((resolve) => setTimeout(resolve, workPollMs));
        clearInterval(beat);
        if (running.size) {
          deps.log(
            new Error(`${running.size} sheet work still running`),
            "Closing with sheet work running; this server's record is left unmarked",
          );
          return;
        }
        await runners
          .updateOne({ _id: runner }, [{ $set: { stoppedAt: "$$NOW" } }])
          .catch((err) => deps.log(err, "Could not mark this server's sheet work record stopped"));
      })();
      return stopping;
    },
    /** Records the free rolls a stop left on the module's tables; run once it is running. */
    async recover(module: AnyModule) {
      const handle = handles.get(module.id);
      if (!handle) return;
      for await (const doc of col.find(
        { module: module.id, "_freeRolls.0": { $exists: true } },
        { projection: { _id: 1 } },
      ))
        await handle.retryCommitted(`recovering free rolls of table ${doc._id}`, () =>
          finishFreeRolls(doc._id),
        );
      for await (const doc of col.find(
        { module: module.id, "_messages.0": { $exists: true } },
        { projection: { _id: 1 } },
      ))
        await handle.retryCommitted(`recovering chat messages of table ${doc._id}`, () =>
          settleMessages(doc._id),
        );
      // Hooks of a start or an end the stop came between the write and the hook's claim.
      for await (const doc of col.find(
        {
          module: module.id,
          $or: [
            { startedAt: { $exists: true }, reacted: { $ne: "started" } },
            { status: "ended", reacted: { $ne: "ended" } },
          ],
        },
        { projection: { _id: 1 } },
      ))
        void react(module, doc._id);
    },
    async list(user: AuthUser, query: z.infer<typeof tableQuerySchema>) {
      const modules = [...handles.keys()].filter((id) => {
        const module = genericModule(id);
        return !!module && deps.ready(module) && (!query.module || query.module === id);
      });
      const docs = await col
        .find(
          { module: { $in: modules }, ...(query.status ? { status: query.status } : {}) },
          { projection: hidden },
        )
        .sort({ createdAt: -1, _id: -1 })
        .limit(tableListLimit)
        .toArray();
      return views(user, docs);
    },
    async read(user: AuthUser, id: string) {
      const { doc } = await load(id);
      return (await views(user, [doc]))[0];
    },
    /** A table, its running module and how `user` relates to it; 404 or 503 otherwise. */
    async at(user: AuthUser, id: string) {
      const { doc, module } = await load(id);
      return {
        table: hookView(doc),
        module,
        access: await deps.tables.access(user, projection(doc)),
      };
    },
    /**
     * The tables (not ended) where any of `sheetIds` is seated, each with how `user` relates to
     * it. Only tables of modules that are running.
     */
    async seating(user: AuthUser, sheetIds: readonly string[]) {
      if (!sheetIds.length) return [];
      const docs = await col
        .find(
          { "seats.sheetId": { $in: [...sheetIds] }, status: { $ne: "ended" } },
          { projection: hidden },
        )
        .sort({ createdAt: 1, _id: 1 })
        .toArray();
      const running = docs.filter((t) => {
        const module = genericModule(t.module);
        return !!module && deps.ready(module);
      });
      const access = await deps.tables.accessMany(user, running.map(projection));
      return running.map((t) => ({ table: hookView(t), access: access.get(t._id)! }));
    },
    /** The ids of the tables (not ended) a sheet is seated at. */
    async seatedAt(sheetId: string) {
      const docs = await col
        .find({ "seats.sheetId": sheetId, status: { $ne: "ended" } }, { projection: { _id: 1 } })
        .toArray();
      return docs.map((t) => t._id);
    },
    /**
     * Runs `task` as sheet work admitted at a table: admitted in one write, only while the table is
     * open (`active` when `activeOnly`) and the sheet is seated there, and the worker still plays
     * there with it (`owner`) or hosts it (`host`); undefined, without running `task`, when not.
     * The entry is released when the task ends; if that write fails (or the admission landed
     * although it reported a failure), the next wait for work at the table removes it.
     */
    async withWork<T>(
      tableId: string,
      work: Pick<SheetWork, "actorId" | "sheetId" | "role">,
      activeOnly: boolean,
      task: () => Promise<T>,
    ): Promise<T | undefined> {
      if (closing) throw unavailable();
      const doc = await col.findOne({ _id: tableId }, { projection: { module: 1 } });
      if (closing) throw unavailable();
      const entry: SheetWork = {
        _id: randomUUID(),
        ...work,
        startedAt: new Date(),
        runner,
        seq: nextSeq++,
        sheetIds: [work.sheetId],
      };
      const context: ActiveWork = {
        tableId,
        workId: entry._id,
        module: doc?.module ?? "",
        sheetIds: new Set([work.sheetId]),
        granted: new Set(),
        extending: new Map(),
        uncertain: false,
      };
      let admitted: boolean | undefined;
      let fenced = false;
      let completed = false;
      running.add(entry._id);
      try {
        const write = await col.updateOne(
          {
            _id: tableId,
            status: activeOnly ? "active" : { $in: ["recruiting", "active"] },
            ...(work.role === "host"
              ? { hostIds: work.actorId, "seats.sheetId": work.sheetId }
              : {
                  participantIds: work.actorId,
                  seats: { $elemMatch: { userId: work.actorId, sheetId: work.sheetId } },
                }),
          },
          { $push: { _actions: entry } },
        );
        admitted = write.matchedCount > 0;
        if (!admitted) return undefined;
        // Its token on its own sheet; refused only when the work was taken over meanwhile.
        fenced = true;
        if (!(await deps.fence.grant(entry._id, work.sheetId))) throw busy();
        context.granted.add(work.sheetId);
        const result = await workContext.run(context, task);
        completed = true;
        return result;
      } finally {
        if (admitted !== false) {
          let cleared = !fenced;
          if (fenced) {
            try {
              // First forbid the entry from adding more sheets (or rolls/messages), then read its
              // full sheet list from the database so any parallel `extendWork` (including one
              // still in flight) is covered. Confirm every sheet token is gone before removing the
              // table entry; on failure, keep the entry for retry.
              await col.updateOne(
                { _id: tableId, "_actions._id": entry._id },
                { $set: { "_actions.$.revoked": true } },
              );
              const now = await col.findOne(
                { _id: tableId, "_actions._id": entry._id },
                { projection: { _actions: { $elemMatch: { _id: entry._id } } } },
              );
              const ids = [
                ...new Set([
                  ...context.sheetIds,
                  ...context.extending.keys(),
                  ...(now?._actions?.[0]?.sheetIds ?? []),
                ]),
              ];
              const clean =
                completed &&
                !context.uncertain &&
                context.extending.size === 0 &&
                ids.every((id) => context.granted.has(id));
              await (clean
                ? deps.fence.release(entry._id, ids)
                : deps.fence.revoke(entry._id, ids));
              cleared = true;
            } catch (err) {
              deps.log(err, `Could not release the sheets of work at ${tableId}`);
            }
          }
          if (cleared) {
            await col
              .updateOne({ _id: tableId }, { $pull: { _actions: { _id: entry._id } } })
              .catch((err) => deps.log(err, `Could not release sheet work at table ${tableId}`));
          }
        }
        running.delete(entry._id);
      }
    },
    /** The work the current call runs in, if any (sheets.ts fences its sheet writes with it). */
    currentWork: (): WorkContext | undefined => workContext.getStore(),
    /**
     * Lets the current work write another sheet (a module's action changing a second sheet): the
     * sheet is added to the work's entry while it is not taken over, then given the work's token.
     * Parallel updates of the same sheet share one in-flight grant so a second grant cannot arrive
     * after cleanup releases the first.
     */
    async extendWork(sheetId: string) {
      const work = inWork();
      if (work.granted.has(sheetId)) return;
      let pending = work.extending.get(sheetId);
      if (!pending) {
        const run = (async () => {
          const added = await col.updateOne(validEntry(work), {
            $addToSet: { "_actions.$.sheetIds": sheetId },
          });
          if (!added.matchedCount) throw busy();
          work.sheetIds.add(sheetId);
          try {
            if (!(await deps.fence.grant(work.workId, sheetId))) throw busy();
          } catch (err) {
            work.uncertain = true;
            throw err;
          }
          work.granted.add(sheetId);
        })();
        const clear = () => {
          if (work.extending.get(sheetId) === pending) work.extending.delete(sheetId);
        };
        pending = run.then(
          () => clear(),
          (err) => {
            clear();
            throw err;
          },
        );
        work.extending.set(sheetId, pending);
      }
      await pending;
    },
    /**
     * Admits a roll of the current work onto its table (the free-roll journal) while the work holds
     * its place, then records it; the end records admitted rolls before it takes effect.
     */
    async admitWorkRoll(roll: DiceRollDoc) {
      const work = inWork();
      const admitted = await col.updateOne(validEntry(work), { $push: { _freeRolls: roll } });
      if (!admitted.matchedCount) throw busy();
      const handle = handles.get(work.module);
      if (handle)
        await handle.retryCommitted(`recording the rolls of table ${work.tableId}`, () =>
          finishFreeRolls(work.tableId),
        );
    },
    /**
     * Admits a system message of the current work onto its table while the work holds its place,
     * then publishes it; the end publishes admitted messages before it takes effect.
     */
    async admitWorkMessage(text: string) {
      const work = inWork();
      const message: AdmittedMessage = {
        _id: randomUUID(),
        tableId: work.tableId,
        module: work.module,
        authorId: null,
        kind: "system",
        text,
        createdAt: new Date(),
        attempt: randomUUID(),
      };
      const admitted = await col.updateOne(validEntry(work), { $push: { _messages: message } });
      if (!admitted.matchedCount) throw busy();
      const handle = handles.get(work.module);
      if (handle)
        await handle.retryCommitted(`publishing the chat messages of table ${work.tableId}`, () =>
          settleMessages(work.tableId),
        );
      return message;
    },
    async create(user: AuthUser, body: z.infer<typeof createTableSchema>) {
      const module = genericModule(body.module);
      if (!module)
        throw new ApiError(400, "TABLE_MODULE", "没有这个使用平台通用桌流程的规则模块。");
      if (!deps.ready(module)) throw unavailable();
      const { operationId, password, ...fields } = body;
      // The password itself is never part of the stored request hash; a replay is checked
      // against the table's salted hash instead.
      const requestHash = createHash("sha256")
        .update(JSON.stringify({ ...fields, private: !!password }))
        .digest("hex");
      const conflict = () =>
        new ApiError(409, "TABLE_OPERATION_CONFLICT", "该操作编号已用于另一项请求。");
      const replay = async () => {
        const prior = operationId && (await col.findOne({ createdBy: user.id, operationId }));
        if (!prior) return null;
        if (prior.requestHash !== requestHash) throw conflict();
        const samePassword = prior.passwordHash
          ? !!password && (await verifyPassword(password, prior.passwordHash))
          : !password;
        if (!samePassword) throw conflict();
        return { view: (await views(user, [prior]))[0], created: false };
      };
      const launch = (tableId: string) =>
        launchTable(user, module, tableId, body, requestHash, replay);
      if (!operationId) return launch(randomUUID());
      const claimId = `${user.id}:${operationId}`;
      const owner = randomUUID();
      const lease = () => new Date(Date.now() + claimLeaseMs);
      const claimPassword = password ? await hashPassword(password) : undefined;
      // The same request as a claim's: the same fields, and the same password (or none).
      const sameRequest = async (held: TableLaunchDoc) =>
        held.requestHash === requestHash &&
        (held.passwordHash
          ? !!password && (await verifyPassword(password, held.passwordHash))
          : !password);
      for (let step = 0; step < claimWaitSteps; step++) {
        const prior = await replay();
        if (prior) return prior;
        let claim: TableLaunchDoc | null = {
          _id: claimId,
          tableId: randomUUID(),
          requestHash,
          owner,
          lease: lease(),
          expiresAt: new Date(Date.now() + claimKeepMs),
          ...(claimPassword ? { passwordHash: claimPassword } : {}),
        };
        try {
          await launches.insertOne(claim);
        } catch (error) {
          if (!(error instanceof MongoServerError && error.code === 11000)) throw error;
          // Another attempt has it: one still in flight (wait for its table), or one that left
          // an unclear outcome (take it over, with its table id and password).
          const held = await launches.findOne({ _id: claimId });
          if (held && !(await sameRequest(held))) throw conflict();
          claim =
            held &&
            (await launches.findOneAndUpdate(
              { _id: claimId, owner: held.owner, lease: { $lte: new Date() } },
              { $set: { owner, lease: lease() } },
              { returnDocument: "after" },
            ));
          if (!claim) {
            await new Promise((resolve) => setTimeout(resolve, claimWaitMs));
            continue;
          }
        }
        // An earlier attempt may have finished between the look above and the claim.
        let certain = false;
        try {
          const finished = await replay();
          certain = true;
          if (finished) return finished;
          certain = false;
          const result = await launchTable(user, module, claim.tableId, body, requestHash, replay, {
            passwordHash: claim.passwordHash,
          });
          certain = true;
          return result;
        } catch (error) {
          // Refused before anything was taken: nothing to keep the claim for.
          if (error instanceof ApiError && error.status < 500) certain = true;
          throw error;
        } finally {
          // A failure here must not change the answer: the claim then expires or is taken over.
          const done = certain
            ? launches.deleteOne({ _id: claimId, owner })
            : launches.updateOne({ _id: claimId, owner }, { $set: { lease: new Date(0) } });
          await done.catch((err) => deps.log(err, `Could not give back the claim ${claimId}`));
        }
      }
      throw busy();
    },
    /**
     * Admits a message to the table's chat: only while the table has not ended and `authorId`
     * hosts or plays there, in one write on the table, and once per message id. False when not.
     */
    async admitMessage(message: AdmittedMessage) {
      const admitted = await col.updateOne(
        {
          _id: message.tableId,
          status: { $ne: "ended" },
          // A host's or player's post always has its author.
          $or: [{ hostIds: message.authorId! }, { participantIds: message.authorId! }],
          "_messages._id": { $ne: message._id },
        },
        { $push: { _messages: message } },
      );
      return admitted.matchedCount > 0;
    },
    /** Publishes the table's admitted messages (see `settleMessages`). */
    settleMessages,
    /**
     * `settleMessages` that never throws: a failure is logged and retried in the background (and
     * the end, the next post or the next start publishes them in any case).
     */
    async settleMessagesSoon(moduleId: string, tableId: string) {
      const handle = handles.get(moduleId);
      if (!handle) return settleMessages(tableId);
      await handle.retryCommitted(`publishing the chat messages of table ${tableId}`, () =>
        settleMessages(tableId),
      );
    },
    /** An admitted message not yet published, by id. */
    async admittedMessage(tableId: string, id: string) {
      const doc = await col.findOne(
        { _id: tableId, "_messages._id": id },
        { projection: { _messages: 1 } },
      );
      return doc?._messages?.find((m) => m._id === id) ?? null;
    },
    async join(
      user: AuthUser,
      id: string,
      { password, sheetId }: { password?: string; sheetId?: string },
    ) {
      const loaded = await load(id);
      const module = loaded.module;
      let doc = loaded.doc;
      const check = (t: GenericTableDoc) => {
        if (t.hostIds.includes(user.id))
          throw new ApiError(
            409,
            "TABLE_HOST_CANNOT_JOIN",
            "主持人不能以玩家身份加入自己主持的桌。",
          );
        if (t.participantIds.includes(user.id)) return false;
        if (t.status !== "recruiting")
          throw new ApiError(409, "TABLE_NOT_RECRUITING", "这张桌已经停止招募。");
        return true;
      };
      if (!check(doc)) return (await views(user, [doc]))[0];
      if (doc.passwordHash && !(await verifyPassword(password ?? "", doc.passwordHash)))
        throw new ApiError(403, "TABLE_PASSWORD", "这是私人桌，请输入正确的密码。");
      // The sheet the player brings: theirs, of the module's seated kind. Neither its owner nor
      // its kind ever changes, so the check holds for the write below.
      const sheet = await deps.seat(user, module, sheetId);
      for (let attempt = 0; attempt < attempts; attempt++) {
        // The module may refuse. Its decision holds only for the table it saw: the write
        // requires the same version, and a table that changed meanwhile is shown to it again.
        await module.tables.generic?.join?.(deps.instance(module), hookView(doc), user, sheet);
        const joined = await col.findOneAndUpdate(
          {
            _id: id,
            version: doc.version,
            status: "recruiting",
            hostIds: { $ne: user.id },
            participantIds: { $ne: user.id },
          },
          {
            $push: {
              participantIds: user.id,
              ...(sheet ? { seats: { userId: user.id, sheetId: sheet.id } } : {}),
            },
            $addToSet: { playedBy: user.id },
            $set: { updatedAt: new Date() },
            $inc: { version: 1 },
          },
          { returnDocument: "after", projection: hidden },
        );
        if (joined) {
          await sync(joined);
          return (await views(user, [joined]))[0];
        }
        doc = (await load(id)).doc;
        if (!check(doc)) return (await views(user, [doc]))[0];
      }
      throw busy();
    },
    async leave(user: AuthUser, id: string) {
      const until = Date.now() + workWaitMs;
      for (let attempt = 0; attempt < attempts; attempt++) {
        const { doc } = await load(id);
        if (!doc.participantIds.includes(user.id)) return (await views(user, [doc]))[0];
        if (doc.status !== "recruiting") throw wrongStatus();
        // Work on the player's sheet in progress here (theirs, or a host's) finishes first. The
        // write requires the seat as read, so a leave that read an earlier seat (the player left
        // and came back with another sheet meanwhile) neither skips that sheet's work nor takes
        // the new seat away: it reads again.
        const seated = doc.seats?.find((s) => s.userId === user.id)?.sheetId;
        if (seated) await workDone(id, until, { sheetId: seated });
        const left = await col.findOneAndUpdate(
          {
            _id: id,
            status: "recruiting",
            participantIds: user.id,
            ...(seated
              ? {
                  seats: { $elemMatch: { userId: user.id, sheetId: seated } },
                  ...noWork({ sheetId: seated }),
                }
              : { "seats.userId": { $ne: user.id } }),
          },
          {
            $pull: { participantIds: user.id, seats: { userId: user.id } },
            $set: { updatedAt: new Date() },
            $inc: { version: 1 },
          },
          { returnDocument: "after", projection: hidden },
        );
        if (left) {
          await sync(left);
          return (await views(user, [left]))[0];
        }
      }
      throw busy();
    },
    async start(user: AuthUser, id: string) {
      const { doc, module } = await load(id);
      if (!doc.hostIds.includes(user.id)) throw hostRequired();
      const now = new Date();
      const started = await col.findOneAndUpdate(
        { _id: id, status: "recruiting", hostIds: user.id },
        [
          {
            $set: {
              status: "active",
              startedAt: { $literal: now },
              updatedAt: { $literal: now },
              version: { $add: ["$version", 1] },
            },
          },
          {
            $set: {
              startedAs: {
                hostIds: "$hostIds",
                participantIds: "$participantIds",
                playedBy: "$playedBy",
                version: "$version",
              },
            },
          },
        ],
        { returnDocument: "after", projection: hidden },
      );
      if (!started) {
        const now = (await load(id)).doc;
        throw now.hostIds.includes(user.id) ? wrongStatus() : hostRequired();
      }
      await sync(started);
      await react(module, id);
      return (await views(user, [started]))[0];
    },
    async end(user: AuthUser, id: string) {
      const { doc, module } = await load(id);
      if (!doc.hostIds.includes(user.id)) throw hostRequired();
      const until = Date.now() + workWaitMs;
      for (let attempt = 0; attempt < attempts; attempt++) {
        // Free rolls and chat messages admitted before the end are recorded and published first,
        // and sheet work admitted before it is waited for; the end requires none left, so nothing
        // admitted appears after it.
        await workDone(id, until);
        await finishFreeRolls(id);
        await settleMessages(id);
        const ended = await col.findOneAndUpdate(
          {
            _id: id,
            status: { $in: ["recruiting", "active"] },
            hostIds: user.id,
            "_freeRolls.0": { $exists: false },
            "_messages.0": { $exists: false },
            ...noWork(),
          },
          {
            $set: { status: "ended", endedAt: new Date(), updatedAt: new Date() },
            $inc: { version: 1 },
          },
          { returnDocument: "after", projection: hidden },
        );
        if (ended) {
          await sync(ended);
          await react(module, id);
          return (await views(user, [ended]))[0];
        }
        const now = (await load(id)).doc;
        if (!now.hostIds.includes(user.id)) throw hostRequired();
        if (now.status === "ended") throw wrongStatus();
      }
      throw busy();
    },
  };
}

/** The table id of a route, or a 404 for anything that is no table id. */
const tableId = (params: unknown) => {
  const parsed = z.object({ id: z.uuid() }).safeParse(params);
  if (!parsed.success) throw notFound();
  return parsed.data.id;
};

export function registerGenericTableRoutes(app: FastifyInstance, generic: GenericTables) {
  app.get("/api/v1/tables", async (req) => ({
    data: await generic.list(req.user, tableQuerySchema.parse(req.query ?? {})),
  }));
  app.post("/api/v1/tables", async (req, reply) => {
    const { view, created } = await generic.create(req.user, createTableSchema.parse(req.body));
    return reply.code(created ? 201 : 200).send({ data: view });
  });
  app.get("/api/v1/tables/:id", async (req) => ({
    data: await generic.read(req.user, tableId(req.params)),
  }));
  app.post("/api/v1/tables/:id/join", async (req) => {
    const id = tableId(req.params);
    const body = joinTableSchema.parse(req.body ?? {});
    return { data: await generic.join(req.user, id, body) };
  });
  app.post("/api/v1/tables/:id/leave", async (req) => ({
    data: await generic.leave(req.user, tableId(req.params)),
  }));
  app.post("/api/v1/tables/:id/start", async (req) => ({
    data: await generic.start(req.user, tableId(req.params)),
  }));
  app.post("/api/v1/tables/:id/end", async (req) => ({
    data: await generic.end(req.user, tableId(req.params)),
  }));
}
