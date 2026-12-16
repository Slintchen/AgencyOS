// SPDX-License-Identifier: MIT
import { createHash, randomBytes } from "node:crypto";
import { readFile, writeFile, rename, open, unlink } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";

export function numericId(value, namespace) {
  // 52 bits remain exact in both JavaScript numbers and Dice!'s AttrVar doubles.
  return String(
    Number.parseInt(
      createHash("sha256").update(`${namespace}:${value}`).digest("hex").slice(0, 13),
      16,
    ) + 100,
  );
}
export function validateUrl(raw) {
  const url = new URL(raw);
  if (
    url.username ||
    url.password ||
    url.hash ||
    !(
      url.protocol === "https:" ||
      (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
    )
  ) {
    throw new Error("Use HTTPS or a loopback HTTP endpoint without URL credentials.");
  }
  return url;
}
export function parseDigestChallenge(value) {
  if (!/^Digest\s/i.test(value)) throw new Error("Expected HTTP Digest authentication");
  const challenge = {};
  for (const match of value.matchAll(/([a-z]+)=(?:"((?:\\.|[^"])*)"|([^,\s]+))/gi)) {
    challenge[match[1].toLowerCase()] = (match[2] ?? match[3] ?? "").replace(/\\(["\\])/g, "$1");
  }
  if (
    !challenge.realm ||
    !challenge.nonce ||
    (challenge.algorithm && challenge.algorithm.toUpperCase() !== "MD5") ||
    (challenge.qop &&
      !challenge.qop
        .split(",")
        .map((s) => s.trim())
        .includes("auth"))
  ) {
    throw new Error("Unsupported Dice! Digest challenge");
  }
  return challenge;
}
const md5 = (value) => createHash("md5").update(value).digest("hex");
const quoted = (value) => `"${String(value).replace(/["\\]/g, "\\$&")}"`;
export function digestAuthorization(challenge, url, username, password, count) {
  const uri = `${url.pathname}${url.search}`;
  const cnonce = randomBytes(16).toString("hex");
  const nc = count.toString(16).padStart(8, "0");
  const ha1 = md5(`${username}:${challenge.realm}:${password}`);
  const ha2 = md5(`POST:${uri}`);
  const response = challenge.qop
    ? md5(`${ha1}:${challenge.nonce}:${nc}:${cnonce}:auth:${ha2}`)
    : md5(`${ha1}:${challenge.nonce}:${ha2}`);
  return (
    "Digest " +
    [
      `username=${quoted(username)}`,
      `realm=${quoted(challenge.realm)}`,
      `nonce=${quoted(challenge.nonce)}`,
      `uri=${quoted(uri)}`,
      `response=${quoted(response)}`,
      "algorithm=MD5",
      ...(challenge.opaque ? [`opaque=${quoted(challenge.opaque)}`] : []),
      ...(challenge.qop ? ["qop=auth", `nc=${nc}`, `cnonce=${quoted(cnonce)}`] : []),
    ].join(", ")
  );
}
export function translateMessage(message) {
  return {
    uid: numericId(`${message.tableId}:${message.authorId}`, "agencyos-user"),
    gid: numericId(message.tableId, "agencyos-table"),
    nick: message.authorName,
    fromMsg: message.text.replace(/^[/／]\s*/, "."),
  };
}
export function validateOutputs(result) {
  if (result?.code === -1 && result.protocol === "agencyos.dice/v1") {
    const error = new Error(
      "Dice! execution failed. Inspect the runtime journal before restarting this request.",
    );
    error.fatal = true;
    throw error;
  }
  if (
    result?.code !== 0 ||
    result.protocol !== "agencyos.dice/v1" ||
    !Array.isArray(result.outputs)
  ) {
    throw new Error("Dice! must implement agencyos.dice/v1 with explicit output visibility");
  }
  const outputs = [];
  for (const output of result.outputs) {
    if (!["table", "private"].includes(output?.visibility) || typeof output.text !== "string")
      throw new Error("Invalid Dice! reply");
    let text = output.text.trim();
    while (text) {
      let length = Math.min(text.length, 2000);
      if (length < text.length && /[\uD800-\uDBFF]/.test(text[length - 1])) length--;
      outputs.push({ visibility: output.visibility, text: text.slice(0, length) });
      text = text.slice(length);
      if (outputs.length > 32) throw new Error("Dice! reply exceeds the 64000-character limit");
    }
  }
  return outputs;
}
async function saveJson(path, value) {
  const temp = `${path}.${process.pid}.tmp`;
  const file = await open(temp, "w", 0o600);
  try {
    await file.writeFile(JSON.stringify(value, null, 2) + "\n");
    await file.sync();
  } finally {
    await file.close();
  }
  await rename(temp, path);
}
export async function createConnection(platformBaseUrl, name = "Dice!") {
  validateUrl(platformBaseUrl);
  if (!name.trim() || name.length > 80) throw new Error("A bot name must have 1 to 80 characters");
  const connection = {
    format: "agencyos.dice-connection/v1",
    name: name.trim(),
    bridgeId: randomBytes(24).toString("base64url"),
    bridgeToken: randomBytes(32).toString("base64url"),
  };
  const config = {
    ...connection,
    platformBaseUrl,
    diceCommanderUrl: "http://127.0.0.1:3210/api/commander",
    diceWebUiUser: "admin",
    diceWebUiPassword: "replace-me",
    pollIntervalMs: 1000,
  };
  return { connection, config };
}
export async function runConnector(configPath, signal) {
  const config = JSON.parse(await readFile(configPath, "utf8"));
  validateUrl(config.platformBaseUrl);
  const diceUrl = validateUrl(config.diceCommanderUrl);
  if (
    config.format !== "agencyos.dice-connection/v1" ||
    !/^[A-Za-z0-9_-]{16,80}$/.test(config.bridgeId) ||
    !/^[A-Za-z0-9_-]{43,100}$/.test(config.bridgeToken)
  )
    throw new Error("Invalid connector configuration");
  const base = config.platformBaseUrl.replace(/\/$/, "");
  const api = `${base.endsWith("/api/v1") ? base : `${base}/api/v1`}/dice-chat/bridges/${config.bridgeId}`;
  const statePath = `${configPath}.state.json`;
  let pending;
  try {
    pending = JSON.parse(await readFile(statePath, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const nonceCounts = new Map();
  async function request(url, init = {}) {
    return fetch(url, {
      ...init,
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
    });
  }
  async function platform(path, body) {
    const response = await request(`${api}/${path}`, {
      method: body ? "POST" : "GET",
      headers: { "X-Dice-Bridge-Token": config.bridgeToken, "Content-Type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!response.ok) {
      const error = new Error(`Platform HTTP ${response.status}`);
      error.fatal = [401, 403, 404, 409, 400, 422].includes(response.status);
      throw error;
    }
    return (await response.json()).data;
  }
  async function execute(message) {
    const body = JSON.stringify({
      mode: "agencyos",
      requestId: message.requestId,
      message: translateMessage(message),
    });
    const init = { method: "POST", headers: { "Content-Type": "application/json" }, body };
    let response = await request(diceUrl, init);
    if (response.status === 401) {
      const challenge = parseDigestChallenge(response.headers.get("www-authenticate") ?? "");
      await response.body?.cancel();
      const count = (nonceCounts.get(challenge.nonce) ?? 0) + 1;
      nonceCounts.set(challenge.nonce, count);
      response = await request(diceUrl, {
        ...init,
        headers: {
          ...init.headers,
          Authorization: digestAuthorization(
            challenge,
            diceUrl,
            config.diceWebUiUser ?? "admin",
            config.diceWebUiPassword,
            count,
          ),
        },
      });
    }
    if (!response.ok) throw new Error(`Dice! HTTP ${response.status}`);
    return validateOutputs(await response.json());
  }
  console.log("Dice! connector running");
  while (!signal.aborted) {
    try {
      if (pending?.outputs) {
        await platform("result", pending);
        pending = null;
        await saveJson(statePath, null);
      }
      const inbox = await platform("inbox");
      if (!inbox?.message) {
        await sleep(Math.max(500, Math.min(5000, config.pollIntervalMs || 1000)), undefined, {
          signal,
        });
        continue;
      }
      const message = inbox.message;
      // The same request ID is retried at Dice! after a lost response. The adapter
      // must durably deduplicate it, including a crash during command execution.
      pending = { requestId: message.requestId, outputs: await execute(message) };
      await saveJson(statePath, pending);
    } catch (error) {
      if (signal.aborted) break;
      if (error.fatal) throw error;
      console.error("Request failed. Retrying the same request in 3 seconds.");
      await sleep(3000, undefined, { signal }).catch(() => {});
    }
  }
}
async function main() {
  if (process.argv[2] === "init") {
    const { connection, config } = await createConnection(
      process.argv[3] ?? "http://127.0.0.1:3001",
      process.argv[4],
    );
    // wx prevents an accidental init from replacing a live connector's credentials.
    await writeFile("connector-config.json", JSON.stringify(config, null, 2) + "\n", {
      flag: "wx",
      mode: 0o600,
    });
    await writeFile("connection.json", JSON.stringify(connection, null, 2) + "\n", {
      flag: "wx",
      mode: 0o600,
    });
    console.log(
      "Import connection.json into AgencyOS. Configure the local Dice! endpoint in connector-config.json.",
    );
    return;
  }
  const configPath = resolve(process.argv[2] ?? "connector-config.json");
  const lockPath = `${configPath}.lock`;
  let lock;
  try {
    lock = await open(lockPath, "wx", 0o600);
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    const pid = Number(await readFile(lockPath, "utf8"));
    if (!Number.isSafeInteger(pid) || pid <= 0)
      throw new Error("Invalid connector lock file", { cause: error });
    try {
      process.kill(pid, 0);
      throw new Error("Connector already running", { cause: error });
    } catch (probe) {
      if (probe.code !== "ESRCH") throw probe;
    }
    await unlink(lockPath);
    lock = await open(lockPath, "wx", 0o600);
  }
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    await lock.writeFile(String(process.pid));
    await runConnector(configPath, controller.signal);
  } finally {
    await lock.close();
    await unlink(lockPath);
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
