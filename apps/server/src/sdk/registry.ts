import type { AnyModule } from "./index.js";
import { sdkVersion } from "./version.js";

/** Route prefixes under /api/v1 the platform itself serves; no module may claim them. */
export const platformRoutePrefixes = [
  "/auth",
  "/health",
  "/protocol",
  "/openapi.json",
  "/grants",
  "/dice",
  "/mail",
  "/announcements",
  "/notifications",
  "/offline",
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
function supported(wanted: string) {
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
 * The modules this server runs, in order. Refuses a list that would make two modules, or a
 * module and the platform, answer the same routes, so a bad list stops the server at startup.
 * `bundled` are the modules shipped with the server: only they may declare `legacy`.
 */
export function createModuleRegistry(
  manifests: readonly AnyModule[],
  { bundled = [] }: { bundled?: readonly AnyModule[] } = {},
) {
  const ids = new Set<string>();
  const prefixes: { prefix: string; module: AnyModule }[] = [];
  const capabilities = new Set<string>();
  for (const m of manifests) {
    if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(m.id)) throw new Error(`Invalid module id ${m.id}`);
    if (ids.has(m.id)) throw new Error(`Module ${m.id} is registered twice`);
    ids.add(m.id);
    if (m.legacy && !bundled.includes(m))
      throw new Error(`Module ${m.id} declares legacy names; only a bundled module may`);
    if (!supported(m.sdk))
      throw new Error(`Module ${m.id} needs SDK ${m.sdk}; this server has ${sdkVersion}`);
    version(m.version);
    if (!m.routePrefixes.length) throw new Error(`Module ${m.id} declares no route prefix`);
    const moved = m.legacy?.routes;
    if (moved) {
      if (!moved.prefixes.length) throw new Error(`Module ${m.id} declares no old route prefix`);
      const days = (dayOf(moved.sunset).getTime() - dayOf(moved.deprecated).getTime()) / 86400000;
      if (days < minimumDeprecationDays)
        throw new Error(
          `Module ${m.id} keeps its old routes ${days} days; the policy asks for ${minimumDeprecationDays}`,
        );
    }
    // Old prefixes are the module's as well: no other module and no platform route may use them.
    for (const prefix of [...m.routePrefixes, ...oldPrefixes(m)]) {
      if (!/^(?:\/[a-z0-9][a-z0-9._-]*)+$/.test(prefix))
        throw new Error(`Module ${m.id} has an invalid route prefix ${prefix}`);
      const clash =
        platformRoutePrefixes.find((p) => under(prefix, p) || under(p, prefix)) ??
        prefixes.find((p) => under(prefix, p.prefix) || under(p.prefix, prefix))?.module.id;
      if (clash) throw new Error(`Module ${m.id} route prefix ${prefix} overlaps ${clash}`);
      prefixes.push({ prefix, module: m });
    }
    for (const capability of m.capabilities) {
      if (capabilities.has(capability))
        throw new Error(`Capability ${capability} is declared twice (module ${m.id})`);
      capabilities.add(capability);
    }
  }
  /** The module serving a route (a path or route pattern under /api/v1), if any. */
  const forRoute = (url: string | undefined): AnyModule | undefined => {
    if (!url?.startsWith("/api/v1/")) return undefined;
    const path = url.slice("/api/v1".length);
    return prefixes.find((p) => under(path, p.prefix))?.module;
  };
  return {
    modules: manifests,
    get: (id: unknown) => manifests.find((m) => m.id === id),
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
