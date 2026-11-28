// The rules-module SDK: what a module declares (its manifest) and what the platform hands it
// while it starts (its context). The platform walks the registered manifests and never names a
// module itself. A module runs in the server process with the platform's own rights, so only
// modules the deployer trusts belong in the registry.
//
// This is the first cut. Modules still reach some platform files directly; moving them onto
// the context alone, and splitting this folder into its own package, are later steps.
import type { FastifyInstance } from "fastify";
import type { Db } from "mongodb";
import type { Server } from "socket.io";
import type { ZodType } from "zod";
import type { AppOptions } from "../app.js";
import type { createAnnouncementQueries } from "../announcements.js";
import type { createMailQueries } from "../mail.js";
import type { AuthUser } from "../platform/accounts.js";
import type { DiceModuleOptions, ModuleDice } from "../platform/dice/index.js";
import type { GrantService } from "../platform/grants.js";
import type { TableModuleOptions, TableService } from "../platform/tables.js";
import type { Schema } from "./schema.js";

export { sdkVersion } from "./version.js";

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
};

/** One resource of an offline snapshot: the GET path it mirrors and the value it returned. */
export type OfflineResource = { path: string; value: unknown };

export type DiceAdapter = Omit<DiceModuleOptions, "id" | "freeRolls">;
export type TableAdapter = Omit<TableModuleOptions, "id" | "openHosting">;
/** The table service, with registration filled in from the manifest. */
export type ModuleTables = Omit<TableService, "registerModule"> & {
  registerModule(adapter: TableAdapter): void;
};

/** What the platform hands a module while it starts. */
export type ModuleContext = {
  /** The manifest being started. */
  module: AnyModule;
  app: FastifyInstance;
  db: Db;
  io: Server;
  /** The options the server was built with. Modules may add their own to `AppOptions`. */
  options: Readonly<AppOptions>;
  /** Registers the module's tables with the dice service; `freeRolls` comes from the manifest. */
  dice: { registerModule(adapter: DiceAdapter): ModuleDice };
  /** The table service; `openHosting` comes from the manifest. */
  tables: ModuleTables;
  grants: GrantService;
  mail: ReturnType<typeof createMailQueries>;
  announcements: ReturnType<typeof createAnnouncementQueries>;
};

/**
 * A rules module as the platform sees it. `Instance` is whatever `register` returns; the
 * platform keeps it and passes it back to the module's adapters once the module is ready.
 */
export interface ModuleManifest<Instance = unknown> {
  /**
   * Stable id. It names the module's tables, grants, dice records and rate-limit bucket, and
   * prefixes its collections (a module older than the SDK may keep unprefixed ones).
   */
  id: string;
  /** Display name, used in messages such as "…暂不可用". */
  name: string;
  /** The module's own version. */
  version: string;
  /** The SDK version the module was written against (major.minor must be supported). */
  sdk: string;
  /**
   * Path prefixes under /api/v1 the module's routes live under. Requests there wait until the
   * module is ready (503 otherwise) and count in the module's own rate-limit bucket. A new
   * module uses only `/{id}`.
   */
  routePrefixes: readonly string[];
  /** The header `GET /health` reports readiness in. Defaults to `X-Agency-{id}-Ready`. */
  readyHeader?: string;
  /** Capabilities `GET /protocol` lists while the module is installed. */
  capabilities: readonly string[];
  /** Table service settings: whether the module supports the optional open-hosting mode. */
  tables: { openHosting: boolean };
  /** Dice service settings: whether players may make free rolls at the module's tables. */
  dice: { freeRolls: boolean };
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
  /** Socket.IO rooms the module serves: resolves when `user` may join, throws an ApiError when not. */
  realtime?: { roomAccess(instance: Instance, roomId: string, user: AuthUser): Promise<unknown> };
  /** Runs after each registration and sign-in. A failure is logged; the sign-in still succeeds. */
  signedIn?: (instance: Instance, user: AuthUser) => Promise<void>;
}

/** A manifest of any module, as the registry holds them. */
export type AnyModule = ModuleManifest<any>;

/** Declares a manifest, inferring `Instance` from `register`. */
export const defineModule = <Instance>(manifest: ModuleManifest<Instance>) => manifest;

export {
  createModuleRegistry,
  ownsPath,
  platformRoutePrefixes,
  type ModuleRegistry,
} from "./registry.js";
export * from "./projection.js";
export * from "./schema.js";
