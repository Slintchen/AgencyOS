// The rules-module SDK: what a module declares (its manifest) and what the platform hands it
// while it starts (its context). The platform walks the registered manifests and never names a
// module itself. A module runs in the server process with the platform's own rights, so only
// modules the deployer trusts belong in the registry.
//
// A module imports nothing from the platform but this file (CoC7 and Triangle Agency do so,
// checked by ESLint). Services that need the platform's state (dice, tables, grants, accounts,
// realtime push, the module's collections) come on the context; stateless helpers every module
// may call (the error to throw, platform GM checks, image recognition, password hashing) are
// exported here. Splitting this folder into its own package is a later step.
// Module-only typechecks do not load app.ts, which registers the multipart plugin.
import type {} from "@fastify/multipart";
import type { FastifyInstance } from "fastify";
import type { Collection, Document, GridFSBucket } from "mongodb";
import type { ZodType } from "zod";
import type { createAnnouncementQueries } from "../announcements.js";
import type { createMailQueries } from "../mail.js";
import type { AuthUser } from "../platform/accounts.js";
import type { DiceModuleOptions, ModuleDice } from "../platform/dice/index.js";
import type { GenericTable, GenericTableEntry } from "../platform/generic-tables.js";
import type { GrantService } from "../platform/grants.js";
import type { RegisterMusic } from "../platform/music/service.js";
import type { TableAudience } from "../platform/realtime.js";
import type { ChannelBody, ChannelFields, ChannelReader } from "../platform/scene-chat.js";
import type { TableModuleOptions, TableProjection, TableService } from "../platform/tables.js";
import type { ModuleStudio } from "./studio.js";
import type { RuleDeclaration } from "../../../../packages/studio-core/adaptations.js";
export type {
  RuleDeclaration,
  RuleField,
  RuleValue,
  PublishedAdaptation,
} from "../../../../packages/studio-core/adaptations.js";
export type {
  ModuleStudio,
  ScenarioProgress,
  StudioCurrentChapter,
  StudioExecution,
  StudioTableAdapter,
  StudioTableState,
} from "./studio.js";
export type { StudioManuscript } from "../platform/scenario-studio.js";
import type { TacticalPolicy, TacticalSource } from "./tactical.js";
export * from "./tactical.js";
import type { TableFeatures } from "./table-features.js";
import type { AutoCombat } from "./auto-combat.js";
export type { TableFeatures } from "./table-features.js";
export type {
  AutoCombat,
  NpcLineCue,
  NpcLines,
  AutoCombatLinePresets,
  AutoCombatAdapter,
} from "./auto-combat.js";
import type { ModuleCardAppearance } from "./module-card.js";
import type { Schema } from "./schema.js";
import type { SheetPlatform, SheetProvider } from "./sheet-provider.js";
import type { ModuleSheet, SheetDeclaration } from "./sheets.js";

export type { ModuleCardAppearance } from "./module-card.js";
/**
 * Platform themes: the theme.json schema (`themeManifest`) a deployer's AGENCY_THEMES folders are
 * checked against, and the form GET /themes serves (`servedTheme`). See docs/themes.md.
 */
export {
  servedTheme,
  themeFileName,
  themeFormat,
  themeManifest,
  type ServedTheme,
  type ThemeManifest,
} from "./theme.js";
export { sdkVersion } from "./version.js";

declare module "fastify" {
  interface FastifyRequest {
    /** The signed-in account, on every route that is not public. */
    user: AuthUser;
    /** The id of the caller's session. */
    sessionId: string;
  }
}

/**
 * The error a module throws for a documented failure. The platform answers it as
 * `{error: {code, message}}` with its status, and the contract export collects every
 * `new ApiError(status, code, message)` (and `fail(code, message, status)`) it finds in the
 * server's code into contracts/errors-v1.json, so write the code and message as literals.
 */
export { ApiError } from "../platform/errors.js";
/**
 * A platform GM: holds every identity and the platform-wide actions (managing every character,
 * among others). At a table they host only what they started or were granted (see
 * `tables.access`); elsewhere they observe or play. A module never reads `role` itself.
 */
export { isPlatformGm, type AuthUser } from "../platform/accounts.js";
/**
 * Hashing for a secret a module keeps, such as a private table's join password: the
 * platform's own scheme for account passwords (salted scrypt). Store the hash, never the
 * password, and never return either.
 */
export { hashPassword, verifyPassword } from "../platform/accounts.js";
/**
 * The media type of an uploaded image in a format the platform accepts (PNG, JPEG, GIF, WebP),
 * recognised by its signature, never by its name or declared type; null for anything else.
 */
export { detectImage } from "../platform/media.js";
/**
 * The dice service's records, and `facesOf`, which hands out their faces in order to rules code
 * written against a die source. A module rolls through `ctx.dice` only.
 */
export {
  facesOf,
  type DiceBatch,
  type DiceRollDoc,
  type DiceVisibility,
  type ModuleDice,
  type ModuleDiceActorStats,
} from "../platform/dice/service.js";
/** A module's view of one of its tables, and how a user relates to it (`ctx.tables`). */
export type { TableAccess, TableProjection, TableStatus } from "../platform/tables.js";
/** Internal helpers for a bundled module's existing music collection. No platform store,
 * account access or table feature is granted by these helpers. */
export { musicCollection, type MusicDocument } from "../platform/music/store.js";
export type { MusicControls, RegisterMusic } from "../platform/music/service.js";
export {
  MusicError,
  musicPosition,
  revisionOf as musicSourceRevision,
  type MusicCatalog,
  type MusicCommand,
  type MusicState,
  type MusicTrack,
} from "../platform/music/kernel.js";
/**
 * A table the platform runs for a module that uses its generic table flow (`tables.generic`), and
 * one with how a user relates to it (`ctx.tables.involving` and `ctx.tables.find`).
 */
export type { GenericTable, GenericTableEntry } from "../platform/generic-tables.js";
/**
 * Scene chat (SDK 0.3.4), for a module with a chat of its own: what a message said in one scene of
 * the tactical map, or to one faction of its tokens, carries (`ChannelFields`, stored with it) and
 * the rule who reads it, as a query (`readerFilter`) and for one in hand (`seesChannel`).
 * `channelBody` and `channelQuery` are the request fields of both. See `ctx.tactical.scenes`.
 */
export {
  channelBody,
  channelFields,
  channelFilter,
  channelQuery,
  channelView,
  /** The fields of the channel `speakIn` runs in, for a record a module builds itself. */
  currentChannel,
  hasChannel,
  readerFilter,
  sceneIdSchema,
  seesChannel,
  type ChannelBody,
  type ChannelQuery,
  type ChannelFields,
  type ChannelReader,
  type SceneTag,
} from "../platform/scene-chat.js";
/** Who receives an event a module pushes to one of its tables (`ctx.realtime.toTable`). */
export type { TableAudience } from "../platform/realtime.js";
/** A stored document's view: MongoDB's `_id` becomes `id`, as every public view calls it. */
export { publicDoc } from "../platform/documents.js";

export type HttpMethod = "get" | "post" | "put" | "patch" | "delete";
export type SuccessStatus = "200" | "201" | "202";

/** One operation of the public contract. `path` is relative to /api/v1, as in the contract. */
export type RouteContract = {
  path: string;
  method: HttpMethod;
  summary: string;
  description?: string;
  /** Served without sign-in. The server reads this from the contract for each method. */
  public?: boolean;
  /** Validates the JSON request body; a module may instead list it in `requestSchemas`. */
  schema?: ZodType;
  /** A request body written out in OpenAPI form, for one a validator cannot describe. */
  requestBody?: Record<string, unknown>;
  /** Query (or other) parameters after the path parameters. */
  parameters?: unknown[];
  /** The `data` of the JSON success envelope. Exactly one of this and `rawResponse`. */
  response?: Schema;
  /**
   * The complete success response, for one that is not the JSON envelope: image bytes, a text
   * export, the contract document itself.
   */
  rawResponse?: Record<string, unknown>;
  /** Success statuses, in the order the contract lists them. Defaults to `["200"]`. */
  status?: readonly SuccessStatus[];
  /** A multipart upload of one `file`, at most this many bytes. */
  upload?: number;
};

/** What a module adds to the public contract. */
export type ModuleContract = {
  /** Request body validators, keyed `"POST /path"` with the path as in the contract. */
  requestSchemas?: Record<string, ZodType>;
  /** The module's operations, each under one of its route prefixes. */
  routes?: readonly RouteContract[];
  /** Named response schemas the routes refer to with `ref(name)`. */
  schemas?: Record<string, Schema>;
  /**
   * What the module's offline snapshot contains: for each resource the GET path it mirrors
   * (under the module's prefixes) and the schema of its value. Required with `offline`.
   */
  offline?: readonly { path: string; value: Schema }[];
  /**
   * The Socket.IO events the module pushes, named `{id}:event`, with the schema of each
   * payload; say who receives it in the schema's description. A module pushes only events the
   * served contract lists.
   */
  events?: Record<string, Schema>;
};

/** One resource of an offline snapshot: the GET path it mirrors and the value it returned. */
export type OfflineResource = { path: string; value: unknown };

export type DiceAdapter = Omit<DiceModuleOptions, "id" | "freeRolls">;
/**
 * The dice service for a module. A module that runs its own tables registers them with an
 * adapter. A module that uses the platform's generic table flow (`tables.generic`) passes none:
 * the platform has registered its tables already, and this returns the module's handle for the
 * rolls it makes itself (rules checks), which then appear in the table's roll log and chat.
 */
export type ModuleDiceService = { registerModule(adapter?: DiceAdapter): ModuleDice };
export type TableAdapter = Omit<TableModuleOptions, "id" | "openHosting">;
/**
 * A real-state action requested by a tactical event. The platform retries an unsettled step
 * with the same idempotency key after failures or restarts. Implementations must deduplicate
 * that key in the module's own durable state before applying any rules or sheet changes.
 */
export type TacticalEventAction = {
  eventId: string;
  stepId: string;
  action: string;
  payload: Record<string, unknown>;
  idempotencyKey: string;
};
/**
 * The table service, with registration filled in from the manifest. A module that uses the
 * platform's generic table flow does not register: the platform does, and `registerModule` throws.
 * A module never reads the platform's table records itself; it asks the service.
 */
export type ModuleTables = Pick<
  TableService,
  "seats" | "module" | "sync" | "get" | "access" | "accessMany" | "isHost" | "refresh"
> & {
  registerModule(adapter: TableAdapter): void;
  /** Bundled investigations only. Check a preview against the current source before writing a seat. */
  admission?(userId: string, tableId: string, token: string | undefined): Promise<boolean>;
  /**
   * Generic flow only: the module's tables that `user` hosts, plays at, has played at or started,
   * each with how `user` relates to it, most recently changed first. These are the tables
   * `GET /tables` and `GET /tables/{id}` serve; a table that is gone is never among them, whatever
   * the module still keeps under its id. At most `limit` (default 200, at most 1000). Throws for
   * a module that runs its own tables: it has them in its own collections.
   */
  involving(user: AuthUser, options?: { limit?: number }): Promise<GenericTableEntry[]>;
  /**
   * Generic flow only: the module's tables among `ids` (at most 1000), each with how `user`
   * relates to it, in no particular order. An id that names no table of the module (one that is
   * gone, or another module's) is left out. Throws for a module that runs its own tables.
   */
  find(user: AuthUser, ids: readonly string[]): Promise<GenericTableEntry[]>;
};
/**
 * Host grants (`GET /grants` and the rest are the platform's): what a module asks about them.
 * Like the table service, it never hands out the platform's collection.
 */
export type ModuleGrants = Omit<GrantService, "collection">;

/**
 * The platform's table chat at the module's own tables, when enabled in the manifest.
 * Players and hosts post there through REST; a module posts as itself.
 */
export type ModuleChat = {
  /**
   * Posts a system message (no author: it speaks for the module) to the chat of one of the
   * module's own tables, and pushes it to everyone at the table. Everyone who may read the
   * table's chat reads it, so never post what only hosts may know. Throws for a table of another
   * module, or when the module has no platform chat.
   * Pass the same operation UUID and text on retry to keep a single history entry for this table.
   * Inside `ctx.tactical.scenes.speakIn` it goes to that channel instead.
   */
  system(tableId: string, text: string, operationId?: string): Promise<void>;
};

/**
 * Scene chat (`tables.features.sceneChat`): on a table whose map turned it on, what is said in a
 * scene is read by the hosts and by the players whose token was there, while it stays there. What
 * is said to a faction is read the same way by the players in it; factions have channels only
 * while players are in at least two. The platform's chat and dice keep to this by themselves; a route of the module that rolls or
 * posts only has to run its work inside `speakIn`. A module with its own chat stores the fields
 * with each message and filters every read of it with `reader` and `readerFilter`/`seesChannel`.
 */
export type ModuleScenes = {
  /**
   * What something `user` says in the channel a request names (`channelBody`) carries; nothing
   * when it names neither (the whole table). Throws 409 `SCENE_CHAT_OFF` when scene chat is off,
   * 403 `SCENE_CHAT_FORBIDDEN` or `FACTION_CHAT_FORBIDDEN` when a player is not in the scene or
   * faction, 404 `SCENE_NOT_FOUND`, 409 `FACTION_CHAT_OFF` when the faction has no channel now, and
   * 400 `CHANNEL_AMBIGUOUS` when both are named.
   */
  tag(tableId: string, user: AuthUser, to: ChannelBody): Promise<ChannelFields>;
  /** The same for what the module itself announces later in a scene chosen before. */
  stamp(tableId: string, scene?: { id: string; name: string }): Promise<ChannelFields>;
  /** The same for a notice about one tactical card: the scene its token is in, if any. */
  ofCard(tableId: string, cardId: string): Promise<ChannelFields>;
  /** How someone reads the table's channels now. */
  reader(
    tableId: string,
    who: { id: string; secrets: boolean; ended: boolean },
  ): Promise<ChannelReader>;
  /** Who may read it now, as audiences for `ctx.realtime.toTable` (send to each of them). */
  audiences(tableId: string, message: ChannelFields): Promise<TableAudience[]>;
  /** Runs `task`; the rolls it drafts and `ctx.chat.system` at this table go to that channel. */
  speakIn<T>(tableId: string, channel: ChannelFields, task: () => Promise<T>): Promise<T>;
};

/**
 * Hooks of a module into the platform's generic table flow. The platform keeps the tables (create,
 * list, join and leave while recruiting, start and end by hosts, table chat and roll log) and
 * calls these at the steps they name. The module keeps whatever rules data it has for a table in
 * its own collections, under the table's id.
 */
export type GenericTableFlow<Instance = unknown> = {
  /**
   * What a table is called in this module, for clients (`session`, `adventure`): lowercase
   * letters, digits and dashes, at most 32. Defaults to `table`.
   */
  kind?: string;
  /**
   * Runs before `user` joins `table` (recruiting, a password checked, `user` neither hosts it
   * nor plays there yet). Throw an ApiError to refuse. The join is written only if the table is
   * still as this hook saw it; otherwise the hook runs again with the table as it is now, so a
   * decision based on the table (the seats it has left, say) holds. `sheet` is the sheet the
   * player brings (`sheets`, the kind with a seat), or null when they bring none.
   */
  join?(
    instance: Instance,
    table: GenericTable,
    user: AuthUser,
    sheet: ModuleSheet | null,
  ): Promise<void>;
  /**
   * Runs after a host started the table, with the table as it is then. Each table's hooks run
   * one at a time and in order (`started` before `ended`, also when an end overtakes a slow
   * start), and each at most once: the step is claimed in the table before the hook runs, and a
   * start or end the server stopped before claiming is claimed at its next start. A failure is
   * logged and the start stands; the hook is not run again, so build anything the module needs
   * for the table so it can catch up later.
   */
  started?(instance: Instance, table: GenericTable): Promise<void>;
  /** Runs after a host ended the table (also one still recruiting), like `started`. */
  ended?(instance: Instance, table: GenericTable): Promise<void>;
};

/** The module's own collections, where it keeps everything it stores. */
export type ModuleStorage = {
  /**
   * The collection `name`: the module id followed by a capitalised name, such as
   * `coc7Characters` for the module `coc7`. Throws for any other name, and for the names the
   * platform and the modules older than the SDK use. Module ids have no capitals, so one
   * module's names are never another's (`coc7` cannot name `coc7xCards`).
   *
   * The check keeps modules to their own names; it is not a sandbox. The collection is
   * MongoDB's own, and an aggregation stage that names another collection (`$lookup`, `$out`,
   * `$merge`) is not checked. A module never names collections there.
   */
  collection<T extends Document = Document>(name: string): Collection<T>;
  /**
   * The GridFS bucket `name`, for files: named like a collection (`coc7Images`); it keeps its
   * files in the two collections `name.files` and `name.chunks`.
   */
  bucket(name: string): GridFSBucket;
  /**
   * The database's name, for a setting a module applies only in some deployments (Triangle
   * Agency's unlimited QA for one demo account works only in a demo database). Never a reason to
   * reach another collection.
   */
  readonly databaseName: string;
};

/** An account as a module may look it up: never its email or password. */
export type Account = Pick<AuthUser, "id" | "displayName" | "role">;

/** The platform's accounts, read-only. A module learns of the signed-in one from `req.user`. */
export type ModuleAccounts = {
  /** The accounts among `ids` that exist, in no particular order; missing ids are left out. */
  find(ids: readonly string[]): Promise<Account[]>;
  /** One account, or null when there is none with this id. */
  get(id: string): Promise<Account | null>;
  /** The number of player accounts (platform GMs not counted). */
  countPlayers(): Promise<number>;
  /** Every player account, for set-up a module does for each (Triangle Agency's one card). */
  players(): AsyncIterable<Account>;
};

/**
 * Realtime push over the platform's Socket.IO server. Delivery is at most once: clients fetch
 * REST history after reconnecting. Every event a module pushes must be listed in the served
 * contract (`contract().events`; the bundled modules' are published), or the push throws.
 */
export type ModuleRealtime = {
  /** Sends `event` to every connected client. Only for what every account may read. */
  broadcast(event: string, payload: unknown): void;
  /**
   * Sends `event` to the clients that joined the room `roomId` with `room:join({roomId})`,
   * admitted by the manifest's `realtime.roomAccess` when they joined.
   */
  toRoom(roomId: string, event: string, payload: unknown): void;
  /**
   * Sends `event` (named `{id}:…`) to the clients in the channel of one of the module's own
   * tables (`table:join({tableId})`, admitted by the table's access: hosts, players, and
   * observers where `realtime.spectators` allows). Each client is checked against `audience`
   * by its access when the event is sent, not when it joined:
   * - `"table"`: everyone in the channel;
   * - `"secrets"`: those who may read the table's secrets, its hosts and platform GMs who have
   *   never played there, the same readers REST shows host-only material to. Someone who plays
   *   or ever played at the table (a platform GM included) is never one of them;
   * - `{ users }`: only these accounts, for whispers and private rolls.
   *
   * Someone no longer at the table is dropped from its channel. Events of one table go out in
   * the order they were sent. The payload goes as it is to every recipient, so send what every
   * recipient may read: a view of it, or a notice that tells clients what to fetch again. Never
   * rejects; resolves once the event is sent (a failure is logged). Throws at once for an
   * event the contract does not list or one without the module's prefix.
   */
  toTable(tableId: string, audience: TableAudience, event: string, payload: unknown): Promise<void>;
};

/**
 * The module's own sheets (`sheets` in the manifest). The module keeps them: by default with the
 * SDK's implementation, in its collection `{id}Sheets` (the name is reserved for it), which serves
 * `/sheets` as the declaration says and which `get` and `update` read and change. Players and
 * hosts change them through `/sheets` as the declaration allows. A module that serves its sheets
 * otherwise passes its own `SheetProvider` to `use`, usually the default with some methods
 * replaced (`{...ctx.sheets.provider, read}`); `get` and `update` keep working on the default's
 * collection. A module without `sheets` has no provider: `get` finds nothing, the rest throw.
 */
export type ModuleSheets = {
  /** One of the module's sheets (default implementation), or null when it has none. */
  get(id: string): Promise<ModuleSheet | null>;
  /**
   * Changes stored values of one of the module's sheets as the module: any stored field (also
   * those with `edit: "none"`), checked by type, then recomputed and pushed like any change.
   * `version`: refuse (409 `SHEET_VERSION`) unless the sheet still has this version. Throws a
   * 404 `SHEET_NOT_FOUND` for a sheet of another module, a validation error (400) for a value
   * that does not fit its field.
   */
  update(
    id: string,
    values: Record<string, unknown>,
    options?: { version?: number },
  ): Promise<ModuleSheet>;
  /** The SDK's implementation for this module, which the platform serves unless `use` was called. */
  readonly provider: SheetProvider | null;
  /**
   * Serves the module's sheets with `provider` instead of the SDK's implementation. Only while the
   * module starts (in `register`). It must keep the platform's rules: views carry only what the
   * reader may see, a host's change and every action run inside `platform.withWork`, writes inside
   * work need the work's token (`SheetFence`), and `seat`, `snapshot` and `snapshots` answer as
   * documented. Sheets the platform kept before SDK 0.3.0 are moved into `{id}Sheets` in the
   * default's format whatever the module serves.
   */
  use(provider: SheetProvider): void;
  /** What the platform does for an implementation of the module's own. */
  readonly platform: SheetPlatform;
};

/** A user's internal mail, as a module's dashboard previews it. */
export type ModuleMail = Pick<ReturnType<typeof createMailQueries>, "unreadPreview">;
/** The announcements a user has to read, as a module's dashboard previews them. */
export type ModuleAnnouncements = Pick<
  ReturnType<typeof createAnnouncementQueries>,
  "forDashboard"
>;

/**
 * Settings a module takes from the server's build options (`buildApp(options)`). A module adds
 * its own by declaration merging, from its manifest:
 * `declare module "../sdk/index.js" { interface ModuleOptions { mySetting?: string } }`.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- filled by declaration merging
export interface ModuleOptions {}

export type ModuleBridgeMessage = ChannelFields & {
  id: string;
  tableId: string;
  authorId: string;
  authorName: string;
  text: string;
  createdAt: Date;
  direct: boolean;
};
export type ModuleBridgeChat = {
  nextBridgePost(
    moduleId: string,
    tableId: string,
    consumer: string,
    since: Date,
  ): Promise<ModuleBridgeMessage | null>;
  acknowledgePublicMessage(
    moduleId: string,
    tableId: string,
    messageId: string,
    consumer: string,
  ): Promise<void>;
  valid(message: ModuleBridgeMessage): Promise<boolean>;
  reply(
    message: ModuleBridgeMessage,
    text: string,
    operationId: string,
    direct: boolean,
  ): Promise<void>;
};
export type BridgeSheetReader = (
  tableId: string,
  userId: string,
) => Promise<{
  cardId: string;
  values: Record<string, number>;
  aliases: Record<string, string>;
} | null>;

/** What the platform hands a module while it starts. */
export type ModuleContext = {
  /** The manifest being started. */
  module: AnyModule;
  app: FastifyInstance;
  /** The module's own collections. */
  storage: ModuleStorage;
  /** The module settings the server was built with (see `ModuleOptions`). */
  options: Readonly<ModuleOptions>;
  /** Registers the module's tables with the dice service; `freeRolls` comes from the manifest. */
  dice: ModuleDiceService;
  /** The table service; `openHosting` comes from the manifest. */
  tables: ModuleTables;
  /** Internal: binds the approved bundled module's pre-existing music store once. */
  legacyMusic?: RegisterMusic;
  /** SDK 0.3.9. Module-scoped release resolution for `<id>.scenario-studio-v1`;
   * SDK 0.3.10 adds the current host's chapter snapshot. */
  studio?: ModuleStudio;
  /** The platform's table chat at the module's tables, where the manifest turns it on. */
  chat: ModuleChat;
  /** Scoped to <id>.dice-bridge-v1. Self-managed chats register their own adapter. */
  diceBridge?: {
    active(tableId: string): Promise<boolean>;
    registerChat?(adapter: ModuleBridgeChat): void;
    registerSheet?(reader: BridgeSheetReader): void;
  };
  /** Bounded driver and NPC lines; the module must supply its own rules. Only provided with tables.features.autoCombat. */
  autoCombat?: AutoCombat;
  /** Notify viewers after a module commits a change to its own tactical card source. */
  tactical?: {
    invalidate: (tableId: string) => void;
    /** SDK 0.3.8. Server rules only: current card squares, including hidden pieces.
     * Never forward this to a client. Null for foreign, missing or disabled boards.
     * Check table access before use. Do not call from the tacticalCards adapter. */
    board(tableId: string): Promise<{
      version: number;
      tokens: { id: string; scene: string; x: number; y: number; hidden: boolean }[];
    } | null>;
    /** SDK 0.3.15. Pass the authenticated viewer's ID, never a client-supplied ID.
     * Card pawns in their tactical view (hosts see hidden pawns), or null without a
     * current seat or enabled board in this module. Match versions before combining
     * with board(); never fall back to unfiltered positions for players. */
    visibleTokens?(
      tableId: string,
      userId: string,
    ): Promise<{ version: number; ids: string[] } | null>;
    /** Scene channels (SDK 0.3.4). */
    scenes: ModuleScenes;
  };
  /** The module's sheets, where the manifest declares them. */
  sheets: ModuleSheets;
  grants: ModuleGrants;
  accounts: ModuleAccounts;
  realtime: ModuleRealtime;
  mail: ModuleMail;
  announcements: ModuleAnnouncements;
};

/**
 * A rules module as the platform sees it. `Instance` is whatever `register` returns; the
 * platform keeps it and passes it back to the module's adapters once the module is ready.
 */
export interface ModuleManifest<Instance = unknown> {
  /**
   * Stable id. It names the module's tables, grants, dice records and rate-limit bucket, and
   * prefixes its collections (a module older than the SDK may keep unprefixed ones, see
   * `legacy`).
   */
  id: string;
  /** Display name, used in messages such as "…暂不可用". */
  name: string;
  /** The module's own version. */
  version: string;
  /** Optional material, images and accent color for the full module card. */
  card?: ModuleCardAppearance;
  /**
   * The SDK version the module was written against. The server runs it on the same major
   * version, never on an older SDK; before 1.0 only on the same minor version.
   */
  sdk: string;
  /**
   * Path prefixes under /api/v1 the module's routes live under. Requests there wait until the
   * module is ready (503 otherwise) and count in the module's own rate-limit bucket. A module
   * uses only `/{id}` (one older than the SDK keeps its old paths for a while, see `legacy`).
   */
  routePrefixes: readonly string[];
  /** The header `GET /health` reports readiness in. Defaults to `X-Agency-{id}-Ready`. */
  readyHeader?: string;
  /** Capabilities `GET /protocol` lists while the module is installed. */
  capabilities: readonly string[];
  /** SDK 0.3.12. Public, data-only editor declarations for `<id>.scenario-rules-v1`.
   * No implicit edition, credentials, bindings or automatic table actions. */
  studioRules?: readonly RuleDeclaration[];
  /** Table settings. */
  tables: {
    /** Whether the module supports the optional open-hosting (multi-GM) mode. */
    openHosting: boolean;
    /**
     * When true, platform GMs and players are peers for launching tables in this module even when
     * deployment-wide `OPEN_HOSTING` is off. Admin hosting overrides take precedence. Always use `ctx.grants.startTable` for module-owned tables.
     */
    peerHosting?: boolean;
    /**
     * The platform runs the module's tables with its generic table flow (`/tables`): clients
     * that do not know the module can list, join, start and end its tables. Chat and the roll log are optional.
     * The module may hook into the flow here, and registers no tables of its own. Without it
     * the module creates and runs its own tables (`ctx.tables.registerModule`).
     */
    generic?: GenericTableFlow<Instance>;
    /** SDK 0.3.1: shared components independent of who owns the table lifecycle. */
    features?: TableFeatures;
    tactical?: TacticalPolicy;
    tacticalCards?: TacticalSource<Instance>;
    /**
     * Optional durable action handler for tactical event steps. The handler is called only
     * after the trigger and step are committed by the platform. It must persist deduplication
     * by `idempotencyKey` with its rule-state changes before returning.
     */
    tacticalEventAction?: (
      instance: Instance,
      table: TableProjection,
      action: TacticalEventAction,
    ) => Promise<void>;
  };
  /** Dice service settings: whether players may make free rolls at the module's tables. */
  dice: { freeRolls: boolean };
  /**
   * The character sheets the module declares (see `SheetDeclaration`): the module keeps them
   * (`ctx.sheets`, by default with the SDK's implementation, which checks them by type and shows
   * each reader what it may read), and the platform serves them through `/sheets`, so any client
   * draws them with its generic renderer. A malformed declaration refuses the module
   * (`MODULE_INVALID`, with the reason).
   */
  sheets?: SheetDeclaration<Instance>;
  /**
   * Where clients open the module. `web`: the path of the module's own page in the official Web
   * client, if it has one (`/coc`). A client without a page of its own for the module uses its
   * generic table pages when the module uses the generic flow (`tables.generic`).
   */
  client?: { web?: string };
  /**
   * What a module older than the SDK (Triangle Agency) keeps from before the SDK's rules. Only a
   * module bundled with the server may declare it; the server refuses to start with any other
   * module that does. A new module never needs it.
   */
  legacy?: {
    /**
     * Collections it keeps under names without its id: data already deployed under them, which
     * renaming would have to migrate. Its `storage` serves these besides its `{id}Name` ones,
     * and no other module may use them. A GridFS bucket counts as its two collections
     * (`images.files` and `images.chunks` for the bucket `images`).
     */
    collections?: readonly string[];
    /**
     * Paths it served before `/{id}`, under these prefixes (`/missions`). Its routes are now at
     * `/{id}` plus the old path (`/{id}/missions`), and it serves only those. For each operation
     * the contract lists at an old path, which it marks deprecated, the platform serves the old
     * path as an alias of the new route with `Deprecation`, `Sunset` and a `Link` to the new
     * path (docs/api-compatibility.md). Requests to either path wait for the module and count
     * in its rate-limit bucket.
     */
    routes?: {
      prefixes: readonly string[];
      /** The day the move was announced in the change log, `YYYY-MM-DD`. */
      deprecated: string;
      /** The first day the old paths may be gone, at least 180 days later, `YYYY-MM-DD`. */
      sunset: string;
    };
  };
  /**
   * The module's part of the public contract. A server running only bundled modules serves the
   * published contract and never loads this.
   */
  contract?: () => Promise<ModuleContract>;
  /**
   * Starts the module: attaches its routes and registers with platform services. `ctx.app` keeps
   * what the module adds inside its boundary: routes only under its prefixes, request hooks only
   * for its own requests, app-wide settings only inside its own plugins. Its onReady hooks run
   * as the last step of its start, after its plugins have loaded and before the server serves.
   * If anything on the way fails, the module stays unavailable (its routes answer 503) and
   * everything else keeps serving.
   */
  register(ctx: ModuleContext): Promise<Instance>;
  /** Provides `GET /offline/snapshot?module={id}`. Without it the module has no snapshot. */
  offline?: (instance: Instance, user: AuthUser) => Promise<OfflineResource[]>;
  realtime?: {
    /** Socket.IO rooms the module serves: resolves when `user` may join, throws an ApiError when not. */
    roomAccess?(instance: Instance, roomId: string, user: AuthUser): Promise<unknown>;
    /**
     * Whether observers (platform GMs who neither host nor play at a table) may join the
     * module's table channels (`table:join`). Hosts and players always may. Defaults to false.
     */
    spectators?: boolean;
  };
  /** Runs after each registration and sign-in. A failure is logged; the sign-in still succeeds. */
  signedIn?: (instance: Instance, user: AuthUser) => Promise<void>;
}

/** A manifest of any module, as the registry holds them. */
export type AnyModule = ModuleManifest<any>;

/** Declares a manifest, inferring `Instance` from `register`. */
export const defineModule = <Instance>(manifest: ModuleManifest<Instance>) => manifest;

export {
  createModuleRegistry,
  dayOf,
  isOldPath,
  moduleRefusalCodes,
  ModuleRefused,
  oldPathOf,
  ownsPath,
  platformRoutePrefixes,
  type InstalledModule,
  type ModuleRefusalCode,
  type ModuleRegistry,
  type RefusedModule,
} from "./registry.js";
export * from "./projection.js";
export {
  createSheetStore,
  type AdoptResult,
  type SheetStore,
  type SheetStoreOptions,
  type StoredSheet,
  type StoredSheetSnapshot,
} from "./sheet-store.js";
export type {
  SheetActionOutcome,
  SheetActionRequest,
  SheetCreateRequest,
  SheetFence,
  SheetPlatform,
  SheetProvider,
  SheetReader,
  SheetSeatKind,
  SheetSeating,
  SheetUpdateRequest,
  SheetView,
  SheetWorkRequest,
} from "./sheet-provider.js";
export * from "./schema.js";
export {
  sheetFormat,
  type ModuleSheet,
  type SheetAction,
  type SheetActionCall,
  type SheetBooleanField,
  type SheetChoiceField,
  type SheetComputeInput,
  type SheetComputedField,
  type SheetDeclaration,
  type SheetEdit,
  type SheetField,
  type SheetGroup,
  type SheetKind,
  type SheetLabel,
  type SheetListField,
  type SheetNumberField,
  type SheetResourceField,
  type SheetRunner,
  type SheetScalarField,
  type SheetSeat,
  type SheetSee,
  type SheetTemplate,
  type SheetTextField,
  type SheetValueField,
} from "./sheets.js";
