import { genericStudio, scenarioStarted } from "./generic-studio.js";
import type { ScenarioProgress } from "../sdk/studio.js";
import type { ScenarioStudio } from "./scenario-studio.js";
import { messageJournal, type AdmittedMessage } from "./message-journal.js";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { MongoServerError, type Db } from "mongodb";
import { z } from "zod";
import type {
  AnyModule,
  ModuleAccounts,
  ModuleSheet,
  DiceVisibility,
  SheetFence,
  SheetSeatKind,
  SheetSeating,
  SheetWorkRequest,
} from "../sdk/index.js";
import { ruleSetId } from "../sdk/sheets.js";
import { hashPassword, verifyPassword, type AuthUser } from "./accounts.js";
import {
  DiceExpressionError,
  type DiceRollDoc,
  type DiceService,
  type ModuleDice,
} from "./dice/index.js";
import { ApiError } from "./errors.js";
import { sheetsOf } from "./modules.js";
import { channelView, currentChannel } from "./scene-chat.js";
import { validateTacticalStart } from "./table-tactical.js";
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
  ruleSet?: string;
  allowMulticlass?: boolean;
  title: string;
  summary: string;
  status: GenericTableStatus;
  hostIds: string[];
  /** Private music authorization term. Absent until the first hand-over. */
  musicHostTerm?: number;
  participantIds: string[];
  /** Everyone who has ever joined, including those who left. Never shrinks. */
  playedBy: string[];
  /** Omitted on legacy tables, which are public even when they require a password. */
  visibility?: "public" | "unlisted";
  /** A public table's optional join password (scrypt). Never returned. */
  passwordHash?: string;
  /** Private admission sources. Revoking or replacing them bumps the join guard (version). */
  _invites?: { id: string; target: string; from: string; generation: string; expiresAt: Date }[];
  _roomCode?: { digest: string; expiresAt: Date };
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
  scenario?: ScenarioProgress;
  pendingDiceBotId?: string;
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
   * Sheets hosts seated at the table (NPCs), each with its owner, a host when it was seated.
   * Removed by a host; counted like players' sheets while the table has not ended.
   */
  npcs?: TableSeat[];
  /**
   * The table ended and the sheets seated there are to be kept by its module (set by the end,
   * cleared once they are; a stop between the two is caught up at the next start or read).
   */
  snapshotDue?: true;
  /** When the module kept the sheets seated at the end. Tables ended before 4-2b have none. */
  snapshotAt?: Date;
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

/** A seat: the sheet a player brought, or a host's sheet a host seated (`userId` its owner). */
export type TableSeat = { userId: string; sheetId: string };
/** The most sheets hosts may seat at one table. */
export const npcLimit = 50;

/** Sheet work admitted at a table (see `_actions`). */
export type SheetWork = {
  _id: string;
  /** A seat in the process of being added at a single-class table. */
  reserving?: true;
  actorId: string;
  sheetId: string;
  /**
   * Whether the worker acts as the sheet's owner (a player there) or as a host. Work on a sheet
   * hosts seated (an NPC) is admitted as a host's, its owner's included: it needs them to host.
   */
  role: "owner" | "host";
  /** Set for work on a sheet hosts seated. */
  npc?: true;
  startedAt: Date;
  /** The server process that runs it, and its place in that process's order of work. */
  runner: string;
  seq: number;
  /** The sheets it may write: its own, and any the module's action writes (`extendWork`). */
  sheetIds: string[];
  /** Taken over (its process stopped): it may write nothing more and is about to be removed. */
  revoked?: boolean;
};

/** The work a call runs in, if any (`withWork`): where it may write, and who runs it. */
export type WorkContext = {
  tableId: string;
  workId: string;
  module: string;
  actorId: string;
  sheetIds: Set<string>;
};

/** Omit admission sources, journals, sheet work, and the start's snapshot. */
const hidden = {
  _invites: 0,
  _roomCode: 0,
  _freeRolls: 0,
  _messages: 0,
  _actions: 0,
  startedAs: 0,
} as const;

const listed = { visibility: { $ne: "unlisted" } } as const;
const currentSeats = (userId: string) => [{ hostIds: userId }, { participantIds: userId }];
const readable = (userId: string) => ({ $or: [listed, ...currentSeats(userId)] });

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
  /** The edition chosen at creation, for modules declaring rule sets. */
  ruleSet?: string;
  /** Absent on older tables is equivalent to false. */
  allowMulticlass?: boolean;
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
  /** The sheets hosts seated (NPCs), each with its owner. */
  npcs: TableSeat[];
  createdBy: string;
  createdAt: Date;
  /** When hosts, players, seats or status last changed. */
  updatedAt: Date;
  startedAt: Date | null;
  endedAt: Date | null;
  version: number;
};

/** One of a module's generic tables and how a user relates to it (`ctx.tables.involving`). */
export type GenericTableEntry = { table: GenericTable; access: TableAccess };

export const createTableSchema = z
  .object({
    module: z.string().trim().min(1).max(40),
    title: z.string().trim().min(1).max(80),
    summary: z.string().trim().max(2000).default(""),
    visibility: z.enum(["public", "unlisted"]).optional(),
    // Only public tables may require a password.
    password: z.string().min(4).max(64).optional(),
    operationId: z.uuid().optional(),
    ruleSet: z.string().regex(ruleSetId).optional(),
    allowMulticlass: z.boolean().optional(),
    scenarioReleaseId: z.uuid().optional(),
    diceBotId: z
      .string()
      .regex(/^[A-Za-z0-9_-]{16,80}$/)
      .optional(),
  })
  .strict()
  .refine((body) => body.visibility !== "unlisted" || body.password === undefined, {
    path: ["password"],
    message: "非公开桌不能同时设置加入密码。",
  });
export const joinTableSchema = z
  .object({
    password: z.string().max(64).optional(),
    admission: z.string().min(1).max(256).optional(),
    // The player's sheet of the module's seated kind (GET /modules: sheets).
    sheetId: z.uuid().optional(),
  })
  .strict();
export const seatNpcSchema = z
  .object({
    // A sheet of the caller's, of a kind hosts may seat (GET /modules: sheets.kinds[].hostSeat).
    sheetId: z.uuid(),
  })
  .strict();
export const tableQuerySchema = z
  .object({
    module: z.string().trim().min(1).max(40).optional(),
    status: z.enum(genericTableStatuses).optional(),
    scope: z.enum(["all", "mine"]).optional(),
  })
  .strict();
export const genericTableRequestSchemas = {
  "POST /tables": createTableSchema,
  "POST /tables/{id}/join": joinTableSchema,
  "POST /tables/{id}/sheets": seatNpcSchema,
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

export const supportsMulticlass = (module: AnyModule) =>
  module.capabilities.includes(`${module.id}.multiclass-v1`);

const projection = (t: GenericTableDoc): TableProjection => ({
  id: t._id,
  module: t.module,
  kind: t.kind,
  title: t.title,
  status: t.status,
  hostIds: t.hostIds,
  musicHostTerm: t.musicHostTerm ?? 0,
  ...(t.visibility === "unlisted" && { privateSeats: true, unlisted: true }),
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
  ...(t.ruleSet !== undefined && { ruleSet: t.ruleSet }),
  ...(t.allowMulticlass !== undefined && { allowMulticlass: t.allowMulticlass }),
  title: t.title,
  summary: t.summary,
  status: t.status,
  hostIds: [...t.hostIds],
  participantIds: [...t.participantIds],
  playedIds: [...t.playedBy],
  private: !!t.passwordHash,
  seats: (t.seats ?? []).map((s) => ({ userId: s.userId, sheetId: s.sheetId })),
  npcs: (t.npcs ?? []).map((s) => ({ userId: s.userId, sheetId: s.sheetId })),
  createdBy: t.createdBy,
  createdAt: t.createdAt,
  updatedAt: t.updatedAt,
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
    updatedAt: t.startedAt ?? t.updatedAt,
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
function tableView(
  t: GenericTableDoc,
  access: TableAccess,
  names: Map<string, string>,
  module: AnyModule,
) {
  const seat = new Map((t.seats ?? []).map((s) => [s.userId, s.sheetId]));
  return {
    id: t._id,
    module: t.module,
    kind: t.kind,
    ...(t.ruleSet !== undefined && { ruleSet: t.ruleSet }),
    ...(supportsMulticlass(module) && { allowMulticlass: t.allowMulticlass === true }),
    title: t.title,
    summary: t.summary,
    status: t.status,
    ...(t.visibility !== undefined && { visibility: t.visibility }),
    private: !!t.passwordHash,
    hasScenario: !!t.scenario && (access.host || (access.member && scenarioStarted(t))),
    hosts: t.hostIds.map(person(names)),
    players: t.participantIds.map((id) => ({
      ...person(names)(id),
      sheetId: seat.get(id) ?? null,
    })),
    npcs: (t.npcs ?? []).map((s) => ({ sheetId: s.sheetId, owner: person(names)(s.userId) })),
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
/** One sheet sits at a table once: as a player's, or as an NPC a host seated. */
const seatedThere = () => new ApiError(409, "TABLE_SHEET_SEATED", "这张角色卡已经在这张桌上了。");
const busy = () => new ApiError(409, "TABLE_BUSY", "这张桌正在变化，请稍后重试。");

export type GenericTables = Awaited<ReturnType<typeof createGenericTables>>;

export async function createGenericTables(
  db: Db,
  deps: {
    tables: TableService;
    studio: Pick<ScenarioStudio, "initial">;
    dice: DiceService;
    grants: GrantService;
    accounts: ModuleAccounts;
    validateDiceBot(module: string, userId: string, botId: string): Promise<void>;
    bindDiceBot(
      tableId: string,
      module: string,
      userId: string,
      botId: string,
      createdAt: Date,
    ): Promise<void>;
    /** A module the server has (running or not), by id. */
    manifest(id: string): AnyModule | undefined;
    /** Whether a module is running. */
    ready(module: AnyModule): boolean;
    /** A running module's instance, for its hooks; a 503 when it is not running. */
    instance(module: AnyModule): unknown;
    /** A generic table changed (created, joined, left, started, ended, handed over). */
    changed(table: { id: string; module: string; audience?: string[] }): void;
    admission?: (userId: string, tableId: string, token: string | undefined) => Promise<boolean>;
    /** Puts an admitted message into the table's chat; idempotent (the chat's `publish`). */
    publish(message: AdmittedMessage): Promise<void>;
    /**
     * The sheet `user` seats at a table of `module`, as the module's hooks see it: as a player
     * joining (`sheetId` from the join request; null when the module seats no sheet and none was
     * given; throws when one is required but missing, or the sheet is not the user's or not of
     * the seated kind), or as a host seating their own (`npc`; throws when it is not theirs or
     * not of a kind hosts seat).
     */
    seat(
      user: AuthUser,
      module: AnyModule,
      sheetId: string | undefined,
      as: SheetSeatKind,
    ): Promise<ModuleSheet | null>;
    reserveSeat(module: AnyModule, sheet: ModuleSheet): Promise<boolean>;
    /**
     * The sheet tokens of the module's admitted work (its sheet provider); null for a module that
     * keeps no sheets (any more), which admits no such work.
     */
    fence(moduleId: string): SheetFence | null;
    /** Whether the module keeps the sheets seated at its tables when they end. */
    keepsSheets(module: AnyModule): boolean;
    /** Has the module keep the sheets seated at `table`, which has just ended. */
    snapshot(module: AnyModule, table: GenericTable): Promise<void>;
    log(err: unknown, message: string): void;
  },
) {
  const col = db.collection<GenericTableDoc>("genericTables");
  const launches = db.collection<TableLaunchDoc>("tableLaunches");
  await Promise.all([
    launches.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    col.createIndex({ "_messages._id": 1 }, { sparse: true }),
    col.createIndex({ "seats.sheetId": 1 }, { sparse: true }),
    col.createIndex({ "npcs.sheetId": 1 }, { sparse: true }),
    col.createIndex({ module: 1, status: 1, createdAt: -1 }),
    col.createIndex({ createdAt: -1, _id: -1 }),
    // A user's tables in a module (`involving`): every player is in `playedBy`.
    col.createIndex({ hostIds: 1, module: 1 }),
    col.createIndex({ participantIds: 1, module: 1 }),
    col.createIndex({ playedBy: 1, module: 1 }),
    col.createIndex({ createdBy: 1, module: 1 }),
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

  // Commit the selection with the table; incomplete setup is retried on replay and startup.
  async function finishDiceBot(t: GenericTableDoc) {
    if (!t.pendingDiceBotId) return;
    await deps.bindDiceBot(t._id, t.module, t.createdBy, t.pendingDiceBotId, t.createdAt);
    await col.updateOne(
      { _id: t._id, pendingDiceBotId: t.pendingDiceBotId },
      { $unset: { pendingDiceBotId: "" } },
    );
  }
  async function sync(t: GenericTableDoc) {
    await finishDiceBot(t);
    await deps.tables.sync(projection(t));
    deps.changed({
      id: t._id,
      module: t.module,
      ...(t.visibility === "unlisted" && { audience: [...t.hostIds, ...t.participantIds] }),
    });
  }
  async function names(list: GenericTableDoc[]) {
    const ids = [
      ...new Set(
        list.flatMap((t) => [
          ...t.hostIds,
          ...t.participantIds,
          ...(t.npcs ?? []).map((s) => s.userId),
        ]),
      ),
    ];
    const accounts = ids.length ? await deps.accounts.find(ids) : [];
    return new Map(accounts.map((a) => [a.id, a.displayName]));
  }
  async function entries(user: AuthUser, list: GenericTableDoc[]): Promise<GenericTableEntry[]> {
    const access = await deps.tables.accessMany(user, list.map(projection));
    return list.map((t) => ({ table: hookView(t), access: access.get(t._id)! }));
  }
  async function views(user: AuthUser, list: GenericTableDoc[]) {
    const [access, people] = await Promise.all([
      deps.tables.accessMany(user, list.map(projection)),
      names(list),
    ]);
    return list.map((t) => tableView(t, access.get(t._id)!, people, genericModule(t.module)!));
  }

  function runningModule(doc: GenericTableDoc) {
    const module = genericModule(doc.module);
    if (!module || !deps.ready(module)) throw unavailable();
    return module;
  }

  /** Check visibility before module availability, including on retries of a mutation. */
  async function load(user: AuthUser, id: string) {
    const doc = await col.findOne({ _id: id, ...readable(user.id) }, { projection: hidden });
    if (!doc) throw notFound();
    return { doc, module: runningModule(doc) };
  }

  /** Even a custom provider must return the requested sheet of the right edition and role.
   * The edition comes only from the module's declaration, never editable sheet values. */
  async function seatFor(
    user: AuthUser,
    module: AnyModule,
    table: GenericTableDoc,
    sheetId: string | undefined,
    as: SheetSeatKind,
  ) {
    const sheet = await deps.seat(user, module, sheetId, as);
    if (
      supportsMulticlass(module) &&
      table.allowMulticlass !== true &&
      Array.isArray(sheet?.values.multiclass) &&
      sheet.values.multiclass.length
    )
      throw new ApiError(400, "TABLE_RULE_MISMATCH", "这张桌未开启兼职，请选择单职业角色卡。");
    const kinds = sheetsOf(module)?.kinds;
    if (table.ruleSet === undefined && !kinds?.some((k) => k.ruleSet)) return sheet;
    if (!table.ruleSet)
      throw new ApiError(
        400,
        "TABLE_RULE_MISMATCH",
        "这张旧桌没有指定规则版本，请选择已指定版本的桌。",
      );
    const kind = kinds?.find((k) => k.id === sheet?.kind);
    if (
      !sheet ||
      !sheetId ||
      sheet.id !== sheetId ||
      sheet.ownerId !== user.id ||
      sheet.module !== module.id ||
      !kind ||
      (as === "npc" ? !kind.hostSeat : kind.seat === "none")
    )
      throw new ApiError(
        400,
        as === "npc" ? "TABLE_NPC_INVALID" : "TABLE_SHEET_INVALID",
        "请选择自己的、允许以此身份入座的角色卡。",
      );
    if (kind.ruleSet !== table.ruleSet)
      throw new ApiError(
        400,
        "TABLE_RULE_MISMATCH",
        `这张桌使用 ${table.ruleSet} 版规则，所选角色卡${kind.ruleSet ? `使用 ${kind.ruleSet} 版规则` : "没有规则版本"}。请选择版本一致的角色卡。`,
      );
    return sheet;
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

  const { admitMessage, admittedMessage, settleMessages } = messageJournal(
    db,
    col.collectionName,
    deps.publish,
  );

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
  // Standalone Mongo: publish a provisional seat before invalidating in-flight multiclass
  // writes on the sheet. A later edit sees either this reservation or the committed seat.
  // A stopped worker's reservation is reclaimed like other sheet work; a delayed admission
  // cannot commit once its token has been revoked. No public version changes on refusal.
  async function admitSeat(
    module: AnyModule,
    table: GenericTableDoc,
    sheet: ModuleSheet | null,
    as: SheetSeatKind,
    commit: (guard: {
      _actions?: { $elemMatch: { _id: string; revoked: { $ne: boolean } } };
    }) => Promise<GenericTableDoc | null>,
  ) {
    if (!sheet || !supportsMulticlass(module) || table.allowMulticlass === true) return commit({});
    if (closing) throw unavailable();
    const entry: SheetWork = {
      _id: randomUUID(),
      reserving: true,
      actorId: sheet.ownerId,
      sheetId: sheet.id,
      role: as === "player" ? "owner" : "host",
      startedAt: new Date(),
      runner,
      seq: nextSeq++,
      sheetIds: [],
    };
    running.add(entry._id);
    try {
      const held = await col.updateOne(
        { _id: table._id, status: { $ne: "ended" } },
        { $push: { _actions: entry } },
      );
      if (!held.matchedCount || !(await deps.reserveSeat(module, sheet))) return null;
      return await commit({ _actions: { $elemMatch: { _id: entry._id, revoked: { $ne: true } } } });
    } finally {
      await col
        .updateOne({ _id: table._id }, { $pull: { _actions: { _id: entry._id } } })
        .catch((err) => deps.log(err, `Could not release seat reservation at ${table._id}`));
      running.delete(entry._id);
    }
  }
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
  /** The fence of a module's admitted work, which only a module keeping sheets admits. */
  const fenceOf = (moduleId: string) => {
    const fence = deps.fence(moduleId);
    if (!fence) throw new Error(`Rules module ${moduleId} keeps no sheets to fence`);
    return fence;
  };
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
  async function takeOver(moduleId: string, tableId: string, entries: SheetWork[]) {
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
      // A module that no longer declares sheets has nothing to take them back from: the entry
      // (left by its earlier version) is only removed.
      if (!entry.reserving) await deps.fence(moduleId)?.revoke(entry._id, sheetIds);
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
      { projection: { _actions: 1, module: 1 } },
    );
    if (!doc) return;
    const stopped = new Set(await stoppedRunners());
    // This process's finished leftovers go through `takeOver` too: if releasing their sheet tokens
    // failed, every token must be revoked before the table entry is removed.
    await takeOver(
      doc.module,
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
   * Admits a roll of the current work onto its table (the free-roll journal) while the work holds
   * its place, then records it; the end records admitted rolls before it takes effect.
   */
  async function admitWorkRoll(roll: DiceRollDoc) {
    const work = inWork();
    const admitted = await col.updateOne(validEntry(work), { $push: { _freeRolls: roll } });
    if (!admitted.matchedCount) throw busy();
    const handle = handles.get(work.module);
    if (handle)
      await handle.retryCommitted(`recording the rolls of table ${work.tableId}`, () =>
        finishFreeRolls(work.tableId),
      );
  }
  /**
   * Admits a system message of the current work onto its table while the work holds its place,
   * then publishes it; the end publishes admitted messages before it takes effect.
   */
  async function admitWorkMessage(text: string) {
    const work = inWork();
    const message: AdmittedMessage = {
      _id: randomUUID(),
      tableId: work.tableId,
      module: work.module,
      authorId: null,
      kind: "system",
      text,
      ...currentChannel(work.tableId),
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
  }

  /**
   * Has the module keep the sheets seated at an ended table whose snapshot is due, and marks it
   * kept. A failure is logged and leaves it due: the next read of the table's sheets or the next
   * start tries again, and what was kept stays as it was.
   */
  /**
   * Has the module keep the sheets of an ended table still due. A failure is logged and leaves the
   * table due, to be made up for at the next read or start; `rethrow` (a read of its sheets) also
   * reports it, so the reader is not told that nothing sat there.
   */
  async function keep(module: AnyModule, tableId: string, { rethrow = false } = {}) {
    try {
      const doc = await col.findOne(
        { _id: tableId, status: "ended", snapshotDue: true },
        { projection: hidden },
      );
      if (!doc) return;
      await deps.snapshot(module, hookView(doc));
      await col.updateOne(
        { _id: tableId, snapshotDue: true },
        { $unset: { snapshotDue: "" }, $set: { snapshotAt: new Date() } },
      );
    } catch (err) {
      deps.log(err, `Could not keep the sheets of table ${tableId}`);
      if (rethrow) throw err;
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
      const doc = await col.findOne(
        { _id: tableId, module: moduleId, ...listed },
        { projection: hidden },
      );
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
        {
          $set: { hostIds: [user.id], updatedAt: new Date() },
          $unset: { _invites: "", _roomCode: "" },
          $inc: { version: 1, musicHostTerm: 1 },
        },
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
    // Validate new launches only: an operation replay returns its original table even after
    // the module's set of available editions changes. ruleSet is already in the request hash.
    const { operationId, password, diceBotId, ruleSet } = body;
    const editions = sheetsOf(module)?.kinds.filter((k) => k.seat !== "none" && k.ruleSet) ?? [];
    if (editions.length ? !editions.some((k) => k.ruleSet === ruleSet) : ruleSet !== undefined)
      throw new ApiError(
        400,
        "TABLE_RULE_SET",
        editions.length
          ? `请选择此模块支持的规则版本：${editions.map((k) => k.ruleSet).join("、")}。`
          : "此模块不支持选择规则版本。",
      );
    if (diceBotId) await deps.validateDiceBot(module.id, user.id, diceBotId);
    const passwordHash =
      claim.passwordHash ?? (password ? await hashPassword(password) : undefined);
    const now = new Date();
    const doc: GenericTableDoc = {
      _id: tableId,
      module: module.id,
      kind: module.tables.generic?.kind ?? "table",
      ...(ruleSet !== undefined && { ruleSet }),
      ...(supportsMulticlass(module) && { allowMulticlass: body.allowMulticlass ?? false }),
      title: body.title,
      summary: body.summary,
      status: "recruiting",
      visibility: body.visibility ?? "public",
      hostIds: [user.id],
      participantIds: [],
      playedBy: [],
      ...(passwordHash ? { passwordHash } : {}),
      createdBy: user.id,
      createdAt: now,
      updatedAt: now,
      version: 0,
      ...(operationId ? { operationId, requestHash } : {}),
      ...(diceBotId ? { pendingDiceBotId: diceBotId } : {}),
      ...(body.scenarioReleaseId
        ? { scenario: await deps.studio.initial(user.id, module.id, body.scenarioReleaseId) }
        : {}),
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
        "此模块当前不允许你发起新桌，请联系平台 GM 核对开桌权限。",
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
        studio: genericStudio(col, module.id),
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
            { _id: tableId, module: module.id, ...readable(user.id) },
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
          module.id,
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
      for await (const t of col.find(
        { module: module.id, pendingDiceBotId: { $exists: true } },
        { projection: hidden },
      ))
        await finishDiceBot(t);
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
      // Sheets of tables that ended just before a stop, not yet kept.
      for await (const doc of col.find(
        { module: module.id, status: "ended", snapshotDue: true },
        { projection: { _id: 1 } },
      ))
        await keep(module, doc._id);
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
          {
            module: { $in: modules },
            ...(query.status ? { status: query.status } : {}),
            ...(query.scope === "mine" ? { $or: currentSeats(user.id) } : listed),
          },
          { projection: hidden },
        )
        .sort({ createdAt: -1, _id: -1 })
        .limit(tableListLimit)
        .toArray();
      return views(user, docs);
    },
    async read(user: AuthUser, id: string) {
      const { doc } = await load(user, id);
      return (await views(user, [doc]))[0];
    },
    /**
     * The tables of `moduleId` that `user` hosts, plays at, has played at or started, most
     * recently changed first, at most `limit`: the tables `GET /tables` and `GET /tables/{id}`
     * serve, never a record the registry kept of a table that is gone (`ctx.tables.involving`).
     */
    async involving(user: AuthUser, moduleId: string, limit: number) {
      const docs = await col
        .find(
          {
            module: moduleId,
            // Past participation or creation does not grant access to an unlisted table.
            $or: [
              ...currentSeats(user.id),
              { ...listed, playedBy: user.id },
              { ...listed, createdBy: user.id },
            ],
          },
          { projection: hidden },
        )
        .sort({ updatedAt: -1, _id: -1 })
        .limit(limit)
        .toArray();
      return entries(user, docs);
    },
    /** The tables of `moduleId` among `ids`, in no particular order (`ctx.tables.find`). */
    async find(user: AuthUser, moduleId: string, ids: readonly string[]) {
      const wanted = [...new Set(ids.filter((id) => typeof id === "string"))];
      if (!wanted.length) return [];
      const docs = await col
        .find(
          { _id: { $in: wanted }, module: moduleId, ...readable(user.id) },
          { projection: hidden },
        )
        .toArray();
      return entries(user, docs);
    },
    /**
     * A table, its running module and how `user` relates to it; 404 or 503 otherwise. For an
     * ended table, whether its module kept the sheets seated at the end (`taken`), is still to
     * (`due`), or never will (`none`: it ended before tables kept them, or keeps no sheets).
     */
    async at(user: AuthUser, id: string) {
      const { doc, module } = await load(user, id);
      return {
        table: hookView(doc),
        module,
        access: await deps.tables.access(user, projection(doc)),
        snapshot: doc.snapshotAt
          ? ("taken" as const)
          : doc.snapshotDue
            ? ("due" as const)
            : ("none" as const),
      };
    },
    /** Internal tactical cards only; user-facing callers must go through `at`. */
    async table(id: string) {
      const doc = await col.findOne({ _id: id }, { projection: hidden });
      if (!doc) throw notFound();
      runningModule(doc);
      return hookView(doc);
    },
    /**
     * Has the module keep the sheets of an ended table whose snapshot is still due (see `end`),
     * for a read of them: a failure is thrown (and the table stays due).
     */
    async keepSheets(module: AnyModule, tableId: string) {
      await keep(module, tableId, { rethrow: true });
    },
    /**
     * For each of `sheetIds`, the module's tables (not ended) it is seated at, oldest first, with
     * how `user` relates to each and how the sheet sits there. Only while the module runs.
     */
    async seating(user: AuthUser, moduleId: string, sheetIds: readonly string[]) {
      const out = new Map<string, SheetSeating[]>();
      const module = genericModule(moduleId);
      if (!sheetIds.length || !module || !deps.ready(module)) return out;
      const ids = [...sheetIds];
      const docs = await col
        .find(
          {
            module: moduleId,
            status: { $ne: "ended" },
            $and: [readable(user.id)],
            $or: [{ "seats.sheetId": { $in: ids } }, { "npcs.sheetId": { $in: ids } }],
          },
          { projection: hidden },
        )
        .sort({ createdAt: 1, _id: 1 })
        .toArray();
      const access = await deps.tables.accessMany(user, docs.map(projection));
      const wanted = new Set(ids);
      for (const t of docs) {
        const table = hookView(t);
        const seated = [
          ...table.seats.map((s) => [s.sheetId, "player"] as const),
          ...table.npcs.map((s) => [s.sheetId, "npc"] as const),
        ];
        for (const [sheetId, seat] of seated) {
          if (!wanted.has(sheetId)) continue;
          if (!out.has(sheetId)) out.set(sheetId, []);
          out.get(sheetId)!.push({ table, access: access.get(t._id)!, seat });
        }
      }
      return out;
    },
    async assertMulticlassAllowed(module: string, sheetId: string) {
      const restricted = {
        module,
        status: { $ne: "ended" },
        allowMulticlass: { $ne: true },
      } as const;
      const pending = { _actions: { $elemMatch: { reserving: true, sheetId } } };
      for await (const t of col.find({ ...restricted, ...pending }, { projection: { _id: 1 } }))
        await purgeLeftovers(t._id);
      const blocked = await col.findOne(
        {
          ...restricted,
          $or: [{ "seats.sheetId": sheetId }, { "npcs.sheetId": sheetId }, pending],
        },
        { projection: { _id: 1 } },
      );
      if (blocked)
        throw new ApiError(
          400,
          "TABLE_RULE_MISMATCH",
          "这张卡所在的桌未开启兼职，请先离桌或移除角色卡。",
        );
    },
    /** The ids of the tables (not ended) a sheet is seated at, by a player or by a host. */
    async seatedAt(moduleId: string, sheetId: string) {
      const docs = await col
        .find(
          {
            module: moduleId,
            status: { $ne: "ended" },
            $or: [{ "seats.sheetId": sheetId }, { "npcs.sheetId": sheetId }],
          },
          { projection: { _id: 1 } },
        )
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
      work: SheetWorkRequest,
      activeOnly: boolean,
      task: () => Promise<T>,
    ): Promise<T | undefined> {
      if (closing) throw unavailable();
      const doc = await col.findOne({ _id: tableId }, { projection: { module: 1 } });
      if (closing) throw unavailable();
      const npc = work.seat === "npc";
      const entry: SheetWork = {
        _id: randomUUID(),
        actorId: work.actorId,
        sheetId: work.sheetId,
        // An NPC's work needs its worker to host the table: a hand-over waits for it.
        role: npc ? "host" : work.role,
        ...(npc ? { npc: true as const } : {}),
        startedAt: new Date(),
        runner,
        seq: nextSeq++,
        sheetIds: [work.sheetId],
      };
      const context: ActiveWork = {
        tableId,
        workId: entry._id,
        module: doc?.module ?? "",
        actorId: work.actorId,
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
        // Who may work on the sheet there now: a player with their own seat; a host, the sheet
        // seated by a player or by a host; the owner of a host's sheet, hosting with it seated.
        const where = npc
          ? work.role === "host"
            ? { hostIds: work.actorId, "npcs.sheetId": work.sheetId }
            : {
                hostIds: work.actorId,
                npcs: { $elemMatch: { userId: work.actorId, sheetId: work.sheetId } },
              }
          : work.role === "host"
            ? { hostIds: work.actorId, "seats.sheetId": work.sheetId }
            : {
                participantIds: work.actorId,
                seats: { $elemMatch: { userId: work.actorId, sheetId: work.sheetId } },
              };
        const write = await col.updateOne(
          {
            _id: tableId,
            status: activeOnly ? "active" : { $in: ["recruiting", "active"] },
            ...where,
          },
          { $push: { _actions: entry } },
        );
        admitted = write.matchedCount > 0;
        if (!admitted) return undefined;
        // Its token on its own sheet; refused only when the work was taken over meanwhile.
        fenced = true;
        if (!(await fenceOf(context.module).grant(entry._id, work.sheetId))) throw busy();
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
              const fence = fenceOf(context.module);
              await (clean ? fence.release(entry._id, ids) : fence.revoke(entry._id, ids));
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
            if (!(await fenceOf(work.module).grant(work.workId, sheetId))) throw busy();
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
    admitWorkRoll,
    admitWorkMessage,
    /**
     * Rolls for the current work's runner at its table (an action's `call.roll`): drafted with the
     * module's dice handle, admitted while the work holds its place, then recorded.
     */
    async workRoll(
      expression: string,
      options: { purpose: string; visibility?: DiceVisibility },
    ): Promise<DiceRollDoc> {
      const work = inWork();
      const handle = handles.get(work.module);
      if (!handle) throw unavailable();
      let draft: DiceRollDoc;
      try {
        draft = handle.batch().roll({
          tableId: work.tableId,
          actorId: work.actorId,
          expression,
          purpose: options.purpose,
          visibility: options.visibility ?? "table",
        });
      } catch (error) {
        if (error instanceof DiceExpressionError)
          throw new ApiError(400, "DICE_EXPRESSION", error.message);
        throw error;
      }
      await admitWorkRoll(draft);
      return draft;
    },
    /** Posts a system message of the current work to its table's chat (an action's `call.say`). */
    async workSay(text: string) {
      const body = z.string().trim().min(1).max(2000).safeParse(text);
      if (!body.success) throw new Error("A system message has 1 to 2000 characters");
      const message = await admitWorkMessage(body.data);
      return {
        id: message._id,
        tableId: message.tableId,
        kind: "system" as const,
        botPrivate: false,
        authorId: null,
        authorName: null,
        text: message.text,
        roll: null,
        ...channelView(message),
        createdAt: message.createdAt,
      };
    },
    async create(user: AuthUser, body: z.infer<typeof createTableSchema>) {
      const module = genericModule(body.module);
      if (!module)
        throw new ApiError(400, "TABLE_MODULE", "没有这个使用平台通用桌流程的规则模块。");
      if (!deps.ready(module)) throw unavailable();
      if (body.allowMulticlass !== undefined && !supportsMulticlass(module))
        throw new ApiError(400, "TABLE_RULE_SET", "此模块不支持设置兼职规则。");
      const { operationId, password, visibility, allowMulticlass, ...fields } = body;
      // The password itself is never part of the stored request hash; a replay is checked
      // against the table's salted hash instead.
      const requestHash = createHash("sha256")
        // Preserve pre-option hashes: explicitly off and omitted are the same operation.
        .update(
          JSON.stringify({
            ...fields,
            ...(visibility === "unlisted" && { visibility }),
            ...(allowMulticlass && { allowMulticlass }),
            private: !!password,
          }),
        )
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
        if (prior.pendingDiceBotId) await sync(prior);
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
    admitMessage,
    admittedMessage,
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
    async join(
      user: AuthUser,
      id: string,
      { password, sheetId, admission }: z.infer<typeof joinTableSchema>,
    ) {
      // A concurrent success may already have consumed this caller's invitation.
      const joinedOrThrow = async (failure: ApiError) => {
        const current = await col.findOne(
          { _id: id, participantIds: user.id },
          { projection: hidden },
        );
        if (!current) throw failure;
        runningModule(current);
        return (await views(user, [current]))[0];
      };
      for (let attempt = 0; attempt < attempts; attempt++) {
        // Read the version BEFORE checking the source. Withdrawal and rotation bump it,
        // so a lost race requires fresh admission, not just another seat write.
        const doc = await col.findOne({ _id: id }, { projection: hidden });
        if (!doc) throw notFound();
        const host = doc.hostIds.includes(user.id);
        const seated = doc.participantIds.includes(user.id);
        if (
          doc.visibility === "unlisted" &&
          !host &&
          !seated &&
          (await deps.admission?.(user.id, id, admission)) !== true
        )
          return joinedOrThrow(notFound());
        const module = runningModule(doc);
        if (host)
          throw new ApiError(
            409,
            "TABLE_HOST_CANNOT_JOIN",
            "主持人不能以玩家身份加入自己主持的桌。",
          );
        if (seated) return (await views(user, [doc]))[0];
        if (doc.status !== "recruiting")
          throw new ApiError(409, "TABLE_NOT_RECRUITING", "这张桌已经停止招募。");
        // A former host's sheet may still sit there as an NPC.
        if (sheetId && (doc.npcs ?? []).some((s) => s.sheetId === sheetId)) throw seatedThere();
        // Passwords cannot change after creation; verify once even on retries.
        if (
          !attempt &&
          doc.passwordHash &&
          !(await verifyPassword(password ?? "", doc.passwordHash))
        )
          throw new ApiError(403, "TABLE_PASSWORD", "这张桌需要密码，请输入正确的密码。");
        const sheet = await seatFor(user, module, doc, sheetId, "player");
        // The module may refuse. Its decision holds only for the table it saw: the write
        // requires the same version, and a table that changed meanwhile is shown to it again.
        await module.tables.generic?.join?.(deps.instance(module), hookView(doc), user, sheet);
        const joined = await admitSeat(module, doc, sheet, "player", (guard) =>
          col.findOneAndUpdate(
            {
              ...guard,
              _id: id,
              version: doc.version,
              status: "recruiting",
              hostIds: { $ne: user.id },
              participantIds: { $ne: user.id },
              ...(sheet ? { "npcs.sheetId": { $ne: sheet.id } } : {}),
            },
            {
              $push: {
                participantIds: user.id,
                ...(sheet ? { seats: { userId: user.id, sheetId: sheet.id } } : {}),
              },
              $addToSet: { playedBy: user.id },
              $pull: { _invites: { target: user.id } },
              $set: { updatedAt: new Date() },
              $inc: { version: 1 },
            },
            { returnDocument: "after", projection: hidden },
          ),
        );
        if (joined) {
          await sync(joined);
          return (await views(user, [joined]))[0];
        }
      }
      return joinedOrThrow(busy());
    },
    async leave(user: AuthUser, id: string) {
      const until = Date.now() + workWaitMs;
      for (let attempt = 0; attempt < attempts; attempt++) {
        const { doc } = await load(user, id);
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
          // The caller no longer has access. Acknowledge the leave without disclosing
          // players, NPCs or other changes made after their last authorized snapshot.
          if (left.visibility === "unlisted") {
            const receipt = {
              ...doc,
              participantIds: doc.participantIds.filter((p) => p !== user.id),
              seats: doc.seats?.filter((s) => s.userId !== user.id),
              version: left.version,
            };
            return (await views(user, [receipt]))[0];
          }
          return (await views(user, [left]))[0];
        }
      }
      throw busy();
    },
    /**
     * Seats a host's own sheet at a table they host (an NPC), while it has not ended: of a kind
     * the module lets hosts seat (the module decides), at most `npcLimit` at a table. Seating one
     * that is already there answers the table as it is.
     */
    async seatNpc(user: AuthUser, id: string, sheetId: string) {
      const { doc, module } = await load(user, id);
      const check = (t: GenericTableDoc) => {
        if (!t.hostIds.includes(user.id)) throw hostRequired();
        if ((t.npcs ?? []).some((s) => s.sheetId === sheetId)) return false;
        if (t.status === "ended") throw wrongStatus();
        if ((t.seats ?? []).some((s) => s.sheetId === sheetId)) throw seatedThere();
        if ((t.npcs ?? []).length >= npcLimit)
          throw new ApiError(409, "TABLE_NPC_LIMIT", "这张桌上主持人放的角色卡已达上限。");
        return true;
      };
      if (!check(doc)) return (await views(user, [doc]))[0];
      for (let attempt = 0; attempt < attempts; attempt++) {
        const sheet = await seatFor(user, module, doc, sheetId, "npc");
        const seated = await admitSeat(module, doc, sheet, "npc", (guard) =>
          col.findOneAndUpdate(
            {
              ...guard,
              _id: id,
              status: { $ne: "ended" },
              hostIds: user.id,
              "npcs.sheetId": { $ne: sheetId },
              "seats.sheetId": { $ne: sheetId },
              [`npcs.${npcLimit - 1}`]: { $exists: false },
            },
            {
              $push: { npcs: { userId: user.id, sheetId } },
              $set: { updatedAt: new Date() },
              $inc: { version: 1 },
            },
            { returnDocument: "after", projection: hidden },
          ),
        );
        if (seated) {
          await sync(seated);
          return (await views(user, [seated]))[0];
        }
        const now = (await load(user, id)).doc;
        if (!check(now)) return (await views(user, [now]))[0];
      }
      throw busy();
    },
    /**
     * Takes a sheet a host seated off a table that has not ended, for any host there. Work on it
     * there (an edit, an action) finishes first, as for a player's leave.
     */
    async unseatNpc(user: AuthUser, id: string, sheetId: string) {
      const until = Date.now() + workWaitMs;
      for (let attempt = 0; attempt < attempts; attempt++) {
        const { doc } = await load(user, id);
        if (!doc.hostIds.includes(user.id)) throw hostRequired();
        if (!(doc.npcs ?? []).some((s) => s.sheetId === sheetId))
          return (await views(user, [doc]))[0];
        if (doc.status === "ended") throw wrongStatus();
        await workDone(id, until, { sheetId });
        const left = await col.findOneAndUpdate(
          {
            _id: id,
            status: { $ne: "ended" },
            hostIds: user.id,
            "npcs.sheetId": sheetId,
            ...noWork({ sheetId }),
          },
          {
            $pull: { npcs: { sheetId } },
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
      const { doc, module } = await load(user, id);
      if (!doc.hostIds.includes(user.id)) throw hostRequired();
      if (doc.status !== "recruiting") throw wrongStatus();
      await validateTacticalStart(db, module, deps.instance, projection(doc), hookView(doc));
      const now = new Date();
      const started = await col.findOneAndUpdate(
        { _id: id, status: "recruiting", hostIds: user.id, version: doc.version },
        [
          {
            $set: {
              status: "active",
              startedAt: { $literal: now },
              updatedAt: { $literal: now },
              version: { $add: ["$version", 1] },
            },
          },
          { $unset: ["_invites", "_roomCode"] },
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
        const now = (await load(user, id)).doc;
        if (now.hostIds.includes(user.id) && now.status === "recruiting") throw busy();
        throw now.hostIds.includes(user.id) ? wrongStatus() : hostRequired();
      }
      await sync(started);
      await react(module, id);
      return (await views(user, [started]))[0];
    },
    async end(user: AuthUser, id: string) {
      const { doc, module } = await load(user, id);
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
            $set: {
              status: "ended",
              endedAt: new Date(),
              updatedAt: new Date(),
              // The sheets seated now are kept by the module (below), before its `ended` hook.
              ...(deps.keepsSheets(module) ? { snapshotDue: true as const } : {}),
            },
            $unset: { _invites: "", _roomCode: "" },
            $inc: { version: 1 },
          },
          { returnDocument: "after", projection: hidden },
        );
        if (ended) {
          await sync(ended);
          await keep(module, id);
          await react(module, id);
          return (await views(user, [ended]))[0];
        }
        const now = (await load(user, id)).doc;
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
    const body = createTableSchema.safeParse(req.body);
    if (!body.success) {
      if (body.error.issues.some((issue) => issue.path[0] === "allowMulticlass"))
        throw new ApiError(400, "TABLE_RULE_SET", "是否允许兼职必须为布尔值。");
      if (body.error.issues.some((issue) => issue.path[0] === "ruleSet"))
        throw new ApiError(400, "TABLE_RULE_SET", "规则版本格式不正确，请重新选择。");
      throw body.error;
    }
    const { view, created } = await generic.create(req.user, body.data);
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
  app.post("/api/v1/tables/:id/sheets", async (req) => {
    const id = tableId(req.params);
    const { sheetId } = seatNpcSchema.parse(req.body ?? {});
    return { data: await generic.seatNpc(req.user, id, sheetId) };
  });
  app.delete("/api/v1/tables/:id/sheets/:sheetId", async (req) => {
    const id = tableId(req.params);
    // Any other id is no sheet seated there: the host gets the table as it is.
    const sheetId = String((req.params as { sheetId?: unknown }).sheetId ?? "");
    return { data: await generic.unseatNpc(req.user, id, sheetId) };
  });
  app.post("/api/v1/tables/:id/start", async (req) => ({
    data: await generic.start(req.user, tableId(req.params)),
  }));
  app.post("/api/v1/tables/:id/end", async (req) => ({
    data: await generic.end(req.user, tableId(req.params)),
  }));
}
