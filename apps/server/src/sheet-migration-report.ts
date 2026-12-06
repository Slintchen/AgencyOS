import "./config.js";
import { MongoClient } from "mongodb";
import { parseArgs } from "node:util";
import { bundledModules } from "./modules.js";
import { loadInstalledModules, installedFromEnvironment, sheetsOf } from "./platform/modules.js";
import { sheetMigrationReport } from "./platform/sheet-migration.js";
import { legacyCollections, moduleStorage } from "./platform/storage.js";
import { createModuleRegistry, createSheetStore, type SheetPlatform } from "./sdk/index.js";

// The dry run of the sheet migration (SDK 0.3.0, docs/sheet-migration.md): what the next start of
// this version would copy from the platform's collection `sheets` into each module's own, for
// the modules this server is configured to run (the bundled ones and AGENCY_MODULES). It reads
// only: counts, never documents' contents, and writes nothing, not even an index.
//
//   npm run sheets:dry-run -- [--uri mongodb://host:port/database] [--json]
//
// Without --uri it uses MONGODB_URI, as the server does. Run it against a copy first.

const { values } = parseArgs({
  options: { uri: { type: "string" }, json: { type: "boolean", default: false } },
});
const uri = values.uri ?? process.env.MONGODB_URI ?? "mongodb://127.0.0.1:27017/triangle_agency";

// The stores are only asked which sheets they have: nothing reaches the platform.
const unused = () => {
  throw new Error("The dry run does not serve sheets");
};
const platform: SheetPlatform = {
  withWork: unused,
  currentWork: () => undefined,
  extendWork: unused,
  roll: unused,
  say: unused,
  table: unused,
  changed: () => {},
  names: unused,
  log: () => {},
};

const installed = await loadInstalledModules(installedFromEnvironment());
const registry = createModuleRegistry(bundledModules, { bundled: bundledModules, installed });
const legacy = legacyCollections(bundledModules);
const client = new MongoClient(uri);
try {
  await client.connect();
  const db = client.db();
  const report = await sheetMigrationReport(db, registry.modules, (module) => {
    const template = sheetsOf(module);
    if (!template) return undefined;
    return createSheetStore({
      module,
      template,
      storage: moduleStorage(db, module, legacy),
      platform,
      instance: unused,
    });
  });
  // A refused module's sheets stay in `sheets` (reported as not installed): say which were refused.
  const refused = registry.refused.map((r) => {
    const id = (r.manifest as { id?: unknown } | undefined)?.id;
    return `${typeof id === "string" ? id : `installed module ${r.index + 1}`} (${r.code})`;
  });
  if (values.json) console.log(JSON.stringify({ ...report, refused }, null, 2));
  else {
    // The hosts only: never the credentials.
    const hosts = uri.replace(/^mongodb(\+srv)?:\/\/([^@/]*@)?/, "").split(/[/?]/)[0];
    console.log(`Sheet migration dry run: database ${report.database} at ${hosts}`);
    console.log("Nothing was written.\n");
    if (!report.modules.length) console.log("No module declares sheets and `sheets` is empty.");
    for (const m of report.modules)
      console.log(
        `${m.module.padEnd(24)} ${m.state.padEnd(14)} in sheets: ${m.legacy}, copied already: ${m.migrated}, to copy: ${m.toCopy}`,
      );
    const work = report.pendingWork;
    console.log(
      `\nSheet work left at tables: ${work.entries} entries at ${work.tables} tables; ${work.sheetsWithTokens} sheets in \`sheets\` hold a work token.`,
    );
    if (refused.length) console.log(`Refused by the registry (not counted): ${refused.join(", ")}`);
  }
} finally {
  await client.close();
}
