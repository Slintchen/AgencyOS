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
  "sessions",
  "tables",
  "hostGrants",
  "diceRolls",
  "notifications",
  "internalMail",
  "announcements",
  "announcementReceipts",
  "agencyQuotes",
]);

const legacyName = /^[A-Za-z][A-Za-z0-9]*(?:\.(?:files|chunks))?$/;

/**
 * The legacy collections the given bundled modules declare (`legacy.collections`), each with
 * the module that keeps it. Refuses a platform collection, a name two modules declare, and a
 * name that is not a plain collection (or one of a bucket's two).
 */
export function legacyCollections(bundled: readonly AnyModule[]): ReadonlyMap<string, string> {
  const owners = new Map<string, string>();
  for (const module of bundled)
    for (const name of module.legacy?.collections ?? []) {
      if (!legacyName.test(name))
        throw new Error(`Module ${module.id} declares an invalid legacy collection ${name}`);
      if (platformCollections.has(name))
        throw new Error(`Module ${module.id} declares the platform's collection ${name}`);
      const owner = owners.get(name);
      if (owner) throw new Error(`Modules ${owner} and ${module.id} both declare ${name}`);
      owners.set(name, module.id);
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
  legacy: ReadonlyMap<string, string> = new Map(),
) =>
  name.startsWith(moduleId) &&
  /^[A-Z][A-Za-z0-9]*$/.test(name.slice(moduleId.length)) &&
  !platformCollections.has(name) &&
  !legacy.has(name);

/**
 * The storage of the module `moduleId`. `legacy` holds every bundled module's legacy names
 * (`legacyCollections(bundledModules)`, whichever modules run): the module keeping a name may
 * use it, every other module is refused it.
 */
export function moduleStorage(
  db: Db,
  moduleId: string,
  legacy: ReadonlyMap<string, string> = new Map(),
): ModuleStorage {
  const allowed = (name: string) =>
    legacy.get(name) === moduleId || ownsCollection(moduleId, name, legacy);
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
      const kept = legacy.get(files) === moduleId && legacy.get(chunks) === moduleId;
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
