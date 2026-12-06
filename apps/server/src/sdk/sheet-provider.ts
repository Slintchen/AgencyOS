// What the platform asks of a module's sheets, and what it does for them (SDK 0.3.0). The platform
// serves `/sheets`, `/tables/{id}/sheets` and sheet actions for every module, and hands each
// request to the module's `SheetProvider` together with how the reader relates to the tables the
// sheet is at (host, player, may read secrets, the table's status). The provider stores the
// sheets, checks them and decides what each reader sees and may change. The SDK's implementation
// (sheet-store.ts) is the default; a module may serve its sheets with one of its own
// (`ctx.sheets.use`), usually by wrapping the default.
import type { AuthUser } from "../platform/accounts.js";
import type { DiceRollDoc, DiceVisibility } from "../platform/dice/service.js";
import type { GenericTable } from "../platform/generic-tables.js";
import type { TableMessageView } from "../platform/table-chat.js";
import type { TableAccess } from "../platform/tables.js";
import type { ModuleSheet } from "./sheets.js";

/** How a sheet is seated at a table: brought by a player when joining, or seated by a host. */
export type SheetSeatKind = "player" | "npc";

/** A table (not ended) a sheet is seated at, how the reader relates to it, and how it is seated. */
export type SheetSeating = { table: GenericTable; access: TableAccess; seat: SheetSeatKind };

/**
 * Who asks, and how they relate to sheets: for each sheet id, the module's tables (not ended) it
 * is seated at, each with the reader's access there. The platform knows the seats; the provider
 * decides what they mean.
 */
export type SheetReader = {
  user: AuthUser;
  seating(sheetIds: readonly string[]): Promise<Map<string, SheetSeating[]>>;
};

/** A sheet as one reader sees it: the served `Sheet` of the contract. */
export type SheetView = {
  id: string;
  module: string;
  kind: string;
  name: string;
  owner: { id: string; displayName: string };
  version: number;
  createdAt: Date;
  updatedAt: Date;
  access: { owner: boolean; host: boolean; secrets: boolean };
  /** The values the reader may see, by field id. */
  values: Record<string, unknown>;
  /** Stored fields the reader may change now. */
  editable: string[];
  /** The tables (not ended) the sheet is at, with the actions the reader may run there now. */
  tables: {
    id: string;
    title: string;
    status: "recruiting" | "active";
    seat: SheetSeatKind;
    actions: string[];
  }[];
  /** For a sheet kept when a table ended: which table, and when. Null for a live sheet. */
  snapshot: { tableId: string; takenAt: Date } | null;
};

export type SheetCreateRequest = {
  module: string;
  kind: string;
  name: string;
  values?: Record<string, unknown>;
  operationId?: string;
};
export type SheetUpdateRequest = {
  name?: string;
  values?: Record<string, unknown>;
  version?: number;
};
export type SheetActionRequest = {
  tableId: string;
  item?: string;
  params?: Record<string, unknown>;
};
/** What an action did: its rolls (as recorded) and its system messages, in order. */
export type SheetActionOutcome = { rolls: DiceRollDoc[]; messages: TableMessageView[] };

/**
 * Tokens that fence the sheet writes of work admitted at a table: a sheet takes a write of work
 * only while it holds that work's token. A provider keeps them on its sheets, and its writes
 * inside work (`SheetPlatform.currentWork`) require the token.
 */
export type SheetFence = {
  /** Gives the work a token on the sheet, unless the work was taken over there. False if not. */
  grant(workId: string, sheetId: string): Promise<boolean>;
  /** Takes the work's tokens back and marks it taken over on these sheets, for good. */
  revoke(workId: string, sheetIds: readonly string[]): Promise<void>;
  /** Takes the work's tokens back (the work is done). */
  release(workId: string, sheetIds: readonly string[]): Promise<void>;
};

/** Sheet work to admit at a table: who, on which sheet, as whom, and how the sheet sits there. */
export type SheetWorkRequest = {
  actorId: string;
  sheetId: string;
  role: "owner" | "host";
  seat: SheetSeatKind;
};

/** What the platform does for a module's sheets: the tables, admitted work, rolls, chat, push. */
export type SheetPlatform = {
  /**
   * Runs `task` as sheet work admitted at one of the module's tables, in one write, only while
   * the table is open (`active` when `activeOnly`), the sheet is seated there as `seat` says and
   * the worker still plays there with it (`owner` of a player's sheet), hosts the table with it
   * seated as theirs (`owner` of an NPC) or hosts it (`host`); undefined, without running `task`,
   * when not. The table's end, a leave of that sheet's player, an NPC's removal and a hand-over of
   * host work wait for it. Use it for a host's change and for every action.
   */
  withWork<T>(
    tableId: string,
    work: SheetWorkRequest,
    activeOnly: boolean,
    task: () => Promise<T>,
  ): Promise<T | undefined>;
  /** The work the current call runs in, if any: a write inside it requires its token. */
  currentWork(): { workId: string; tableId: string } | undefined;
  /**
   * Lets the current work write another of the module's sheets (an action changing a second
   * sheet): call before getting the token there (`SheetFence.grant`). Throws 409 `TABLE_BUSY`
   * when the work was taken over.
   */
  extendWork(sheetId: string): Promise<void>;
  /**
   * Inside an action's work: rolls at its table for its runner and records the roll (in the
   * table's chat and roll log at once). A bad expression is a 400 `DICE_EXPRESSION`.
   */
  roll(
    expression: string,
    options: { purpose: string; visibility?: DiceVisibility },
  ): Promise<DiceRollDoc>;
  /** Inside an action's work: posts a system message (1–2000 characters) to its table's chat. */
  say(text: string): Promise<TableMessageView>;
  /** One of the module's tables and how `user` relates to it now (404 or 503 otherwise). */
  table(user: AuthUser, tableId: string): Promise<{ table: GenericTable; access: TableAccess }>;
  /** A sheet changed: tells its owner and the tables (not ended) it is at. Never throws. */
  changed(sheet: { id: string; ownerId: string; version: number }): void;
  /** Display names of accounts (missing ids are left out). */
  names(ids: readonly string[]): Promise<Map<string, string>>;
  log(err: unknown, message: string): void;
};

/**
 * A module's sheets as the platform serves them. Every method answers for one reader; refusals are
 * ApiErrors with the platform's sheet codes (404 `SHEET_NOT_FOUND` for a sheet the reader may not
 * read, 403 `SHEET_FIELD_FORBIDDEN`, and so on, as the contract lists them). Views carry only what
 * the reader may see: what reaches a client is exactly what the provider returns.
 */
export type SheetProvider = {
  /** Whether the module has a sheet with this id (how `/sheets/{id}` finds its module). */
  has(id: string): Promise<boolean>;
  /** `GET /sheets`: the reader's own sheets, newest first (at most 1000). */
  list(reader: SheetReader): Promise<SheetView[]>;
  /** `POST /sheets`: a new sheet of the reader's (`created` false for a replay). */
  create(
    reader: SheetReader,
    body: SheetCreateRequest,
  ): Promise<{ view: SheetView; created: boolean }>;
  /** `GET /sheets/{id}`. */
  read(reader: SheetReader, id: string): Promise<SheetView>;
  /** `PATCH /sheets/{id}`; a host's change admitted at the table (`SheetPlatform.withWork`). */
  update(reader: SheetReader, id: string, body: SheetUpdateRequest): Promise<SheetView>;
  /** `GET /tables/{id}/sheets` of a table that has not ended, for a reader of it. */
  atTable(reader: SheetReader, table: GenericTable, access: TableAccess): Promise<SheetView[]>;
  /** `POST /sheets/{id}/actions/{action}`, admitted at the table (`SheetPlatform.withWork`). */
  run(
    reader: SheetReader,
    id: string,
    action: string,
    body: SheetActionRequest,
  ): Promise<SheetActionOutcome>;
  /**
   * The sheet `user` seats at one of the module's tables: as a player joining (`player`; null
   * when the module seats none and none was given; 400 `TABLE_SHEET_REQUIRED` /
   * `TABLE_SHEET_INVALID`), or as a host seating their own (`npc`; 400 `TABLE_NPC_INVALID`).
   */
  seat(user: AuthUser, sheetId: string | undefined, as: SheetSeatKind): Promise<ModuleSheet | null>;
  /**
   * Keeps the sheets seated at `table`, which has just ended, as they are now. Called once at the
   * end, and again after a failure or a restart: what was kept stays as it was.
   */
  snapshot(table: GenericTable): Promise<void>;
  /** `GET /tables/{id}/sheets` of an ended table: what was kept, as `reader` may see it. */
  snapshots(reader: SheetReader, table: GenericTable, access: TableAccess): Promise<SheetView[]>;
  fence: SheetFence;
  /** Runs in the background once the module runs (the default recomputes stale values). */
  started?(): Promise<void>;
};
