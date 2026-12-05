import { isCustomTroupeModule } from "../platform/troupe/types";
import type { RulesModule } from "../platform/types";

/**
 * Local dedicated Web UI adapters shipped with the official Web client.
 * Only `ta` and `coc7` are registered here; third-party modules use the generic UI.
 * Never statically import module code or CSS in this file so chunks stay lazy (R6).
 */
export type DedicatedModuleAdapter = {
  id: string;
  entryPath: (role: "player" | "gm") => string;
  badge: string;
};

const dedicatedAdapters = new Map<string, DedicatedModuleAdapter>([
  [
    "ta",
    {
      id: "ta",
      entryPath: (role) => (role === "gm" ? "/gm" : "/app"),
      badge: "官方专属界面",
    },
  ],
  [
    "coc7",
    {
      id: "coc7",
      entryPath: () => "/coc",
      badge: "官方专属界面",
    },
  ],
]);

export function getDedicatedAdapter(moduleId: string | null | undefined) {
  return moduleId ? (dedicatedAdapters.get(moduleId) ?? null) : null;
}

export type ResolvedModuleEntry =
  | { kind: "dedicated"; to: string; badge: string }
  | { kind: "generic-tables"; to: string; sheetsTo: string | null; badge: string }
  | { kind: "generic-sheets"; to: string; badge: string }
  | { kind: "unsupported"; to: null; badge: string };

/** Supported sheet declaration format in this client build. */
export const SUPPORTED_SHEET_FORMAT = 1;

export function hasSupportedSheets(module: RulesModule) {
  return !!module.sheets && module.sheets.format === SUPPORTED_SHEET_FORMAT;
}

export function hasUnsupportedSheetFormat(module: RulesModule) {
  return !!module.sheets && module.sheets.format !== SUPPORTED_SHEET_FORMAT;
}

/**
 * Determines how the Web client opens a running module from `GET /modules`.
 * `entry.web` from the server is treated strictly as informational metadata, never as a script URL.
 */
export function resolveModuleEntry(
  module: RulesModule,
  role: "player" | "gm",
): ResolvedModuleEntry | null {
  if (module.state !== "running" || !module.id) return null;
  const dedicated = getDedicatedAdapter(module.id);
  if (dedicated) {
    return {
      kind: "dedicated",
      to: dedicated.entryPath(role),
      badge: dedicated.badge,
    };
  }
  const encoded = encodeURIComponent(module.id);
  if (module.tables.generic) {
    const customTroupe = isCustomTroupeModule(module);
    return {
      kind: "generic-tables",
      to: customTroupe
        ? `/workspace/modules/${encoded}/overview`
        : `/workspace/modules/${encoded}/tables`,
      sheetsTo: customTroupe
        ? `/workspace/modules/${encoded}/bookshelf`
        : hasSupportedSheets(module)
          ? `/workspace/modules/${encoded}/sheets`
          : null,
      badge: customTroupe ? "通用团工作台" : "通用桌界面",
    };
  }
  if (hasSupportedSheets(module)) {
    return {
      kind: "generic-sheets",
      to: `/workspace/modules/${encoded}/sheets`,
      badge: "通用角色卡",
    };
  }
  return {
    kind: "unsupported",
    to: null,
    badge: "暂无可用界面",
  };
}
