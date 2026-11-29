import type { Db, Document } from "mongodb";
import type { ModuleStorage } from "../sdk/index.js";

// A module's collections (`ctx.storage`): only names made of its id and a capitalised name.

/**
 * Collections of the platform and of Triangle Agency, a module older than the SDK whose
 * collections have no prefix. Some of them would pass for a module's name (`diceRolls` for a
 * module `dice`), so they are refused by name. Keep in step with new platform collections:
 * coc7-sdk.test.ts checks every name used in src/platform/ and the files directly in src/.
 * A module's own folder is not checked; its collections are its own.
 */
export const reservedCollections: ReadonlySet<string> = new Set([
  // Platform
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
  // Triangle Agency
  "characters",
  "missions",
  "rooms",
  "messages",
  "media",
  "auditLogs",
  "ruleDocuments",
]);

/** Whether `name` is one of the module's collections: its id, then a capital (`coc7Characters`). */
export const ownsCollection = (moduleId: string, name: string) =>
  name.startsWith(moduleId) &&
  /^[A-Z][A-Za-z0-9]*$/.test(name.slice(moduleId.length)) &&
  !reservedCollections.has(name);

export function moduleStorage(db: Db, moduleId: string): ModuleStorage {
  return {
    collection<T extends Document = Document>(name: string) {
      if (!ownsCollection(moduleId, name))
        throw new Error(
          `Module ${moduleId} cannot use the collection ${name}: a module's collections are named ${moduleId}Something.`,
        );
      return db.collection<T>(name);
    },
  };
}
