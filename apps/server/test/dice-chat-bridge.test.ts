import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  createConnection,
  executeStandalone,
  numericId,
  translateMessage,
  validateOutputs,
  parseDigestChallenge,
  digestAuthorization,
  runConnector,
  startOneBot,
} from "../../../examples/modules/dice-chat/dice-bridge-connector.mjs";
import { createServer } from "node:http";
import { once } from "node:events";
import WebSocket from "ws";
import { mkdtemp, writeFile, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { io, type Socket } from "socket.io-client";
import { buildApp } from "../src/app.js";
import { hashPassword } from "../src/platform/accounts.js";
import diceChat from "../../../examples/modules/dice-chat/index.js";

const mongoUri = process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017";
const password = "troupe-test-password";

type Account = { token: string; user: { id: string; displayName: string } };

async function serve(t: test.TestContext) {
  const dbName = "triangle_troupe_" + randomUUID().replaceAll("-", "");
  const {
    app,
    db,
    io: realtime,
  } = await buildApp({
    mongoUri,
    dbName,
    logger: false,
    installed: [diceChat],
  });
  const sockets: Socket[] = [];
  let closed = false;
  t.after(async () => {
    if (closed) return;
    closed = true;
    for (const s of sockets) {
      s.removeAllListeners();
      s.disconnect();
    }
    try {
      assert.match(db.databaseName, /^triangle_troupe_[a-f0-9]{32}$/);
      await db.dropDatabase();
    } finally {
      await app.close();
    }
  });

  const req = (method: string, path: string, token?: string, payload?: unknown) =>
    app.inject({
      method: method as "GET",
      url: "/api/v1" + path,
      headers: token ? { authorization: "Bearer " + token } : {},
      ...(payload === undefined ? {} : { payload: payload as object }),
    });

  const data = (r: Awaited<ReturnType<typeof req>>, status = 200) => {
    assert.equal(r.statusCode, status, r.body);
    return r.json().data;
  };

  const account = async (name: string, role: "gm" | "player" = "player"): Promise<Account> => {
    const email = randomUUID().slice(0, 8) + "@troupe.test";
    if (role === "gm") {
      await db.collection("users").insertOne({
        _id: randomUUID() as any,
        email,
        displayName: name,
        role,
        passwordHash: await hashPassword(password),
        createdAt: new Date(),
      });
    } else {
      data(
        await req("POST", "/auth/register", undefined, { email, displayName: name, password }),
        201,
      );
    }
    return data(await req("POST", "/auth/login", undefined, { email, password }));
  };

  let address: string | undefined;
  const connect = async (who: Account) => {
    address ??= await app.listen({ host: "127.0.0.1", port: 0 });
    const socket = io(address, {
      auth: { token: who.token },
      autoConnect: false,
      reconnection: false,
      transports: ["websocket"],
    });
    sockets.push(socket);
    const messages: any[] = [];
    socket.on("table:message", (m: any) => messages.push(m));
    await new Promise<void>((resolve, reject) => {
      socket.once("connect", () => resolve());
      socket.once("connect_error", reject);
      socket.connect();
    });
    const join = (tableId: string) =>
      new Promise<{ ok: boolean; error?: string }>((resolve, reject) =>
        socket
          .timeout(5000)
          .emit("table:join", { tableId }, (e: Error | null, ack: any) =>
            e ? reject(e) : resolve(ack),
          ),
      );
    return { socket, messages, join };
  };

  return { app, db, realtime, req, data, account, connect };
}

test("Dice! connection packages enforce owner tables and GM global publication", async (t) => {
  const { app, req, data, account } = await serve(t);
  const gm = await account("GM", "gm");
  const owner = await account("Owner");
  const other = await account("Other");
  const makeTable = async (who: Account) =>
    data(
      await req("POST", "/tables", who.token, {
        module: "dice-chat",
        title: "Bridge synthetic table",
      }),
      201,
    );
  const ownTable = await makeTable(owner);
  const otherTable = await makeTable(other);
  const { connection } = await createConnection("http://127.0.0.1:3001", "Owner Dice!");
  assert.equal(
    (await req("POST", "/dice-bridge/bots", owner.token, { package: connection, scope: "global" }))
      .statusCode,
    403,
  );
  const bot = data(
    await req("POST", "/dice-bridge/bots", owner.token, { package: connection, scope: "personal" }),
    201,
  );
  assert.equal(JSON.stringify(bot).includes(connection.bridgeToken), false);
  assert.equal(
    (
      await req("POST", "/dice-bridge/bots", other.token, {
        package: connection,
        scope: "personal",
      })
    ).statusCode,
    409,
  );
  assert.deepEqual(data(await req("GET", "/dice-bridge/bots", other.token)), []);
  assert.equal(
    (await req("PUT", `/dice-bridge/tables/${otherTable.id}/bot`, other.token, { botId: bot.id }))
      .statusCode,
    403,
  );
  data(await req("PUT", `/dice-bridge/tables/${ownTable.id}/bot`, owner.token, { botId: bot.id }));
  const headers = { "x-dice-bridge-token": connection.bridgeToken };
  const inbox = `/api/v1/dice-bridge/bridges/${bot.id}/inbox`;
  assert.equal((await app.inject({ url: inbox })).statusCode, 403);
  assert.equal(
    (await app.inject({ url: inbox, headers: { "x-dice-bridge-token": "x".repeat(43) } }))
      .statusCode,
    403,
  );
  assert.equal((await app.inject({ url: inbox, headers })).json().data.message, null);
  data(
    await req("POST", `/tables/${otherTable.id}/messages`, other.token, {
      text: "other table secret canary",
    }),
    201,
  );
  assert.equal((await app.inject({ url: inbox, headers })).json().data.message, null);
  const { connection: global } = await createConnection("http://127.0.0.1:3001", "Global Dice!");
  const globalBot = data(
    await req("POST", "/dice-bridge/bots", gm.token, { package: global, scope: "global" }),
    201,
  );
  assert.ok(
    data(await req("GET", "/dice-bridge/bots", other.token)).some(
      (b: any) => b.id === globalBot.id,
    ),
  );
  data(
    await req("PUT", `/dice-bridge/tables/${ownTable.id}/bot`, owner.token, {
      botId: globalBot.id,
    }),
  );
  data(
    await req("PUT", `/dice-bridge/tables/${otherTable.id}/bot`, other.token, {
      botId: globalBot.id,
    }),
  );
  assert.equal(
    (await req("DELETE", `/dice-bridge/bots/${globalBot.id}`, other.token)).statusCode,
    403,
  );
  assert.equal(
    (
      await req("POST", `/dice-chat/tables/${ownTable.id}/command`, owner.token, {
        command: "/st 力量90",
      })
    ).statusCode,
    409,
  );
  data(await req("DELETE", `/dice-bridge/bots/${globalBot.id}`, gm.token));
  assert.equal(
    data(await req("GET", `/dice-bridge/tables/${ownTable.id}/bot`, owner.token)).bot,
    null,
  );
  assert.equal(
    (
      await app.inject({
        url: `/api/v1/dice-bridge/bridges/${globalBot.id}/inbox`,
        headers: { "x-dice-bridge-token": global.bridgeToken },
      })
    ).statusCode,
    403,
  );
});

test("Dice! setup: authorize edits and bind once during table creation", async (t) => {
  const { req, data, account, db } = await serve(t);
  const host = await account("Host");
  const other = await account("Other");
  const gm = await account("GM", "gm");
  const bots = "/dice-bridge/bots";
  const add = async (who: Account, scope: "personal" | "global") => {
    const { connection } = await createConnection("http://127.0.0.1:3001", scope);
    return data(await req("POST", bots, who.token, { scope, package: connection }), 201);
  };
  const own = await add(host, "personal");
  const global = await add(gm, "global");
  const changes = { name: "新名字", description: "测试用骰娘" };
  for (const [user, bot] of [
    [other, own],
    [other, global],
    [gm, own],
  ] as const) {
    assert.equal((await req("PATCH", bots + "/" + bot.id, user.token, changes)).statusCode, 403);
    assert.equal((await req("DELETE", bots + "/" + bot.id, user.token)).statusCode, 403);
  }
  const edited = data(await req("PATCH", bots + "/" + own.id, host.token, changes));
  assert.equal(edited.name, changes.name);
  assert.equal(edited.description, changes.description);
  assert.ok(!("tokenHash" in edited));
  assert.equal(
    (await req("PATCH", bots + "/" + own.id, host.token, { ...changes, scope: "global" }))
      .statusCode,
    400,
  );
  data(await req("PATCH", bots + "/" + global.id, gm.token, changes));
  const input = {
    module: "dice-chat",
    title: "绑定测试",
    diceBotId: own.id,
    operationId: randomUUID(),
  };
  assert.equal((await req("POST", "/tables", other.token, input)).statusCode, 403);
  assert.equal(
    await db.collection("genericTables").countDocuments({ createdBy: other.user.id }),
    0,
  );
  const table = data(await req("POST", "/tables", host.token, input), 201);
  const route = `/dice-bridge/tables/${table.id}/bot`;
  assert.equal(data(await req("GET", route, host.token)).bot.id, own.id);
  assert.equal(data(await req("POST", "/tables", host.token, input)).id, table.id);
  assert.equal(
    (await req("POST", "/tables", host.token, { ...input, diceBotId: global.id })).statusCode,
    409,
  );
  data(await req("PUT", route, host.token, { botId: null }));
  data(await req("POST", "/tables", host.token, input));
  assert.equal(data(await req("GET", route, host.token)).bot, null);
  const shared = data(
    await req("POST", "/tables", other.token, { ...input, diceBotId: global.id }),
    201,
  );
  const path = `/dice-bridge/tables/${shared.id}/bot`;
  assert.equal(data(await req("GET", path, other.token)).bot.id, global.id);
  data(await req("DELETE", bots + "/" + global.id, gm.token));
  assert.equal(data(await req("GET", path, other.token)).bot, null);
  assert.equal(
    (
      await req("POST", "/tables", other.token, {
        ...input,
        operationId: randomUUID(),
        diceBotId: global.id,
      })
    ).statusCode,
    403,
  );
});

test("Dice! private replies stay with the triggering player and result replays are immutable", async (t) => {
  const { app, db, req, data, account, connect } = await serve(t);
  const host = await account("Host");
  const alice = await account("Alice");
  const bob = await account("Bob");
  const table = data(
    await req("POST", "/tables", host.token, { module: "dice-chat", title: "Private reply" }),
    201,
  );
  for (const person of [alice, bob])
    data(await req("POST", `/tables/${table.id}/join`, person.token, {}));
  data(
    await req("POST", `/tables/${table.id}/messages`, alice.token, { text: "old history" }),
    201,
  );
  const { connection } = await createConnection("http://127.0.0.1:3001", "Synthetic Dice!");
  const bot = data(
    await req("POST", "/dice-bridge/bots", host.token, { package: connection, scope: "personal" }),
    201,
  );
  const root = `/api/v1/dice-bridge/bridges/${bot.id}`;
  const headers = { "x-dice-bridge-token": connection.bridgeToken };
  const poll = () => app.inject({ url: `${root}/inbox`, headers });
  const result = (payload: unknown) =>
    app.inject({ method: "POST", url: `${root}/result`, headers, payload: payload as object });
  data(await req("PUT", `/dice-bridge/tables/${table.id}/bot`, host.token, { botId: bot.id }));
  assert.equal((await poll()).json().data.message, null);
  const aSocket = await connect(alice);
  const hSocket = await connect(host);
  const bSocket = await connect(bob);
  for (const socket of [aSocket, hSocket, bSocket])
    assert.equal((await socket.join(table.id)).ok, true);
  const message = data(
    await req("POST", `/tables/${table.id}/messages`, alice.token, { text: "/rh d100" }),
    201,
  );
  const pending = (await poll()).json().data.message;
  assert.equal(pending.id, message.id);
  assert.deepEqual((await poll()).json().data.message, pending);
  assert.deepEqual(Object.keys(pending).sort(), [
    "authorId",
    "authorName",
    "createdAt",
    "direct",
    "id",
    "requestId",
    "tableId",
    "text",
    "virtualGroup",
    "virtualUser",
  ]);
  // Either request can reach the table lock first. Both must exercise private delivery.
  const candidates = ["A", "B"].map((label) => ({
    requestId: pending.requestId,
    outputs: [
      { visibility: "private", text: `private synthetic result ${label}` },
      { visibility: "table", text: `public synthetic receipt ${label}` },
    ],
  }));
  const replies = await Promise.all(candidates.map(result));
  assert.deepEqual(replies.map((r) => r.statusCode).sort(), [200, 409]);
  const winner = replies.findIndex((r) => r.statusCode === 200);
  const loser = 1 - winner;
  const { outputs } = candidates[winner];
  assert.equal(replies[loser].json().error.code, "DICE_BRIDGE_RESULT_CONFLICT");
  assert.equal(data(await result(candidates[winner])).accepted, true);
  const conflict = await result(candidates[loser]);
  assert.equal(conflict.statusCode, 409);
  assert.equal(conflict.json().error.code, "DICE_BRIDGE_RESULT_CONFLICT");
  assert.equal(
    await db.collection("tableMessages").countDocuments({
      tableId: table.id,
      text: { $in: candidates[loser].outputs.map((output) => output.text) },
    }),
    0,
  );
  // Wait for the subsequent public receipt on all three sockets before checking privacy.
  const deadline = Date.now() + 5000;
  const received = (peer: typeof aSocket) => peer.messages.some((m) => m.text === outputs[1].text);
  while (![aSocket, hSocket, bSocket].every(received)) {
    assert.ok(Date.now() < deadline, "all readers should receive the public receipt");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.ok(aSocket.messages.some((m) => m.text === outputs[0].text));
  assert.equal(
    hSocket.messages.some((m) => m.text === outputs[0].text),
    false,
  );
  assert.equal(
    bSocket.messages.some((m) => m.text === outputs[0].text),
    false,
  );
  for (const who of [host, alice, bob]) {
    const history = data(await req("GET", `/tables/${table.id}/messages`, who.token));
    assert.ok(history.items.some((m: any) => m.text === "/rh d100"));
    assert.equal(
      history.items.some((m: any) => m.text === outputs[0].text),
      who === alice,
    );
  }
  assert.equal(
    await db
      .collection("tableMessages")
      .countDocuments({ tableId: table.id, text: outputs[0].text }),
    1,
  );
  assert.equal((await poll()).json().data.message, null);
  const later = data(
    await req("POST", `/tables/${table.id}/messages`, bob.token, {
      text: "/r d6 later public anchor",
    }),
    201,
  );
  const bobPage = data(
    await req("GET", `/tables/${table.id}/messages?before=${later.id}`, bob.token),
  );
  assert.equal(
    bobPage.items.some((m: any) => m.text === outputs[0].text),
    false,
  );
  assert.equal(
    (
      await req(
        "GET",
        `/tables/${table.id}/messages?before=${aSocket.messages.find((m) => m.text === outputs[0].text).id}`,
        bob.token,
      )
    ).statusCode,
    400,
  );
  const queued = (await poll()).json().data.message;
  assert.equal(queued.id, later.id);
  assert.equal((await result({ requestId: queued.requestId, outputs: [] })).statusCode, 200);
  // A publication arriving after a newer message was consumed must still be read.
  const binding = await db.collection("diceBridgeBindings").findOne({ _id: table.id as any });
  const delayedId = randomUUID();
  await db.collection("tableMessages").insertOne({
    _id: delayedId as any,
    tableId: table.id,
    module: "dice-chat",
    kind: "text",
    authorId: alice.user.id,
    text: ".r d6 delayed publication",
    bridgeCommand: true,
    createdAt: binding!.createdAt,
  });
  const delayed = (await poll()).json().data.message;
  assert.equal(delayed.id, delayedId);
  assert.equal((await result({ requestId: delayed.requestId, outputs: [] })).statusCode, 200);
  assert.equal((await result({ requestId: randomUUID(), outputs })).statusCode, 409);
  assert.equal(
    (await result({ requestId: pending.requestId, outputs, tableId: randomUUID() })).statusCode,
    400,
  );
  data(await req("POST", `/tables/${table.id}/end`, host.token, {}));
  assert.equal(
    (await result({ requestId: pending.requestId, outputs })).json().error.code,
    "DICE_BRIDGE_STALE",
  );
  assert.equal((await poll()).json().data.message, null);
});

test("Dice! connector translates native chat, requires explicit visibility and uses hexadecimal Digest counters", () => {
  assert.equal(Number.isSafeInteger(Number(numericId("alice", "test"))), true);
  const msg = { tableId: "table", authorId: "alice", authorName: "Alice", text: "/rh d100" };
  assert.equal(translateMessage(msg).fromMsg, ".rh d100");
  for (const prefix of ["/", ".", "\\"])
    assert.equal(
      translateMessage({ ...msg, text: `${prefix}ra 50 代码不出bug` }).fromMsg,
      ".ra 50 代码不出bug",
    );
  assert.notEqual(translateMessage(msg).uid, translateMessage({ ...msg, tableId: "other" }).uid);
  assert.throws(() => validateOutputs({ code: 0, msg: "unclassified private canary" }));
  const split = validateOutputs({
    protocol: "agencyos.dice/v1",
    code: 0,
    outputs: [{ visibility: "private", text: "a".repeat(1999) + "🎲" + "b".repeat(2000) }],
  });
  assert.equal(split.map((o) => o.text).join(""), "a".repeat(1999) + "🎲" + "b".repeat(2000));
  assert.ok(split.every((o) => o.visibility === "private" && o.text.length <= 2000));
  const challenge = parseDigestChallenge('Digest realm="DiceWebUI",nonce="abc",qop="auth"');
  assert.match(
    digestAuthorization(
      challenge,
      new URL("http://127.0.0.1:3210/api/commander"),
      "admin",
      "synthetic",
      10,
    ),
    /nc=0000000a/,
  );
});

test("Dice! connector syncs ordered batches with stable IDs and never publishes internal replies", async () => {
  const sheetCommands = [".st 侦查48 力量60", ".st SAN40"];
  const message = { requestId: randomUUID(), text: ".ra 侦查", sheetCommands };
  const calls: { text: string; requestId: string }[] = [];
  const outputs = [{ visibility: "table", text: "检定结果" }];
  const execute = async (job: typeof message) => {
    calls.push(job);
    if (job.text === message.text) return outputs;
    return [{ visibility: "table", text: `已为玩家录入${job.text.split(" ").length - 1}条属性√` }];
  };
  for (let i = 0; i < 2; i++)
    assert.deepEqual(await executeStandalone(message, execute), { outputs, sheetOk: true });
  assert.deepEqual(
    calls.slice(0, 3).map((job) => job.text),
    [...sheetCommands, message.text],
  );
  assert.equal(new Set(calls.map((job) => job.requestId)).size, 3);
  assert.deepEqual(calls.slice(0, 3), calls.slice(3));
  calls.length = 0;
  const failed = { outputs: [], sheetOk: false };
  for (const bad of [".st clear1", ".st 力量+3", ".st 侦查55\n.r d6", ".st HP1000000000"]) {
    assert.deepEqual(
      await executeStandalone({ ...message, sheetCommands: [sheetCommands[0], bad] }, execute),
      failed,
    );
  }
  assert.equal(calls.length, 0);
  assert.deepEqual(
    await executeStandalone(message, async (job: typeof message) => {
      calls.push(job);
      return [{ visibility: "private", text: "已为玩家录入1条属性√" }];
    }),
    failed,
  );
  assert.deepEqual(
    calls.map((job) => job.text),
    [sheetCommands[0]],
  );
});

test("Dice! connector retries a stored response without executing the command twice", async (t) => {
  const { app, db, req, data, account } = await serve(t);
  const host = await account("Host");
  const table = data(
    await req("POST", "/tables", host.token, { module: "dice-chat", title: "Connector boundary" }),
    201,
  );
  const platformAddress = await app.listen({ host: "127.0.0.1", port: 0 });
  let submissions = 0;
  const submittedBodies: string[] = [];
  const proxy = createServer(async (request, response) => {
    let raw = "";
    for await (const chunk of request) raw += chunk;
    if (request.url?.endsWith("/result")) {
      submissions++;
      submittedBodies.push(raw);
      if (submissions === 1) {
        response.writeHead(503).end();
        return;
      }
    }
    const forwarded = await fetch(`${platformAddress}${request.url}`, {
      method: request.method,
      headers: {
        "X-Dice-Bridge-Token": String(request.headers["x-dice-bridge-token"] ?? ""),
        "Content-Type": "application/json",
      },
      ...(raw ? { body: raw } : {}),
    });
    response.writeHead(forwarded.status, { "Content-Type": "application/json" });
    response.end(await forwarded.text());
  });
  await new Promise<void>((resolve) => proxy.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>((resolve) => proxy.close(() => resolve())));
  const proxyAddress = proxy.address() as { port: number };
  const { connection, config } = await createConnection(
    `http://127.0.0.1:${proxyAddress.port}`,
    "Retry Dice!",
  );
  const bot = data(
    await req("POST", "/dice-bridge/bots", host.token, { package: connection, scope: "personal" }),
    201,
  );
  data(await req("PUT", `/dice-bridge/tables/${table.id}/bot`, host.token, { botId: bot.id }));
  const directory = await mkdtemp(join(tmpdir(), "agencyos-dice-test-"));
  let executions = 0;
  const dice = createServer(async (request, response) => {
    let raw = "";
    for await (const chunk of request) raw += chunk;
    const command = JSON.parse(raw);
    assert.equal(command.mode, "agencyos");
    assert.equal(command.message.fromMsg, ".r d6");
    executions++;
    response.setHeader("Content-Type", "application/json");
    response.end(
      JSON.stringify({
        code: 0,
        protocol: "agencyos.dice/v1",
        outputs: [{ visibility: "table", text: "synthetic connector result" }],
      }),
    );
  });
  await new Promise<void>((resolve) => dice.listen(0, "127.0.0.1", resolve));
  const controller = new AbortController();
  t.after(async () => {
    controller.abort();
    await new Promise<void>((resolve) => dice.close(() => resolve()));
    await rm(directory, { recursive: true, force: true });
  });
  const address = dice.address() as { port: number };
  const configPath = join(directory, "config.json");
  await writeFile(
    configPath,
    JSON.stringify({
      ...config,
      diceCommanderUrl: `http://127.0.0.1:${address.port}/api/commander`,
      pollIntervalMs: 500,
    }),
  );
  data(await req("POST", `/tables/${table.id}/messages`, host.token, { text: "/r d6" }), 201);
  const running = runConnector(configPath, controller.signal);
  try {
    const deadline = Date.now() + 10000;
    // A persisted chat record can precede the HTTP acknowledgement. Wait for the
    // connector's atomic journal clear before simulating an orderly shutdown.
    while (
      submissions < 2 ||
      JSON.parse(await readFile(`${configPath}.state.json`, "utf8")) !== null
    ) {
      assert.ok(Date.now() < deadline, "connector should deliver a reply");
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  } finally {
    controller.abort();
    await running;
  }
  assert.equal(executions, 1);
  assert.equal(submissions, 2);
  assert.equal(submittedBodies[0], submittedBodies[1]);
  assert.equal(
    await db.collection("tableMessages").countDocuments({
      tableId: table.id,
      text: "synthetic connector result",
    }),
    1,
  );
  assert.equal(JSON.parse(await readFile(`${configPath}.state.json`, "utf8")), null);
});

test(
  "real standalone Dice! executes through native platform chat without changing platform character cards",
  {
    skip: !process.env.DICE_RUNTIME_CONFIG,
  },
  async (t) => {
    const runtime = JSON.parse(await readFile(process.env.DICE_RUNTIME_CONFIG!, "utf8"));
    const { app, db, req, data, account } = await serve(t);
    const host = await account("Host");
    const alice = await account("Alice");
    const bob = await account("Bob");
    const table = data(
      await req("POST", "/tables", host.token, { module: "dice-chat", title: "Real Dice!" }),
      201,
    );
    for (const person of [alice, bob])
      data(await req("POST", `/tables/${table.id}/join`, person.token, {}));
    const base = await app.listen({ host: "127.0.0.1", port: 0 });
    const { connection, config } = await createConnection(base, "Official Dice! 2.6.5");
    const bot = data(
      await req("POST", "/dice-bridge/bots", host.token, {
        package: connection,
        scope: "personal",
      }),
      201,
    );
    data(await req("PUT", `/dice-bridge/tables/${table.id}/bot`, host.token, { botId: bot.id }));
    const before = await db
      .collection("dice-chatCustomSheets")
      .find({ tableId: table.id })
      .toArray();
    const directory = await mkdtemp(join(tmpdir(), "agencyos-real-dice-"));
    const path = join(directory, "config.json");
    await writeFile(
      path,
      JSON.stringify({
        ...config,
        diceWebUiPassword: runtime.password,
        pollIntervalMs: 500,
        diceCommanderUrl: `http://127.0.0.1:${runtime.port ?? 3210}/api/commander`,
      }),
    );
    const controller = new AbortController();
    let connectorError: unknown;
    const running = runConnector(path, controller.signal).catch((error) => {
      connectorError = error;
    });
    try {
      for (const text of [
        "/r d6",
        "/st 力量80",
        "/ra 力量",
        "/rh d100",
        ".ra 50 代码不出bug",
        ".r d8",
      ]) {
        data(
          await req("POST", `/tables/${table.id}/messages`, alice.token, {
            text,
            ...(text === ".r d8" ? { botPrivate: true } : {}),
          }),
          201,
        );
        const deadline = Date.now() + 30000;
        let complete = false;
        while (!complete) {
          if (connectorError) throw connectorError;
          const job = await db
            .collection("diceBridgeJobs")
            .findOne({ tableId: table.id, "message.text": text, completed: true });
          complete = !!job;
          assert.ok(Date.now() < deadline, `real Dice! should process ${text}`);
          if (!complete) await new Promise((resolve) => setTimeout(resolve, 50));
        }
      }
      const aliceHistory = data(
        await req("GET", `/tables/${table.id}/messages`, alice.token),
      ).items;
      assert.ok(aliceHistory.some((m: any) => /D6=/.test(m.text)));
      assert.ok(
        aliceHistory.some((m: any) => m.botPrivate && m.kind === "system" && /D8=/.test(m.text)),
      );
      assert.ok(aliceHistory.some((m: any) => /力量.*80/.test(m.text)));
      const privateMessage = await db
        .collection("tableMessages")
        .findOne({ tableId: table.id, privateTo: alice.user.id });
      assert.ok(privateMessage);
      for (const viewer of [host, bob]) {
        const history = data(await req("GET", `/tables/${table.id}/messages`, viewer.token)).items;
        assert.equal(
          history.some((m: any) => m.id === privateMessage._id),
          false,
        );
      }
      assert.deepEqual(
        await db.collection("dice-chatCustomSheets").find({ tableId: table.id }).toArray(),
        before,
      );
    } finally {
      controller.abort();
      await running;
      await rm(directory, { recursive: true, force: true });
    }
  },
);

test(
  "OneBot forward WS delivers public commands and routes text replies only to the current group and author",
  { timeout: 10000 },
  async (t) => {
    const { connection, config } = await createConnection(
      "http://127.0.0.1:3001",
      "Test",
      "onebot",
    );
    assert.equal(connection.mode, "onebot");
    assert.equal("onebot" in connection, false);
    const controller = new AbortController();
    const ws = await startOneBot(
      { ...config.onebot, port: 0, replyWindowMs: 800 },
      controller.signal,
    );
    t.after(() => {
      controller.abort();
      ws.close();
    });
    const client = new WebSocket(`ws://127.0.0.1:${ws.port}/`, {
      headers: { Authorization: `Bearer ${config.onebot.accessToken}` },
    });
    const next = async () => JSON.parse((await once(client, "message"))[0].toString());
    assert.equal((await next()).sub_type, "connect");
    assert.ok(ws.ready());
    let sent = false;
    const input = { tableId: "a", authorId: "player", authorName: "Alice", text: "/rh d100" };
    const reply = ws.execute(input, async () => {
      sent = true;
    });
    const event = await next();
    assert.ok(sent);
    assert.equal(event.raw_message, ".rh d100");
    assert.equal(event.message_type, "group");
    assert.equal(event.sender.nickname, "Alice");
    assert.notEqual(String(event.user_id), translateMessage({ ...input, tableId: "b" }).uid);
    async function call(action: string, params: object) {
      const echo = { id: randomUUID() };
      client.send(JSON.stringify({ action, params, echo }));
      const ack = await next();
      assert.deepEqual(ack.echo, echo);
      return ack.status;
    }
    assert.equal(await call("send_private_msg", { user_id: 42, message: "not my roll" }), "failed");
    assert.equal(await call("send_group_msg", { group_id: 42, message: "wrong group" }), "failed");
    assert.equal(
      await call("send_group_msg", { group_id: event.group_id, message: "hidden roll" }),
      "ok",
    );
    assert.equal(
      await call("send_msg", {
        message_type: "private",
        user_id: event.user_id,
        message: [{ type: "text", data: { text: "37" } }],
      }),
      "ok",
    );
    assert.deepEqual(await reply, [
      { visibility: "table", text: "hidden roll" },
      { visibility: "private", text: "37" },
    ]);
    assert.equal(
      await call("send_private_msg", { user_id: event.user_id, message: "late" }),
      "failed",
    );
    const dm = ws.execute(
      { ...input, direct: true, virtualGroup: null, virtualUser: "0123456789012345" },
      async () => {},
    );
    const privateEvent = await next();
    assert.equal(privateEvent.message_type, "private");
    assert.equal(privateEvent.group_id, undefined);
    assert.equal(privateEvent.user_id, 123456789012345);
    assert.equal(
      await call("send_group_msg", { group_id: event.group_id, message: "wrong destination" }),
      "failed",
    );
    assert.equal(
      await call("send_private_msg", { user_id: privateEvent.user_id, message: "private reply" }),
      "ok",
    );
    assert.deepEqual(await dm, [{ visibility: "private", text: "private reply" }]);
  },
);

test(
  "a stale result is discarded on restart and a global connector keeps serving other tables",
  { timeout: 20000 },
  async (t) => {
    const { app, req, data, account } = await serve(t);
    const gm = await account("GM", "gm");
    const address = await app.listen({ host: "127.0.0.1", port: 0 });
    const { connection, config } = await createConnection(address, "Global");
    const bot = data(
      await req("POST", "/dice-bridge/bots", gm.token, { scope: "global", package: connection }),
      201,
    );
    const make = async (title: string) => {
      const table = data(
        await req("POST", "/tables", gm.token, { module: "dice-chat", title }),
        201,
      );
      data(await req("PUT", `/dice-bridge/tables/${table.id}/bot`, gm.token, { botId: bot.id }));
      data(
        await req("POST", `/tables/${table.id}/messages`, gm.token, { text: "/r d6 " + title }),
        201,
      );
      return table.id;
    };
    const first = await make("table one");
    const headers = { "x-dice-bridge-token": connection.bridgeToken };
    const old = data(
      await app.inject({ url: `/api/v1/dice-bridge/bridges/${bot.id}/inbox`, headers }),
    ).message;
    data(await req("PUT", `/dice-bridge/tables/${first}/bot`, gm.token, { botId: null }));
    const second = await make("table two");
    const directory = await mkdtemp(join(tmpdir(), "agencyos-stale-"));
    const path = join(directory, "config.json");
    const dice = createServer((request, response) => {
      request.resume();
      response.end(
        JSON.stringify({
          code: 0,
          protocol: "agencyos.dice/v1",
          outputs: [{ visibility: "table", text: "received by second" }],
        }),
      );
    });
    dice.listen(0, "127.0.0.1");
    await once(dice, "listening");
    const control = new AbortController();
    t.after(async () => {
      control.abort();
      dice.close();
      await rm(directory, { recursive: true, force: true });
    });
    const port = (dice.address() as { port: number }).port;
    await writeFile(
      path,
      JSON.stringify({ ...config, diceCommanderUrl: `http://127.0.0.1:${port}/api/commander` }),
    );
    await writeFile(
      path + ".state.json",
      JSON.stringify({
        requestId: old.requestId,
        outputs: [{ visibility: "table", text: "stale" }],
      }),
    );
    const running = runConnector(path, control.signal);
    try {
      const deadline = Date.now() + 8000;
      while (true) {
        const messages = data(await req("GET", `/tables/${second}/messages`, gm.token)).items;
        if (messages.some((m: any) => m.text === "received by second")) break;
        assert.ok(Date.now() < deadline, "Should continue polling");
        await Promise.race([new Promise((resolve) => setTimeout(resolve, 100)), running]);
      }
      assert.equal(
        data(await req("GET", `/tables/${first}/messages`, gm.token)).items.some(
          (m: any) => m.text === "stale",
        ),
        false,
      );
    } finally {
      control.abort();
      await running;
    }
  },
);

test("departed player, orphaned job and regular RP never block later dice commands", async (t) => {
  const { app, db, req, data, account } = await serve(t);
  const owner = await account("host"),
    user = await account("player"),
    viewer = await account("observer", "gm");
  const table = data(
    await req("POST", "/tables", owner.token, { module: "dice-chat", title: "Recovery" }),
    201,
  );
  const path = `/dice-bridge/tables/${table.id}/bot`;
  const { connection } = await createConnection("http://127.0.0.1:3001", "test");
  const bot = data(
    await req("POST", "/dice-bridge/bots", owner.token, { scope: "personal", package: connection }),
    201,
  );
  data(await req("PUT", path, owner.token, { botId: bot.id }));
  assert.equal(data(await req("GET", path, viewer.token)).bot.id, bot.id);
  assert.equal((await req("PUT", path, viewer.token, { botId: null })).statusCode, 403);
  assert.equal((await req("GET", "/dice-bridge/tables/invalid/bot", owner.token)).statusCode, 404);
  const url = `/api/v1/dice-bridge/bridges/${bot.id}`;
  const headers = { "x-dice-bridge-token": connection.bridgeToken };
  const poll = async () => data(await app.inject({ url: url + "/inbox", headers })).message;
  const result = async (requestId: string, outputs: object[]) =>
    app.inject({ method: "POST", url: url + "/result", headers, payload: { requestId, outputs } });
  const msg = async (token: string, text: string) =>
    data(await req("POST", `/tables/${table.id}/messages`, token, { text }), 201);
  data(await req("POST", `/tables/${table.id}/join`, user.token, {}));
  await msg(owner.token, "ordinary RP");
  assert.equal(await poll(), null);
  const lastSeen = async () =>
    (await db.collection("diceBridgeBots").findOne({ _id: bot.id }))!.lastSeenAt;
  const seen = await lastSeen();
  await msg(user.token, "/rh d100");
  const first = await poll();
  assert.deepEqual(await lastSeen(), seen);
  data(await req("POST", `/tables/${table.id}/leave`, user.token, {}));
  data(
    await result(first.requestId, [
      { visibility: "private", text: "unreachable private" },
      { visibility: "table", text: "receipt" },
    ]),
  );
  assert.equal(
    await db
      .collection("tableMessages")
      .countDocuments({ tableId: table.id, text: "unreachable private" }),
    0,
  );
  assert.equal(
    await db.collection("tableMessages").countDocuments({ tableId: table.id, text: "receipt" }),
    1,
  );
  await msg(owner.token, ".r d6");
  const missing = await poll();
  await db.collection("diceBridgeJobs").deleteOne({ _id: missing.requestId });
  assert.equal((await result(missing.requestId, [])).json().error.code, "DICE_BRIDGE_STALE");
  const last = await msg(owner.token, "\\r d8");
  const next = await poll();
  assert.equal(next.id, last.id);
  data(await result(next.requestId, []));
  assert.equal(await poll(), null);
});

test("personal bot quota is atomic and revocation frees a slot", async (t) => {
  const { req, account } = await serve(t);
  const player = await account("quota");
  const add = async () =>
    req("POST", "/dice-bridge/bots", player.token, {
      scope: "personal",
      package: (await createConnection("http://127.0.0.1:3001")).connection,
    });
  const attempts = await Promise.all(Array.from({ length: 6 }, add));
  const ok = attempts.filter((r) => r.statusCode === 201);
  assert.equal(ok.length, 5);
  assert.equal(attempts.find((r) => r.statusCode === 409)?.json().error.code, "DICE_BRIDGE_LIMIT");
  assert.equal(
    (await req("DELETE", `/dice-bridge/bots/${ok[0].json().data.id}`, player.token)).statusCode,
    200,
  );
  assert.equal((await add()).statusCode, 201);
});

test(
  "connector confirms legacy stale replies against inbox and preserves pending data on revocation",
  { timeout: 12000 },
  async (t) => {
    const directory = await mkdtemp(join(tmpdir(), "agencyos-legacy-"));
    const path = join(directory, "config.json");
    const state = path + ".state.json";
    const pending = {
      requestId: randomUUID(),
      outputs: [{ visibility: "private", text: "pending" }],
    };
    let revoked = false,
      status = 403;
    const api = createServer((request, response) => {
      request.resume();
      response.setHeader("Content-Type", "application/json");
      if (request.url?.endsWith("/result")) response.writeHead(status).end("{}");
      else if (revoked) response.writeHead(403).end("{}");
      else response.end(JSON.stringify({ data: { message: null } }));
    });
    api.listen(0, "127.0.0.1");
    await once(api, "listening");
    t.after(async () => {
      api.close();
      await rm(directory, { recursive: true, force: true });
    });
    const address = api.address() as { port: number };
    const { config } = await createConnection(`http://127.0.0.1:${address.port}`);
    await writeFile(path, JSON.stringify(config));
    for (status of [403, 404]) {
      await writeFile(state, JSON.stringify(pending));
      const abort = new AbortController();
      const running = runConnector(path, abort.signal);
      try {
        const deadline = Date.now() + 2500;
        while (JSON.parse(await readFile(state, "utf8")) !== null) {
          assert.ok(Date.now() < deadline);
          await Promise.race([running, new Promise((r) => setTimeout(r, 30))]);
        }
      } finally {
        abort.abort();
        await running;
      }
    }
    revoked = true;
    await writeFile(state, JSON.stringify(pending));
    await assert.rejects(runConnector(path, new AbortController().signal), /Platform HTTP 403/);
    assert.deepEqual(JSON.parse(await readFile(state, "utf8")), pending);
  },
);
