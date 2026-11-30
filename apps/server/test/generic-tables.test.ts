import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { io, type Socket } from "socket.io-client";
import { buildApp, type AppOptions } from "../src/app.js";
import { hashPassword } from "../src/platform/accounts.js";
import { coc7Module } from "../src/coc7/module.js";
import {
  ApiError,
  defineModule,
  sdkVersion,
  type AnyModule,
  type GenericTable as GenericTableView,
  type ModuleChat,
  type ModuleContext,
} from "../src/sdk/index.js";
import diceChat, { createDiceChatModule } from "../../../examples/modules/dice-chat/index.js";

// The platform's generic table layer: GET /modules (modules running, failed and refused), the
// generic table flow a module opts into (create, password, join, leave, start, end, host grants,
// open hosting), the table chat and the per-table roll log, and who reads which roll in the
// chat, the log, GET /dice/rolls/{id} and on the table channel.
const mongoUri = process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017";
const password = "generic-tables-password";

type Account = { token: string; user: { id: string; displayName: string } };

async function serve(t: test.TestContext, options: AppOptions) {
  const dbName = "triangle_generic_" + randomUUID().replaceAll("-", "");
  const built = await buildApp({ mongoUri, dbName, logger: false, ...options });
  const { app, db } = built;
  const sockets: Socket[] = [];
  t.after(async () => {
    for (const s of sockets) {
      s.removeAllListeners();
      s.disconnect();
    }
    try {
      assert.match(db.databaseName, /^triangle_generic_[a-f0-9]{32}$/);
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
  const fails = (r: Awaited<ReturnType<typeof req>>, status: number, code: string) => {
    assert.equal(r.statusCode, status, r.body);
    assert.equal(r.json().error.code, code, r.body);
  };
  const account = async (name: string, role: "gm" | "player" = "player"): Promise<Account> => {
    const email = name + "@generic.test";
    if (role === "gm")
      await db.collection("users").insertOne({
        _id: randomUUID() as any,
        email,
        displayName: name,
        role,
        passwordHash: await hashPassword(password),
        createdAt: new Date(),
      });
    else
      data(
        await req("POST", "/auth/register", undefined, { email, displayName: name, password }),
        201,
      );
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
    const messages: any[] = [],
      changed: any[] = [];
    socket.on("table:message", (m: any) => messages.push(m));
    socket.on("tables:changed", (n: any) => changed.push(n));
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
    return { socket, messages, changed, join };
  };
  return { ...built, req, data, fails, account, connect };
}

const waitUntil = async (ok: () => boolean, what: string) => {
  const until = Date.now() + 5000;
  while (!ok()) {
    if (Date.now() > until) throw new Error("timed out waiting for " + what);
    await new Promise((r) => setTimeout(r, 20));
  }
};

/** A test-only module; `generic` opts it into the platform's table flow. */
function testModule(id: string, extra: Partial<AnyModule> = {}) {
  return defineModule({
    id,
    name: "测试模块 " + id,
    version: "0.1.0",
    sdk: sdkVersion,
    routePrefixes: ["/" + id],
    capabilities: [],
    tables: { openHosting: false },
    dice: { freeRolls: false },
    async register() {
      return {};
    },
    ...extra,
  });
}

test("GET /modules：运行中、启动失败和被拒绝的模块各附原因", { timeout: 120000 }, async (t) => {
  const failing = testModule("broken-flow", {
    tables: { openHosting: false, generic: {} },
    // A module using the generic flow may not register tables of its own: it fails to start.
    async register(ctx: ModuleContext) {
      ctx.tables.registerModule({
        load: async () => null,
        transferHost: async () => "missing",
      });
      return {};
    },
  });
  const tooNew = { ...testModule("too-new"), sdk: "0.3.0", capabilities: ["too-new"] };
  const { req, data, fails, account } = await serve(t, {
    modules: [coc7Module],
    installed: [
      "./examples/modules/dice-chat/index.ts",
      tooNew,
      "./examples/modules/no-such-module/index.ts",
      failing,
      { ...testModule("dice-chat"), capabilities: [] },
      testModule("borrower", { capabilities: ["dice.v1"] }),
      { id: "shapeless" } as unknown as AnyModule,
      testModule("outside", {
        contract: async () => ({
          routes: [
            { path: "/elsewhere", method: "get", summary: "x", response: { type: "string" } },
          ],
        }),
      }),
      // Values of the wrong type, which a check of the value's text alone would let through.
      testModule("kind-list", {
        tables: { openHosting: false, generic: { kind: ["session"] as unknown as string } },
      }),
      testModule("spectating", { realtime: { spectators: "false" as unknown as boolean } }),
    ],
  });
  fails(await req("GET", "/modules"), 401, "UNAUTHENTICATED");
  const gm = await account("modules-gm", "gm");
  const player = await account("modules-player");
  const list = data(await req("GET", "/modules", player.token));
  assert.equal(list.sdk, sdkVersion);
  const entries = list.modules.map((m: any) => [m.id, m.state, m.reason?.code ?? null]);
  assert.deepEqual(entries, [
    ["coc7", "running", null],
    ["dice-chat", "running", null],
    ["broken-flow", "failed", "MODULE_START_FAILED"],
    ["too-new", "refused", "MODULE_SDK_UNSUPPORTED"],
    [null, "refused", "MODULE_LOAD_FAILED"],
    ["dice-chat", "refused", "MODULE_CONFLICT"],
    ["borrower", "refused", "MODULE_CONFLICT"],
    ["shapeless", "refused", "MODULE_INVALID"],
    ["outside", "refused", "MODULE_INVALID"],
    ["kind-list", "refused", "MODULE_INVALID"],
    ["spectating", "refused", "MODULE_INVALID"],
  ]);
  const [coc7, sample, broken, refusedSdk, unloadable] = list.modules;
  assert.deepEqual(
    { ...sample, capabilities: undefined },
    {
      id: "dice-chat",
      name: "骰子与聊天（示例）",
      version: "0.1.0",
      sdk: "0.2.2",
      bundled: false,
      state: "running",
      reason: null,
      capabilities: undefined,
      tables: {
        generic: true,
        kind: "session",
        chat: true,
        spectators: true,
        openHosting: { supported: true, enabled: false },
      },
      dice: { freeRolls: true },
      offline: false,
      entry: { api: "/dice-chat", web: null },
    },
  );
  assert.deepEqual(sample.capabilities, ["dice-chat"]);
  assert.equal(coc7.bundled, true);
  assert.deepEqual(coc7.tables, {
    generic: false,
    kind: null,
    chat: false,
    spectators: true,
    openHosting: { supported: true, enabled: false },
  });
  assert.deepEqual(coc7.entry, { api: "/coc7", web: "/coc" });
  assert.equal(broken.tables.generic, true);
  assert.match(refusedSdk.reason.message, /needs SDK 0\.3\.0; this server has /);
  assert.equal(refusedSdk.sdk, "0.3.0");
  // An entry that could not be loaded is named by its place in AGENCY_MODULES, never its path.
  assert.match(unloadable.reason.message, /Installed module 3 could not be loaded/);
  assert.ok(!JSON.stringify(list).includes("no-such-module"));
  assert.match(list.modules[6].reason.message, /capability dice\.v1/);
  assert.match(list.modules[8].reason.message, /\/elsewhere outside its route prefixes/);
  assert.match(list.modules[9].reason.message, /invalid tables\.generic\.kind/);
  assert.match(list.modules[10].reason.message, /realtime\.spectators that is not a boolean/);
  // Only running modules negotiate and may be launched in.
  const protocol = data(await req("GET", "/protocol"));
  for (const capability of ["modules.v1", "tables.generic-v1", "tables.chat-v1", "dice-chat"])
    assert.ok(protocol.capabilities.includes(capability), capability);
  assert.ok(!protocol.capabilities.includes("too-new"));
  assert.deepEqual(data(await req("GET", "/auth/me", gm.token)).canLaunch, ["coc7", "dice-chat"]);
  assert.deepEqual(data(await req("GET", "/auth/me", player.token)).canLaunch, []);
  fails(
    await req("POST", "/tables", gm.token, { module: "broken-flow", title: "坏了" }),
    503,
    "TABLE_UNAVAILABLE",
  );
  fails(
    await req("POST", "/tables", gm.token, { module: "too-new", title: "没装" }),
    400,
    "TABLE_MODULE",
  );
  // The served contract has the platform's table routes and nothing of the refused modules.
  const contract = (await req("GET", "/openapi.json")).json();
  assert.ok(contract.paths["/tables/{id}/messages"].get);
  assert.ok(contract.paths["/modules"].get);
  assert.equal(contract.paths["/elsewhere"], undefined);
});

test(
  "通用桌流程：发起、密码、报名与退出、开始、聊天、掷骰、结束；每类读者看到的掷骰在聊天、记录、按 id 读取和推送里一致",
  { timeout: 180000 },
  async (t) => {
    const { req, data, fails, account, connect } = await serve(t, {
      modules: [coc7Module],
      installed: [createDiceChatModule({ seats: 2 })],
    });
    const host = await account("host", "gm"); // starts and hosts the table
    const p1 = await account("player-a"); // plays throughout
    const p3 = await account("player-c"); // plays once a seat is free
    const departed = await account("departed"); // joins, then leaves
    const gmPlayed = await account("gm-played", "gm"); // a platform GM who joined, then left
    const observer = await account("gm-observer", "gm"); // a platform GM who never played
    const outsider = await account("outsider");
    const launcher = await account("launcher"); // holds a grant to start one table

    // Who may start a table: platform GMs and grant holders (open hosting is off).
    const create = (who: Account, body: object) =>
      req("POST", "/tables", who.token, { module: "dice-chat", ...body });
    fails(await create(p1, { title: "玩家桌" }), 403, "TABLE_LAUNCH_FORBIDDEN");
    fails(await create(host, { module: "coc7", title: "不是通用桌" }), 400, "TABLE_MODULE");
    fails(await create(host, { module: "nope", title: "没有这个模块" }), 400, "TABLE_MODULE");
    data(
      await req("POST", "/grants", host.token, { userId: launcher.user.id, module: "dice-chat" }),
      201,
    );
    assert.deepEqual(data(await req("GET", "/auth/me", launcher.token)).canLaunch, ["dice-chat"]);
    const launch = { title: "授权桌", operationId: randomUUID() };
    // Two copies of one request at once: one table, one grant used, both answer with the table.
    const [first, second] = await Promise.all([create(launcher, launch), create(launcher, launch)]);
    assert.deepEqual([first.statusCode, second.statusCode].sort(), [200, 201], second.body);
    const granted = first.json().data;
    assert.equal(second.json().data.id, granted.id);
    assert.deepEqual(granted.hosts, [{ id: launcher.user.id, displayName: "launcher" }]);
    assert.equal(granted.access.host, true);
    // A replay after the grant is used still answers with the table.
    assert.equal(data(await create(launcher, launch)).id, granted.id);
    fails(await create(launcher, { title: "第二张" }), 403, "TABLE_LAUNCH_FORBIDDEN");
    const grants = data(await req("GET", "/grants?module=dice-chat", host.token));
    assert.deepEqual(
      grants.map((g: any) => [g.usedTableId, g.state]),
      [[granted.id, "active"]],
    );

    // A private table, created with an operation id.
    const operationId = randomUUID();
    const body = { title: "骰子桌", summary: "只掷骰", password: "secret-pw", operationId };
    const table = data(await create(host, body), 201);
    assert.equal(table.module, "dice-chat");
    assert.equal(table.kind, "session");
    assert.equal(table.status, "recruiting");
    assert.equal(table.private, true);
    assert.deepEqual(table.players, []);
    assert.ok(!JSON.stringify(table).includes("secret-pw"));
    assert.equal(data(await create(host, body)).id, table.id);
    fails(await create(host, { ...body, title: "别的桌" }), 409, "TABLE_OPERATION_CONFLICT");
    const at = "/tables/" + table.id;

    // Everyone signed in lists and reads tables; nothing marks them as a viewer.
    const listed = data(await req("GET", "/tables?module=dice-chat", outsider.token));
    assert.deepEqual(listed.map((x: any) => x.id).sort(), [table.id, granted.id].sort());
    assert.deepEqual(listed[0].access, {
      host: false,
      member: false,
      played: false,
      secrets: false,
      viewer: false,
    });
    assert.deepEqual(data(await req("GET", "/tables?status=active", outsider.token)), []);
    fails(await req("GET", "/tables/not-a-table", outsider.token), 404, "TABLE_NOT_FOUND");
    fails(await req("GET", "/tables/" + randomUUID(), outsider.token), 404, "TABLE_NOT_FOUND");

    // Joining: the password, the host's own table, the module's seat limit; leaving.
    const join = (who: Account, pw?: string) =>
      req("POST", at + "/join", who.token, pw === undefined ? {} : { password: pw });
    fails(await join(p1), 403, "TABLE_PASSWORD");
    fails(await join(p1, "wrong-pw"), 403, "TABLE_PASSWORD");
    assert.equal(data(await join(p1, "secret-pw")).access.member, true);
    assert.deepEqual(
      data(await join(p1, "secret-pw")).players.map((p: any) => p.id),
      [p1.user.id],
    );
    fails(await join(host, "secret-pw"), 409, "TABLE_HOST_CANNOT_JOIN");
    data(await join(gmPlayed, "secret-pw"));
    assert.deepEqual(data(await req("POST", at + "/leave", gmPlayed.token)).access, {
      host: false,
      member: false,
      played: true,
      secrets: false,
      viewer: true,
    });
    data(await join(departed, "secret-pw"));
    fails(await join(p3, "secret-pw"), 409, "DICE_CHAT_FULL");
    assert.deepEqual(data(await req("POST", at + "/leave", departed.token)).access, {
      host: false,
      member: false,
      played: true,
      secrets: false,
      viewer: false,
    });
    data(await req("POST", at + "/leave", departed.token));
    data(await join(p3, "secret-pw"));
    assert.deepEqual(data(await req("GET", at, observer.token)).access, {
      host: false,
      member: false,
      played: false,
      secrets: true,
      viewer: true,
    });

    // The table channel: hosts, players and observing platform GMs; not who left as a player.
    const S = {
      host: await connect(host),
      p1: await connect(p1),
      p3: await connect(p3),
      observer: await connect(observer),
      gmPlayed: await connect(gmPlayed),
      departed: await connect(departed),
      outsider: await connect(outsider),
    };
    type Who = keyof typeof S;
    const channel: Who[] = ["host", "p1", "p3", "observer", "gmPlayed"];
    for (const who of channel) assert.deepEqual(await S[who].join(table.id), { ok: true }, who);
    for (const who of ["departed", "outsider"] as const)
      assert.deepEqual(await S[who].join(table.id), { ok: false, error: "TABLE_FORBIDDEN" });

    // Only a host starts; then nobody joins or leaves. The module greets the table.
    fails(await req("POST", at + "/start", p1.token), 403, "TABLE_HOST_REQUIRED");
    fails(await req("POST", at + "/start", observer.token), 403, "TABLE_HOST_REQUIRED");
    const started = data(await req("POST", at + "/start", host.token));
    assert.equal(started.status, "active");
    assert.ok(started.startedAt);
    fails(await req("POST", at + "/start", host.token), 409, "TABLE_STATUS");
    fails(await join(departed, "secret-pw"), 409, "TABLE_NOT_RECRUITING");
    fails(await req("POST", at + "/leave", p1.token), 409, "TABLE_STATUS");

    // Chat: hosts and players speak; observers, those who left and outsiders do not.
    const say = (who: Account, text: string, op?: string) =>
      req("POST", at + "/messages", who.token, { text, ...(op ? { operationId: op } : {}) });
    const m1 = randomUUID();
    const hello = data(await say(p1, "你好", m1), 201);
    assert.deepEqual(
      { ...hello, id: undefined, createdAt: undefined },
      {
        id: undefined,
        tableId: table.id,
        kind: "text",
        authorId: p1.user.id,
        authorName: "player-a",
        text: "你好",
        roll: null,
        createdAt: undefined,
      },
    );
    assert.equal(data(await say(p1, "你好", m1)).id, hello.id);
    fails(await say(p1, "另一句", m1), 409, "TABLE_OPERATION_CONFLICT");
    data(await say(host, "欢迎"), 201);
    for (const who of [observer, gmPlayed, departed, outsider])
      fails(await say(who, "我也说"), 403, "TABLE_CHAT_FORBIDDEN");

    // Free rolls at a started table one plays at or hosts, with each visibility.
    const roll = async (who: Account, expression: string, visibility: string) =>
      data(
        await req("POST", "/dice/rolls", who.token, {
          expression,
          tableId: table.id,
          visibility,
          purpose: expression,
        }),
        201,
      ).id as string;
    const r = {
      p1Table: await roll(p1, "1d20", "table"),
      p1Hosts: await roll(p1, "1d6", "hosts"),
      p1Private: await roll(p1, "1d4", "private"),
      p3Table: await roll(p3, "2d6+1", "table"),
      hostHosts: await roll(host, "1d100", "hosts"),
      hostTable: await roll(host, "2d20kh1", "table"),
    };
    for (const who of [observer, departed, outsider])
      fails(
        await req("POST", "/dice/rolls", who.token, {
          expression: "1d6",
          tableId: table.id,
          visibility: "table",
        }),
        404,
        "DICE_TABLE_NOT_FOUND",
      );
    const everyRoll = Object.values(r);
    const sees: Record<Who, string[]> = {
      host: [r.p1Table, r.p1Hosts, r.p3Table, r.hostHosts, r.hostTable],
      p1: [r.p1Table, r.p1Hosts, r.p1Private, r.p3Table, r.hostTable],
      p3: [r.p1Table, r.p3Table, r.hostTable],
      observer: [r.p1Table, r.p1Hosts, r.p3Table, r.hostHosts, r.hostTable],
      gmPlayed: [r.p1Table, r.p3Table, r.hostTable],
      departed: [],
      outsider: [],
    };
    const tokens: Record<Who, Account> = {
      host,
      p1,
      p3,
      observer,
      gmPlayed,
      departed,
      outsider,
    };
    const sorted = (ids: string[]) => [...ids].sort();
    for (const who of Object.keys(S) as Who[]) {
      const token = tokens[who].token;
      if (channel.includes(who)) {
        const log = data(await req("GET", at + "/rolls?limit=100", token));
        assert.deepEqual(sorted(log.items.map((x: any) => x.id)), sorted(sees[who]), who);
        assert.equal(log.more, false);
        const chat = data(await req("GET", at + "/messages?limit=100", token)).items;
        assert.deepEqual(
          sorted(chat.filter((x: any) => x.kind === "roll").map((x: any) => x.roll.id)),
          sorted(sees[who]),
          who,
        );
      } else {
        fails(await req("GET", at + "/rolls", token), 403, "TABLE_READ_FORBIDDEN");
        fails(await req("GET", at + "/messages", token), 403, "TABLE_READ_FORBIDDEN");
      }
      for (const id of everyRoll) {
        const one = await req("GET", "/dice/rolls/" + id, token);
        assert.equal(one.statusCode, sees[who].includes(id) ? 200 : 404, `${who} ${id}`);
      }
    }

    // The host's chat: the module's greeting, the texts and the rolls, oldest first.
    const chat = data(await req("GET", at + "/messages?limit=100", host.token)).items;
    assert.deepEqual(
      chat.map((x: any) => [x.kind, x.kind === "roll" ? x.roll.expression : x.text]),
      [
        ["system", "开始了。可以自由掷骰，例如 1d20、2d6+1 或 2d20kh1。"],
        ["text", "你好"],
        ["text", "欢迎"],
        ["roll", "1d20"],
        ["roll", "1d6"],
        ["roll", "2d6+1"],
        ["roll", "1d100"],
        ["roll", "2d20kh1"],
      ],
    );
    assert.equal(chat[0].authorId, null);
    assert.equal(chat[3].authorName, "player-a");
    // Pages go back from the oldest item a page shows.
    const last = data(await req("GET", at + "/messages?limit=3", host.token));
    assert.deepEqual(
      last.items.map((x: any) => x.id),
      chat.slice(-3).map((x: any) => x.id),
    );
    assert.equal(last.more, true);
    const before = data(
      await req("GET", `${at}/messages?limit=3&before=${last.items[0].id}`, host.token),
    );
    assert.deepEqual(
      before.items.map((x: any) => x.id),
      chat.slice(-6, -3).map((x: any) => x.id),
    );
    const rest = data(
      await req("GET", `${at}/messages?limit=3&before=${before.items[0].id}`, host.token),
    );
    assert.deepEqual(
      rest.items.map((x: any) => x.id),
      chat.slice(0, 2).map((x: any) => x.id),
    );
    assert.equal(rest.more, false);
    // A roll the reader cannot see is no page position for them.
    fails(
      await req("GET", `${at}/messages?before=${r.p1Private}`, host.token),
      400,
      "TABLE_CURSOR",
    );
    fails(await req("GET", `${at}/rolls?before=${r.hostHosts}`, p3.token), 400, "TABLE_CURSOR");
    const rollPage = data(
      await req("GET", `${at}/rolls?limit=2&before=${r.hostTable}`, host.token),
    );
    assert.deepEqual(
      rollPage.items.map((x: any) => x.id),
      [r.p3Table, r.hostHosts],
    );

    // Push carries the same: every reader in the channel received exactly the rolls they read.
    const pushedRolls = (who: Who) =>
      S[who].messages.filter((m) => m.kind === "roll").map((m) => m.roll.id as string);
    await waitUntil(
      () => channel.every((who) => sees[who].every((id) => pushedRolls(who).includes(id))),
      "the rolls on the table channel",
    );
    // Events of a table arrive in order: after this marker nothing else is still on its way.
    data(await say(host, "标记"), 201);
    await waitUntil(
      () => channel.every((who) => S[who].messages.some((m) => m.text === "标记")),
      "the marker",
    );
    for (const who of Object.keys(S) as Who[]) {
      assert.deepEqual(sorted(pushedRolls(who)), sorted(sees[who]), who);
      const texts = S[who].messages.filter((m) => m.kind !== "roll").map((m) => m.text);
      assert.deepEqual(
        texts,
        channel.includes(who)
          ? ["开始了。可以自由掷骰，例如 1d20、2d6+1 或 2d20kh1。", "你好", "欢迎", "标记"]
          : [],
        who,
      );
    }
    // Every socket hears that the table changed, also those not at it.
    for (const who of Object.keys(S) as Who[])
      assert.ok(
        S[who].changed.some((n) => n.tableId === table.id && n.module === "dice-chat"),
        who,
      );

    // Only a host ends; the module says goodbye; the chat stays readable and closed.
    fails(await req("POST", at + "/end", p1.token), 403, "TABLE_HOST_REQUIRED");
    const ended = data(await req("POST", at + "/end", host.token));
    assert.equal(ended.status, "ended");
    assert.ok(ended.endedAt);
    fails(await req("POST", at + "/end", host.token), 409, "TABLE_STATUS");
    fails(await req("POST", at + "/start", host.token), 409, "TABLE_STATUS");
    fails(await say(p1, "还在吗"), 409, "TABLE_ENDED");
    fails(
      await req("POST", "/dice/rolls", p1.token, {
        expression: "1d6",
        tableId: table.id,
        visibility: "table",
      }),
      409,
      "DICE_TABLE_NOT_ACTIVE",
    );
    const after = data(await req("GET", at + "/messages", p3.token)).items;
    assert.deepEqual(after.at(-1).text, "这张桌已经结束。");

    // Tables of a module with its own flow are not generic tables and have their own chat.
    const scenario = data(
      await req("POST", "/coc7/scenarios", host.token, {
        title: "CoC7 剧本",
        summary: "",
        keeperNotes: "",
        era: "1920s",
        scheduledAt: "",
        capacity: 4,
        pointBuy: false,
        pointCap: null,
        recommendation: "",
      }),
      201,
    );
    const sp = "/tables/" + scenario.id;
    fails(await req("GET", sp, host.token), 404, "TABLE_NOT_FOUND");
    fails(await req("POST", sp + "/join", p1.token, {}), 404, "TABLE_NOT_FOUND");
    fails(await req("POST", sp + "/start", host.token), 404, "TABLE_NOT_FOUND");
    fails(await req("GET", sp + "/messages", host.token), 404, "TABLE_CHAT_UNSUPPORTED");
    fails(await req("GET", sp + "/rolls", host.token), 404, "TABLE_CHAT_UNSUPPORTED");
    fails(
      await req("POST", sp + "/messages", host.token, { text: "x" }),
      404,
      "TABLE_CHAT_UNSUPPORTED",
    );
    assert.deepEqual(
      data(await req("GET", "/tables", host.token))
        .map((x: any) => x.id)
        .includes(scenario.id),
      false,
    );
  },
);

test("多 GM 模式开与关：谁能发起通用桌", { timeout: 120000 }, async (t) => {
  const closed = testModule("closed-dice", { tables: { openHosting: false, generic: {} } });
  for (const openHosting of [false, true]) {
    const { req, data, fails, account } = await serve(t, {
      modules: [],
      installed: [diceChat, closed],
      openHosting,
    });
    const player = await account("open-" + openHosting);
    const modules = data(await req("GET", "/modules", player.token)).modules;
    assert.deepEqual(
      modules.map((m: any) => [m.id, m.tables.openHosting]),
      [
        ["dice-chat", { supported: true, enabled: openHosting }],
        ["closed-dice", { supported: false, enabled: false }],
      ],
    );
    assert.deepEqual(
      data(await req("GET", "/auth/me", player.token)).canLaunch,
      openHosting ? ["dice-chat"] : [],
    );
    const own = await req("POST", "/tables", player.token, {
      module: "dice-chat",
      title: "我的桌",
    });
    if (!openHosting) fails(own, 403, "TABLE_LAUNCH_FORBIDDEN");
    else {
      const table = data(own, 201);
      assert.deepEqual(
        table.hosts.map((h: any) => h.id),
        [player.user.id],
      );
      // The table is theirs to run, and only theirs.
      assert.equal(
        data(await req("POST", `/tables/${table.id}/start`, player.token)).status,
        "active",
      );
    }
    // A module that does not support the mode stays closed to players either way.
    fails(
      await req("POST", "/tables", player.token, { module: "closed-dice", title: "不开放" }),
      403,
      "TABLE_LAUNCH_FORBIDDEN",
    );
  }
});

test(
  "通用桌的权限：主持授权、别的模块的桌、模块只能在自己的桌上发系统消息；自带桌流程的模块也能用平台聊天",
  { timeout: 180000 },
  async (t) => {
    let otherChat: ModuleChat | undefined;
    const other = testModule("other-dice", {
      tables: { openHosting: true, generic: { kind: "round" } },
      dice: { freeRolls: true },
      async register(ctx: ModuleContext) {
        otherChat = ctx.chat;
        return {};
      },
    });
    // A module that runs its own tables in memory, with the platform's chat. Its dice adapter
    // reports only member, host and active: the platform adds viewer and secrets.
    type Own = { id: string; hostId: string; playerIds: string[]; status: "active" | "ended" };
    const own = new Map<string, Own>();
    let ownCtx: ModuleContext | undefined;
    const ownChat = testModule("own-chat", {
      tables: { openHosting: false, chat: true },
      dice: { freeRolls: true },
      realtime: { spectators: true },
      async register(ctx: ModuleContext) {
        ownCtx = ctx;
        ctx.tables.registerModule({
          async load(id) {
            const table = own.get(id);
            return table
              ? {
                  id,
                  module: "own-chat",
                  kind: "board",
                  title: "自带的桌",
                  status: table.status,
                  hostIds: [table.hostId],
                  participantIds: table.playerIds,
                  createdBy: table.hostId,
                  createdAt: new Date(0),
                }
              : null;
          },
          transferHost: async () => "missing",
        });
        ctx.dice.registerModule({
          async table(id, user) {
            const table = own.get(id);
            if (!table) return null;
            return {
              member: table.playerIds.includes(user.id),
              host: table.hostId === user.id,
              active: table.status === "active",
            };
          },
        });
        return {};
      },
    });
    const { req, data, fails, account, tables } = await serve(t, {
      modules: [coc7Module],
      installed: [diceChat, other, ownChat],
      openHosting: true,
    });
    const gm = await account("perm-gm", "gm"); // a platform GM: starts tables, observes others
    const p1 = await account("perm-p1"); // plays at T2, then leaves
    const p4 = await account("perm-p4"); // is granted T2
    const p5 = await account("perm-p5"); // starts a table of their own under open hosting
    const outsider = await account("perm-outsider");

    // A host grant moves a generic table to a grantee, never to someone who played there.
    const t2 = data(
      await req("POST", "/tables", gm.token, { module: "dice-chat", title: "交出去的桌" }),
      201,
    );
    const at = "/tables/" + t2.id;
    data(await req("POST", at + "/join", p1.token, {}));
    data(await req("POST", at + "/leave", p1.token));
    fails(
      await req("POST", "/grants", gm.token, {
        userId: p1.user.id,
        module: "dice-chat",
        tableId: t2.id,
      }),
      409,
      "GRANT_TABLE_PLAYER",
    );
    // The move itself refuses someone who played there, also when the grant's check came first.
    assert.equal(
      await tables.module("dice-chat")!.transferHost(t2.id, { id: p1.user.id, displayName: "p1" }),
      "played",
    );
    const grant = data(
      await req("POST", "/grants", gm.token, {
        userId: p4.user.id,
        module: "dice-chat",
        tableId: t2.id,
      }),
      201,
    );
    assert.equal(grant.state, "active");
    const moved = data(await req("GET", at, gm.token));
    assert.deepEqual(
      moved.hosts.map((h: any) => h.id),
      [p4.user.id],
    );
    // The platform GM who started it now only observes; the grantee hosts.
    assert.deepEqual(moved.access, {
      host: false,
      member: false,
      played: false,
      secrets: true,
      viewer: true,
    });
    fails(await req("POST", at + "/start", gm.token), 403, "TABLE_HOST_REQUIRED");
    fails(await req("POST", at + "/join", p4.token, {}), 409, "TABLE_HOST_CANNOT_JOIN");
    // Hosting one's own table gives nothing at another.
    const t3 = data(
      await req("POST", "/tables", p5.token, { module: "dice-chat", title: "自己的桌" }),
      201,
    );
    fails(await req("POST", at + "/start", p5.token), 403, "TABLE_HOST_REQUIRED");
    fails(await req("POST", `/tables/${t3.id}/start`, p4.token), 403, "TABLE_HOST_REQUIRED");
    data(await req("POST", at + "/join", p5.token, {}));
    assert.equal(data(await req("POST", at + "/start", p4.token)).status, "active");
    // The player who left reads nothing at the table; the observing GM reads it all.
    fails(await req("GET", at + "/messages", p1.token), 403, "TABLE_READ_FORBIDDEN");
    const hidden = data(
      await req("POST", "/dice/rolls", p5.token, {
        expression: "1d8",
        tableId: t2.id,
        visibility: "hosts",
      }),
      201,
    );
    for (const [who, status] of [
      [p4, 200],
      [gm, 200],
      [p5, 200],
      [p1, 404],
      [outsider, 404],
    ] as const)
      assert.equal((await req("GET", "/dice/rolls/" + hidden.id, who.token)).statusCode, status);

    // Another module's tables: listed under that module, read and rolled by their own rules.
    const o1 = data(
      await req("POST", "/tables", gm.token, { module: "other-dice", title: "另一模块的桌" }),
      201,
    );
    assert.equal(o1.kind, "round");
    assert.deepEqual(
      data(await req("GET", "/tables?module=other-dice", outsider.token)).map((x: any) => x.id),
      [o1.id],
    );
    assert.ok(
      !data(await req("GET", "/tables?module=dice-chat", outsider.token)).some(
        (x: any) => x.id === o1.id,
      ),
    );
    data(await req("POST", `/tables/${o1.id}/join`, p4.token, {}));
    data(await req("POST", `/tables/${o1.id}/start`, gm.token));
    const otherRoll = data(
      await req("POST", "/dice/rolls", p4.token, {
        expression: "3d6",
        tableId: o1.id,
        visibility: "table",
      }),
      201,
    );
    assert.equal(otherRoll.module, "other-dice");
    assert.ok(
      !data(await req("GET", at + "/rolls", p4.token)).items.some(
        (x: any) => x.id === otherRoll.id,
      ),
    );
    // The host of T2 is a player at O1 and nothing more; P5 is nobody there.
    fails(await req("POST", `/tables/${o1.id}/end`, p4.token), 403, "TABLE_HOST_REQUIRED");
    fails(await req("GET", `/tables/${o1.id}/rolls`, p5.token), 403, "TABLE_READ_FORBIDDEN");
    // A module posts system messages only at its own tables.
    await assert.rejects(otherChat!.system(t2.id, "越界"), /only at its own tables/);
    await assert.rejects(otherChat!.system(randomUUID(), "没有这张桌"), /only at its own tables/);
    await assert.rejects(otherChat!.system(o1.id, " "), /1 to 2000 characters/);
    await otherChat!.system(o1.id, "第一回合");
    const o1Chat = data(await req("GET", `/tables/${o1.id}/messages`, p4.token)).items;
    assert.deepEqual(
      o1Chat.map((x: any) => [x.kind, x.text]),
      [
        ["roll", null],
        ["system", "第一回合"],
      ],
    );
    assert.ok(
      !data(await req("GET", at + "/messages", gm.token)).items.some((x: any) => x.text === "越界"),
    );

    // A module with its own tables and the platform's chat.
    const board = {
      id: randomUUID(),
      hostId: gm.user.id,
      playerIds: [p1.user.id],
      status: "active" as const,
    };
    own.set(board.id, board);
    await ownCtx!.tables.sync((await ownCtx!.tables.module("own-chat")!.load(board.id))!);
    const bt = "/tables/" + board.id;
    fails(await req("GET", bt, p1.token), 404, "TABLE_NOT_FOUND"); // not a generic table
    data(await req("POST", bt + "/messages", p1.token, { text: "自带的桌" }), 201);
    fails(
      await req("POST", bt + "/messages", outsider.token, { text: "x" }),
      403,
      "TABLE_CHAT_FORBIDDEN",
    );
    const roll = async (visibility: string) =>
      data(
        await req("POST", "/dice/rolls", p1.token, {
          expression: "1d10",
          tableId: board.id,
          visibility,
        }),
        201,
      ).id as string;
    const tableRoll = await roll("table"),
      hostsRoll = await roll("hosts");
    // The observing platform GM reads like a viewer and secrets reader, also by id.
    const observer = await account("perm-observer", "gm");
    for (const id of [tableRoll, hostsRoll])
      assert.equal((await req("GET", "/dice/rolls/" + id, observer.token)).statusCode, 200);
    assert.equal((await req("GET", "/dice/rolls/" + hostsRoll, outsider.token)).statusCode, 404);
    assert.deepEqual(
      data(await req("GET", bt + "/rolls", observer.token)).items.map((x: any) => x.id),
      [tableRoll, hostsRoll],
    );
    fails(await req("GET", bt + "/rolls", outsider.token), 403, "TABLE_READ_FORBIDDEN");
    board.status = "ended" as any;
    fails(await req("POST", bt + "/messages", p1.token, { text: "结束后" }), 409, "TABLE_ENDED");
    // Its free rolls and chat stay apart from the CoC7 module's.
    void ApiError;
  },
);

test(
  "并发报名不会超出模块的座位；结束前与重启后补记已接受的自由掷骰",
  { timeout: 120000 },
  async (t) => {
    const installed = [createDiceChatModule({ seats: 2 })];
    const { app, db, req, data, fails, account } = await serve(t, { modules: [], installed });
    const gm = await account("seat-gm", "gm");
    const players = await Promise.all([1, 2, 3, 4].map((n) => account("seat-" + n)));
    const table = data(
      await req("POST", "/tables", gm.token, { module: "dice-chat", title: "抢座" }),
      201,
    );
    const at = "/tables/" + table.id;
    const joins = await Promise.all(players.map((p) => req("POST", at + "/join", p.token, {})));
    assert.deepEqual(
      joins.map((r) => r.statusCode).sort(),
      [200, 200, 409, 409],
      joins.map((r) => r.body).join("\n"),
    );
    for (const r of joins.filter((r) => r.statusCode === 409))
      assert.equal(r.json().error.code, "DICE_CHAT_FULL");
    const seated = data(await req("GET", at, gm.token)).players.map((p: any) => p.id);
    assert.equal(seated.length, 2);
    const player = players.find((p) => seated.includes(p.user.id))!;
    data(await req("POST", at + "/start", gm.token));

    // A free roll the table admitted but whose record a stop interrupted: it reads as final by
    // id, and ending the table records it before the end.
    const admitted = async (tableId: string) => {
      const roll = data(
        await req("POST", "/dice/rolls", player.token, {
          expression: "1d12",
          tableId,
          visibility: "table",
        }),
        201,
      );
      const stored = await db.collection("diceRolls").findOneAndDelete({ _id: roll.id });
      await db
        .collection("genericTables")
        .updateOne({ _id: tableId as any }, { $push: { _freeRolls: stored } as any });
      return roll.id as string;
    };
    const pending = await admitted(table.id);
    assert.equal(data(await req("GET", "/dice/rolls/" + pending, player.token)).id, pending);
    assert.deepEqual(data(await req("GET", at + "/rolls", gm.token)).items, []);
    data(await req("POST", at + "/end", gm.token));
    assert.deepEqual(
      data(await req("GET", at + "/rolls", gm.token)).items.map((x: any) => x.id),
      [pending],
    );
    const doc = await db.collection("genericTables").findOne({ _id: table.id as any });
    assert.deepEqual(doc?._freeRolls, []);

    // The same left on a table when the server stops is recorded by the next start.
    const second = data(
      await req("POST", "/tables", gm.token, { module: "dice-chat", title: "重启" }),
      201,
    );
    data(await req("POST", `/tables/${second.id}/join`, player.token, {}));
    data(await req("POST", `/tables/${second.id}/start`, gm.token));
    const left = await admitted(second.id);
    assert.equal(await db.collection("diceRolls").countDocuments({ _id: left as any }), 0);
    const restarted = await buildApp({
      mongoUri,
      dbName: db.databaseName,
      logger: false,
      modules: [],
      installed,
    });
    try {
      assert.equal(await db.collection("diceRolls").countDocuments({ _id: left as any }), 1);
      const after = await db.collection("genericTables").findOne({ _id: second.id as any });
      assert.deepEqual(after?._freeRolls, []);
    } finally {
      await restarted.app.close();
    }
    void app;
    void fails;
  },
);

/** A promise and the function that settles it, to hold a request at a chosen step. */
function gate() {
  let open!: () => void;
  const closed = new Promise<void>((resolve) => (open = resolve));
  return { closed, open };
}

test(
  "发起通用桌的副本：第一份占用授权后、写入前到达的副本等它完成；换一个密码算另一项请求",
  { timeout: 120000 },
  async (t) => {
    const { req, data, fails, account, grants } = await serve(t, {
      modules: [],
      installed: [diceChat],
    });
    const gm = await account("claim-gm", "gm");
    const holder = await account("claim-holder"); // holds one grant to start a table
    data(
      await req("POST", "/grants", gm.token, { userId: holder.user.id, module: "dice-chat" }),
      201,
    );
    // Each copy that reaches the write of its table is held there until its gate opens.
    const original = grants.startTable;
    const holds: ReturnType<typeof gate>[] = [];
    let writes = 0;
    grants.startTable = (user, module, tableId, write, written) =>
      original.call(
        grants,
        user,
        module,
        tableId,
        async () => {
          writes++;
          const hold = holds.shift();
          if (hold) await hold.closed;
          return write();
        },
        written,
      );
    t.after(() => {
      grants.startTable = original;
    });
    const body = {
      module: "dice-chat",
      title: "副本",
      password: "copy-pw-1",
      operationId: randomUUID(),
    };
    const create = (payload: object) => req("POST", "/tables", holder.token, payload);

    // The first copy has used the grant and not written its table yet.
    const firstHold = gate();
    holds.push(firstHold);
    const first = create(body);
    await waitUntil(() => writes === 1, "the first copy at its write");
    const second = create(body);
    // A copy with other content is refused at once, while the first is in flight.
    fails(await create({ ...body, title: "别的桌" }), 409, "TABLE_OPERATION_CONFLICT");
    await new Promise((resolve) => setTimeout(resolve, 300));
    firstHold.open();
    const [a, b] = await Promise.all([first, second]);
    assert.equal(a.statusCode, 201, a.body);
    assert.equal(b.statusCode, 200, b.body);
    assert.equal(b.json().data.id, a.json().data.id);
    assert.equal(writes, 1, "the waiting copy never wrote a table");
    // Replays: the same password answers with the table; another password, or none, is another
    // request.
    assert.equal(data(await create(body)).id, a.json().data.id);
    fails(await create({ ...body, password: "copy-pw-2" }), 409, "TABLE_OPERATION_CONFLICT");
    const { password: _password, ...withoutPassword } = body;
    fails(await create(withoutPassword), 409, "TABLE_OPERATION_CONFLICT");

    // A first copy that takes longer than a copy waits: the copy answers TABLE_BUSY, the first
    // still completes. (A platform GM needs no grant; the claim works the same.)
    const slowHold = gate();
    holds.push(slowHold);
    const slowBody = { module: "dice-chat", title: "慢", operationId: randomUUID() };
    const slow = req("POST", "/tables", gm.token, slowBody);
    await waitUntil(() => writes === 2, "the slow copy at its write");
    fails(await req("POST", "/tables", gm.token, slowBody), 409, "TABLE_BUSY");
    slowHold.open();
    assert.equal((await slow).statusCode, 201);
    assert.equal(data(await req("POST", "/tables", gm.token, slowBody)).title, "慢");
  },
);

test(
  "发言被结束、退出或换主持人赶上时撤回：不会被读到，也不推送；掷骰在换主持人后不被接受",
  { timeout: 120000 },
  async (t) => {
    const { req, data, fails, account, tables, dice, db } = await serve(t, {
      modules: [],
      installed: [diceChat],
    });
    const gm = await account("race-gm", "gm");
    const player = await account("race-player");
    const heir = await account("race-heir"); // is granted the third table
    // A post checks the seat, stores its message, then checks the seat again. The second check
    // of the armed table is held, so something else can happen in between.
    const original = tables.seats;
    let armed: { tableId: string; calls: number; hold: ReturnType<typeof gate> } | null = null;
    let reached = false;
    tables.seats = async (tableId: string) => {
      if (armed?.tableId === tableId && ++armed.calls === 2) {
        reached = true;
        await armed.hold.closed;
      }
      return original(tableId);
    };
    t.after(() => {
      tables.seats = original;
    });
    const table = async (title: string, start: boolean) => {
      const created = data(
        await req("POST", "/tables", gm.token, { module: "dice-chat", title }),
        201,
      );
      data(await req("POST", `/tables/${created.id}/join`, player.token, {}));
      if (start) data(await req("POST", `/tables/${created.id}/start`, gm.token));
      return "/tables/" + created.id;
    };
    const overtaken = async (
      at: string,
      who: Account,
      text: string,
      meanwhile: () => Promise<unknown>,
    ) => {
      armed = { tableId: at.slice("/tables/".length), calls: 0, hold: gate() };
      reached = false;
      const post = req("POST", at + "/messages", who.token, { text });
      await waitUntil(() => reached, "the post between storing and accepting");
      // Stored but not accepted: nobody reads it yet.
      const read = data(await req("GET", at + "/messages", gm.token)).items;
      assert.ok(!read.some((m: any) => m.text === text));
      await meanwhile();
      armed.hold.open();
      const answer = await post;
      armed = null;
      assert.equal(await db.collection("tableMessages").countDocuments({ text }), 0);
      return answer;
    };

    const ended = await table("结束", true);
    fails(
      await overtaken(ended, player, "结束后才落库", async () =>
        data(await req("POST", ended + "/end", gm.token)),
      ),
      409,
      "TABLE_ENDED",
    );
    const recruiting = await table("退出", false);
    fails(
      await overtaken(recruiting, player, "退出后才落库", async () =>
        data(await req("POST", recruiting + "/leave", player.token)),
      ),
      403,
      "TABLE_CHAT_FORBIDDEN",
    );
    const handed = await table("交接", true);
    const handOver = async () =>
      data(
        await req("POST", "/grants", gm.token, {
          userId: heir.user.id,
          module: "dice-chat",
          tableId: handed.slice("/tables/".length),
        }),
        201,
      );
    fails(await overtaken(handed, gm, "交出去后才落库", handOver), 403, "TABLE_CHAT_FORBIDDEN");
    // Nothing overtaken: the post is accepted as usual.
    data(await req("POST", handed + "/messages", heir.token, { text: "新主持人" }), 201);

    // A free roll whose roller loses their seat between the check and the roll is not taken.
    const fourth = await table("掷骰交接", true);
    const fourthId = fourth.slice("/tables/".length);
    const freeRoll = dice.freeRoll;
    dice.freeRoll = async (module, request, r) => {
      dice.freeRoll = freeRoll;
      data(
        await req("POST", "/grants", gm.token, {
          userId: heir.user.id,
          module: "dice-chat",
          tableId: fourthId,
        }),
        201,
      );
      return freeRoll(module, request, r);
    };
    fails(
      await req("POST", "/dice/rolls", gm.token, {
        expression: "1d6",
        tableId: fourthId,
        visibility: "table",
      }),
      404,
      "DICE_TABLE_NOT_FOUND",
    );
    assert.equal(await db.collection("diceRolls").countDocuments({ tableId: fourthId }), 0);
    const doc = await db.collection("genericTables").findOne({ _id: fourthId as any });
    assert.deepEqual(doc?._freeRolls ?? [], []);
  },
);

test(
  "开始与结束的钩子按顺序、各执行一次；停机时没认领的钩子在下次启动补上",
  { timeout: 120000 },
  async (t) => {
    const calls: string[] = [];
    let slowStart: Promise<void> | null = null;
    const ordered = testModule("ordered", {
      tables: {
        openHosting: false,
        generic: {
          async started(_module: unknown, table: GenericTableView) {
            if (slowStart) {
              calls.push("starting " + table.title);
              await slowStart;
            }
            calls.push("started " + table.title);
          },
          async ended(_module: unknown, table: GenericTableView) {
            calls.push("ended " + table.title);
          },
        },
      },
    });
    const { req, data, account, tables, db } = await serve(t, {
      modules: [],
      installed: [ordered],
    });
    const gm = await account("order-gm", "gm");
    const created = data(
      await req("POST", "/tables", gm.token, { module: "ordered", title: "顺序" }),
      201,
    );
    const at = "/tables/" + created.id;
    // The start's record update is held, so the end completes first.
    const sync = tables.sync;
    const hold = gate();
    let held = false;
    tables.sync = async (projection) => {
      if (!held && projection.id === created.id && projection.status === "active") {
        held = true;
        await hold.closed;
      }
      return sync(projection);
    };
    t.after(() => {
      tables.sync = sync;
    });
    const start = req("POST", at + "/start", gm.token);
    await waitUntil(() => held, "the start's record update");
    data(await req("POST", at + "/end", gm.token));
    hold.open();
    assert.equal((await start).statusCode, 200);
    assert.deepEqual(calls, ["started 顺序", "ended 顺序"]);

    // A slow started hook: the end's hook waits for it.
    const slow = data(
      await req("POST", "/tables", gm.token, { module: "ordered", title: "慢钩子" }),
      201,
    );
    const hookHold = gate();
    slowStart = hookHold.closed;
    const slowStartRequest = req("POST", `/tables/${slow.id}/start`, gm.token);
    await waitUntil(() => calls.includes("starting 慢钩子"), "the slow started hook");
    slowStart = null;
    const endRequest = req("POST", `/tables/${slow.id}/end`, gm.token);
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.ok(!calls.includes("ended 慢钩子"), "the ended hook waits for the started hook");
    hookHold.open();
    assert.equal((await slowStartRequest).statusCode, 200);
    assert.equal((await endRequest).statusCode, 200);
    assert.deepEqual(calls.slice(2), ["starting 慢钩子", "started 慢钩子", "ended 慢钩子"]);
    calls.length = 0;

    // A start the server stopped after writing and before claiming its hook: the next start of
    // the server runs the hook, once.
    const second = data(
      await req("POST", "/tables", gm.token, { module: "ordered", title: "补上" }),
      201,
    );
    data(await req("POST", `/tables/${second.id}/start`, gm.token));
    await db
      .collection("genericTables")
      .updateOne({ _id: second.id as any }, { $pull: { reacted: "started" } as any });
    const restarted = await buildApp({
      mongoUri,
      dbName: db.databaseName,
      logger: false,
      modules: [],
      installed: [ordered],
    });
    try {
      await waitUntil(
        () => calls.filter((c) => c === "started 补上").length === 2,
        "the hook claimed at the next start",
      );
      await new Promise((resolve) => setTimeout(resolve, 200));
      assert.deepEqual(calls, ["started 补上", "started 补上"]);
    } finally {
      await restarted.app.close();
    }
  },
);
