import type { RulesModule } from "../../types";
import { tableRuleSets } from "../../rule-sets";

export function archiveEdition(value: string): boolean {
  return value === "2014" || value === "2024";
}

export function archiveEditions(module: RulesModule | undefined): string[] {
  return [...new Set(tableRuleSets(module?.sheets).filter(archiveEdition))];
}

/** Only embed an opted-in running module with a matching installed web bundle. */
export function hasArchive(
  module: RulesModule | undefined,
  hasCapability: (capability: string) => boolean,
): boolean {
  return !!(
    module?.id &&
    module.id.length <= 40 &&
    /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(module.id) &&
    module.state === "running" &&
    module.tables.generic &&
    module.capabilities.includes(`${module.id}.archive-v1`) &&
    hasCapability(`${module.id}.sdk-web-v1`) &&
    archiveEditions(module).length
  );
}
