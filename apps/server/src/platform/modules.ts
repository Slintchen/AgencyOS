import { npcLinePresets } from "../sdk/auto-combat.js";
import { resolveTableFeatures } from "../sdk/table-features.js";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  sdkVersion,
  type AnyModule,
  type InstalledModule,
  type ModuleRegistry,
} from "../sdk/index.js";
import { publicModuleCard } from "../sdk/module-card.js";
import { readDeclarations } from "../../../../packages/studio-core/adaptations.js";
import { sheetTemplateOf, type SheetTemplate } from "../sdk/sheets.js";

// Rules modules the deployer installs besides the bundled ones, and the list `GET /modules`
// serves. An installed module runs in the server process with the platform's own rights (SDK
// decision 1), so a deployer installs only modules they trust: nothing here sandboxes one.

/** The platform's root folder, where `.env` is; relative module paths are resolved from here. */
export const platformRoot = fileURLToPath(new URL("../../../../", import.meta.url));

/** The entries of `AGENCY_MODULES`: module entry files or package names, comma separated. */
export const installedFromEnvironment = (value = process.env.AGENCY_MODULES ?? "") =>
  value
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);

/** What `import()` loads for an entry: a file (relative to the platform root) or a package. */
function importable(entry: string, root: string) {
  if (/^file:/i.test(entry)) return entry;
  if (path.isAbsolute(entry) || /^[A-Za-z]:[\\/]/.test(entry)) return pathToFileURL(entry).href;
  if (entry.startsWith("./") || entry.startsWith("../") || entry.startsWith(".\\"))
    return pathToFileURL(path.resolve(root, entry)).href;
  // A package name, resolved from the server's own location (the platform's node_modules).
  return entry;
}

/**
 * Loads installed modules: each entry is imported and its default export (or an export named
 * `module`) is taken as its manifest. An entry that is already a manifest (tests) is used as it
 * is. A failure is kept with its entry, for the registry to refuse it, and never stops the others.
 */
export async function loadInstalledModules(
  entries: readonly (string | AnyModule)[],
  root = platformRoot,
): Promise<InstalledModule[]> {
  return Promise.all(
    entries.map(async (entry, index): Promise<InstalledModule> => {
      if (typeof entry !== "string") return { index, manifest: entry };
      try {
        const loaded = await import(importable(entry, root));
        return { index, manifest: loaded.default ?? loaded.module };
      } catch (loadError) {
        return { index, loadError: loadError ?? new Error("The module could not be loaded") };
      }
    }),
  );
}

/** Whether observers (platform GMs neither hosting nor playing) may join a module's channels. */
export const spectatorsOf = (module: AnyModule) =>
  module.realtime?.spectators ?? !!module.tables.generic;

/** Component defaults live in the SDK, not in the individual services. */
export const featuresOf = (module: AnyModule) => resolveTableFeatures(module.tables);

const templates = new WeakMap<AnyModule, SheetTemplate | null>();
/**
 * The module's sheet declaration as `GET /modules` serves it, or null when it declares none. The
 * registry has checked it; a running module's declaration never changes.
 */
export function sheetsOf(module: AnyModule): SheetTemplate | null {
  if (!templates.has(module))
    templates.set(
      module,
      module.sheets ? sheetTemplateOf(module.sheets, !!module.tables.generic) : null,
    );
  return templates.get(module)!;
}

const text = (value: unknown) => (typeof value === "string" ? value : null);

/**
 * `GET /modules`: every module the server was asked to run, in registry order, then the
 * installed modules it refused, in the order they were installed.
 */
export function moduleList(
  registry: ModuleRegistry,
  options: {
    ready(module: AnyModule): boolean;
    studio(id: string): boolean;
    openHosting: boolean;
    policies?: ReadonlyMap<string, boolean>;
    keepRulebooksAfterEnd?: boolean;
    musicCandidate?: boolean;
  },
) {
  const running = registry.modules.map((m) => {
    const ready = options.ready(m);
    const features = featuresOf(m);
    if (!options.musicCandidate || !ready) features.music = false;
    const override = options.policies?.get(m.id);
    const card = ready ? publicModuleCard(m.card) : undefined;
    const rules =
      ready && m.capabilities.includes(`${m.id}.scenario-rules-v1`)
        ? readDeclarations(m.studioRules)
        : [];
    return {
      id: m.id,
      name: m.name,
      version: m.version,
      sdk: m.sdk,
      bundled: !registry.installed(m),
      state: ready ? ("running" as const) : ("failed" as const),
      reason: ready
        ? null
        : {
            code: "MODULE_START_FAILED",
            message: `Module ${m.id} did not start; see the server log`,
          },
      capabilities: [...m.capabilities],
      ...(ready &&
        options.studio(m.id) && {
          studio: {
            launch: m.tables.generic ? "generic" : "module",
            ...(rules.length && { rules }),
          },
        }),
      tables: {
        generic: !!m.tables.generic,
        kind: m.tables.generic ? (m.tables.generic.kind ?? "table") : null,
        features,
        chat: features.chat,
        rulebooks: features.rulebooks,
        rulebooksKept: features.rulebooks && !!options.keepRulebooksAfterEnd,
        board: features.board,
        spectators: spectatorsOf(m),
        openHosting: {
          supported: override !== undefined || m.tables.openHosting || !!m.tables.peerHosting,
          enabled:
            override ?? (!!m.tables.peerHosting || (options.openHosting && m.tables.openHosting)),
          ...(override !== undefined && { policy: override ? "peers" : "gm" }),
        },
      },
      dice: { freeRolls: m.dice.freeRolls },
      offline: !!m.offline,
      entry: { api: m.routePrefixes[0] ?? null, web: m.client?.web ?? null },
      sheets: sheetsOf(m),
      ...(card && { card }),
    };
  });
  // A refused module's manifest is whatever its entry exported: only its plain names are shown.
  const refused = registry.refused.map((r) => {
    const m = (r.manifest && typeof r.manifest === "object" ? r.manifest : {}) as Record<
      string,
      unknown
    >;
    return {
      id: text(m.id),
      name: text(m.name),
      version: text(m.version),
      sdk: text(m.sdk),
      bundled: false,
      state: "refused" as const,
      reason: { code: r.code as string, message: r.message },
      capabilities: [],
      tables: {
        features: resolveTableFeatures({}),
        generic: false,
        kind: null,
        chat: false,
        rulebooks: false,
        rulebooksKept: false,
        board: false,
        spectators: false,
        openHosting: { supported: false, enabled: false },
      },
      dice: { freeRolls: false },
      offline: false,
      entry: { api: null, web: null },
      sheets: null,
    };
  });
  return {
    sdk: sdkVersion,
    modules: [...running, ...refused],
    npcLinePresets: running.some((m) => m.state === "running" && m.tables.features.autoCombat)
      ? npcLinePresets
      : [],
  };
}
