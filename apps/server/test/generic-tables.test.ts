import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Collection, MongoServerError } from "mongodb";
import { io, type Socket } from "socket.io-client";
import { buildApp, type AppOptions } from "../src/app.js";
import { hashPassword } from "../src/platform/accounts.js";
import { coc7Module } from "../src/coc7/module.js";
import { resolveTableFeatures, tableFeaturesSchema } from "../src/sdk/table-features.js";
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
    card: { accent: "#237A67" },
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
  const tooNew = { ...testModule("too-new"), sdk: "0.4.0", capabilities: ["too-new"] };
  const cardPreview = {
    material: "paper" as const,
    accent: "#237A67",
    coverUrl: "https://artwork.example.test/covers/cover.webp",
    iconUrl: "/module-cards/custom/icon.png",
  };
  const { req, data, fails, account } = await serve(t, {
    modules: [coc7Module],
    installed: [
      "./examples/modules/dice-chat/index.ts",
      tooNew,
      "./examples/modules/no-such-module/index.ts",
      failing,
      testModule("styled", {
        card: { ...cardPreview, customHtml: "<b>example</b>" } as typeof cardPreview,
      }),
      testModule("invalid-art", { card: { iconUrl: "file:///icon.png" } }),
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
    ["styled", "running", null],
    ["invalid-art", "running", null],
    ["too-new", "refused", "MODULE_SDK_UNSUPPORTED"],
    [null, "refused", "MODULE_LOAD_FAILED"],
    ["dice-chat", "refused", "MODULE_CONFLICT"],
    ["borrower", "refused", "MODULE_CONFLICT"],
    ["shapeless", "refused", "MODULE_INVALID"],
    ["outside", "refused", "MODULE_INVALID"],
    ["kind-list", "refused", "MODULE_INVALID"],
    ["spectating", "refused", "MODULE_INVALID"],
  ]);
  const [
    coc7,
    sample,
    broken,
    styled,
    invalidArt,
    refusedSdk,
    unloadable,
    ,
    borrower,
    ,
    outside,
    invalidKind,
    spectating,
  ] = list.modules;
  assert.deepEqual(styled.card, cardPreview);
  assert.equal(invalidArt.card, undefined);
  assert.deepEqual(sample.card, { material: "pixel" });
  assert.equal(broken.card, undefined);
  assert.equal(unloadable.card, undefined);
  // Its sheet declaration is checked in sheets.test.ts.
  assert.equal(sample.sheets?.format, 1);
  assert.deepEqual(
    { ...sample, capabilities: undefined, sheets: undefined, card: undefined },
    {
      id: "dice-chat",
      name: "通用团",
      version: "0.8.0",
      sdk: "0.3.16",
      studio: { launch: "generic" },
      bundled: false,
      state: "running",
      reason: null,
      capabilities: undefined,
      tables: {
        generic: true,
        kind: "session",
        features: {
          chat: true,
          rulebooks: true,
          board: true,
          autoCombat: false,
          tacticalMap: true,
          sceneChat: true,
          music: false,
        },
        chat: true,
        rulebooks: true,
        rulebooksKept: false,
        board: true,
        spectators: true,
        openHosting: { supported: true, enabled: true },
      },
      dice: { freeRolls: true },
      offline: false,
      entry: { api: "/dice-chat", web: null },
      sheets: undefined,
      card: undefined,
    },
  );
  assert.deepEqual(sample.capabilities, [
    "dice-chat",
    "dice-chat.custom-troupe-v1",
    "dice-chat.dice-bridge-v1",
    "dice-chat.scenario-studio-v1",
  ]);
  assert.equal(coc7.bundled, true);
  assert.deepEqual(coc7.tables, {
    generic: false,
    kind: null,
    features: {
      chat: false,
      rulebooks: false,
      board: true,
      autoCombat: true,
      tacticalMap: true,
      sceneChat: true,
      music: false,
    },
    chat: false,
    rulebooks: false,
    rulebooksKept: false,
    board: true,
    spectators: true,
    openHosting: { supported: true, enabled: false },
  });
  assert.deepEqual(coc7.entry, { api: "/coc7", web: "/coc" });
  assert.equal(broken.tables.generic, true);
  assert.match(refusedSdk.reason.message, /needs SDK 0\.4\.0; this server has /);
  assert.equal(refusedSdk.sdk, "0.4.0");
  // An entry that could not be loaded is named by its place in AGENCY_MODULES, never its path.
  assert.match(unloadable.reason.message, /Installed module 3 could not be loaded/);
  assert.ok(!JSON.stringify(list).includes("no-such-module"));
  assert.match(borrower.reason.message, /capability dice\.v1/);
  assert.match(outside.reason.message, /\/elsewhere outside its route prefixes/);
  assert.match(invalidKind.reason.message, /invalid tables\.generic\.kind/);
  assert.match(spectating.reason.message, /realtime\.spectators that is not a boolean/);
  // Only running modules negotiate and may be launched in.
  const protocol = data(await req("GET", "/protocol"));
  for (const capability of [
    "modules.v1",
    "modules.card-v1",
    "tables.generic-v1",
    "tables.scenario-studio-v1",
    "tables.scenario-resources-v1",
    "tables.scenario-releases-v1",
    "tables.scenario-adapters-v1",
    "tables.rule-sets-v1",
    "tables.multiclass-v1",
    "tables.features-v1",
    "tables.auto-combat-v1",
    "tables.tactical-v1",
    "tables.tactical-setup-v1",
    "tables.dice-bridge-v1",
    "tables.chat-v1",
    "dice-chat",
  ])
    assert.ok(protocol.capabilities.includes(capability), capability);
  assert.ok(!protocol.capabilities.includes("too-new"));
  assert.deepEqual(data(await req("GET", "/auth/me", gm.token)).canLaunch, ["coc7", "dice-chat"]);
  assert.deepEqual(data(await req("GET", "/auth/me", player.token)).canLaunch, ["dice-chat"]);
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
      installed: [createDiceChatModule({ seats: 2, peerHosting: false })],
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
        scene: null,
        faction: null,
        botPrivate: false,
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
        ["system", "跑团开始了！可以自由掷骰，或使用本桌角色卡上的快捷骰点。"],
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
          ? ["跑团开始了！可以自由掷骰，或使用本桌角色卡上的快捷骰点。", "你好", "欢迎", "标记"]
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
      installed: [createDiceChatModule({ peerHosting: false }), closed],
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
  "通用桌的权限：主持授权、别的模块的桌、模块只能在自己的桌上发系统消息；自带桌流程的模块没有平台聊天",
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
    // A module that runs its own tables in memory. The platform's chat is only at generic tables;
    // its rolls are read by its own adapter's rule (players and hosts, hosts for hosts' rolls).
    type Own = { id: string; hostId: string; playerIds: string[]; status: "active" | "ended" };
    const own = new Map<string, Own>();
    let ownCtx: ModuleContext | undefined;
    const ownChat = testModule("own-chat", {
      tables: { openHosting: false },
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

    // A module with its own tables: no platform chat or roll log there.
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
    fails(
      await req("POST", bt + "/messages", p1.token, { text: "自带的桌" }),
      404,
      "TABLE_CHAT_UNSUPPORTED",
    );
    fails(await req("GET", bt + "/rolls", gm.token), 404, "TABLE_CHAT_UNSUPPORTED");
    const boardRoll = data(
      await req("POST", "/dice/rolls", p1.token, {
        expression: "1d10",
        tableId: board.id,
        visibility: "table",
      }),
      201,
    ).id as string;
    // Read by its adapter's rule: its host and players; an observing platform GM does not.
    const observer = await account("perm-observer", "gm");
    assert.equal((await req("GET", "/dice/rolls/" + boardRoll, gm.token)).statusCode, 200);
    assert.equal((await req("GET", "/dice/rolls/" + boardRoll, observer.token)).statusCode, 404);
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

/**
 * Changes the next call of a driver method on one collection whose arguments match: holds it
 * until `open()` (or makes it fail, with `fail`). Every other call passes. The driver's classes are
 * shared by the whole test process, so the change is undone after the test.
 */
function driverStep(
  t: test.TestContext,
  method: "insertOne" | "updateOne" | "deleteOne" | "findOne",
  collection: string,
  options: { match?: (args: any[]) => boolean; fail?: boolean } = {},
) {
  const proto = Collection.prototype as any;
  const original = proto[method];
  const hold = gate();
  let reached = false;
  proto[method] = function (this: Collection, ...args: any[]) {
    if (!reached && this.collectionName === collection && (options.match?.(args) ?? true)) {
      reached = true;
      if (options.fail) return Promise.reject(new Error("Fixture: the database did not answer"));
      return hold.closed.then(() => original.apply(this, args));
    }
    return original.apply(this, args);
  };
  const restore = () => {
    proto[method] = original;
  };
  t.after(restore);
  return { open: hold.open, reached: () => reached, restore };
}

test(
  "发起通用桌的副本：第一份占用授权后、写入前到达的副本等它完成；换一个密码算另一项请求",
  { timeout: 120000 },
  async (t) => {
    const { req, data, fails, account, grants } = await serve(t, {
      modules: [],
      installed: [createDiceChatModule({ peerHosting: false })],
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
    let writes = 0,
      starts = 0,
      failNextWrite = false;
    grants.startTable = (user, module, tableId, write, written) => {
      starts++;
      return original.call(
        grants,
        user,
        module,
        tableId,
        async () => {
          writes++;
          if (failNextWrite) {
            failNextWrite = false;
            throw new Error("Fixture: the write's outcome is unknown");
          }
          const hold = holds.shift();
          if (hold) await hold.closed;
          return write();
        },
        written,
      );
    };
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

    // A write whose outcome is unknown keeps the operation's table id and the grant taken for it:
    // the retry writes that table with that grant, and the holder's other grant stays unused.
    for (let i = 0; i < 2; i++)
      data(
        await req("POST", "/grants", gm.token, { userId: holder.user.id, module: "dice-chat" }),
        201,
      );
    const unclear = { module: "dice-chat", title: "不明", operationId: randomUUID() };
    failNextWrite = true;
    fails(await create(unclear), 500, "INTERNAL_ERROR");
    const retried = data(await create(unclear), 201);
    const holderGrants = data(await req("GET", `/grants?userId=${holder.user.id}`, gm.token));
    assert.deepEqual(holderGrants.map((g: any) => g.state).sort(), [
      "active",
      "active",
      "available",
    ]);
    assert.ok(holderGrants.some((g: any) => g.usedTableId === retried.id && g.state === "active"));

    // An earlier attempt that finishes between a copy's look for its table and the copy's claim:
    // the copy looks again once it holds the claim, and starts nothing.
    const between = { module: "dice-chat", title: "之间", operationId: randomUUID() };
    const claiming = driverStep(t, "insertOne", "tableLaunches");
    const late = create(between);
    await waitUntil(claiming.reached, "the copy at its claim");
    const startsBefore = starts;
    const first2 = data(await create(between), 201);
    claiming.open();
    const late2 = await late;
    assert.equal(late2.statusCode, 200, late2.body);
    assert.equal(late2.json().data.id, first2.id);
    assert.equal(starts, startsBefore + 1, "only the first attempt started a table");
    claiming.restore();

    // Giving back the claim fails: the table is created all the same, and a replay reads it.
    const cleanup = { module: "dice-chat", title: "清理", operationId: randomUUID() };
    driverStep(t, "deleteOne", "tableLaunches", { fail: true });
    const cleaned = data(await req("POST", "/tables", gm.token, cleanup), 201);
    assert.equal(data(await req("POST", "/tables", gm.token, cleanup)).id, cleaned.id);
  },
);

test(
  "发言只在桌未结束、发言人仍在座时被接受，结束前已接受的先公开；结束后可重放；掷骰在换主持人后不被接受",
  { timeout: 120000 },
  async (t) => {
    const { req, data, fails, account, dice, db } = await serve(t, {
      modules: [],
      installed: [diceChat],
    });
    const gm = await account("race-gm", "gm");
    const player = await account("race-player");
    const heir = await account("race-heir"); // is granted the third table
    const table = async (title: string, start: boolean) => {
      const created = data(
        await req("POST", "/tables", gm.token, { module: "dice-chat", title }),
        201,
      );
      data(await req("POST", `/tables/${created.id}/join`, player.token, {}));
      if (start) data(await req("POST", `/tables/${created.id}/start`, gm.token));
      return "/tables/" + created.id;
    };
    const admitting = ([, update]: any[]) => !!update?.$push?._messages;
    // A post checks the table, then is admitted on it in one write requiring it still open and
    // its author still seated. That write is held while something else happens.
    const overtaken = async (
      at: string,
      who: Account,
      text: string,
      meanwhile: () => Promise<unknown>,
    ) => {
      const admission = driverStep(t, "updateOne", "genericTables", { match: admitting });
      const post = req("POST", at + "/messages", who.token, { text });
      await waitUntil(admission.reached, "the post before its admission");
      await meanwhile();
      admission.open();
      const answer = await post;
      admission.restore();
      assert.equal(await db.collection("tableMessages").countDocuments({ text }), 0);
      const doc = await db.collection("genericTables").findOne({ _id: at.slice(8) as any });
      assert.deepEqual(doc?._messages ?? [], []);
      return answer;
    };

    const ended = await table("结束", true);
    fails(
      await overtaken(ended, player, "结束后才接受", async () =>
        data(await req("POST", ended + "/end", gm.token)),
      ),
      409,
      "TABLE_ENDED",
    );
    const recruiting = await table("退出", false);
    fails(
      await overtaken(recruiting, player, "退出后才接受", async () =>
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
    fails(await overtaken(handed, gm, "交出去后才接受", handOver), 403, "TABLE_CHAT_FORBIDDEN");
    // Nothing overtaken: the post is accepted as usual.
    data(await req("POST", handed + "/messages", heir.token, { text: "新主持人" }), 201);

    // Admitted, then the table ends before the post publishes it: the end publishes it first, so
    // the history read right after the end already has it, and nothing appears after that.
    const closing = await table("结束前已接受", true);
    const operationId = randomUUID();
    const posted = { text: "结束前接受的发言", operationId };
    const publishing = driverStep(t, "updateOne", "tableMessages");
    const post = req("POST", closing + "/messages", player.token, posted);
    await waitUntil(publishing.reached, "the post between admission and publication");
    data(await req("POST", closing + "/end", gm.token));
    const afterEnd = data(await req("GET", closing + "/messages", gm.token)).items;
    assert.ok(
      afterEnd.some((m: any) => m.text === posted.text),
      "published by the end",
    );
    publishing.open();
    const answer = await post;
    assert.equal(answer.statusCode, 201, answer.body);
    publishing.restore();
    assert.deepEqual(
      data(await req("GET", closing + "/messages", gm.token)).items.map((m: any) => m.id),
      afterEnd.map((m: any) => m.id),
    );
    assert.equal(await db.collection("tableMessages").countDocuments({ text: posted.text }), 1);
    // A replay after the end answers with the message (the sender still reads the table); other
    // text under the same operation is refused.
    const replayed = data(await req("POST", closing + "/messages", player.token, posted));
    assert.equal(replayed.id, answer.json().data.id);
    fails(
      await req("POST", closing + "/messages", player.token, { ...posted, text: "改过" }),
      409,
      "TABLE_OPERATION_CONFLICT",
    );
    // Two copies of a post: the second, held before its admission, is admitted only after the
    // first was published. It adds nothing and answers with the first copy's message.
    const twice = await table("两份", true);
    const copy = { text: "只出现一次", operationId: randomUUID() };
    const secondAdmission = driverStep(t, "updateOne", "genericTables", { match: admitting });
    const second = req("POST", twice + "/messages", player.token, copy);
    await waitUntil(secondAdmission.reached, "the second copy before its admission");
    const firstCopy = data(await req("POST", twice + "/messages", player.token, copy), 201);
    secondAdmission.open();
    const secondCopy = await second;
    secondAdmission.restore();
    assert.equal(secondCopy.statusCode, 200, secondCopy.body);
    assert.deepEqual(secondCopy.json().data, firstCopy);
    assert.equal(await db.collection("tableMessages").countDocuments({ text: copy.text }), 1);
    // Someone who no longer reads the table gets no replay.
    const left = await table("退出后重放", false);
    const leftPost = { text: "走之前说的", operationId: randomUUID() };
    data(await req("POST", left + "/messages", player.token, leftPost), 201);
    data(await req("POST", left + "/leave", player.token));
    fails(
      await req("POST", left + "/messages", player.token, leftPost),
      403,
      "TABLE_CHAT_FORBIDDEN",
    );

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
    const seen: Record<string, GenericTableView> = {};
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
            seen["started " + table.title] = table;
          },
          async ended(_module: unknown, table: GenericTableView) {
            calls.push("ended " + table.title);
            seen["ended " + table.title] = table;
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
    // Each hook is told about the table as its own step left it.
    const { status, endedAt, version } = seen["started 顺序"];
    assert.deepEqual({ status, endedAt, version }, { status: "active", endedAt: null, version: 1 });
    assert.equal(seen["ended 顺序"].status, "ended");
    assert.equal(seen["ended 顺序"].version, 2);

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

test(
  "接管建桌：同一张桌可能还有别的写入时不退回授权；私人桌的重试必须带原密码",
  { timeout: 120000 },
  async (t) => {
    const { req, data, fails, account, grants, db } = await serve(t, {
      modules: [],
      installed: [createDiceChatModule({ peerHosting: false })],
    });
    const gm = await account("takeover-gm", "gm");
    const holder = await account("takeover-holder");
    const grant = () =>
      req("POST", "/grants", gm.token, { userId: holder.user.id, module: "dice-chat" });
    // Each call of startTable takes the next step: held until its gate opens, then the write
    // fails as refused by the database (`refused`), with an unknown outcome (`unknown`), or runs.
    type Step = { hold?: ReturnType<typeof gate>; fail?: "refused" | "unknown"; reached?: boolean };
    const steps: Step[] = [];
    const original = grants.startTable;
    grants.startTable = (user, module, tableId, write, written, options) => {
      const step = steps.shift() ?? {};
      return original.call(
        grants,
        user,
        module,
        tableId,
        async () => {
          step.reached = true;
          if (step.hold) await step.hold.closed;
          if (step.fail === "refused")
            throw new MongoServerError({ message: "Fixture: refused", code: 121 });
          if (step.fail === "unknown") throw new Error("Fixture: the write's outcome is unknown");
          return write();
        },
        written,
        options,
      );
    };
    t.after(() => {
      grants.startTable = original;
    });
    const create = (payload: object) => req("POST", "/tables", holder.token, payload);
    // The first attempt's lease runs out (it is slow): another attempt may take its claim over.
    const expire = (operationId: string) =>
      db
        .collection("tableLaunches")
        .updateOne(
          { _id: `${holder.user.id}:${operationId}` as any },
          { $set: { lease: new Date(0) } },
        );
    const available = async () =>
      data(await req("GET", `/grants?userId=${holder.user.id}`, gm.token)).filter(
        (g: any) => g.state === "available",
      ).length;

    // The attempt that took over is refused while the first attempt's write of the same table
    // is still under way: the grant is not given back, and the first attempt's table keeps it.
    data(await grant(), 201);
    const first: Step = { hold: gate() },
      second: Step = { fail: "refused" };
    steps.push(first, second);
    const body = { module: "dice-chat", title: "接管一", operationId: randomUUID() };
    const slow = create(body);
    await waitUntil(() => !!first.reached, "the first attempt at its write");
    await expire(body.operationId);
    assert.equal((await create(body)).statusCode, 500);
    first.hold!.open();
    const made = await slow;
    assert.equal(made.statusCode, 201, made.body);
    assert.equal(await available(), 0, "the one grant stays with the table");
    fails(await create({ module: "dice-chat", title: "白拿" }), 403, "TABLE_LAUNCH_FORBIDDEN");

    // The first attempt is refused while the attempt that took over is still writing: the first
    // is no longer the sole writer, so it does not give the grant back either.
    data(await grant(), 201);
    const firstAgain: Step = { hold: gate(), fail: "refused" },
      secondAgain: Step = { hold: gate() };
    steps.push(firstAgain, secondAgain);
    const body2 = { module: "dice-chat", title: "接管二", operationId: randomUUID() };
    const early = create(body2);
    await waitUntil(() => !!firstAgain.reached, "the first attempt at its write");
    await expire(body2.operationId);
    const late = create(body2);
    await waitUntil(() => !!secondAgain.reached, "the attempt that took over at its write");
    firstAgain.hold!.open();
    assert.equal((await early).statusCode, 500);
    secondAgain.hold!.open();
    assert.equal((await late).statusCode, 201);
    assert.equal(await available(), 0);

    // The first attempt is refused, and its give-back arrives only after an attempt that took its
    // claim over has written the table and confirmed the grant: the late give-back matches
    // nothing, because the grant record names the attempt that holds it.
    data(await grant(), 201);
    steps.push({ fail: "refused" }, {});
    const body3 = { module: "dice-chat", title: "迟到的返还", operationId: randomUUID() };
    const giveBack = driverStep(t, "updateOne", "hostGrants", {
      match: ([, update]) => "usedTableId" in (update?.$unset ?? {}),
    });
    const refusedRequest = create(body3);
    await waitUntil(giveBack.reached, "the first attempt's give-back");
    await expire(body3.operationId);
    const taken = data(await create(body3), 201);
    giveBack.open();
    assert.equal((await refusedRequest).statusCode, 500);
    giveBack.restore();
    assert.equal(await available(), 0, "the late give-back changed nothing");
    const holderGrants = data(await req("GET", `/grants?userId=${holder.user.id}`, gm.token));
    assert.ok(holderGrants.some((g: any) => g.usedTableId === taken.id && g.state === "active"));

    // The same, with the late give-back arriving while the takeover is still writing (its grant
    // taken over, not yet confirmed): it still matches nothing, and the takeover's table keeps it.
    data(await grant(), 201);
    const stillWriting: Step = { hold: gate() };
    steps.push({ fail: "refused" }, stillWriting);
    const body4 = { module: "dice-chat", title: "接管中", operationId: randomUUID() };
    const giveBack2 = driverStep(t, "updateOne", "hostGrants", {
      match: ([, update]) => "usedTableId" in (update?.$unset ?? {}),
    });
    const refused2 = create(body4);
    await waitUntil(giveBack2.reached, "the first attempt's give-back");
    await expire(body4.operationId);
    const takeover2 = create(body4);
    await waitUntil(() => !!stillWriting.reached, "the takeover at its write");
    giveBack2.open();
    assert.equal((await refused2).statusCode, 500);
    giveBack2.restore();
    stillWriting.hold!.open();
    assert.equal((await takeover2).statusCode, 201);
    assert.equal(await available(), 0, "the give-back did not free the takeover's grant");

    // The first attempt's write lands only after a takeover created the table and someone joined:
    // its insert finds the table there. It answers as a replay (200) with the table as stored,
    // and the platform's record keeps the players.
    data(await grant(), 201);
    const behind: Step = { hold: gate() };
    steps.push(behind, {});
    const body5 = { module: "dice-chat", title: "后到的写入", operationId: randomUUID() };
    const behindRequest = create(body5);
    await waitUntil(() => !!behind.reached, "the first attempt at its write");
    await expire(body5.operationId);
    const ahead = data(await create(body5), 201);
    data(await req("POST", `/tables/${ahead.id}/join`, gm.token, {}));
    behind.hold!.open();
    const behindAnswer = await behindRequest;
    assert.equal(behindAnswer.statusCode, 200, behindAnswer.body);
    const answered = behindAnswer.json().data;
    assert.equal(answered.id, ahead.id);
    assert.equal(answered.version, 1);
    assert.deepEqual(
      answered.players.map((p: any) => p.id),
      [gm.user.id],
    );
    const record = await db.collection("tables").findOne({ _id: ahead.id as any });
    assert.deepEqual(record?.participantIds, [gm.user.id]);
    assert.equal(await available(), 0);

    // A creation whose table is written, paused before its record is synced (at confirming its
    // grant), while a player joins: the creation's late sync of version 0 does not replace the
    // record of version 1.
    data(await grant(), 201);
    const confirming = driverStep(t, "updateOne", "hostGrants", {
      match: ([, update]) =>
        "pending" in (update?.$unset ?? {}) && !("usedTableId" in (update?.$unset ?? {})),
    });
    const pausedRequest = create({ module: "dice-chat", title: "迟到的同步" });
    await waitUntil(confirming.reached, "the creation at confirming its grant");
    const pausedId = (await db.collection("genericTables").findOne({ title: "迟到的同步" }))
      ?._id as unknown as string;
    data(await req("POST", `/tables/${pausedId}/join`, gm.token, {}));
    confirming.open();
    assert.equal((await pausedRequest).statusCode, 201);
    confirming.restore();
    const synced = await db.collection("tables").findOne({ _id: pausedId as any });
    assert.deepEqual(synced?.participantIds, [gm.user.id]);
    assert.equal(synced?.sourceVersion, 1);

    // The grant service on its own, for callers that do not say who else may write: a retry
    // refused by the database never gives back the grant an earlier attempt took for its table.
    data(await grant(), 201);
    const tableId = randomUUID();
    const user = { ...holder.user, email: "takeover-holder@generic.test", role: "player" as const };
    const noTable = async () => false;
    await assert.rejects(
      original.call(
        grants,
        user,
        "dice-chat",
        tableId,
        async () => {
          throw new Error("Fixture: unknown outcome");
        },
        noTable,
      ),
    );
    await assert.rejects(
      original.call(
        grants,
        user,
        "dice-chat",
        tableId,
        async () => {
          throw new MongoServerError({ message: "Fixture: refused", code: 121 });
        },
        noTable,
      ),
    );
    assert.equal(await available(), 0, "the earlier attempt's grant stays taken");

    // An unknown outcome on a private table: the retry must bring the same password.
    data(await grant(), 201);
    steps.push({ fail: "unknown" });
    const secret = {
      module: "dice-chat",
      title: "私人",
      password: "first-pw",
      operationId: randomUUID(),
    };
    assert.equal((await create(secret)).statusCode, 500);
    fails(await create({ ...secret, password: "other-pw" }), 409, "TABLE_OPERATION_CONFLICT");
    const { password: _password, ...noPassword } = secret;
    fails(await create(noPassword), 409, "TABLE_OPERATION_CONFLICT");
    const kept = data(await create(secret), 201);
    data(await req("POST", `/tables/${kept.id}/join`, gm.token, { password: "first-pw" }));
    assert.equal(await available(), 0);
  },
);

test(
  "同编号的两份发言正文不同时冲突；获准但未公开的消息在重放时补发",
  { timeout: 120000 },
  async (t) => {
    const { req, data, fails, account, db } = await serve(t, {
      modules: [],
      installed: [diceChat],
    });
    const gm = await account("copy-gm", "gm");
    const player = await account("copy-player");
    const created = data(
      await req("POST", "/tables", gm.token, { module: "dice-chat", title: "副本发言" }),
      201,
    );
    const at = "/tables/" + created.id;
    data(await req("POST", at + "/join", player.token, {}));
    data(await req("POST", at + "/start", gm.token));
    const say = (payload: object) => req("POST", at + "/messages", player.token, payload);
    const history = async () =>
      data(await req("GET", at + "/messages?limit=100", gm.token)).items.map((m: any) => m.text);

    // Two copies with other text, both past their first look: the one held before its admission
    // is admitted only after the other was published, and is refused, not answered 200.
    const operationId = randomUUID();
    const held = driverStep(t, "updateOne", "genericTables", {
      match: ([, update]) => !!update?.$push?._messages,
    });
    const second = say({ text: "乙", operationId });
    await waitUntil(held.reached, "the second copy before its admission");
    const firstCopy = data(await say({ text: "甲", operationId }), 201);
    held.open();
    const answer = await second;
    held.restore();
    fails(answer, 409, "TABLE_OPERATION_CONFLICT");
    assert.deepEqual(
      (await history()).filter((text: string) => text === "甲" || text === "乙"),
      ["甲"],
    );
    assert.equal(firstCopy.text, "甲");

    // A copy whose admission fails because the first copy was admitted meanwhile, and whose look
    // at the table comes just after the first copy was published: it looks in the chat again.
    const raced = { text: "同一句", operationId: randomUUID() };
    const copyAdmission = driverStep(t, "updateOne", "genericTables", {
      match: ([, update]) => !!update?.$push?._messages,
    });
    const copyRequest = say(raced);
    await waitUntil(copyAdmission.reached, "the copy before its admission");
    const firstPublication = driverStep(t, "updateOne", "tableMessages");
    const firstRequest = say(raced);
    await waitUntil(firstPublication.reached, "the first copy before its publication");
    const copyLook = driverStep(t, "findOne", "genericTables", {
      match: ([filter]) => !!filter?.["_messages._id"],
    });
    copyAdmission.open();
    await waitUntil(copyLook.reached, "the copy looking at the table");
    firstPublication.open();
    const firstAnswer = await firstRequest;
    assert.equal(firstAnswer.statusCode, 201, firstAnswer.body);
    copyLook.open();
    const copyAnswer = await copyRequest;
    assert.equal(copyAnswer.statusCode, 200, copyAnswer.body);
    assert.equal(copyAnswer.json().data.id, firstAnswer.json().data.id);
    for (const step of [copyAdmission, firstPublication, copyLook]) step.restore();

    // Admitted while the chat's store fails: the post answers 201, the history lacks it until
    // the store is back, and a replay then publishes it.
    const proto = Collection.prototype as any;
    const updateOne = proto.updateOne;
    let failing = true;
    proto.updateOne = function (this: Collection, ...args: any[]) {
      if (failing && this.collectionName === "tableMessages")
        return Promise.reject(new Error("Fixture: the chat's store is down"));
      return updateOne.apply(this, args);
    };
    t.after(() => {
      proto.updateOne = updateOne;
    });
    const pending = { text: "暂存", operationId: randomUUID() };
    const posted = data(await say(pending), 201);
    assert.ok(!(await history()).includes("暂存"));
    assert.equal(data(await say(pending)).id, posted.id, "a replay while the store is down");
    assert.ok(!(await history()).includes("暂存"));
    failing = false;
    assert.equal(data(await say(pending)).id, posted.id);
    assert.ok((await history()).includes("暂存"), "the replay published it");
    assert.equal(await db.collection("tableMessages").countDocuments({ text: "暂存" }), 1);

    // The post's own publication hits two short failures reading the table: it is retried in the
    // background and appears without any replay. (On a table of its own: the retries scheduled
    // above publish whatever their table still holds.)
    const quiet = data(
      await req("POST", "/tables", gm.token, { module: "dice-chat", title: "后台补发" }),
      201,
    );
    data(await req("POST", `/tables/${quiet.id}/join`, player.token, {}));
    data(await req("POST", `/tables/${quiet.id}/start`, gm.token));
    const quietHistory = async () =>
      data(await req("GET", `/tables/${quiet.id}/messages?limit=100`, gm.token)).items.map(
        (m: any) => m.text,
      );
    const findOne = proto.findOne;
    let hiccups = 2;
    proto.findOne = function (this: Collection, ...args: any[]) {
      const [filter, options] = args;
      const projection = options?.projection ?? {};
      if (
        hiccups > 0 &&
        this.collectionName === "genericTables" &&
        !filter?.["_messages._id"] &&
        (projection._messages === 1 || projection.module === 1)
      ) {
        hiccups--;
        return Promise.reject(new Error("Fixture: a short failure"));
      }
      return findOne.apply(this, args);
    };
    t.after(() => {
      proto.findOne = findOne;
    });
    data(
      await req("POST", `/tables/${quiet.id}/messages`, player.token, { text: "稍后出现" }),
      201,
    );
    const until = Date.now() + 8000;
    while (!(await quietHistory()).includes("稍后出现")) {
      if (Date.now() > until) throw new Error("timed out waiting for the background publication");
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    assert.equal(hiccups, 0);
  },
);

test(
  "平台记录：版本只护住当前状态，参与历史总会合并；并发的首次同步留下新版本",
  { timeout: 120000 },
  async (t) => {
    const { tables } = await serve(t, { modules: [], installed: [diceChat] });
    const base = {
      module: "dice-chat",
      kind: "session",
      status: "recruiting" as const,
      hostIds: ["host"],
      createdBy: "host",
      createdAt: new Date(),
    };
    // A module that keeps versions and lists no `playedIds`: the view after a leave (version 2)
    // arrives before the view after the join (version 1). The record keeps version 2's state and
    // still remembers who played.
    const id = randomUUID();
    await tables.sync({ ...base, id, title: "离开后", participantIds: [], version: 2 });
    const record = await tables.sync({
      ...base,
      id,
      title: "加入后",
      status: "active",
      participantIds: ["player"],
      version: 1,
    });
    assert.deepEqual(
      {
        title: record.title,
        status: record.status,
        participantIds: record.participantIds,
        sourceVersion: record.sourceVersion,
        participantHistory: record.participantHistory,
      },
      {
        title: "离开后",
        status: "recruiting",
        participantIds: [],
        sourceVersion: 2,
        participantHistory: ["player"],
      },
    );

    // First syncs of two versions at once, for many tables: version 2 is what stays.
    const ids = Array.from({ length: 60 }, () => randomUUID());
    await Promise.all(
      ids.flatMap((tableId) => [
        tables.sync({ ...base, id: tableId, title: "旧", participantIds: ["old"], version: 1 }),
        tables.sync({ ...base, id: tableId, title: "新", participantIds: ["new"], version: 2 }),
      ]),
    );
    for (const tableId of ids) {
      const stored = await tables.collection.findOne({ _id: tableId });
      assert.equal(stored?.sourceVersion, 2, tableId);
      assert.deepEqual(stored?.participantIds, ["new"]);
      assert.deepEqual([...(stored?.participantHistory ?? [])].sort(), ["new", "old"]);
    }

    // Views without a version (Triangle Agency, CoC7) set the state every time, as before.
    const plain = randomUUID();
    await tables.sync({ ...base, id: plain, title: "一", participantIds: ["a"] });
    const second = await tables.sync({ ...base, id: plain, title: "二", participantIds: ["b"] });
    assert.deepEqual([second.title, second.participantIds], ["二", ["b"]]);
    assert.equal(second.sourceVersion, undefined);
  },
);

test(
  "模块的上下文不交出平台集合；ctx.tables.involving／find 只给通用桌流程里还在的本模块桌",
  { timeout: 120000 },
  async (t) => {
    const contexts = new Map<string, ModuleContext>();
    const capture = (id: string, extra: Partial<AnyModule> = {}) =>
      testModule(id, {
        ...extra,
        async register(ctx: ModuleContext) {
          contexts.set(id, ctx);
          return {};
        },
      });
    const flow = { openHosting: false, peerHosting: true, generic: {} };
    const { req, data, account, db } = await serve(t, {
      modules: [],
      installed: [
        capture("flow-a", { tables: flow }),
        capture("flow-b", { tables: flow }),
        capture("own-tables"),
      ],
    });

    // No service on the context hands a module a platform collection (AGENTS.md: a module reads
    // and writes only its own, through ctx.storage). Before SDK 0.3.0 ctx.tables.collection was
    // the platform's table registry and ctx.grants.collection its host grants.
    assert.equal(contexts.size, 3);
    for (const [id, ctx] of contexts)
      for (const name of [
        "tables",
        "grants",
        "dice",
        "chat",
        "sheets",
        "accounts",
        "realtime",
        "mail",
        "announcements",
      ] as const) {
        const service = ctx[name] as unknown as Record<string, unknown>;
        assert.equal("collection" in service, false, `${id}: ctx.${name}.collection`);
        for (const [key, value] of Object.entries(service))
          assert.equal(value instanceof Collection, false, `${id}: ctx.${name}.${key}`);
      }

    const alice = await account("involving-alice");
    const bob = await account("involving-bob");
    const userOf = (a: Account) =>
      ({ ...a.user, email: "", role: "player" }) as Parameters<
        ModuleContext["tables"]["involving"]
      >[0];
    const create = async (module: string, title: string) =>
      data(await req("POST", "/tables", alice.token, { module, title }), 201).id as string;
    const kept = await create("flow-a", "开着的桌");
    const ended = await create("flow-a", "结束的桌");
    const left = await create("flow-a", "退出过的桌");
    const elsewhere = await create("flow-b", "别的模块的桌");
    data(await req("POST", `/tables/${kept}/join`, bob.token, {}));
    data(await req("POST", `/tables/${left}/join`, bob.token, {}));
    data(await req("POST", `/tables/${left}/leave`, bob.token, {}));
    data(await req("POST", `/tables/${ended}/end`, alice.token, {}));
    // A registry record of a table the generic flow no longer has (a cleanup that deleted only
    // the table): GET /tables/{id} does not find it, so neither do the module's queries.
    const orphan = randomUUID();
    await db.collection("tables").insertOne({
      _id: orphan as any,
      module: "flow-a",
      kind: "table",
      title: "孤儿记录",
      status: "active",
      hostIds: [alice.user.id],
      participantIds: [bob.user.id],
      participantHistory: [bob.user.id],
      createdBy: alice.user.id,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    assert.equal((await req("GET", `/tables/${orphan}`, alice.token)).statusCode, 404);

    const a = contexts.get("flow-a")!.tables;
    const mine = await a.involving(userOf(alice));
    assert.deepEqual(mine.map((e) => e.table.title).sort(), ["开着的桌", "结束的桌", "退出过的桌"]);
    assert.ok(mine.every((e) => e.access.host && e.table.module === "flow-a"));
    assert.equal(mine.find((e) => e.table.id === ended)?.table.status, "ended");
    // Most recently changed first.
    const changedAt = mine.map((e) => e.table.updatedAt.getTime());
    assert.deepEqual(
      changedAt,
      [...changedAt].sort((x, y) => y - x),
    );
    const bobs = new Map((await a.involving(userOf(bob))).map((e) => [e.table.id, e.access]));
    assert.deepEqual([...bobs.keys()].sort(), [kept, left].sort());
    assert.deepEqual([bobs.get(kept)?.member, bobs.get(kept)?.played], [true, true]);
    assert.deepEqual([bobs.get(left)?.member, bobs.get(left)?.played], [false, true]);
    assert.equal((await a.involving(userOf(alice), { limit: 1 })).length, 1);
    await assert.rejects(a.involving(userOf(alice), { limit: 0 }));
    await assert.rejects(a.involving(userOf(alice), { limit: 1001 }));

    const found = await a.find(userOf(bob), [kept, kept, orphan, elsewhere, "not-a-table"]);
    assert.deepEqual(
      found.map((e) => [e.table.id, e.access.member, e.access.host]),
      [[kept, true, false]],
    );
    assert.deepEqual(await a.find(userOf(bob), []), []);
    const b = contexts.get("flow-b")!.tables;
    assert.deepEqual(
      (await b.find(userOf(alice), [kept, elsewhere])).map((e) => e.table.id),
      [elsewhere],
    );

    // A module that runs its own tables keeps them in its own collections.
    const own = contexts.get("own-tables")!.tables;
    await assert.rejects(own.involving(userOf(alice)), /runs its own tables/);
    await assert.rejects(own.find(userOf(alice), [kept]), /runs its own tables/);
  },
);

test("桌音乐声明：自管桌和通用桌都须显式开启，不继承通用组件的默认值", () => {
  for (const generic of [undefined, {}]) {
    assert.equal(resolveTableFeatures({ generic }).music, false);
    for (const music of [false, true]) {
      const features = tableFeaturesSchema.parse({ music });
      assert.equal(resolveTableFeatures({ generic, features }).music, music);
    }
  }
  assert.equal(tableFeaturesSchema.safeParse({ music: "true" }).success, false);
});

test("独立组件：自管桌复用聊天、规则书、线索板和 NPC 自律，通用桌可单独关闭", async (t) => {
  let own!: ModuleContext;
  let plain!: ModuleContext;
  const id = randomUUID();
  let hostId = "",
    playerId = "";
  let ended = false;
  const projection = () => ({
    id,
    module: "adventure",
    kind: "scene",
    title: "共用工具",
    status: ended ? ("ended" as const) : ("active" as const),
    hostIds: [hostId],
    participantIds: [playerId],
    createdBy: hostId,
    createdAt: new Date(0),
  });
  const { req, data, fails, account, connect, db } = await serve(t, {
    modules: [],
    installed: [
      testModule("adventure", {
        tables: {
          openHosting: false,
          features: { chat: true, board: true, rulebooks: true, autoCombat: true },
        },
        async register(ctx) {
          own = ctx;
          ctx.tables.registerModule({
            load: async (key) => (key === id ? projection() : null),
            transferHost: async () => "missing",
          });
        },
      }),
      testModule("plain", {
        tables: { openHosting: false, generic: {}, features: { chat: false, rulebooks: false } },
        async register(ctx) {
          plain = ctx;
        },
      }),
      ...[
        { board: "false" },
        { unknown: true },
        { music: "true" },
        { tacticalMap: "true" },
        null,
        [],
      ].map((features, i) =>
        testModule(`invalid-${i}`, { tables: { openHosting: false, features: features as any } }),
      ),
    ],
  });
  const gm = await account("components-gm", "gm");
  const player = await account("components-player");
  const outsider = await account("components-outsider");
  hostId = gm.user.id;
  playerId = player.user.id;
  const list = data(await req("GET", "/modules", player.token)).modules;
  assert.deepEqual(
    list.map((m: any) => m.state),
    ["running", "running", ...Array(6).fill("refused")],
  );
  for (const m of list.slice(2)) {
    assert.equal(m.reason.code, "MODULE_INVALID");
    assert.match(m.reason.message, /tables.features/);
    assert.ok(Object.values(m.tables.features).every((v) => v === false));
  }
  assert.equal(plain.autoCombat, undefined);
  assert.ok(own.autoCombat);
  assert.equal(own.autoCombat.line("attack", { attack: "来自其他模块" }), "来自其他模块");
  assert.equal(
    await own.autoCombat.drain(0, {
      running: () => true,
      prepare: async (value) => value,
      decide: (value) => (value === 0 ? "collect" : null),
      apply: (_value, action) => {
        assert.equal(action, "collect");
      },
      save: async (value) => value + 1,
    }),
    1,
  );
  const at = `/tables/${id}`;
  fails(await req("GET", at, gm.token), 404, "TABLE_NOT_FOUND");
  const client = await connect(player);
  assert.ok((await client.join(id)).ok);
  const message = { text: "钟楼", operationId: randomUUID() };
  const copies = await Promise.all(
    [1, 2].map(() => req("POST", at + "/messages", player.token, message)),
  );
  assert.deepEqual(copies.map((r) => r.statusCode).sort(), [200, 201]);
  await waitUntil(() => client.messages.length === 1, "custom table chat push");
  await own.chat.system(id, "开场");
  assert.equal(data(await req("GET", at + "/messages", gm.token)).items.length, 2);
  fails(
    await req("POST", at + "/messages", player.token, { ...message, text: "换了内容" }),
    409,
    "TABLE_OPERATION_CONFLICT",
  );
  data(await req("GET", at + "/rolls", player.token));
  data(await req("PUT", at + "/board/lock", gm.token, { locked: true }));
  assert.equal(data(await req("GET", at + "/board", player.token)).locked, true);
  const book = { title: "开场", markdown: "第一章" };
  fails(
    await req("POST", at + "/rulebooks/markdown", player.token, book),
    403,
    "TABLE_HOST_REQUIRED",
  );
  data(await req("POST", at + "/rulebooks/markdown", gm.token, book), 201);
  assert.equal(data(await req("GET", at + "/rulebooks", player.token)).length, 1);
  for (const suffix of ["/board", "/rulebooks", "/messages", "/rolls"])
    fails(await req("GET", at + suffix, outsider.token), 403, "TABLE_READ_FORBIDDEN");
  assert.equal(await db.collection("genericTables").countDocuments(), 0);
  // The live adapter, not a stale synchronized seat, decides whether someone still plays.
  const former = playerId;
  playerId = randomUUID();
  fails(
    await req("POST", at + "/messages", player.token, { text: "已经离桌" }),
    403,
    "TABLE_CHAT_FORBIDDEN",
  );
  fails(await req("GET", at + "/board", player.token), 403, "TABLE_READ_FORBIDDEN");
  playerId = former;
  // Simulate a stop between admission and publication. The projection returned through the
  // SDK must not expose pending messages, and ending must finish publishing them.
  const pending = {
    _id: randomUUID(),
    module: "adventure",
    tableId: id,
    authorId: playerId,
    kind: "text",
    text: "尾声",
    createdAt: new Date(),
    attempt: randomUUID(),
  };
  await db.collection<any>("tables").updateOne({ _id: id }, { $push: { _messages: pending } });
  assert.ok(!("_messages" in (await own.tables.get(id))!));
  assert.ok(!("_messages" in (await own.tables.sync(projection()))));
  ended = true;
  await own.tables.sync(projection());
  assert.ok(
    data(await req("GET", at + "/messages", player.token)).items.some(
      (m: any) => m.id === pending._id,
    ),
  );
  assert.deepEqual(data(await req("GET", at + "/rulebooks", gm.token)), []);
  fails(await req("POST", at + "/messages", player.token, { text: "迟到" }), 409, "TABLE_ENDED");
  data(await req("POST", at + "/messages", player.token, message));
  fails(await req("PUT", at + "/board/lock", gm.token, { locked: false }), 409, "TABLE_STATUS");
  const generic = data(
    await req("POST", "/tables", gm.token, { module: "plain", title: "只用线索板" }),
    201,
  );
  const path = `/tables/${generic.id}`;
  data(await req("GET", path + "/board", gm.token));
  fails(await req("GET", path + "/messages", gm.token), 404, "TABLE_CHAT_UNSUPPORTED");
  fails(await req("GET", path + "/rolls", gm.token), 404, "TABLE_CHAT_UNSUPPORTED");
  fails(await req("GET", path + "/rulebooks", gm.token), 404, "TABLE_RULEBOOKS_UNSUPPORTED");
  await assert.rejects(plain.chat.system(generic.id, "隐藏"), /does not use/);
});

test("dice bridge runs with an opted-in third-party module and no dice-chat installation", async (t) => {
  let bridge: ModuleContext["diceBridge"];
  const enabled = testModule("club", {
    capabilities: ["club.dice-bridge-v1"],
    tables: { openHosting: false, generic: {} },
    async register(ctx: ModuleContext) {
      bridge = ctx.diceBridge;
      return {};
    },
  });
  const disabled = testModule("quiet", { tables: { openHosting: false, generic: {} } });
  const { app, req, data, account, fails } = await serve(t, {
    modules: [],
    installed: [enabled, disabled],
  });
  assert.ok(bridge);
  const gm = await account("clubkeeper", "gm");
  const make = async (module: string) =>
    data(await req("POST", "/tables", gm.token, { module, title: module }), 201).id;
  const tableId = await make("club");
  const quiet = await make("quiet");
  const bridgeId = randomUUID(),
    bridgeToken = "b".repeat(43);
  data(
    await req("POST", "/dice-bridge/bots", gm.token, {
      scope: "personal",
      package: {
        format: "agencyos.dice-connection/v1",
        mode: "onebot",
        bridgeId,
        bridgeToken,
        name: "Club",
      },
    }),
    201,
  );
  fails(
    await req("PUT", `/dice-bridge/tables/${quiet}/bot`, gm.token, { botId: bridgeId }),
    404,
    "TABLE_NOT_FOUND",
  );
  assert.equal(await bridge.active(tableId), false);
  data(await req("PUT", `/dice-bridge/tables/${tableId}/bot`, gm.token, { botId: bridgeId }));
  assert.equal(await bridge.active(tableId), true);
  assert.equal(await bridge.active(quiet), false);
  data(await req("POST", `/tables/${tableId}/messages`, gm.token, { text: "/rh d6" }), 201);
  const inbox = data(
    await app.inject({
      url: `/api/v1/dice-bridge/bridges/${bridgeId}/inbox`,
      headers: { "x-dice-bridge-token": bridgeToken },
    }),
  );
  assert.equal(inbox.message.tableId, tableId);
  assert.equal(inbox.message.text, "/rh d6");
});

test(
  "HTTP tactical events: recruiting preview is isolated, blocked runs do not starve, and action versions stay current",
  { timeout: 120000 },
  async (t) => {
    const tactical = testModule("event-table", {
      tables: { openHosting: false, generic: {}, features: { tacticalMap: true } },
    });
    const { req, data, fails, account } = await serve(t, { modules: [], installed: [tactical] });
    const gm = await account("event-gm", "gm");
    const player = await account("event-player");
    const table = data(
      await req("POST", "/tables", gm.token, { module: "event-table", title: "事件状态" }),
      201,
    );
    const tablePath = "/tables/" + table.id;
    data(await req("POST", tablePath + "/join", player.token, {}));

    const mapAction = async (action: object) => {
      const current = data(await req("GET", tablePath + "/tactical", gm.token));
      return data(
        await req("POST", tablePath + "/tactical", gm.token, {
          version: current.version,
          action,
        }),
      );
    };
    const initial = data(await req("GET", tablePath + "/tactical", gm.token));
    const settings = { ...initial.settings, enabled: true };
    await mapAction({ op: "settings", settings });
    const blank = Array(25).fill(0);
    await mapAction({
      op: "publish",
      scenes: [
        {
          id: "hall",
          name: "Hall",
          width: 5,
          height: 5,
          ground: blank,
          rugs: blank,
          objects: blank,
          props: blank,
          blocked: blank,
        },
      ],
    });
    const map = data(await req("GET", tablePath + "/tactical", gm.token));
    const playerCard = map.cards.find((card: any) => card.owner === player.user.id);
    assert.ok(playerCard);
    await mapAction({ op: "deploy", id: playerCard.id, scene: "hall", x: 1, y: 1 });

    const variables = data(
      await req("PUT", tablePath + "/tactical-variables", gm.token, {
        revision: 0,
        utcOffsetMinutes: 0,
        variables: [{ id: "count", name: "Count", scope: "global", type: "int", initialValue: 0 }],
      }),
    );
    const eventState = data(
      await req("PUT", tablePath + "/tactical-events", gm.token, {
        revision: variables.revision,
        events: [
          {
            id: "waiting",
            title: "Waiting",
            audience: { kind: "host" },
            triggers: [{ id: "manual", type: "manual" }],
            steps: [{ id: "dialogue", kind: "presentation", text: "A prior event waits." }],
          },
          {
            id: "witnessed",
            title: "Witnessed",
            audience: { kind: "witnesses", scene: "hall", x: 2, y: 1 },
            triggers: [{ id: "manual", type: "manual" }],
            steps: [
              {
                id: "increment",
                kind: "variable",
                variable: "count",
                operation: { type: "add", amount: 1 },
              },
              { id: "notice", kind: "presentation", text: "A witness sees the event." },
            ],
          },
          {
            id: "preview",
            title: "Preview",
            audience: { kind: "host" },
            triggers: [{ id: "entry", type: "enter_zone", scene: "hall", x: 3, y: 1, radius: 0 }],
            steps: [
              {
                id: "condition",
                kind: "condition",
                branches: [
                  {
                    id: "early",
                    condition: { op: "compare", variable: "round", comparator: "lte", value: 20 },
                    steps: [
                      {
                        id: "preview-increment",
                        kind: "variable",
                        variable: "count",
                        operation: { type: "add", amount: 10 },
                      },
                      {
                        id: "weather",
                        kind: "tactical_action",
                        action: { op: "weather", scene: "hall", weather: "rain", effect: "flash" },
                      },
                    ],
                  },
                ],
              },
              { id: "finish", kind: "presentation", text: "Preview finished." },
            ],
          },
          {
            id: "teleport-witness",
            title: "Teleport witness",
            audience: { kind: "witnesses", scene: "hall", x: 2, y: 1 },
            triggers: [{ id: "teleport", type: "teleport" }],
            steps: [],
          },
          {
            id: "round-witness",
            title: "Round witness",
            audience: { kind: "witnesses", scene: "hall", x: 2, y: 1 },
            triggers: [{ id: "round", type: "round", round: 1 }],
            steps: [],
          },
          {
            id: "invalid-action",
            title: "Invalid action",
            audience: { kind: "host" },
            triggers: [{ id: "manual", type: "manual" }],
            steps: [
              {
                id: "invalid-portal",
                kind: "tactical_action",
                action: { op: "portal", id: playerCard.id },
              },
            ],
          },
        ],
      }),
    );
    assert.equal(eventState.revision, variables.revision + 1);

    const beforePreview = data(await req("GET", tablePath + "/tactical", gm.token));
    const preview = data(
      await req("POST", tablePath + "/tactical-events/preview", gm.token, {
        version: beforePreview.version,
        action: { op: "move", id: playerCard.id, scene: "hall", x: 3, y: 1 },
      }),
    );
    assert.equal(preview.preview, true);
    assert.equal(preview.tactical.scenes[0].weather, "rain");
    assert.equal(
      preview.events.runs.find((run: any) => run.eventId === "preview").status,
      "completed",
    );
    assert.equal(
      data(await req("GET", tablePath + "/tactical", gm.token)).version,
      beforePreview.version,
    );
    const afterPreview = data(await req("GET", tablePath + "/tactical-variables", gm.token));
    assert.equal(afterPreview.globalValues.count, 0);
    assert.equal(data(await req("GET", tablePath + "/tactical-events", gm.token)).runs.length, 0);

    data(await req("POST", tablePath + "/start", gm.token, {}));
    const invalidAction = data(
      await req("POST", tablePath + "/tactical-events/invalid-action/trigger", gm.token, {
        revision: eventState.revision,
        triggerId: "manual",
      }),
    );
    assert.equal(
      invalidAction.runs.find((run: any) => run.eventId === "invalid-action").status,
      "paused",
    );
    const startedEvents = data(await req("GET", tablePath + "/tactical-events", gm.token));
    const first = data(
      await req("POST", tablePath + "/tactical-events/waiting/trigger", gm.token, {
        revision: startedEvents.revision,
        triggerId: "manual",
      }),
    );
    const second = data(
      await req("POST", tablePath + "/tactical-events/witnessed/trigger", gm.token, {
        revision: first.revision,
        triggerId: "manual",
      }),
    );
    assert.equal(second.runs.find((run: any) => run.eventId === "waiting").status, "running");
    assert.equal(second.runs.find((run: any) => run.eventId === "witnessed").status, "running");
    assert.equal(
      data(await req("GET", tablePath + "/tactical-variables", gm.token)).globalValues.count,
      1,
    );
    fails(
      await req("GET", tablePath + "/tactical-variables", player.token),
      403,
      "TACTICAL_FORBIDDEN",
    );
    const playerEvents = data(await req("GET", tablePath + "/tactical-events", player.token));
    assert.ok(JSON.stringify(playerEvents).includes("A witness sees the event."));
    assert.ok(!JSON.stringify(playerEvents).includes("A prior event waits."));

    const beforeMove = data(await req("GET", tablePath + "/tactical", gm.token));
    const moved = data(
      await req("POST", tablePath + "/tactical", gm.token, {
        version: beforeMove.version,
        action: { op: "move", id: playerCard.id, scene: "hall", x: 3, y: 1 },
      }),
    );
    const afterMove = data(await req("GET", tablePath + "/tactical", gm.token));
    assert.equal(afterMove.version, moved.version);
    assert.equal(afterMove.scenes[0].weather, "rain");
    assert.equal(
      data(
        await req("POST", tablePath + "/tactical", gm.token, {
          version: moved.version,
          action: { op: "weather", scene: "hall", weather: "clear", effect: "none" },
        }),
      ).version,
      moved.version + 1,
    );
  },
);
