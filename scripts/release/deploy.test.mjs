import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { openRelease, productionServices } from "./deploy.mjs";
import {
  collectFiles,
  fileHash,
  fontPaths,
  indexPath,
  readJson,
  releasePaths,
} from "./manifest.mjs";

const commit = "1".repeat(40);
const priorCommit = "0".repeat(40);
const oldAsset = "apps/web/dist/assets/app-OLD12345.js";
const newAsset = "apps/web/dist/assets/app-NEW12345.js";

test("release verification waits for both rules modules and accepts legacy health responses", async (t) => {
  const { root } = fixture(t);
  const environment = path.join(root, "host.env");
  fs.writeFileSync(environment, "MONGODB_URI=mongodb://127.0.0.1:27017\n");
  let readiness = null;
  let pings = 0;
  t.mock.method(globalThis, "fetch", async (url) => {
    if (url.endsWith("/health")) {
      pings++;
      return new Response("{}", {
        headers: readiness?.[pings - 1] ?? undefined,
      });
    }
    if (url.endsWith("/protocol")) return Response.json({ data: { contractVersion: "1.4.0" } });
    return new Response("preview");
  });
  const services = productionServices(root, environment, "agency_release_test");
  const legacy = await services.inspect();
  assert.equal(legacy.rulesReady, undefined);
  pings = 0;
  readiness = [
    { "X-Agency-TA-Ready": "true", "X-Agency-CoC7-Ready": "false" },
    { "X-Agency-TA-Ready": "true", "X-Agency-CoC7-Ready": "true" },
  ];
  await services.verify(legacy);
  assert.equal(pings, 2);
});

function fixture(t, { compatiblePrevious = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agency-release-test-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const stage = path.join(root, "runtime", "release-" + commit);
  const backup = path.join(root, "runtime", "backup-release-" + commit);
  function write(dir, file, content) {
    const target = path.join(dir, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
  for (const [dir, version] of [
    [root, "old"],
    [stage, "new"],
  ]) {
    for (const item of releasePaths) {
      if (item.includes("/") || (!path.extname(item) && item !== "LICENSE"))
        fs.mkdirSync(path.join(dir, item), { recursive: true });
      else write(dir, item, version);
    }
    write(dir, indexPath, version);
    write(dir, version === "old" ? oldAsset : newAsset, version);
    write(dir, "node_modules/mongodb/marker", version);
    write(dir, "contracts/openapi-v1.json", JSON.stringify({ info: { version } }));
  }
  if (compatiblePrevious) write(root, "apps/server/dist/coc7/scenario-combat.js", "// supported");
  for (const relative of fontPaths) {
    write(root, relative + "/font.ttf", "shared font");
    write(stage, relative + "/font.ttf", "shared font");
  }
  write(
    stage,
    "RELEASE-MANIFEST.json",
    JSON.stringify({
      version: 1,
      sourceCommit: commit,
      contractVersion: "new",
      reuseFonts: true,
      files: Object.fromEntries(collectFiles(stage).map((f) => [f, fileHash(path.join(stage, f))])),
    }),
  );
  for (const relative of fontPaths) fs.unlinkSync(path.join(stage, relative, "font.ttf"));
  write(root, "DEPLOYMENT.json", JSON.stringify({ sourceCommit: priorCommit }));
  write(root, "host.env", "test configuration");
  const environmentFile = path.join(root, "host.env");
  let running = true;
  const events = [];
  const services = {
    async inspect() {
      assert.ok(running);
      return {
        contractVersion: readJson(path.join(root, "contracts/openapi-v1.json")).info.version,
        htmlSha256: fileHash(path.join(root, indexPath)),
      };
    },
    stop() {
      running = false;
      events.push("stop");
    },
    start() {
      running = true;
      events.push("start");
    },
    backup() {
      assert.equal(running, false);
      assert.equal(fs.readFileSync(path.join(root, indexPath), "utf8"), "old");
      events.push("backup");
    },
    prepareLegacyCombat() {
      assert.equal(running, false);
      assert.equal(fs.readFileSync(path.join(root, indexPath), "utf8"), "old");
      events.push("prepare-legacy-combat");
    },
    async verify(expected) {
      assert.deepEqual(await this.inspect(), expected);
    },
  };
  return {
    root,
    stage,
    backup,
    events,
    services,
    release: openRelease(root, commit, environmentFile, services),
  };
}

test("activation verifies the new version and preserves a recoverable previous version", async (t) => {
  const { root, stage, backup, events, release } = fixture(t);
  await release.prepare();
  assert.deepEqual(events, []);
  await release.activate();
  assert.deepEqual(events, ["stop", "backup", "start"]);
  assert.equal(readJson(path.join(root, "DEPLOYMENT.json")).sourceCommit, commit);
  assert.equal(fs.readFileSync(path.join(root, oldAsset), "utf8"), "old");
  assert.equal(fs.readFileSync(path.join(backup, "files", indexPath), "utf8"), "old");
  await release.rollback();
  assert.deepEqual(events.slice(3), ["stop", "prepare-legacy-combat", "start"]);
  assert.equal(readJson(path.join(root, "DEPLOYMENT.json")).sourceCommit, priorCommit);
  assert.equal(fs.readFileSync(path.join(stage, indexPath), "utf8"), "new");
  assert.equal(fs.existsSync(path.join(root, newAsset)), false);
  assert.equal(fs.readFileSync(path.join(root, "node_modules/mongodb/marker"), "utf8"), "old");
});

test("health check failure restores the old program before reporting the failure", async (t) => {
  const { root, events, services, release } = fixture(t);
  const verify = services.verify;
  services.verify = function (expected) {
    if (expected.contractVersion === "new") throw new Error("unhealthy candidate");
    return verify.call(this, expected);
  };
  await release.prepare();
  await assert.rejects(release.activate(), /unhealthy candidate/);
  assert.deepEqual(events.slice(3), ["stop", "prepare-legacy-combat", "start"]);
  assert.equal(readJson(path.join(root, "DEPLOYMENT.json")).sourceCommit, priorCommit);
  assert.equal((await services.inspect()).contractVersion, "old");
});

test("rollback to a program with combat recovery preserves its pending starts", async (t) => {
  const { events, release } = fixture(t, { compatiblePrevious: true });
  await release.prepare();
  await release.activate();
  await release.rollback();
  assert.deepEqual(events.slice(3), ["stop", "start"]);
});

test("a failed compatibility write keeps the legacy API stopped and allows rollback to retry", async (t) => {
  const { events, services, release } = fixture(t);
  const convert = services.prepareLegacyCombat;
  services.prepareLegacyCombat = () => {
    convert();
    throw new Error("compatibility write failed");
  };
  await release.prepare();
  await release.activate();
  await assert.rejects(release.rollback(), /compatibility write failed/);
  assert.deepEqual(events.slice(3), ["stop", "prepare-legacy-combat"]);
  services.prepareLegacyCombat = convert;
  await release.rollback();
  assert.deepEqual(events.slice(5), ["stop", "prepare-legacy-combat", "start"]);
});

test("failure before the candidate can run restores the previous program without conversion", async (t) => {
  const { events, services, release } = fixture(t);
  services.backup = () => {
    throw new Error("backup failed");
  };
  await release.prepare();
  await assert.rejects(release.activate(), /backup failed/);
  assert.deepEqual(events, ["stop", "stop", "start"]);
});

test("rollback can recover a switch interrupted between the old and new renames", async (t) => {
  const { root, stage, backup, release } = fixture(t);
  await release.prepare();
  const prepared = readJson(path.join(stage, "PREPARED.json"));
  const metadata = path.join(root, "DEPLOYMENT.json");
  const { uid, gid, mode } = fs.statSync(metadata);
  fs.mkdirSync(path.join(backup, "files"), { recursive: true });
  fs.copyFileSync(metadata, path.join(backup, "DEPLOYMENT.json"));
  fs.writeFileSync(
    path.join(backup, "SWITCH.json"),
    JSON.stringify({
      ...prepared,
      metadataOwner: { uid, gid, mode: mode & 0o777 },
      originalPaths: [...releasePaths, "node_modules"],
    }),
  );
  fs.renameSync(path.join(root, "package.json"), path.join(backup, "files/package.json"));
  assert.equal(fs.existsSync(path.join(root, "package.json")), false);
  await release.rollback();
  assert.equal(fs.readFileSync(path.join(root, "package.json"), "utf8"), "old");
  assert.equal(fs.readFileSync(path.join(stage, "package.json"), "utf8"), "new");
});

test("altered retained assets and competing deployment metadata block activation before stopping", async (t) => {
  const { root, stage, events, release } = fixture(t);
  await release.prepare();
  fs.writeFileSync(path.join(stage, oldAsset), "unexpected asset");
  await assert.rejects(release.activate(), /Retained Web asset hash differs/);
  fs.writeFileSync(path.join(stage, oldAsset), "old");
  fs.writeFileSync(path.join(root, "DEPLOYMENT.json"), "{}");
  await assert.rejects(release.activate(), /changed after preparation/);
  assert.deepEqual(events, []);
});
