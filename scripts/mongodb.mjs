import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { MongoClient } from "mongodb";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const runtime = path.join(root, ".runtime");
const recordPath = path.join(runtime, "mongodb-process.json");
const uri = "mongodb://127.0.0.1:27017/triangle_agency";
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const json = (p) => JSON.parse(fs.readFileSync(p, "utf8").replace(/^\uFEFF/, ""));
async function inspect() {
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 800, connectTimeoutMS: 800 });
  try {
    await client.connect();
    const [status, build] = await Promise.all([
      client.db("admin").command({ serverStatus: 1 }),
      client.db("admin").command({ buildInfo: 1 }),
    ]);
    return { pid: status.pid, version: build.version };
  } catch {
    return null;
  } finally {
    await client.close();
  }
}
async function main() {
  const command = process.argv[2] ?? "status";
  const current = await inspect();
  if (command === "status") {
    console.log(
      current
        ? `MongoDB ${current.version} ready at ${uri} (PID ${current.pid})`
        : "MongoDB is not running on 127.0.0.1:27017.",
    );
    if (!current) process.exitCode = 1;
    return;
  }
  if (command === "stop") {
    if (!current) {
      console.log("MongoDB is already stopped.");
      return;
    }
    if (!fs.existsSync(recordPath) || json(recordPath).pid !== current.pid)
      throw new Error("Refusing to stop MongoDB: it was not started by this project.");
    const client = new MongoClient(uri, { serverSelectionTimeoutMS: 1000 });
    try {
      await client.connect();
      await client.db("admin").command({ shutdown: 1 });
    } catch (e) {
      if (!/closed|interrupted|shutdown|ECONNRESET/i.test(String(e))) throw e;
    } finally {
      await client.close();
    }
    fs.rmSync(recordPath, { force: true });
    console.log("Project MongoDB stopped; database files are retained.");
    return;
  }
  if (command !== "start") throw new Error("Usage: node scripts/mongodb.mjs start|stop|status");
  if (current) {
    console.log(`MongoDB ${current.version} is already ready at ${uri}.`);
    return;
  }
  const manifest = path.join(root, ".tools/mongodb/install.json");
  if (!fs.existsSync(manifest))
    throw new Error("Run powershell -File scripts/setup-mongodb.ps1 first.");
  const binary = path.resolve(json(manifest).binary);
  const allowedRoot = path.join(root, ".tools/mongodb") + path.sep;
  if (!binary.toLowerCase().startsWith(allowedRoot.toLowerCase()) || !fs.existsSync(binary))
    throw new Error("MongoDB binary must remain inside this project.");
  const dbpath = path.join(root, "var/mongodb/data");
  const logpath = path.join(root, "var/mongodb/mongod.log");
  fs.mkdirSync(dbpath, { recursive: true });
  fs.mkdirSync(runtime, { recursive: true });
  const child = spawn(
    binary,
    [
      "--dbpath",
      dbpath,
      "--logpath",
      logpath,
      "--logappend",
      "--bind_ip",
      "127.0.0.1",
      "--port",
      "27017",
      "--wiredTigerCacheSizeGB",
      "0.25",
    ],
    {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    },
  );
  let spawnError;
  child.on("error", (e) => {
    spawnError = e;
  });
  child.unref();
  fs.writeFileSync(
    recordPath,
    JSON.stringify(
      { pid: child.pid, binary, dbpath, startedAt: new Date().toISOString() },
      null,
      2,
    ),
  );
  for (let i = 0; i < 30; i++) {
    if (spawnError) throw spawnError;
    const ready = await inspect();
    if (ready) {
      console.log(`MongoDB ${ready.version} ready at ${uri}. Data: ${dbpath}`);
      return;
    }
    await delay(500);
  }
  throw new Error(`MongoDB did not become ready; inspect ${logpath}`);
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
