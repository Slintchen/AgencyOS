import type { Db } from "mongodb";
import type { AnyModule, SheetStore, StoredSheet } from "../sdk/index.js";

// Character sheets moved from the platform to the rules modules (SDK 0.3.0, phase 4-2b). Up to
// SDK 0.2.x the platform kept every module's sheets in its collection `sheets`; now each module
// keeps its own (by default in `{id}Sheets`). Each module's sheets are copied over as it starts,
// before it serves: every document as it was stored (id, version, seats' references, owner,
// values, tokens of work in progress), unless one with its id is there already. So the copy is
// idempotent: a run that stopped half-way is finished by the next start, and sheets changed since
// they were copied are never overwritten. A module that is not installed (or declares no sheets)
// keeps its sheets in `sheets` until it is. Nothing ever writes or deletes `sheets` again, so a
// server of the previous version still finds it as it was (a rollback): see
// docs/sheet-migration.md.

/** The platform's collection of sheets before SDK 0.3.0, kept as it was for a rollback. */
export const legacySheetCollection = "sheets";
const batchSize = 500;

export type SheetMigrationResult = {
  /** Sheets of the module in `sheets`. */
  legacy: number;
  /** Copied by this run. */
  copied: number;
  /** Copied by an earlier run, left as they are. */
  present: number;
  /** Copied with another place for their kind (or without their operation id) after a clash. */
  moved: number;
};

/** Copies the module's sheets from `sheets` into its store (see above). Reads `sheets` only. */
export async function migrateLegacySheets(
  db: Db,
  moduleId: string,
  store: Pick<SheetStore, "adopt">,
): Promise<SheetMigrationResult> {
  const legacy = db.collection<StoredSheet>(legacySheetCollection);
  const totals: SheetMigrationResult = { legacy: 0, copied: 0, present: 0, moved: 0 };
  let batch: StoredSheet[] = [];
  const flush = async () => {
    const done = await store.adopt(batch);
    totals.copied += done.copied;
    totals.present += done.present;
    totals.moved += done.moved;
    batch = [];
  };
  for await (const doc of legacy.find({ module: moduleId }).sort({ _id: 1 })) {
    totals.legacy++;
    batch.push(doc);
    if (batch.length >= batchSize) await flush();
  }
  if (batch.length) await flush();
  return totals;
}

export type SheetMigrationReport = {
  database: string;
  modules: {
    module: string;
    /**
     * `migrates`: installed and declaring sheets, copied when the server starts. `no-sheets`:
     * installed but declaring none now; `not-installed`. Both leave their sheets in `sheets`.
     */
    state: "migrates" | "no-sheets" | "not-installed";
    /** Sheets of the module in `sheets`. */
    legacy: number;
    /** Of those, already in the module's own collection. */
    migrated: number;
    /** Of those, the next start copies (0 unless `migrates`). */
    toCopy: number;
  }[];
  /**
   * Sheet work a stop left at tables (entries in `genericTables`, and sheets in `sheets` holding a
   * work token): the first start of a server clears it, after the copy.
   */
  pendingWork: { tables: number; entries: number; sheetsWithTokens: number };
};

/**
 * What the migration would do, without writing anything: for each module in `sheets` or declaring
 * sheets, how many sheets there are and how many are copied already. `storeOf` gives the module's
 * store (not prepared: it only reads).
 */
export async function sheetMigrationReport(
  db: Db,
  modules: readonly AnyModule[],
  storeOf: (module: AnyModule) => Pick<SheetStore, "present"> | undefined,
): Promise<SheetMigrationReport> {
  const legacy = db.collection<StoredSheet>(legacySheetCollection);
  const counts = new Map(
    (
      await legacy
        .aggregate<{ _id: string; n: number }>([{ $group: { _id: "$module", n: { $sum: 1 } } }])
        .toArray()
    ).map((c) => [c._id, c.n]),
  );
  const byId = new Map(modules.map((m) => [m.id, m]));
  const ids = [
    ...new Set([...modules.filter((m) => m.sheets).map((m) => m.id), ...counts.keys()]),
  ].sort();
  const report: SheetMigrationReport["modules"] = [];
  for (const id of ids) {
    const module = byId.get(id);
    const store = module?.sheets ? storeOf(module) : undefined;
    const total = counts.get(id) ?? 0;
    let migrated = 0;
    if (store) {
      let batch: string[] = [];
      for await (const doc of legacy.find({ module: id }, { projection: { _id: 1 } })) {
        batch.push(doc._id);
        if (batch.length >= batchSize) {
          migrated += await store.present(batch);
          batch = [];
        }
      }
      if (batch.length) migrated += await store.present(batch);
    }
    report.push({
      module: id,
      state: store ? "migrates" : module ? "no-sheets" : "not-installed",
      legacy: total,
      migrated,
      toCopy: store ? total - migrated : 0,
    });
  }
  const [work] = await db
    .collection("genericTables")
    .aggregate<{ tables: number; entries: number }>([
      { $match: { "_actions.0": { $exists: true } } },
      { $group: { _id: null, tables: { $sum: 1 }, entries: { $sum: { $size: "$_actions" } } } },
    ])
    .toArray();
  return {
    database: db.databaseName,
    modules: report,
    pendingWork: {
      tables: work?.tables ?? 0,
      entries: work?.entries ?? 0,
      sheetsWithTokens: await legacy.countDocuments({ "works.0": { $exists: true } }),
    },
  };
}
