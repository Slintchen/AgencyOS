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
    uid:
      message.virtualUser ?? numericId(`${message.tableId}:${message.authorId}`, "agencyos-user"),
    gid: message.direct
      ? "0"
      : (message.virtualGroup ?? numericId(message.tableId, "agencyos-table")),
    ...(message.direct ? { direct: true } : {}),
    nick: message.authorName,
    fromMsg: message.text.replace(/^[/\\]\s*/, "."),
  };
}
// Only absolute assignments are safe to replay. In particular, never forward
// .st subcommands, operators, or arbitrary text from a character sheet.
function sheetFieldCount(command) {
  if (typeof command !== "string" || command.length > 1000 || !command.startsWith(".st ")) return 0;
  const fields = command.slice(4).split(" ");
  if (fields.length > 100) return 0;
  for (const field of fields) {
    const match = /^([a-zA-Z\p{Script=Han}]{1,24})(?:0|[1-9]\d{0,8})$/u.exec(field);
    if (
      !match ||
      Object.hasOwn(Object.prototype, match[1]) ||
      /^(clear|show|del|delete|list|clr|rm|reset|清空|删除|展示|查看)$/i.test(match[1])
    )
      return 0;
  }
  return fields.length;
}
function sheetRequestId(requestId, index) {
  // A stable UUIDv8 keeps each batch in its own native request journal entry.
  const hash = createHash("sha256").update(`agencyos-sheet:${requestId}:${index}`).digest("hex");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}
async function syncSheet(message, execute) {
  const commands = message.sheetCommands;
  if (!Array.isArray(commands) || !commands.length || commands.length > 10) return false;
  const counts = commands.map(sheetFieldCount);
  if (counts.includes(0)) return false;
  for (const [index, text] of commands.entries()) {
    const outputs = await execute({
      ...message,
      requestId: sheetRequestId(message.requestId, index),
      text,
    });
    // Dice! may send a rate warning alongside its acknowledgement. Neither
    // the internal acknowledgement nor any sheet details belong in chat.
    if (
      !outputs.some(
        (output) => /^已为.+录入(\d+)条属性√$/u.exec(output.text)?.[1] === String(counts[index]),
      )
    )
      return false;
  }
  return true;
}
export async function executeStandalone(message, execute) {
  if (message.sheetCommands === undefined) return { outputs: await execute(message) };
  const sheetOk = await syncSheet(message, execute);
  return { outputs: sheetOk ? await execute(message) : [], sheetOk };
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
// OneBot v11 forward WS, text-only. The bot is the client; this local endpoint
// exposes virtual groups and users, never platform sessions or real QQ identities.
export async function startOneBot(options, signal) {
  const { WebSocketServer, WebSocket } = await import("ws");
  const { accessToken, port = 3211, replyWindowMs = 1800, selfId = 10001 } = options;
  if (
    typeof accessToken !== "string" ||
    accessToken.length < 16 ||
    !Number.isInteger(port) ||
    port < 0 ||
    port > 65535 ||
    !Number.isSafeInteger(selfId) ||
    selfId < 1 ||
    !Number.isInteger(replyWindowMs) ||
    replyWindowMs < 100 ||
    replyWindowMs > 30000
  )
    throw Error("Invalid local OneBot configuration");
  const peers = new Map();
  let current,
    seq = 0;
  const server = new WebSocketServer({
    host: "127.0.0.1",
    port,
    maxPayload: 128 * 1024,
    verifyClient({ req }) {
      const url = new URL(req.url, "http://127.0.0.1");
      return (
        ["/", "/event", "/event/", "/api", "/api/"].includes(url.pathname) &&
        (req.headers.authorization === `Bearer ${accessToken}` ||
          url.searchParams.get("access_token") === accessToken)
      );
    },
  });
  function textOf(value) {
    if (typeof value === "string") return value;
    if (!Array.isArray(value)) value = [value];
    if (value.some((part) => part?.type !== "text" || typeof part.data?.text !== "string"))
      return "";
    return value.map((part) => part.data.text).join("");
  }
  const envelope = () => ({ time: Math.floor(Date.now() / 1000), self_id: selfId });
  server.on("connection", (socket, req) => {
    const path = new URL(req.url, "http://127.0.0.1").pathname.replace(/\/$/, "");
    const roles = path ? [path] : ["/api", "/event"];
    if (roles.some((role) => peers.has(role))) {
      socket.close(1008, "Already connected");
      return;
    }
    for (const role of roles) peers.set(role, socket);
    socket.on("error", () => socket.terminate());
    socket.on("close", () => {
      for (const role of roles) if (peers.get(role) === socket) peers.delete(role);
    });
    if (roles.includes("/event"))
      socket.send(
        JSON.stringify({
          ...envelope(),
          post_type: "meta_event",
          meta_event_type: "lifecycle",
          sub_type: "connect",
        }),
      );
    if (!roles.includes("/api")) return;
    socket.on("message", (raw) => {
      let call;
      try {
        call = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (!call || typeof call.action !== "string") return;
      const reply = (data, retcode = 0) =>
        socket.send(
          JSON.stringify({ status: retcode ? "failed" : "ok", retcode, data, echo: call.echo }),
        );
      const { action, params } = call;
      if (action === "get_login_info") return reply({ user_id: selfId, nickname: "AgencyOS" });
      if (action === "get_status") return reply({ online: true, good: true });
      if (action === "get_version_info")
        return reply({ app_name: "AgencyOS", app_version: "1", protocol_version: "v11" });
      if (!["send_msg", "send_group_msg", "send_private_msg"].includes(action))
        return reply(null, 1404);
      const recipient =
        action === "send_msg"
          ? (params?.message_type ?? (params?.group_id != null ? "group" : "private"))
          : action === "send_group_msg"
            ? "group"
            : "private";
      if (
        !current ||
        !params ||
        !["group", "private"].includes(recipient) ||
        current.api !== socket
      )
        return reply(null, 1400);
      const group = recipient === "group";
      if (
        group
          ? current.direct || Number(params.group_id) !== Number(current.gid)
          : Number(params.user_id) !== Number(current.uid)
      )
        return reply(null, 1400);
      const text = textOf(params.message).trim();
      if (!text || current.outputs.length >= 32 || text.length > 2000) return reply(null, 1400);
      current.outputs.push({ visibility: group ? "table" : "private", text });
      reply({ message_id: ++seq });
    });
  });
  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  const ready = () =>
    ["/event", "/api"].every((role) => peers.get(role)?.readyState === WebSocket.OPEN);
  function close() {
    for (const socket of server.clients) socket.terminate();
    server.close();
  }
  return {
    port: server.address().port,
    ready,
    close,
    async execute(message, markSent) {
      if (!ready() || current) throw Error("OneBot client not ready");
      const { uid, gid, nick, fromMsg } = translateMessage(message);
      const eventSocket = peers.get("/event");
      const job = { uid, gid, direct: message.direct, outputs: [], api: peers.get("/api") };
      // A OneBot client has no durable request-id handshake. Record dispatch before
      // sending; a crash must never silently rerun a command with side effects.
      await markSent();
      current = job;
      try {
        eventSocket.send(
          JSON.stringify({
            ...envelope(),
            post_type: "message",
            message_type: message.direct ? "private" : "group",
            sub_type: message.direct ? "friend" : "normal",
            message_id: ++seq,
            ...(message.direct ? {} : { group_id: Number(gid) }),
            user_id: Number(uid),
            message: [{ type: "text", data: { text: fromMsg } }],
            raw_message: fromMsg,
            font: 0,
            sender: { user_id: Number(uid), nickname: nick, card: nick, role: "member" },
          }),
        );
        await sleep(replyWindowMs, undefined, { signal });
        return job.outputs;
      } finally {
        current = undefined;
      }
    },
  };
}

export async function createConnection(platformBaseUrl, name = "Dice!", mode = "standalone") {
  if (!["standalone", "onebot"].includes(mode)) throw Error("Unknown connector mode");
  validateUrl(platformBaseUrl);
  if (!name.trim() || name.length > 80) throw new Error("A bot name must have 1 to 80 characters");
  const connection = {
    format: "agencyos.dice-connection/v1",
    mode,
    name: name.trim(),
    bridgeId: randomBytes(24).toString("base64url"),
    bridgeToken: randomBytes(32).toString("base64url"),
  };
  const config = {
    ...connection,
    platformBaseUrl,
    ...(mode === "onebot"
      ? {
          onebot: {
            port: 3211,
            accessToken: randomBytes(32).toString("base64url"),
            replyWindowMs: 1800,
          },
        }
      : {
          diceCommanderUrl: "http://127.0.0.1:3210/api/commander",
          diceWebUiUser: "admin",
          diceWebUiPassword: "replace-me",
        }),
    pollIntervalMs: 1000,
  };
  return { connection, config };
}
export async function runConnector(configPath, signal) {
  const config = JSON.parse(await readFile(configPath, "utf8"));
  validateUrl(config.platformBaseUrl);
  const diceUrl = config.mode === "onebot" ? null : validateUrl(config.diceCommanderUrl);
  if (
    config.format !== "agencyos.dice-connection/v1" ||
    !/^[A-Za-z0-9_-]{16,80}$/.test(config.bridgeId) ||
    !/^[A-Za-z0-9_-]{43,100}$/.test(config.bridgeToken)
  )
    throw new Error("Invalid connector configuration");
  const base = config.platformBaseUrl.replace(/\/$/, "");
  const api = `${base.endsWith("/api/v1") ? base : `${base}/api/v1`}/dice-bridge/bridges/${config.bridgeId}`;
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
      headers: {
        "X-Dice-Bridge-Token": config.bridgeToken,
        "X-Dice-Bridge-Channels": "1",
        ...(config.mode === "onebot" ? {} : { "X-Dice-Bridge-Sheets": "1" }),
        "Content-Type": "application/json",
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!response.ok) {
      const detail = await response.json().catch(() => null);
      if (
        path === "result" &&
        response.status === 409 &&
        detail?.error?.code === "DICE_BRIDGE_STALE"
      ) {
        console.warn("Discarding one expired table reply. Other tables remain connected.");
        return;
      }
      // Older servers did not distinguish stale requests from revoked bridges.
      // Keep the journal if the probe fails, or the same request is still live.
      if (path === "result" && [403, 404].includes(response.status)) {
        const inbox = await platform("inbox");
        if (inbox.message?.requestId !== body.requestId) {
          console.warn(
            "Discarding expired reply after confirming this connector is still authorized.",
          );
          return;
        }
        throw new Error("Pending reply has not yet been accepted");
      }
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
  const onebot = config.mode === "onebot" ? await startOneBot(config.onebot, signal) : null;
  if (onebot) console.log(`OneBot v11 listening on ws://127.0.0.1:${onebot.port}/`);
  try {
    console.log("Dice! connector running");
    while (!signal.aborted) {
      try {
        if (pending?.outputs) {
          await platform("result", pending);
          pending = null;
          await saveJson(statePath, null);
        }
        if (onebot && !onebot.ready()) {
          await sleep(500, undefined, { signal });
          continue;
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
        const requestId = message.requestId;
        let outputs;
        let sheetOk;
        if (onebot) {
          outputs = await onebot.execute(message, async () => {
            // Reserve an empty result before delivery. On an interrupted dispatch,
            // settle this exact request first, even when another table is busier.
            const reservation = { requestId, outputs: [] };
            await saveJson(statePath, reservation);
            pending = reservation;
          });
        } else {
          ({ outputs, sheetOk } = await executeStandalone(message, execute));
        }
        pending = { requestId, outputs, ...(sheetOk === undefined ? {} : { sheetOk }) };
        await saveJson(statePath, pending);
      } catch (error) {
        if (signal.aborted) break;
        if (error.fatal) throw error;
        console.error("Request failed. Retrying the same request in 3 seconds.");
        await sleep(3000, undefined, { signal }).catch(() => {});
      }
    }
  } finally {
    onebot?.close();
  }
}
async function main() {
  if (["init", "init-onebot"].includes(process.argv[2])) {
    const { connection, config } = await createConnection(
      process.argv[3] ?? "http://127.0.0.1:3001",
      process.argv[4],
      process.argv[2] === "init-onebot" ? "onebot" : "standalone",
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
      config.mode === "onebot"
        ? "Import connection.json into AgencyOS. Connect your OneBot client to the local endpoint in connector-config.json."
        : "Import connection.json into AgencyOS. Configure the local Dice! endpoint in connector-config.json.",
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
