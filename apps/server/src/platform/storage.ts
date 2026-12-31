import { GridFSBucket, type Db, type Document } from "mongodb";
import type { AnyModule, ModuleStorage } from "../sdk/index.js";

// A module's collections (`ctx.storage`): only names made of its id and a capitalised name, and
// for a bundled module older than the SDK the legacy names its manifest declares.

/**
 * Collections of the platform. Some would pass for a module's name (`diceRolls` for a module
 * `dice`), so they are refused by name. Keep in step with new platform collections:
 * coc7-sdk.test.ts checks every name used in src/platform/ and the files directly in src/.
 */
export const platformCollections: ReadonlySet<string> = new Set([
  "users",
  "hostingPolicies",
  "platformSettings",
  "registrationCodes",
  "registrationLimits",
  "registrationEvents",
  "socialProfiles",
  "socialFriends",
  "socialLimits",
  "socialAdmissions",
  "socialThrottles",
  "modulePackages",
  "modulePackageBackups",
  "sessions",
  "tables",
  "hostGrants",
  "diceRolls",
  "notifications",
  "internalMail",
  "announcements",
  "announcementReceipts",
  "agencyQuotes",
  "genericTables",
  "scenarioDrafts",
  "scenarioReleases",
  "tableLaunches",
  "tableMessages",
  "tableMusicStates",
  "tableMusicEpochs",
  "diceBridgeBots",
  "diceBridgeIdentities",
  "diceBridgeBindings",
  "diceBridgeJobs",
  "diceBridgeSheets",
  "sheets",
  "workRunners",
  "tableRulebooks",
  // The GridFS bucket of rulebook PDFs and its two collections.
  "tableRulebookFiles",
  "tableRulebookFiles.files",
  "tableRulebookFiles.chunks",
  "tableTacticalMaps",
  "tableChapterMaps",
  "tableBoards",
  "tableBoardObjects",
  "privateBackups",
  "scenarioShelves",
  "scenarioFiles",
  "scenarioFiles.files",
  "scenarioFiles.chunks",
  "characterPacks",
  "tokenLibrary",
  "tokenLibraryQuota",
]);

const legacyName = /^[A-Za-z][A-Za-z0-9]*(?:\.(?:files|chunks))?$/;

/**
 * The legacy collections the given bundled modules declare (`legacy.collections`), each with
 * the manifest that keeps it. Refuses a platform collection, a name two modules declare, and a
 * name that is not a plain collection (or one of a bucket's two).
 */
export function legacyCollections(bundled: readonly AnyModule[]): ReadonlyMap<string, AnyModule> {
  const owners = new Map<string, AnyModule>();
  for (const module of bundled)
    for (const name of module.legacy?.collections ?? []) {
      if (!legacyName.test(name))
        throw new Error(`Module ${module.id} declares an invalid legacy collection ${name}`);
      if (platformCollections.has(name))
        throw new Error(`Module ${module.id} declares the platform's collection ${name}`);
      const owner = owners.get(name);
      if (owner) throw new Error(`Modules ${owner.id} and ${module.id} both declare ${name}`);
      owners.set(name, module);
    }
  return owners;
}

/**
 * Whether `name` is one of the module's own collections: its id, then a capital
 * (`coc7Characters`), and neither the platform's nor kept by a module older than the SDK.
 */
export const ownsCollection = (
  moduleId: string,
  name: string,
  legacy: ReadonlyMap<string, unknown> = new Map(),
) =>
  name.startsWith(moduleId) &&
  /^[A-Z][A-Za-z0-9]*$/.test(name.slice(moduleId.length)) &&
  !platformCollections.has(name) &&
  !legacy.has(name);

/**
 * The storage of `module`. `legacy` holds every bundled module's legacy names
 * (`legacyCollections(bundledModules)`, whichever modules run). Only the manifest that declared
 * a name may use it, matched by identity as the registry matches bundled modules: another
 * manifest with the same id (a replacement for a bundled module the server does not run) is
 * refused it like every other module.
 */
export function moduleStorage(
  db: Db,
  module: Pick<AnyModule, "id">,
  legacy: ReadonlyMap<string, object> = new Map(),
): ModuleStorage {
  const moduleId = module.id;
  const keeps = (name: string) => legacy.get(name) === module;
  const allowed = (name: string) => keeps(name) || ownsCollection(moduleId, name, legacy);
  const refuse = (what: string, name: string) =>
    new Error(
      `Module ${moduleId} cannot use the ${what} ${name}: a module's collections are named ${moduleId}Something.`,
    );
  return {
    collection<T extends Document = Document>(name: string) {
      if (!allowed(name)) throw refuse("collection", name);
      return db.collection<T>(name);
    },
    bucket(name: string) {
      const files = `${name}.files`;
      const chunks = `${name}.chunks`;
      const kept = keeps(files) && keeps(chunks);
      const own =
        ownsCollection(moduleId, name, legacy) && !legacy.has(files) && !legacy.has(chunks);
      if (!kept && !own) throw refuse("bucket", name);
      return new GridFSBucket(db, { bucketName: name });
    },
    get databaseName() {
      return db.databaseName;
    },
  };
}
