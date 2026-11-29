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

/** Whether a path under /api/v1 (`/coc7/catalog`) lies under one of the module's prefixes. */
export const ownsPath = (module: AnyModule, path: string) =>
  module.routePrefixes.some((prefix) => under(path, prefix));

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
    for (const prefix of m.routePrefixes) {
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
  return {
    modules: manifests,
    get: (id: unknown) => manifests.find((m) => m.id === id),
    /** The module serving a route (a path or route pattern under /api/v1), if any. */
    forRoute(url: string | undefined): AnyModule | undefined {
      if (!url?.startsWith("/api/v1/")) return undefined;
      const path = url.slice("/api/v1".length);
      return prefixes.find((p) => under(path, p.prefix))?.module;
    },
    readyHeader: (module: AnyModule) => module.readyHeader ?? `X-Agency-${module.id}-Ready`,
  };
}
