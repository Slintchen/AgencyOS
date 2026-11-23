import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { parseEnv } from "node:util";
import { pathToFileURL } from "node:url";
import {
  fileHash,
  fontPaths,
  indexPath,
  installPaths,
  manifestFile,
  readJson,
  releaseId,
  sha256,
  verifyFiles,
  webAsset,
} from "./manifest.mjs";

const assetsPath = "apps/web/dist/assets";
const deploymentFile = "DEPLOYMENT.json";
const readyFile = "PREPARED.json";
const journalFile = "SWITCH.json";
const scenarioCombatModule = "apps/server/dist/coc7/scenario-combat.js";

function replaceFile(file, content, original) {
  const temp = file + ".tmp-" + randomUUID();
  fs.writeFileSync(temp, content, { mode: original?.mode ?? 0o600, flag: "wx" });
  if (original && process.platform !== "win32") fs.chownSync(temp, original.uid, original.gid);
  fs.renameSync(temp, file);
}

function saveJson(file, data, original) {
  replaceFile(file, JSON.stringify(data, null, 2) + "\n", original);
}

function move(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.renameSync(from, to);
}

export async function backupDatabase(root, uri, databaseName, backup) {
  // Use the installed production driver and preserve BSON types as transferred by MongoDB.
  const { MongoClient, BSON } = createRequire(path.join(root, "package.json"))("mongodb");
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
  const directory = path.join(backup, "database");
  fs.mkdirSync(directory, { mode: 0o700 });
  const collections = [];
  try {
    await client.connect();
    const db = client.db();
    if (db.databaseName !== databaseName)
      throw new Error("Unexpected database in service environment");
    for (const collection of await db.listCollections().toArray()) {
      if (collection.type !== "collection") continue;
      const { name, options } = collection;
      if (name.includes("/") || name.includes("\\") || name === "." || name === "..")
        throw new Error("Invalid collection filename");
      const records = db.collection(name);
      const file = path.join(directory, name + ".bson");
      const fd = fs.openSync(file, "wx", 0o600);
      let count = 0;
      try {
        for await (const bson of records.find({}, { raw: true })) {
          if (!Buffer.isBuffer(bson) || bson.length < 5 || bson.readInt32LE(0) !== bson.length)
            throw new Error("Expected a complete BSON record");
          let offset = 0;
          while (offset < bson.length)
            offset += fs.writeSync(fd, bson, offset, bson.length - offset);
          count++;
        }
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      const indexes = await records.listIndexes().toArray();
      fs.writeFileSync(
        path.join(directory, name + ".metadata.json"),
        BSON.EJSON.stringify({ options, indexes }, { relaxed: false }),
        { mode: 0o600, flag: "wx" },
      );
      collections.push({ name, count, bytes: fs.statSync(file).size });
    }
    saveJson(path.join(directory, "snapshot.json"), { database: databaseName, collections });
  } finally {
    await client.close();
  }
}

export async function prepareLegacyCombatData(root, uri, databaseName) {
  const { MongoClient } = createRequire(path.join(root, "package.json"))("mongodb");
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
  try {
    await client.connect();
    const db = client.db(undefined, { readPreference: "primary" });
    if (db.databaseName !== databaseName)
      throw new Error("Unexpected database in service environment");

    const scenarios = db.collection("coc7Scenarios");
    const combats = db.collection("coc7Combats");
    const guard = { _combat: { $exists: true } };
    const rejected = { status: "start_rejected" };
    const write = { writeConcern: { w: "majority" } };
    // Legacy starts only understand materialized combat documents. A start that never
    // reached that collection can be retried by the caller after rollback.
    await scenarios.updateMany(guard, { $unset: { _combat: "" } }, write);
    await combats.deleteMany(rejected, write);
    if ((await scenarios.findOne(guard)) || (await combats.findOne(rejected)))
      throw new Error("CoC7 still contains records that the rollback target cannot read safely");
  } finally {
    await client.close();
  }
}

export function productionServices(root, environmentFile, databaseName) {
  const env = parseEnv(fs.readFileSync(environmentFile, "utf8"));
  if (!env.MONGODB_URI || !databaseName)
    throw new Error("An explicit application database is required");
  const api = "http://127.0.0.1:" + (env.PORT || 3001);
  const web = "http://127.0.0.1:" + (env.WEB_PORT || 8080);
  const units = ["triangle-agency-api.service", "triangle-agency-web.service"];

  async function request(url) {
    const response = await fetch(url, { signal: AbortSignal.timeout(2000) });
    if (!response.ok) throw new Error("Service check failed for " + url);
    return response;
  }

  async function inspect() {
    const health = await request(api + "/api/v1/health");
    const ta = health.headers.get("X-Agency-TA-Ready");
    const coc7 = health.headers.get("X-Agency-CoC7-Ready");
    const protocol = await (await request(api + "/api/v1/protocol")).json();
    const index = await (await request(web + "/")).arrayBuffer();
    return {
      contractVersion: protocol.data.contractVersion,
      htmlSha256: sha256(Buffer.from(index)),
      // Releases before module isolation have no readiness headers.
      ...(ta !== null || coc7 !== null ? { rulesReady: ta === "true" && coc7 === "true" } : {}),
    };
  }

  return {
    inspect,
    stop: () => execFileSync("systemctl", ["stop", ...units]),
    start: () => execFileSync("systemctl", ["start", ...units]),
    backup: (directory) => backupDatabase(root, env.MONGODB_URI, databaseName, directory),
    prepareLegacyCombat: () => prepareLegacyCombatData(root, env.MONGODB_URI, databaseName),
    async verify(expected) {
      for (let attempt = 0; attempt < 20; attempt++) {
        try {
          const actual = await inspect();
          if (
            actual.contractVersion === expected.contractVersion &&
            actual.htmlSha256 === expected.htmlSha256 &&
            // Activation requires both modules. Rollback can restore a previously degraded release.
            (actual.rulesReady !== false || expected.rulesReady === false)
          )
            return;
        } catch {
          // systemd starts the processes before the listeners are ready.
        }
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
      throw new Error("API or Web failed the release health check");
    },
  };
}

export function openRelease(root, commit, environmentFile, services) {
  if (!releaseId.test(commit)) throw new Error("Use the full 40-character Git commit");
  const runtime = path.join(root, "runtime");
  const stage = path.join(runtime, "release-" + commit);
  const backup = path.join(runtime, "backup-release-" + commit);
  const metadata = path.join(root, deploymentFile);
  const savedMetadata = path.join(backup, deploymentFile);
  const journal = path.join(backup, journalFile);
  const stageManifest = path.join(stage, manifestFile);

  function manifest() {
    const release = readJson(stageManifest);
    if (
      release.version !== 1 ||
      release.sourceCommit !== commit ||
      release.contractVersion !==
        readJson(path.join(stage, "contracts/openapi-v1.json")).info.version ||
      !Object.hasOwn(release.files, indexPath)
    )
      throw new Error("Release manifest does not match the requested commit and contract");
    return release;
  }

  function retainAssets(release) {
    const currentManifest = path.join(root, manifestFile);
    const previous = fs.existsSync(currentManifest)
      ? Object.keys(readJson(currentManifest).files)
      : fs.readdirSync(path.join(root, assetsPath)).map((name) => assetsPath + "/" + name);
    const retained = {};
    for (const relative of previous.filter((file) => webAsset.test(file))) {
      if (Object.hasOwn(release.files, relative)) continue;
      const from = path.join(root, relative);
      const to = path.join(stage, relative);
      if (!fs.lstatSync(from).isFile()) throw new Error("Expected a regular prior Web asset");
      fs.copyFileSync(from, to);
      retained[relative] = fileHash(to);
    }
    return retained;
  }

  function restoreFiles(plan) {
    for (const relative of [...installPaths].reverse()) {
      const live = path.join(root, relative);
      const old = path.join(backup, "files", relative);
      const candidate = path.join(stage, relative);
      const savedOld = fs.existsSync(old);
      if ((savedOld || !plan.originalPaths.includes(relative)) && fs.existsSync(live)) {
        if (fs.existsSync(candidate))
          throw new Error("Rollback destination already exists: " + relative);
        move(live, candidate);
      }
      if (savedOld) move(old, live);
    }
    replaceFile(metadata, fs.readFileSync(savedMetadata), plan.metadataOwner);
  }

  async function recover(plan) {
    await services.stop();
    restoreFiles(plan);
    // Inspect the restored program. A newer rollback target can resume its drafts itself.
    if (
      plan.candidateMayHaveStarted !== false &&
      !fs.existsSync(path.join(root, scenarioCombatModule))
    )
      await services.prepareLegacyCombat();
    await services.start();
    await services.verify(plan.previousHealth);
    saveJson(journal, { ...plan, rolledBack: true });
  }

  return {
    async prepare() {
      const release = manifest();
      const priorPreparation = path.join(stage, readyFile);
      verifyFiles(stage, release, {
        beforeCopy: true,
        retainedAssets: fs.existsSync(priorPreparation)
          ? readJson(priorPreparation).retainedAssets
          : {},
      });
      if (fs.existsSync(backup)) throw new Error("A switch journal already exists");
      const metadataHash = fileHash(metadata);
      const environmentHash = fileHash(environmentFile);
      if (readJson(metadata).sourceCommit === commit)
        throw new Error("This release is already live");
      const previousHealth = await services.inspect();
      if (release.reuseFonts) {
        for (const relative of fontPaths) {
          const target = path.join(stage, relative);
          fs.cpSync(path.join(root, relative), target, { recursive: true, force: false });
        }
      }
      const retainedAssets = retainAssets(release);
      verifyFiles(stage, release, { retainedAssets });
      saveJson(path.join(stage, readyFile), {
        metadataHash,
        environmentHash,
        previousHealth,
        retainedAssets,
      });
      console.log("Prepared release " + commit);
    },

    async activate() {
      const release = manifest();
      const prepared = readJson(path.join(stage, readyFile));
      if (
        fileHash(metadata) !== prepared.metadataHash ||
        fileHash(environmentFile) !== prepared.environmentHash
      )
        throw new Error("Live release or service configuration changed after preparation");
      verifyFiles(stage, release, { retainedAssets: prepared.retainedAssets });
      if (!fs.lstatSync(path.join(stage, "node_modules/mongodb")).isDirectory())
        throw new Error("Install production dependencies inside the staged release");
      const { uid, gid, mode } = fs.statSync(metadata);
      const plan = {
        ...prepared,
        metadataOwner: { uid, gid, mode: mode & 0o777 },
        originalPaths: installPaths.filter((relative) => fs.existsSync(path.join(root, relative))),
        candidateMayHaveStarted: false,
      };
      fs.mkdirSync(backup, { mode: 0o700 });
      fs.copyFileSync(metadata, savedMetadata, fs.constants.COPYFILE_EXCL);
      saveJson(journal, plan);
      try {
        await services.stop();
        await services.backup(backup);
        for (const relative of installPaths) {
          const target = path.join(root, relative);
          if (plan.originalPaths.includes(relative))
            move(target, path.join(backup, "files", relative));
          move(path.join(stage, relative), target);
        }
        // A start can fail after one of the units has begun serving requests.
        saveJson(journal, { ...plan, candidateMayHaveStarted: true });
        plan.candidateMayHaveStarted = true;
        await services.start();
        await services.verify({
          contractVersion: release.contractVersion,
          htmlSha256: release.files[indexPath],
        });
        if (fileHash(environmentFile) !== plan.environmentHash)
          throw new Error("Service configuration changed during activation");
        const previous = readJson(savedMetadata);
        saveJson(
          metadata,
          {
            ...previous,
            sourceCommit: commit,
            previousSourceCommit: previous.sourceCommit,
            updatedAt: new Date().toISOString(),
            release: { contractVersion: release.contractVersion, rollback: backup },
            files: release.files,
          },
          plan.metadataOwner,
        );
      } catch (error) {
        try {
          await recover(plan);
        } catch (rollbackError) {
          throw new AggregateError(
            [error, rollbackError],
            "Activation and automatic rollback failed",
            { cause: rollbackError },
          );
        }
        throw error;
      }
      console.log("Activated " + commit + ". Rollback files: " + backup);
    },

    async rollback() {
      const plan = readJson(journal);
      if (plan.rolledBack) throw new Error("This release was already rolled back");
      if (fileHash(metadata) !== plan.metadataHash && readJson(metadata).sourceCommit !== commit)
        throw new Error("Another release is now live");
      await recover(plan);
      console.log("Restored the release before " + commit);
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [action, releaseRoot, commit, environmentFile, databaseName] = process.argv.slice(2);
  if (
    process.platform !== "linux" ||
    !["prepare", "activate", "rollback"].includes(action) ||
    !releaseRoot ||
    !environmentFile ||
    !databaseName ||
    !path.isAbsolute(releaseRoot) ||
    !path.isAbsolute(environmentFile)
  )
    throw new Error(
      "Usage on Linux: deploy.mjs prepare|activate|rollback <absolute app root> <commit> <absolute env file> <database>",
    );
  const root = fs.realpathSync(releaseRoot);
  await openRelease(
    root,
    commit,
    environmentFile,
    productionServices(root, environmentFile, databaseName),
  )[action]();
}
