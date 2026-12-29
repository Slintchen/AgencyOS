// SPDX-License-Identifier: MIT
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { readFile, writeFile, mkdir, rename, open, unlink } from "node:fs/promises";
import { resolve, join } from "node:path";

const configPath = resolve(process.argv[2] ?? "runtime-config.json");
const config = JSON.parse(await readFile(configPath, "utf8"));
const root = resolve(config.dataRoot);
const journal = join(root, "agencyos-requests");
await mkdir(journal, { recursive: true });
const lockPath = join(root, "agencyos-runtime.lock");
let lock;
try {
  lock = await open(lockPath, "wx", 0o600);
} catch (error) {
  if (error.code !== "EEXIST") throw error;
  const pid = Number(await readFile(lockPath, "utf8"));
  if (!Number.isSafeInteger(pid) || pid <= 0)
    throw new Error("Invalid runtime lock file", { cause: error });
  try {
    process.kill(pid, 0);
    throw new Error("This Dice! data directory is already in use", { cause: error });
  } catch (probe) {
    if (probe.code !== "ESRCH") throw probe;
  }
  await unlink(lockPath);
  lock = await open(lockPath, "wx", 0o600);
}
await lock.writeFile(String(process.pid));
const consolePath = join(root, "Dice1", "conf", "console.yaml");
await mkdir(join(root, "Dice1", "conf"), { recursive: true });
try {
  await writeFile(
    consolePath,
    "master: 2\nconfig:\n  EnableWebUI: 0\n  ListenSelfEcho: 1\n  DisableStrangerChat: 0\n  SendIntervalIdle: 5\n  SendIntervalBusy: 5\n  CloudVisible: 0\n  CloudBlackShare: 0\n  AutoSaveInterval: 1\n",
    { flag: "wx" },
  );
} catch (error) {
  if (error.code !== "EEXIST") throw error;
}
const password = config.password;
if (typeof password !== "string" || password.length < 16)
  throw new Error("Set a runtime password of at least 16 characters");
const child = spawn(
  resolve(config.hostExecutable),
  [resolve(config.coreLibrary), root, config.coreEncoding ?? "ansi"],
  { stdio: ["pipe", "pipe", "inherit"], windowsHide: true },
);
let waiting;
let ready;
let failed;
const started = new Promise((resolve, reject) => {
  ready = { resolve, reject };
});
const lines = createInterface({ input: child.stdout });
lines.on("line", (line) => {
  if (!line.startsWith("AGENCYOS ")) return;
  try {
    const message = JSON.parse(line.slice(9));
    if (message.ready) ready.resolve();
    else if (waiting && message.requestId === waiting.requestId) waiting.resolve(message);
  } catch {
    waiting?.reject(new Error("Malformed native host response"));
  }
});
child.on("error", (error) => {
  failed = error;
  ready.reject(error);
  waiting?.reject(error);
});
child.on("exit", (code) => {
  failed = new Error(`Native Dice! host exited (${code})`);
  ready.reject(failed);
  waiting?.reject(failed);
});
const startupTimeout = setTimeout(() => ready.reject(new Error("Dice! startup timed out")), 60000);
try {
  await started;
} catch (error) {
  child.kill();
  throw error;
} finally {
  clearTimeout(startupTimeout);
}

let nonce = randomBytes(32).toString("hex");
let nonceExpiresAt = Date.now() + 10 * 60 * 1000;
const counters = new Map();
const md5 = (s) => createHash("md5").update(s).digest("hex");
function authenticate(request) {
  if (Date.now() >= nonceExpiresAt || counters.size >= 10000) {
    nonce = randomBytes(32).toString("hex");
    nonceExpiresAt = Date.now() + 10 * 60 * 1000;
    counters.clear();
  }
  const fields = {};
  const header = request.headers.authorization ?? "";
  if (!/^Digest\s/i.test(header)) return false;
  for (const match of header.matchAll(/([a-z]+)=(?:"((?:\\.|[^"])*)"|([^,\s]+))/gi))
    fields[match[1].toLowerCase()] = match[2] ?? match[3];
  if (
    fields.username !== "admin" ||
    fields.realm !== "DiceWebUI" ||
    fields.nonce !== nonce ||
    fields.qop !== "auth" ||
    fields.uri !== request.url ||
    !/^[a-f0-9]{32}$/i.test(fields.cnonce ?? "") ||
    !/^[a-f0-9]{8}$/i.test(fields.nc ?? "") ||
    !/^[a-f0-9]{32}$/i.test(fields.response ?? "")
  )
    return false;
  const expected = md5(
    `${md5(`admin:DiceWebUI:${password}`)}:${nonce}:${fields.nc}:${fields.cnonce}:auth:${md5(`${request.method}:${fields.uri}`)}`,
  );
  if (!timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(fields.response, "hex")))
    return false;
  const counter = Number.parseInt(fields.nc, 16);
  if (counter <= (counters.get(fields.cnonce) ?? 0)) return false;
  counters.set(fields.cnonce, counter);
  return true;
}
let tail = Promise.resolve();
async function execute(body) {
  if (failed) throw failed;
  const requestId = body.requestId;
  if (
    body.mode !== "agencyos" ||
    !/^[a-f0-9-]{36}$/i.test(requestId ?? "") ||
    !/^[0-9]{1,16}$/.test(body.message?.uid ?? "") ||
    !/^[0-9]{1,16}$/.test(body.message?.gid ?? "") ||
    Number(body.message.uid) <= 2 ||
    (body.message.direct === true ? body.message.gid !== "0" : Number(body.message.gid) <= 2) ||
    !Number.isSafeInteger(Number(body.message.uid)) ||
    !Number.isSafeInteger(Number(body.message.gid)) ||
    typeof body.message?.nick !== "string" ||
    body.message.nick.length > 200 ||
    typeof body.message?.fromMsg !== "string" ||
    body.message.fromMsg.length > 2000
  )
    throw new Error("Invalid agencyos request");
  const file = join(journal, `${requestId}.json`);
  const input = JSON.stringify(body);
  try {
    const record = JSON.parse(await readFile(file, "utf8"));
    if (record.input !== input) throw new Error("Request ID reused for different input");
    if (!record.result)
      throw new Error(
        "Previous execution was interrupted. Operator recovery is required for this request",
      );
    return record.result;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  // An incomplete journal entry deliberately stops automatic re-execution after
  // a process crash, so retrying a lost response cannot reroll or repeat .st.
  const marker = await open(file, "wx", 0o600);
  try {
    await marker.writeFile(JSON.stringify({ input }));
    await marker.sync();
  } finally {
    await marker.close();
  }
  const result = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      failed = new Error("Dice! command timed out");
      child.kill();
      reject(failed);
    }, 25000);
    waiting = {
      requestId,
      resolve: (result) => {
        clearTimeout(timeout);
        waiting = null;
        resolve(result);
      },
      reject: (error) => {
        clearTimeout(timeout);
        waiting = null;
        reject(error);
      },
    };
    child.stdin.write(input + "\n");
  });
  const temp = `${file}.tmp`;
  const stored = await open(temp, "w", 0o600);
  try {
    await stored.writeFile(JSON.stringify({ input, result }));
    await stored.sync();
  } finally {
    await stored.close();
  }
  await rename(temp, file);
  return result;
}
let queued = 0;
const server = createServer(async (request, response) => {
  response.setHeader("Content-Type", "application/json");
  if (request.method !== "POST" || request.url !== "/api/commander") {
    response.writeHead(404).end();
    return;
  }
  if (!authenticate(request)) {
    response.setHeader(
      "WWW-Authenticate",
      `Digest realm="DiceWebUI",nonce="${nonce}",qop="auth",algorithm=MD5`,
    );
    response.writeHead(401).end();
    return;
  }
  if (queued >= 32) {
    response.writeHead(503).end();
    return;
  }
  queued++;
  try {
    let raw = "";
    request.setEncoding("utf8");
    for await (const chunk of request) {
      raw += chunk;
      if (Buffer.byteLength(raw) > 16384) throw new Error("Request exceeds 16 KB");
    }
    const body = JSON.parse(raw);
    const result = tail.catch(() => {}).then(() => execute(body));
    tail = result;
    response.end(JSON.stringify(await result));
  } catch (error) {
    // Retry only transient I/O failures. The request journal still forbids
    // re-executing a command whose execution has already begun.
    const transient = [
      "EBUSY",
      "EAGAIN",
      "EMFILE",
      "ENFILE",
      "ETIMEDOUT",
      "ECONNRESET",
      "EINTR",
    ].includes(error.code);
    if (transient) response.writeHead(503, { "Retry-After": "3" });
    response.end(
      JSON.stringify({
        code: transient ? -2 : -1,
        protocol: "agencyos.dice/v1",
        error: transient ? "Temporary I/O error" : error.message,
        outputs: [],
      }),
    );
  } finally {
    queued--;
  }
});
server.requestTimeout = 30000;
server.headersTimeout = 10000;
server.maxConnections = 40;
await new Promise((resolve, reject) => {
  server.once("error", reject);
  server.listen(config.port ?? 3210, "127.0.0.1", resolve);
});
console.log(`Dice! standalone runtime listening on http://127.0.0.1:${server.address().port}`);
let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  server.close();
  await tail.catch(() => {});
  child.stdin.end();
  const kill = setTimeout(() => child.kill(), 10000);
  kill.unref();
  child.once("exit", async () => {
    await lock.close();
    await unlink(lockPath);
  });
}
process.once("SIGINT", () => void stop());
process.once("SIGTERM", () => void stop());
