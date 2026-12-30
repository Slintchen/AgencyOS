import type { AnyModule } from "./index.js";
import { sheetTemplateOf } from "./sheets.js";
import { tacticalPolicy } from "./tactical.js";
import { tableFeaturesSchema } from "./table-features.js";
import { sdkVersion } from "./version.js";
import { readDeclarations } from "../../../../packages/studio-core/adaptations.js";

/** Route prefixes under /api/v1 the platform itself serves; no module may claim them. */
export const platformRoutePrefixes = [
  "/auth",
  "/admin",
  "/health",
  "/protocol",
  "/openapi.json",
  "/grants",
  "/dice",
  "/mail",
  "/announcements",
  "/notifications",
  "/offline",
  "/me/music",
  "/modules",
  "/tables",
  "/scenario-studio",
  "/sheets",
] as const;

export type ModuleRegistry = ReturnType<typeof createModuleRegistry>;

const version = (v: string) => {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(v);
  if (!match) throw new Error(`Invalid version ${v}`);
  return [Number(match[1]), Number(match[2]), Number(match[3])] as const;
};

/**
 * Whether the SDK this server has can run a module written against `wanted`: the same major
 * version, and nothing newer than this SDK. Before 1.0 every minor version may break modules,
 * so the minor must match and a patch version adds without breaking (as npm reads `^0.1.1`).
 */
export function supported(wanted: string) {
  const [major, minor, patch] = version(wanted);
  const [ourMajor, ourMinor, ourPatch] = version(sdkVersion);
  if (major !== ourMajor) return false;
  if (ourMajor === 0) return minor === ourMinor && patch <= ourPatch;
  return minor < ourMinor || (minor === ourMinor && patch <= ourPatch);
}

/** `path` (under /api/v1) is `prefix` or lies below it. */
const under = (path: string, prefix: string) => path === prefix || path.startsWith(prefix + "/");

/** The prefixes a module that moved under `/{id}` served its routes under before. */
const oldPrefixes = (module: AnyModule) => module.legacy?.routes?.prefixes ?? [];

/**
 * Whether a path under /api/v1 (`/coc7/catalog`) lies under one of the module's prefixes, old
 * ones included: requests to either wait for the module and count in its bucket.
 */
export const ownsPath = (module: AnyModule, path: string) =>
  [...module.routePrefixes, ...oldPrefixes(module)].some((prefix) => under(path, prefix));

/** Whether a path under /api/v1 is one of the old paths of a module that moved. */
export const isOldPath = (module: AnyModule, path: string) =>
  oldPrefixes(module).some((prefix) => under(path, prefix));

/**
 * For a path under /api/v1 at the module's `/{id}` (`/ta/missions/{id}`), the old path it was
 * served at before the module moved (`/missions/{id}`), if it lies under an old prefix.
 */
export function oldPathOf(module: AnyModule, path: string) {
  const own = "/" + module.id;
  if (!path.startsWith(own + "/")) return undefined;
  const old = path.slice(own.length);
  return isOldPath(module, old) ? old : undefined;
}

const day = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
/** Midnight UTC of a `YYYY-MM-DD` day; throws for anything else. */
export function dayOf(value: string) {
  const time = Date.parse(value + "T00:00:00Z");
  if (!day.test(value) || Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== value)
    throw new Error(`Invalid day ${value}`);
  return new Date(time);
}
/** docs/api-compatibility.md: an old route stays at least this long after its announcement. */
export const minimumDeprecationDays = 180;

/**
 * Why the server does not run a module it was asked to install:
 * - `MODULE_LOAD_FAILED`: its entry could not be imported, or exports no manifest;
 * - `MODULE_INVALID`: its manifest is malformed (fields, id, version, names);
 * - `MODULE_SDK_UNSUPPORTED`: it was written against an SDK this server cannot run;
 * - `MODULE_CONFLICT`: it would share an id, a route prefix or a capability with the platform or
 *   another module.
 */
export const moduleRefusalCodes = [
  "MODULE_LOAD_FAILED",
  "MODULE_INVALID",
  "MODULE_SDK_UNSUPPORTED",
  "MODULE_CONFLICT",
] as const;
export type ModuleRefusalCode = (typeof moduleRefusalCodes)[number];

/** A module the registry refuses, and why. */
export class ModuleRefused extends Error {
  constructor(
    readonly code: ModuleRefusalCode,
    message: string,
  ) {
    super(message);
  }
}

/**
 * A module the deployer installed (`AGENCY_MODULES`): its position in that list, and its
 * manifest, or why it could not be loaded. `refusal`: refused for a reason found outside the
 * registry (its contract).
 */
export type InstalledModule = {
  index: number;
  manifest?: unknown;
  loadError?: unknown;
  refusal?: { code: ModuleRefusalCode; message: string };
};

/** An installed module the server does not run. `manifest` is whatever its entry exported. */
export type RefusedModule = {
  index: number;
  manifest: unknown;
  code: ModuleRefusalCode;
  message: string;
};

const isObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const strings = (v: unknown) => Array.isArray(v) && v.every((s) => typeof s === "string");
const optionalFunction = (v: unknown) => v === undefined || typeof v === "function";

/** What is wrong with the shape of a manifest, or null. Its values are checked later. */
function shapeProblem(m: unknown): string | null {
  if (!isObject(m)) return "exports no manifest object";
  for (const key of ["id", "name", "version", "sdk"])
    if (typeof m[key] !== "string") return `has no string ${key}`;
  if (!strings(m.routePrefixes)) return "has no list of route prefixes";
  if (!strings(m.capabilities)) return "has no list of capabilities";
  if (m.studioRules !== undefined && !readDeclarations(m.studioRules).length)
    return "has invalid studioRules (expected distinct, bounded v1 declarations)";
  const tables = m.tables;
  if (!isObject(tables) || typeof tables.openHosting !== "boolean")
    return "has no tables.openHosting";
  if (tables.peerHosting !== undefined && typeof tables.peerHosting !== "boolean")
    return "has a tables.peerHosting that is not boolean";
  if (tables.features !== undefined) {
    const parsed = tableFeaturesSchema.safeParse(tables.features);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const key = issue.code === "unrecognized_keys" ? issue.keys[0] : issue.path[0];
      return `has an invalid tables.features${key ? `.${String(key)}` : ""}`;
    }
  }
  if (tables.tactical !== undefined && !tacticalPolicy.safeParse(tables.tactical).success)
    return "has an invalid tables.tactical";
  if (!optionalFunction(tables.tacticalCards)) return "has an invalid tables.tacticalCards";
  if (tables.generic !== undefined) {
    const generic = tables.generic;
    if (!isObject(generic)) return "has a tables.generic that is not an object";
    if (
      generic.kind !== undefined &&
      (typeof generic.kind !== "string" || !/^[a-z][a-z0-9-]{0,31}$/.test(generic.kind))
    )
      return "has an invalid tables.generic.kind";
    for (const hook of ["join", "started", "ended"])
      if (!optionalFunction(generic[hook]))
        return `has a tables.generic.${hook} that is no function`;
  }
  if (!isObject(m.dice) || typeof m.dice.freeRolls !== "boolean") return "has no dice.freeRolls";
  if (typeof m.register !== "function") return "has no register function";
  for (const hook of ["contract", "offline", "signedIn"])
    if (!optionalFunction(m[hook])) return `has a ${hook} that is no function`;
  if (m.realtime !== undefined) {
    if (!isObject(m.realtime)) return "has a realtime that is no object";
    if (m.realtime.spectators !== undefined && typeof m.realtime.spectators !== "boolean")
      return "has a realtime.spectators that is not a boolean";
    if (!optionalFunction(m.realtime.roomAccess))
      return "has a realtime.roomAccess that is no function";
  }
  if (m.readyHeader !== undefined && typeof m.readyHeader !== "string")
    return "has a readyHeader that is no string";
  if (m.client !== undefined) {
    if (!isObject(m.client)) return "has a client that is no object";
    const web = m.client.web;
    if (web !== undefined && (typeof web !== "string" || !/^\/[A-Za-z0-9/_.-]*$/.test(web)))
      return "has an invalid client.web";
  }
  if (m.sheets !== undefined)
    try {
      sheetTemplateOf(m.sheets, tables.generic !== undefined);
    } catch (error) {
      return (error as Error).message;
    }
  return null;
}

/**
 * The modules this server runs, in order. `manifests` are the modules the server is built with:
 * a list that would make two modules, or a module and the platform, answer the same routes stops
 * the server at startup. `bundled` are the modules shipped with the server: only they may declare
 * `legacy`. `installed` are the modules the deployer installed: each one that fails a check is
 * refused instead (`refused`, with the reason), and the server runs without it. An installed
 * module also names its capabilities after itself (`{id}` or `{id}.…`).
 */
export function createModuleRegistry(
  manifests: readonly AnyModule[],
  {
    bundled = [],
    installed = [],
  }: { bundled?: readonly AnyModule[]; installed?: readonly InstalledModule[] } = {},
) {
  const ids = new Set<string>();
  const prefixes: { prefix: string; module: AnyModule }[] = [];
  const capabilities = new Set<string>();
  // Every check of one module, before anything of it is taken: a refused module claims nothing.
  function check(m: AnyModule, builtIn: boolean) {
    const shape = shapeProblem(m);
    if (shape) throw new ModuleRefused("MODULE_INVALID", `Module ${String(m?.id)} ${shape}`);
    if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(m.id))
      throw new ModuleRefused("MODULE_INVALID", `Invalid module id ${m.id}`);
    const rules = m.capabilities.includes(`${m.id}.scenario-rules-v1`);
    if (
      rules !== !!m.studioRules ||
      (rules && (!m.capabilities.includes(`${m.id}.scenario-studio-v1`) || m.id.length > 40))
    )
      throw new ModuleRefused(
        "MODULE_INVALID",
        `Module ${m.id} must pair studioRules with its scenario-studio-v1 and scenario-rules-v1 capabilities`,
      );
    if (ids.has(m.id))
      throw new ModuleRefused("MODULE_CONFLICT", `Module ${m.id} is registered twice`);
    if (m.legacy && !bundled.includes(m))
      throw new ModuleRefused(
        "MODULE_INVALID",
        `Module ${m.id} declares legacy names; only a bundled module may`,
      );
    try {
      version(m.sdk);
    } catch {
      throw new ModuleRefused("MODULE_INVALID", `Module ${m.id} names an invalid SDK version`);
    }
    if (!supported(m.sdk))
      throw new ModuleRefused(
        "MODULE_SDK_UNSUPPORTED",
        `Module ${m.id} needs SDK ${m.sdk}; this server has ${sdkVersion}`,
      );
    if (m.tables.features?.music && version(m.sdk)[2] < 17)
      throw new ModuleRefused(
        "MODULE_SDK_UNSUPPORTED",
        `Module ${m.id} must declare SDK 0.3.17 or later for tables.features.music`,
      );
    try {
      version(m.version);
    } catch (error) {
      throw new ModuleRefused("MODULE_INVALID", (error as Error).message);
    }
    if (!m.routePrefixes.length)
      throw new ModuleRefused("MODULE_INVALID", `Module ${m.id} declares no route prefix`);
    const moved = m.legacy?.routes;
    if (moved) {
      if (!moved.prefixes.length) throw new Error(`Module ${m.id} declares no old route prefix`);
      const days = (dayOf(moved.sunset).getTime() - dayOf(moved.deprecated).getTime()) / 86400000;
      if (days < minimumDeprecationDays)
        throw new Error(
          `Module ${m.id} keeps its old routes ${days} days; the policy asks for ${minimumDeprecationDays}`,
        );
    }
    // Old prefixes are the module's as well: no other module and no platform route may use them,
    // and none lies inside another of its own.
    const own: string[] = [];
    for (const prefix of [...m.routePrefixes, ...oldPrefixes(m)]) {
      if (!/^(?:\/[a-z0-9][a-z0-9._-]*)+$/.test(prefix))
        throw new ModuleRefused(
          "MODULE_INVALID",
          `Module ${m.id} has an invalid route prefix ${prefix}`,
        );
      const overlaps = (other: string) => under(prefix, other) || under(other, prefix);
      const clash =
        platformRoutePrefixes.find(overlaps) ??
        prefixes.find((p) => overlaps(p.prefix))?.module.id ??
        (own.some(overlaps) ? m.id : undefined);
      if (clash)
        throw new ModuleRefused(
          "MODULE_CONFLICT",
          `Module ${m.id} route prefix ${prefix} overlaps ${clash}`,
        );
      own.push(prefix);
    }
    const declared = new Set<string>();
    for (const capability of m.capabilities) {
      if (
        capability === "tables.music-v1" ||
        capability === "tables.music-library-v1" ||
        capability === "tables.music-netease-v1" ||
        capabilities.has(capability) ||
        declared.has(capability)
      )
        throw new ModuleRefused(
          "MODULE_CONFLICT",
          `Capability ${capability} is declared twice (module ${m.id})`,
        );
      if (!builtIn && capability !== m.id && !capability.startsWith(m.id + "."))
        throw new ModuleRefused(
          "MODULE_CONFLICT",
          `Module ${m.id} declares the capability ${capability}; an installed module's capabilities are named ${m.id} or ${m.id}.…`,
        );
      declared.add(capability);
    }
  }
  function take(m: AnyModule) {
    ids.add(m.id);
    for (const prefix of [...m.routePrefixes, ...oldPrefixes(m)])
      prefixes.push({ prefix, module: m });
    for (const capability of m.capabilities) capabilities.add(capability);
  }
  for (const m of manifests) {
    check(m, true);
    take(m);
  }
  const running = [...manifests];
  const installedModules = new Set<AnyModule>();
  const refused: RefusedModule[] = [];
  for (const entry of installed) {
    try {
      if (entry.loadError !== undefined)
        throw new ModuleRefused(
          "MODULE_LOAD_FAILED",
          `Installed module ${entry.index + 1} could not be loaded; see the server log`,
        );
      if (entry.refusal) throw new ModuleRefused(entry.refusal.code, entry.refusal.message);
      const m = entry.manifest as AnyModule;
      check(m, false);
      take(m);
      running.push(m);
      installedModules.add(m);
    } catch (error) {
      if (!(error instanceof ModuleRefused)) throw error;
      refused.push({
        index: entry.index,
        manifest: entry.manifest,
        code: error.code,
        message: error.message,
      });
    }
  }
  /** The module serving a route (a path or route pattern under /api/v1), if any. */
  const forRoute = (url: string | undefined): AnyModule | undefined => {
    if (!url?.startsWith("/api/v1/")) return undefined;
    const path = url.slice("/api/v1".length);
    return prefixes.find((p) => under(path, p.prefix))?.module;
  };
  return {
    modules: running as readonly AnyModule[],
    /** Installed modules the server does not run, in the order they were installed. */
    refused: refused as readonly RefusedModule[],
    /** Whether a running module was installed by the deployer rather than built in. */
    installed: (module: AnyModule) => installedModules.has(module),
    get: (id: unknown) => running.find((m) => m.id === id),
    forRoute,
    /**
     * For a route at an old path of a module that moved (`/api/v1/missions/:id`): the module and
     * the days its manifest gives, for the deprecation headers.
     */
    oldRoute(url: string | undefined) {
      const module = forRoute(url);
      const moved = module?.legacy?.routes;
      if (!module || !moved || !isOldPath(module, url!.slice("/api/v1".length))) return undefined;
      return { module, deprecated: dayOf(moved.deprecated), sunset: dayOf(moved.sunset) };
    },
    readyHeader: (module: AnyModule) => module.readyHeader ?? `X-Agency-${module.id}-Ready`,
  };
}
