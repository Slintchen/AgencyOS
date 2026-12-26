import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { Collection, MongoClient } from "mongodb";
import { buildApp, type AppOptions } from "../src/app.js";
import { bundledModules } from "../src/modules.js";
import { hashPassword } from "../src/platform/accounts.js";
import { sheetsOf } from "../src/platform/modules.js";
import { sheetMigrationReport } from "../src/platform/sheet-migration.js";
import { moduleStorage } from "../src/platform/storage.js";
import {
  createSheetStore,
  defineModule,
  sdkVersion,
  type AnyModule,
  type ModuleSheets,
  type SheetActionCall,
  type SheetDeclaration,
  type SheetPlatform,
  type SheetProvider,
  type SheetView,
} from "../src/sdk/index.js";

// Sheets kept by their rules modules (SDK 0.3.0, phase 4-2b): the move of the platform's
// collection `sheets` into each module's own when it starts, a module serving its sheets itself,
// hosts seating their own sheets as NPCs, and what a table keeps of its sheets when it ends. The
// rules of who reads and changes which field are those of sheets.test.ts, which now runs on the
// SDK's default implementation.
const mongoUri = process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017";
/**
 * `mongoUri` naming the database `name`, whatever database and options it names itself (a seed
 * list of several hosts included, which `URL` does not parse).
 */
const uriOf = (name: string) => {
  const at = mongoUri.indexOf("?");
  const [base, options] = at < 0 ? [mongoUri, ""] : [mongoUri.slice(0, at), mongoUri.slice(at)];
  const hosts = /^mongodb(?:\+srv)?:\/\/[^/]*/.exec(base);
  assert.ok(hosts, "TEST_MONGODB_URI is not a MongoDB connection string");
  return `${hosts[0]}/${name}${options}`;
};
const password = "module-sheets-password";

type Account = { token: string; user: { id: string; displayName: string } };

async function serve(
  t: test.TestContext,
  options: AppOptions,
  { dbName, keep = false }: { dbName?: string; keep?: boolean } = {},
) {
  dbName ??= "triangle_modsheets_" + randomUUID().replaceAll("-", "");
  const built = await buildApp({ mongoUri, dbName, logger: false, ...options });
  const { app, db } = built;
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    try {
      if (!keep) {
        assert.match(db.databaseName, /^triangle_modsheets_[a-f0-9]{32}$/);
        await db.dropDatabase();
      }
    } finally {
      await app.close();
    }
  };
  t.after(close);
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
    const email = randomUUID().slice(0, 8) + "@modsheets.test";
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
  return { ...built, dbName, close, req, data, fails, account };
}
type Served = Awaited<ReturnType<typeof serve>>;

/** A hold inside a hook: `reached` resolves once the hook waits, `open` lets it go on. */
function hold() {
  let open!: () => void;
  let enter!: () => void;
  const reached = new Promise<void>((resolve) => (enter = resolve));
  const released = new Promise<void>((resolve) => (open = resolve));
  return { reached, released, enter, open };
}

/** Whether `p` settles within a short while. */
const settled = (p: Promise<unknown>) =>
  Promise.race([
    p.then(
      () => true,
      () => true,
    ),
    new Promise<boolean>((r) => setTimeout(() => r(false), 400)),
  ]);

/** Makes the first call of `method` on `collection` matching `match` fail, once. */
function breakOnce(
  t: test.TestContext,
  collection: string,
  method: "updateOne" | "bulkWrite",
  match: (args: any[]) => boolean,
) {
  const proto = Collection.prototype as any;
  const original = proto[method];
  let taken = false;
  proto[method] = function (this: Collection, ...args: any[]) {
    if (!taken && this.collectionName === collection && match(args)) {
      taken = true;
      return Promise.reject(new Error("broken on purpose"));
    }
    return original.apply(this, args);
  };
  const restore = () => {
    proto[method] = original;
  };
  t.after(restore);
  return { restore, taken: () => taken };
}

/** Holds the first call of `method` on `collection` matching `match` until `open`. */
function holdOnce(
  t: test.TestContext,
  collection: string,
  method: "updateOne",
  match: (args: any[]) => boolean,
) {
  const proto = Collection.prototype as any;
  const original = proto[method];
  const gate = hold();
  let taken = false;
  proto[method] = async function (this: Collection, ...args: any[]) {
    if (!taken && this.collectionName === collection && match(args)) {
      taken = true;
      gate.enter();
      await gate.released;
    }
    return original.apply(this, args);
  };
  t.after(() => {
    proto[method] = original;
  });
  return gate;
}

const waitUntil = async (ok: () => boolean | Promise<boolean>, what: string) => {
  const until = Date.now() + 5000;
  while (!(await ok())) {
    if (Date.now() > until) throw new Error("timed out waiting for " + what);
    await new Promise((r) => setTimeout(r, 20));
  }
};

type Control = { action?: ReturnType<typeof hold>; calls: SheetActionCall[] };

const fields = [
  { id: "look", type: "text", label: "外貌", maxLength: 40 },
  { id: "diary", type: "text", label: "日记", see: "owner", maxLength: 40 },
  { id: "secret", type: "text", label: "秘密", see: "hosts", edit: "host", maxLength: 40 },
  {
    id: "hp",
    type: "resource",
    label: "生命",
    max: 30,
    default: { current: 10, max: 10 },
    edit: "both",
  },
] as const;
const actions = [
  { id: "poke", label: "戳", run: "both", activeOnly: false },
  { id: "mine", label: "自己的", run: "owner", activeOnly: false },
  { id: "gm", label: "主持人的", run: "host", activeOnly: false },
] as const;

/**
 * A module with a kind players bring (`pc`) and a kind hosts seat (`npc`); every action says who
 * ran it, how and on which seat.
 */
function keepModule(
  control: Control,
  id = "keep",
  options: {
    peerHosting?: boolean;
    register?: (sheets: ModuleSheets) => void;
    /** Hosts may seat `pc` sheets too (a kind players bring and hosts seat, as in dice-chat). */
    pcHostSeat?: boolean;
    /** A later version that declares no sheets any more. */
    noSheets?: boolean;
  } = {},
) {
  const sheets: SheetDeclaration<{ sheets: ModuleSheets }> = {
    format: 1,
    kinds: [
      {
        id: "pc",
        label: "角色",
        seat: "optional",
        ...(options.pcHostSeat && { hostSeat: true }),
        limit: 3,
        groups: [{ id: "g", label: "组", fields: [...fields] as any }],
        actions: [...actions] as any,
      },
      {
        id: "npc",
        label: "NPC",
        seat: "none",
        hostSeat: true,
        limit: 60,
        groups: [{ id: "g", label: "组", fields: [...fields] as any }],
        actions: [...actions] as any,
      },
    ],
    async run(_module, call) {
      control.calls.push(call);
      const held = control.action;
      if (held) {
        control.action = undefined;
        held.enter();
        await held.released;
      }
      await call.say(`${call.role}:${call.action}:${call.seat}`);
    },
  };
  return defineModule<{ sheets: ModuleSheets }>({
    id,
    name: "留卡 " + id,
    version: "0.1.0",
    sdk: sdkVersion,
    routePrefixes: ["/" + id],
    capabilities: [],
    tables: { openHosting: false, generic: {}, ...(options.peerHosting && { peerHosting: true }) },
    dice: { freeRolls: false },
    realtime: { spectators: true },
    ...(!options.noSheets && { sheets }),
    async register(ctx) {
      options.register?.(ctx.sheets);
      return { sheets: ctx.sheets };
    },
  });
}

const sheetOf = async (
  s: Served,
  who: Account,
  kind: "pc" | "npc",
  values: Record<string, unknown> = {},
  module = "keep",
) =>
  s.data(
    await s.req("POST", "/sheets", who.token, {
      module,
      kind,
      name: `${who.user.displayName} 的 ${kind}`,
      values,
    }),
    201,
  );

test("能力与声明：hostSeat 随卡面声明提供，契约 1.15.0 列出 NPC 和结束留卡两项能力", async (t) => {
  const s = await serve(t, { installed: [keepModule({ calls: [] })] });
  const gm = await s.account("看声明的 GM", "gm");
  const list = s.data(await s.req("GET", "/modules", gm.token));
  assert.equal(list.sdk, "0.3.13");
  const keep = list.modules.find((m: any) => m.id === "keep");
  assert.deepEqual(
    keep.sheets.kinds.map((k: any) => [k.id, k.seat, k.hostSeat]),
    [
      ["pc", "optional", false],
      ["npc", "none", true],
    ],
  );
  const protocol = s.data(await s.req("GET", "/protocol"));
  assert.equal(protocol.contractVersion, "1.57.0");
  for (const capability of ["sheets.v1", "sheets.npc-seats-v1", "sheets.snapshots-v1"])
    assert.ok(protocol.capabilities.includes(capability), capability);
  // Bundled modules retain their own sheet storage across SDK patch versions.
  for (const id of ["ta", "coc7"]) {
    const m = list.modules.find((x: any) => x.id === id);
    assert.equal(m.state, "running");
    assert.equal(m.sdk, id === "coc7" ? "0.3.13" : "0.3.1");
  }
});

test(
  "迁移：启动时把 sheets 里每个模块的卡搬进它自己的集合，id、版本、入座和操作编号不变；旧集合不动；重复启动、中断、冲突、未安装的模块和遗留登记",
  { timeout: 180000 },
  async (t) => {
    const control: Control = { calls: [] };
    const client = new MongoClient(mongoUri);
    await client.connect();
    const migModule = () => keepModule(control, "mig");
    // A server of this version makes the sheets, a table they sit at, a replayable creation.
    const first = await serve(t, { installed: [migModule()] }, { keep: true });
    const db = client.db(first.dbName);
    t.after(async () => {
      try {
        if (/^triangle_modsheets_[a-f0-9]{32}$/.test(db.databaseName)) await db.dropDatabase();
      } finally {
        await client.close();
      }
    });
    const gm = await first.account("迁移的主持人", "gm");
    const player = await first.account("迁移的玩家");
    const playerSheet = await sheetOf(first, player, "pc", { look: "矮" }, "mig");
    for (const look of ["中等", "高"])
      first.data(
        await first.req("PATCH", "/sheets/" + playerSheet.id, player.token, { values: { look } }),
      );
    const npc = await sheetOf(first, gm, "npc", { look: "阴影" }, "mig");
    const operationId = randomUUID();
    const replayable = first.data(
      await first.req("POST", "/sheets", gm.token, {
        module: "mig",
        kind: "pc",
        name: "可重放",
        operationId,
      }),
      201,
    );
    const table = first.data(
      await first.req("POST", "/tables", gm.token, { module: "mig", title: "迁移桌" }),
      201,
    );
    const tp = "/tables/" + table.id;
    first.data(await first.req("POST", tp + "/join", player.token, { sheetId: playerSheet.id }));
    first.data(await first.req("POST", tp + "/sheets", gm.token, { sheetId: npc.id }));
    first.data(await first.req("POST", tp + "/start", gm.token));
    const runner = (await db.collection<any>("workRunners").findOne({}))!._id;
    await first.close();

    // As an rc.4 server left it: every sheet in the platform's `sheets`, none in the module's;
    // a sheet of a module this server does not run; work a stop left behind, with its token.
    const made = await db.collection<any>("migSheets").find().sort({ _id: 1 }).toArray();
    assert.equal(made.length, 3);
    assert.equal(made.find((d) => d._id === playerSheet.id).version, 2);
    const leftover = randomUUID();
    const legacy = [
      ...made.map((d) => (d._id === playerSheet.id ? { ...d, works: [leftover] } : d)),
      {
        _id: randomUUID(),
        module: "gone",
        kind: "pc",
        ownerId: player.user.id,
        name: "没装的模块的卡",
        values: { look: "?" },
        computed: {},
        computedFor: "0.1.0",
        slot: 0,
        version: 4,
        createdAt: new Date("2026-10-01T00:00:00Z"),
        updatedAt: new Date("2026-10-02T00:00:00Z"),
      },
    ];
    await db.collection<any>("sheets").insertMany(legacy);
    await db.collection("migSheets").drop();
    await db.collection<any>("genericTables").updateOne(
      { _id: table.id },
      {
        $push: {
          _actions: {
            _id: leftover,
            actorId: player.user.id,
            sheetId: playerSheet.id,
            role: "owner",
            startedAt: new Date(),
            runner,
            seq: 1_000_000,
          },
        },
      },
    );
    const before = await db.collection<any>("sheets").find().sort({ _id: 1 }).toArray();
    const collections = async () =>
      (await db.listCollections().toArray()).map((c) => c.name).sort();
    const namesBefore = await collections();

    // The dry run counts and writes nothing, not even an index.
    const unused = () => {
      throw new Error("unused");
    };
    const stub = {
      withWork: unused,
      currentWork: () => undefined,
      extendWork: unused,
      roll: unused,
      say: unused,
      table: unused,
      changed: () => {},
      names: unused,
      log: () => {},
    } as unknown as SheetPlatform;
    const report = (modules: readonly AnyModule[]) =>
      sheetMigrationReport(db, modules, (module) =>
        createSheetStore({
          module,
          template: sheetsOf(module)!,
          storage: moduleStorage(db, module),
          platform: stub,
          instance: unused,
        }),
      );
    const dry = await report([...bundledModules, migModule()]);
    assert.deepEqual(dry.modules, [
      { module: "gone", state: "not-installed", legacy: 1, migrated: 0, toCopy: 0 },
      { module: "mig", state: "migrates", legacy: 3, migrated: 0, toCopy: 3 },
    ]);
    assert.deepEqual(dry.pendingWork, { tables: 1, entries: 1, sheetsWithTokens: 1 });
    assert.deepEqual(await collections(), namesBefore);
    // The script: this server's modules (the bundled ones, AGENCY_MODULES empty) run no `mig`.
    const script = spawnSync(
      process.execPath,
      ["--import", "tsx", "src/sheet-migration-report.ts", "--uri", uriOf(first.dbName), "--json"],
      {
        cwd: fileURLToPath(new URL("..", import.meta.url)),
        env: { ...process.env, AGENCY_MODULES: "" },
        encoding: "utf8",
      },
    );
    assert.equal(script.status, 0, script.stderr);
    const printed = JSON.parse(script.stdout);
    assert.equal(printed.database, first.dbName);
    assert.deepEqual(
      printed.modules.map((m: any) => [m.module, m.state, m.legacy, m.toCopy]),
      [
        ["gone", "not-installed", 1, 0],
        ["mig", "not-installed", 3, 0],
      ],
    );
    assert.deepEqual(await collections(), namesBefore);

    // A start that stops half-way (the second copy fails): the module does not run, and its
    // sheets are not served; the next start finishes the copy.
    const broken = breakOnce(t, "migSheets", "updateOne", (args) => {
      if (!args[2]?.upsert) return false;
      return (broken as any).seen++ === 1;
    });
    (broken as any).seen = 0;
    const second = await serve(
      t,
      { installed: [migModule()] },
      { dbName: first.dbName, keep: true },
    );
    assert.ok(broken.taken());
    broken.restore();
    const halted = second.data(await second.req("GET", "/modules", gm.token));
    assert.equal(halted.modules.find((m: any) => m.id === "mig").state, "failed");
    assert.equal(await db.collection("migSheets").countDocuments(), 1);
    const copiedFirst = (await db.collection<any>("migSheets").findOne({}))!._id;
    // Its sheets are unavailable, copied or not yet; a sheet of no installed module is none.
    for (const id of made.map((d) => d._id)) {
      assert.ok(id === copiedFirst || !(await db.collection("migSheets").findOne({ _id: id })));
      second.fails(await second.req("GET", "/sheets/" + id, gm.token), 503, "SHEET_UNAVAILABLE");
    }
    second.fails(
      await second.req("GET", "/sheets/" + legacy[3]._id, gm.token),
      404,
      "SHEET_NOT_FOUND",
    );
    await second.close();

    const third = await serve(
      t,
      { installed: [migModule()] },
      { dbName: first.dbName, keep: true },
    );
    const migrated = await db.collection<any>("migSheets").find().sort({ _id: 1 }).toArray();
    // Every document as it was, but for the leftover work's token, which the start revoked.
    const strip = ({ works: _w, revokedWorks: _r, ...rest }: any) => rest;
    assert.deepEqual(migrated.map(strip), made.map(strip));
    const moved = migrated.find((d) => d._id === playerSheet.id);
    assert.deepEqual(moved.works ?? [], []);
    assert.deepEqual(moved.revokedWorks, [leftover]);
    // The old collection is as it was, the other module's sheet in it too.
    assert.deepEqual(await db.collection<any>("sheets").find().sort({ _id: 1 }).toArray(), before);
    // Seats, versions, operation ids: clients carry on.
    const seated = third.data(await third.req("GET", tp, player.token));
    assert.deepEqual(
      seated.players.map((p: any) => p.sheetId),
      [playerSheet.id],
    );
    assert.deepEqual(
      seated.npcs.map((n: any) => n.sheetId),
      [npc.id],
    );
    const read = third.data(await third.req("GET", "/sheets/" + playerSheet.id, player.token));
    assert.equal(read.version, 2);
    assert.equal(read.values.look, "高");
    assert.deepEqual(
      read.tables.map((x: any) => [x.id, x.seat]),
      [[table.id, "player"]],
    );
    const replay = await third.req("POST", "/sheets", gm.token, {
      module: "mig",
      kind: "pc",
      name: "可重放",
      operationId,
    });
    assert.equal(replay.statusCode, 200, replay.body);
    assert.equal(replay.json().data.id, replayable.id);
    third.fails(
      await third.req("GET", "/sheets/" + legacy[3]._id, player.token),
      404,
      "SHEET_NOT_FOUND",
    );
    // The leftover work is gone: actions run, a change lands, and the end does not wait.
    third.data(
      await third.req("POST", `/sheets/${playerSheet.id}/actions/mine`, player.token, {
        tableId: table.id,
      }),
      201,
    );
    const changed = third.data(
      await third.req("PATCH", "/sheets/" + playerSheet.id, player.token, {
        values: { look: "迁移后改的" },
        version: 2,
      }),
    );
    assert.equal(changed.version, 3);
    const ending = Date.now();
    third.data(await third.req("POST", tp + "/end", gm.token));
    assert.ok(Date.now() - ending < 2000, "the end did not wait for the leftover work");
    const after = await report([...bundledModules, migModule()]);
    assert.deepEqual(after.modules[1], {
      module: "mig",
      state: "migrates",
      legacy: 3,
      migrated: 3,
      toCopy: 0,
    });
    await third.close();

    // A rollback in between: the old server made a sheet in `sheets` in the place (and with the
    // operation id) of one this version has. The next start copies it to a free place, without
    // the operation id; sheets copied before are never replaced by their old copies.
    const rolledBack = {
      ...legacy[0],
      _id: randomUUID(),
      name: "回退期间建的卡",
      ownerId: replayable.owner.id,
      slot: made.find((d) => d._id === replayable.id).slot,
      operationId,
      requestHash: "x",
      version: 0,
    };
    delete (rolledBack as any).works;
    await db.collection<any>("sheets").insertOne(rolledBack);
    const fourth = await serve(t, { installed: [migModule()] }, { dbName: first.dbName });
    const copied = await db.collection<any>("migSheets").findOne({ _id: rolledBack._id });
    assert.ok(copied, "the sheet made during the rollback is copied");
    assert.notEqual(copied.slot, rolledBack.slot);
    assert.equal(copied.operationId, undefined);
    const kept = fourth.data(await fourth.req("GET", "/sheets/" + playerSheet.id, player.token));
    assert.equal(kept.version, 3);
    assert.equal(kept.values.look, "迁移后改的");
    const mine = fourth.data(await fourth.req("GET", "/sheets?module=mig", gm.token));
    assert.deepEqual(
      mine.map((x: any) => x.id).sort(),
      [npc.id, replayable.id, rolledBack._id].sort(),
    );

    // Two servers starting at once: a copy never replaces one the other server made (and that
    // changed since) between the check and the write.
    const store = createSheetStore({
      module: migModule(),
      template: sheetsOf(migModule())!,
      storage: moduleStorage(db, migModule()),
      platform: stub,
      instance: unused,
    });
    const raced = { ...legacy[3], _id: randomUUID(), module: "mig", ownerId: randomUUID() };
    const gate = holdOnce(
      t,
      "migSheets",
      "updateOne",
      (args) => args[0]?._id === raced._id && !!args[2]?.upsert,
    );
    const adopting = store.adopt([raced]);
    await gate.reached;
    await db.collection<any>("migSheets").insertOne({ ...raced, version: 9, name: "另一台改过" });
    gate.open();
    assert.deepEqual(await adopting, { copied: 0, present: 1, moved: 0 });
    const winner = (await db.collection<any>("migSheets").findOne({ _id: raced._id }))!;
    assert.deepEqual([winner.version, winner.name], [9, "另一台改过"]);

    // Two servers starting at once after a rollback, with a sheet that clashes: both look for a
    // free place, and the one whose place the other took first looks again instead of failing
    // the module's start.
    const crowded = randomUUID();
    const sheetOfCrowded = (slot: number) => ({
      ...legacy[3],
      _id: randomUUID(),
      module: "mig",
      ownerId: crowded,
      slot,
    });
    await db.collection<any>("migSheets").insertOne(sheetOfCrowded(0));
    const clashing = sheetOfCrowded(0);
    const placing = holdOnce(
      t,
      "migSheets",
      "updateOne",
      (args) =>
        args[0]?._id === clashing._id && !!args[2]?.upsert && args[1]?.$setOnInsert?.slot === 1,
    );
    const adoptingClash = store.adopt([clashing]);
    await placing.reached;
    await db.collection<any>("migSheets").insertOne(sheetOfCrowded(1));
    placing.open();
    assert.deepEqual(await adoptingClash, { copied: 0, present: 0, moved: 1 });
    const placed = (await db.collection<any>("migSheets").findOne({ _id: clashing._id }))!;
    assert.equal(placed.slot, 2);
  },
);

test("模块自己提供卡：平台的路由交给它的实现，包一层默认实现或完全自己存", async (t) => {
  const calls: string[] = [];
  let kept: ModuleSheets | undefined;
  const wrapped = keepModule({ calls: [] }, "wrap", {
    register(sheets) {
      kept = sheets;
      const base = sheets.provider!;
      sheets.use({
        ...base,
        async read(reader, id) {
          calls.push("read");
          const view = await base.read(reader, id);
          return { ...view, name: view.name + "（模块自己的）" };
        },
        async atTable(reader, table, access) {
          calls.push("atTable");
          return base.atTable(reader, table, access);
        },
      });
    },
  });
  // Kept in memory: nothing in MongoDB.
  const memory = new Map<string, SheetView>();
  const own = keepModule({ calls: [] }, "mem", {
    register(sheets) {
      const refuse = () => {
        throw new Error("not in this test");
      };
      const provider: SheetProvider = {
        has: async (id) => memory.has(id),
        list: async (reader) =>
          [...memory.values()].filter((v) => v.owner.id === reader.user.id).reverse(),
        async create(reader, body) {
          const now = new Date();
          const view: SheetView = {
            id: randomUUID(),
            module: "mem",
            kind: body.kind,
            name: body.name,
            owner: { id: reader.user.id, displayName: reader.user.displayName },
            version: 0,
            createdAt: now,
            updatedAt: now,
            access: { owner: true, host: false, secrets: false },
            values: { look: "内存里的" },
            editable: [],
            tables: [],
            snapshot: null,
          };
          memory.set(view.id, view);
          return { view, created: true };
        },
        async read(reader, id) {
          const view = memory.get(id)!;
          if (view.owner.id !== reader.user.id) throw new Error("only the owner here");
          return view;
        },
        update: refuse,
        atTable: async () => [],
        run: refuse,
        seat: async () => null,
        snapshot: async () => {},
        snapshots: async () => [],
        fence: { grant: async () => true, revoke: async () => {}, release: async () => {} },
      };
      sheets.use(provider);
    },
  });
  const s = await serve(t, { installed: [wrapped, own] });
  const gm = await s.account("自定义的主持人", "gm");
  const player = await s.account("自定义的玩家");
  const sheet = await sheetOf(s, player, "pc", { look: "包一层" }, "wrap");
  const read = s.data(await s.req("GET", "/sheets/" + sheet.id, player.token));
  assert.equal(read.name, sheet.name + "（模块自己的）");
  const table = s.data(
    await s.req("POST", "/tables", gm.token, { module: "wrap", title: "包一层的桌" }),
    201,
  );
  s.data(await s.req("POST", `/tables/${table.id}/join`, player.token, { sheetId: sheet.id }));
  assert.equal(s.data(await s.req("GET", `/tables/${table.id}/sheets`, gm.token)).length, 1);
  assert.deepEqual(calls, ["read", "atTable"]);
  // The choice is made while the module starts.
  assert.throws(() => kept!.use(kept!.provider!), /while it starts/);

  const mem = await sheetOf(s, player, "pc", {}, "mem");
  assert.equal(mem.values.look, "内存里的");
  assert.equal(s.data(await s.req("GET", "/sheets/" + mem.id, player.token)).id, mem.id);
  assert.deepEqual(
    s
      .data(await s.req("GET", "/sheets", player.token))
      .map((x: any) => x.module)
      .sort(),
    ["mem", "wrap"],
  );
  assert.equal(await s.db.collection("memSheets").countDocuments(), 0);
  s.fails(await s.req("GET", "/sheets/" + randomUUID(), player.token), 404, "SHEET_NOT_FOUND");
});

test(
  "NPC：主持人把自己的卡放到桌上；谁能放、能看什么、能改什么、能执行什么；拿下、上限、换主持人和结束",
  { timeout: 120000 },
  async (t) => {
    const control: Control = { calls: [] };
    let moduleSheets: ModuleSheets | undefined;
    const s = await serve(t, {
      installed: [keepModule(control, "keep", { register: (sheets) => (moduleSheets = sheets) })],
    });
    const { req, data, fails } = s;
    const gm = await s.account("放 NPC 的主持人", "gm");
    const player = await s.account("同桌玩家");
    const observer = await s.account("旁观 GM", "gm");
    const played = await s.account("玩过的 GM", "gm");
    const outsider = await s.account("局外人");
    const otherGm = await s.account("另一位 GM", "gm");
    const holder = await s.account("接手的人");
    const npc = await sheetOf(s, gm, "npc", { look: "高个", diary: "想家" });
    const gmPc = await sheetOf(s, gm, "pc");
    const othersNpc = await sheetOf(s, otherGm, "npc");
    const playerSheet = await sheetOf(s, player, "pc", { look: "矮" });
    const table = data(
      await req("POST", "/tables", gm.token, { module: "keep", title: "NPC 桌" }),
      201,
    );
    const tp = "/tables/" + table.id;
    data(await req("POST", tp + "/join", player.token, { sheetId: playerSheet.id }));
    data(await req("POST", tp + "/join", played.token));
    data(await req("POST", tp + "/leave", played.token));

    // Only a host, only their own sheet, only a kind hosts may seat.
    fails(
      await req("POST", tp + "/sheets", player.token, { sheetId: npc.id }),
      403,
      "TABLE_HOST_REQUIRED",
    );
    fails(
      await req("POST", tp + "/sheets", gm.token, { sheetId: gmPc.id }),
      400,
      "TABLE_NPC_INVALID",
    );
    fails(
      await req("POST", tp + "/sheets", gm.token, { sheetId: othersNpc.id }),
      400,
      "TABLE_NPC_INVALID",
    );
    fails(
      await req("POST", tp + "/sheets", gm.token, { sheetId: randomUUID() }),
      400,
      "TABLE_NPC_INVALID",
    );
    fails(await req("POST", tp + "/sheets", gm.token, {}), 400, "VALIDATION_ERROR");
    const seated = data(await req("POST", tp + "/sheets", gm.token, { sheetId: npc.id }));
    assert.deepEqual(seated.npcs, [
      { sheetId: npc.id, owner: { id: gm.user.id, displayName: "放 NPC 的主持人" } },
    ]);
    // Two joins and a leave, then the seat.
    assert.equal(seated.version, table.version + 4);
    assert.deepEqual(
      seated.players.map((p: any) => p.sheetId),
      [playerSheet.id],
    );
    // Seating it again changes nothing.
    assert.equal(
      data(await req("POST", tp + "/sheets", gm.token, { sheetId: npc.id })).version,
      seated.version,
    );
    // The host changes its host fields at the table.
    data(await req("PATCH", "/sheets/" + npc.id, gm.token, { values: { secret: "叛徒" } }));

    const read = async (who: Account) => data(await req("GET", "/sheets/" + npc.id, who.token));
    const keys = (v: any) => Object.keys(v.values).sort();
    const owner = await read(gm);
    assert.deepEqual(owner.access, { owner: true, host: true, secrets: true });
    assert.deepEqual(keys(owner), ["diary", "hp", "look", "secret"]);
    assert.deepEqual(owner.editable.sort(), ["look", "diary", "secret", "hp"].sort());
    assert.deepEqual(owner.tables, [
      {
        id: table.id,
        title: "NPC 桌",
        status: "recruiting",
        seat: "npc",
        actions: ["poke", "mine", "gm"],
      },
    ]);
    assert.equal(owner.snapshot, null);
    const atPlayer = await read(player);
    assert.deepEqual(atPlayer.access, { owner: false, host: false, secrets: false });
    assert.deepEqual(keys(atPlayer), ["hp", "look"]);
    assert.deepEqual(atPlayer.editable, []);
    assert.deepEqual(atPlayer.tables[0].actions, []);
    const atObserver = await read(observer);
    assert.deepEqual(atObserver.access, { owner: false, host: false, secrets: true });
    assert.deepEqual(keys(atObserver), ["diary", "hp", "look", "secret"]);
    assert.deepEqual(keys(await read(played)), ["hp", "look"]);
    fails(await req("GET", "/sheets/" + npc.id, outsider.token), 404, "SHEET_NOT_FOUND");
    // The table's list: players' sheets, then the NPCs.
    const list = data(await req("GET", tp + "/sheets", player.token));
    assert.deepEqual(
      list.map((v: any) => [v.id, v.tables[0].seat]),
      [
        [playerSheet.id, "player"],
        [npc.id, "npc"],
      ],
    );
    assert.deepEqual(keys(list[1]), ["hp", "look"]);
    // A player changes nothing of an NPC.
    fails(
      await req("PATCH", "/sheets/" + npc.id, player.token, {
        values: { hp: { current: 1, max: 10 } },
      }),
      403,
      "SHEET_FIELD_FORBIDDEN",
    );

    // Actions: the host runs host actions, and owner actions while hosting it; players none.
    const run = (who: Account, action: string, at = table.id) =>
      req("POST", `/sheets/${npc.id}/actions/${action}`, who.token, { tableId: at });
    assert.equal(data(await run(gm, "gm"), 201).messages[0].text, "host:gm:npc");
    assert.equal(data(await run(gm, "mine"), 201).messages[0].text, "owner:mine:npc");
    assert.equal(data(await run(gm, "poke"), 201).messages[0].text, "owner:poke:npc");
    fails(await run(player, "poke"), 403, "SHEET_ACTION_FORBIDDEN");
    fails(await run(observer, "gm"), 403, "SHEET_ACTION_FORBIDDEN");

    // At most 50 at a table; a sheet may sit at several tables.
    const second = data(
      await req("POST", "/tables", gm.token, { module: "keep", title: "满桌" }),
      201,
    );
    const sp = "/tables/" + second.id;
    data(await req("POST", sp + "/sheets", gm.token, { sheetId: npc.id }));
    const more = await Promise.all(Array.from({ length: 50 }, () => sheetOf(s, gm, "npc")));
    const tries = [];
    for (const extra of more)
      tries.push(await req("POST", sp + "/sheets", gm.token, { sheetId: extra.id }));
    assert.deepEqual(
      tries.map((r) => r.statusCode),
      [...Array(49).fill(200), 409],
    );
    assert.equal(tries[49].json().error.code, "TABLE_NPC_LIMIT");
    assert.equal(data(await req("GET", sp, gm.token)).npcs.length, 50);
    assert.deepEqual(
      (await read(gm)).tables.map((x: any) => x.id),
      [table.id, second.id],
    );

    // Taking one off waits for work on it there, and leaves the sheet as it was.
    const h = (control.action = hold());
    const busy = run(gm, "poke", second.id);
    await h.reached;
    const off = req("DELETE", `${sp}/sheets/${npc.id}`, gm.token);
    assert.equal(await settled(off), false, "taking it off waits for the action");
    h.open();
    data(await busy, 201);
    assert.ok(!data(await off).npcs.some((n: any) => n.sheetId === npc.id));
    fails(await run(gm, "poke", second.id), 409, "SHEET_NOT_AT_TABLE");
    fails(
      await req("DELETE", `${sp}/sheets/${more[0].id}`, player.token),
      403,
      "TABLE_HOST_REQUIRED",
    );
    // Taking off what is not there: the table as it is.
    const same = data(await req("DELETE", `${sp}/sheets/${npc.id}`, gm.token));
    assert.equal(same.npcs.length, 49);
    data(await req("DELETE", `${sp}/sheets/not-a-sheet`, gm.token));
    data(await req("DELETE", `${sp}/sheets/${playerSheet.id}`, gm.token));

    // A hand-over: the new host hosts the NPC; its owner no longer runs or changes it there.
    data(
      await req("POST", "/grants", gm.token, {
        userId: holder.user.id,
        module: "keep",
        tableId: table.id,
      }),
      201,
    );
    const handed = await read(gm);
    assert.equal(handed.access.host, false);
    assert.deepEqual(handed.tables[0].actions, []);
    assert.ok(!handed.editable.includes("secret"));
    fails(await run(gm, "mine"), 403, "SHEET_ACTION_FORBIDDEN");
    fails(
      await req("PATCH", "/sheets/" + npc.id, gm.token, { values: { secret: "换了" } }),
      403,
      "SHEET_FIELD_FORBIDDEN",
    );
    fails(
      await req("POST", tp + "/sheets", gm.token, { sheetId: more[0].id }),
      403,
      "TABLE_HOST_REQUIRED",
    );
    const atHolder = await read(holder);
    assert.deepEqual(atHolder.access, { owner: false, host: true, secrets: true });
    assert.equal(atHolder.values.secret, "叛徒");
    assert.equal(data(await run(holder, "gm"), 201).messages[0].text, "host:gm:npc");
    fails(await run(holder, "mine"), 403, "SHEET_ACTION_FORBIDDEN");
    data(
      await req("PATCH", "/sheets/" + npc.id, holder.token, { values: { secret: "接手后改的" } }),
    );
    // The platform admits work on an NPC as its owner only for the owner hosting it, whatever a
    // module's own implementation asks for; as a host, for every host.
    const work = (role: "owner" | "host") =>
      moduleSheets!.platform.withWork(
        table.id,
        { actorId: holder.user.id, sheetId: npc.id, role, seat: "npc" },
        false,
        async () => "admitted",
      );
    assert.equal(await work("owner"), undefined);
    assert.equal(await work("host"), "admitted");
    // The new host may take it off; the sheet stays its owner's.
    assert.deepEqual(data(await req("DELETE", `${tp}/sheets/${npc.id}`, holder.token)).npcs, []);
    // Its owner reads its host-only fields again only where they host it; the change is kept.
    assert.equal((await read(gm)).values.secret, undefined);
    assert.equal(
      (await s.db.collection<any>("keepSheets").findOne({ _id: npc.id }))!.values.secret,
      "接手后改的",
    );
    fails(await req("GET", "/sheets/" + npc.id, holder.token), 404, "SHEET_NOT_FOUND");

    // The table may change between the decision and the work's admission there: work admitted
    // only while the NPC is still seated and its runner still hosts the table.
    const race = data(
      await req("POST", "/tables", gm.token, { module: "keep", title: "抢先的桌" }),
      201,
    );
    const rp = "/tables/" + race.id;
    const admission = (args: any[]) => args[0]?._id === race.id && !!args[1]?.$push?._actions;
    data(await req("POST", rp + "/sheets", gm.token, { sheetId: npc.id }));
    let gate = holdOnce(t, "genericTables", "updateOne", admission);
    const hostLate = run(gm, "gm", race.id);
    await gate.reached;
    data(await req("DELETE", `${rp}/sheets/${npc.id}`, gm.token));
    gate.open();
    fails(await hostLate, 409, "SHEET_NOT_AT_TABLE");
    data(await req("POST", rp + "/sheets", gm.token, { sheetId: npc.id }));
    gate = holdOnce(t, "genericTables", "updateOne", admission);
    const ownerLate = run(gm, "mine", race.id);
    await gate.reached;
    data(
      await req("POST", "/grants", gm.token, {
        userId: holder.user.id,
        module: "keep",
        tableId: race.id,
      }),
      201,
    );
    gate.open();
    fails(await ownerLate, 403, "SHEET_ACTION_FORBIDDEN");
    assert.ok(!control.calls.some((c) => c.table.id === race.id), "no action ran there");

    // Once a table ended nothing is seated or taken off.
    data(await req("POST", sp + "/end", gm.token));
    fails(await req("POST", sp + "/sheets", gm.token, { sheetId: npc.id }), 409, "TABLE_STATUS");
    fails(await req("DELETE", `${sp}/sheets/${more[0].id}`, gm.token), 409, "TABLE_STATUS");
    // As for a leave, a request that would change nothing answers the table as it is, ended too.
    const endedVersion = data(await req("GET", sp, gm.token)).version;
    assert.equal(
      data(await req("POST", sp + "/sheets", gm.token, { sheetId: more[1].id })).version,
      endedVersion,
    );
    assert.equal(
      data(await req("DELETE", `${sp}/sheets/${npc.id}`, gm.token)).version,
      endedVersion,
    );
    assert.equal(data(await req("GET", sp, gm.token)).npcs.length, 49);
  },
);

test(
  "结束时留卡：结束时的主持人（平台 GM、临时主持人、换来的主持人、发起它的玩家）只读看到桌上每张卡；别人看不到；之后的修改不影响；以前结束的桌没有",
  { timeout: 120000 },
  async (t) => {
    const control: Control = { calls: [] };
    const modules = () => [
      keepModule(control),
      keepModule({ calls: [] }, "peer", { peerHosting: true }),
    ];
    // Kept for the restart below, which drops it.
    const s = await serve(t, { installed: modules() }, { keep: true });
    const { req, data, fails, db } = s;
    const gm = await s.account("结束的主持人", "gm");
    const player = await s.account("留卡的玩家");
    const observer = await s.account("旁观的 GM", "gm");
    const outsider = await s.account("局外人");
    const playerSheet = await sheetOf(s, player, "pc", { look: "矮", diary: "秘密日记" });
    const npc = await sheetOf(s, gm, "npc", { look: "高" });
    const table = data(
      await req("POST", "/tables", gm.token, { module: "keep", title: "留卡桌" }),
      201,
    );
    const tp = "/tables/" + table.id;
    data(await req("POST", tp + "/join", player.token, { sheetId: playerSheet.id }));
    data(await req("POST", tp + "/sheets", gm.token, { sheetId: npc.id }));
    data(await req("PATCH", "/sheets/" + npc.id, gm.token, { values: { secret: "叛徒" } }));
    data(await req("POST", tp + "/start", gm.token));
    data(
      await req("PATCH", "/sheets/" + playerSheet.id, gm.token, { values: { secret: "被盯上" } }),
    );
    const live = data(await req("GET", tp + "/sheets", gm.token));
    const ended = data(await req("POST", tp + "/end", gm.token));
    assert.equal(ended.status, "ended");
    // The ended table still says who sat there.
    assert.deepEqual(
      ended.npcs.map((n: any) => n.sheetId),
      [npc.id],
    );
    assert.deepEqual(
      ended.players.map((p: any) => p.sheetId),
      [playerSheet.id],
    );

    const kept = data(await req("GET", tp + "/sheets", gm.token));
    assert.deepEqual(
      kept.map((v: any) => v.id),
      [playerSheet.id, npc.id],
    );
    for (const [i, view] of kept.entries()) {
      assert.equal(view.snapshot.tableId, table.id);
      assert.ok(new Date(view.snapshot.takenAt) >= new Date(ended.endedAt));
      assert.deepEqual(view.editable, []);
      assert.deepEqual(view.tables, []);
      assert.equal(view.version, live[i].version);
      assert.deepEqual(view.values, live[i].values);
      assert.deepEqual(view.access, { owner: i === 1, host: true, secrets: true });
    }
    assert.equal(kept[0].values.diary, "秘密日记");
    assert.equal(kept[1].values.secret, "叛徒");
    // Nobody else reads them.
    assert.deepEqual(data(await req("GET", tp + "/sheets", player.token)), []);
    assert.deepEqual(data(await req("GET", tp + "/sheets", observer.token)), []);
    fails(await req("GET", tp + "/sheets", outsider.token), 403, "TABLE_READ_FORBIDDEN");
    // Later changes leave them as they were; the live sheet is its owner's again.
    data(
      await req("PATCH", "/sheets/" + playerSheet.id, player.token, {
        values: { look: "后来改的" },
      }),
    );
    data(await req("PATCH", "/sheets/" + npc.id, gm.token, { values: { look: "也改了" } }));
    assert.deepEqual(data(await req("GET", tp + "/sheets", gm.token)), kept);
    const now = data(await req("GET", "/sheets/" + playerSheet.id, player.token));
    assert.equal(now.values.look, "后来改的");
    assert.equal(now.snapshot, null);
    assert.deepEqual(now.tables, []);
    fails(await req("GET", "/sheets/" + playerSheet.id, gm.token), 404, "SHEET_NOT_FOUND");

    // A temporary host (a launch grant) and a host handed the table read what they ended with;
    // the platform GM who handed it over no longer hosts it and reads none.
    const temporary = await s.account("临时主持人");
    data(
      await req("POST", "/grants", gm.token, { userId: temporary.user.id, module: "keep" }),
      201,
    );
    const launched = data(
      await req("POST", "/tables", temporary.token, { module: "keep", title: "临时桌" }),
      201,
    );
    data(
      await req("POST", `/tables/${launched.id}/join`, player.token, { sheetId: playerSheet.id }),
    );
    data(await req("POST", `/tables/${launched.id}/end`, temporary.token));
    assert.deepEqual(
      data(await req("GET", `/tables/${launched.id}/sheets`, temporary.token)).map((v: any) => [
        v.id,
        v.values.look,
      ]),
      [[playerSheet.id, "后来改的"]],
    );
    assert.deepEqual(data(await req("GET", `/tables/${launched.id}/sheets`, gm.token)), []);
    const handedTable = data(
      await req("POST", "/tables", gm.token, { module: "keep", title: "交出去的桌" }),
      201,
    );
    const handedTo = await s.account("换来的主持人");
    data(
      await req("POST", `/tables/${handedTable.id}/join`, player.token, {
        sheetId: playerSheet.id,
      }),
    );
    data(await req("POST", `/tables/${handedTable.id}/sheets`, gm.token, { sheetId: npc.id }));
    data(
      await req("POST", "/grants", gm.token, {
        userId: handedTo.user.id,
        module: "keep",
        tableId: handedTable.id,
      }),
      201,
    );
    data(await req("POST", `/tables/${handedTable.id}/end`, handedTo.token));
    const handedKept = data(await req("GET", `/tables/${handedTable.id}/sheets`, handedTo.token));
    assert.deepEqual(
      handedKept.map((v: any) => v.id),
      [playerSheet.id, npc.id],
    );
    assert.deepEqual(handedKept[1].access, { owner: false, host: true, secrets: true });
    assert.deepEqual(data(await req("GET", `/tables/${handedTable.id}/sheets`, gm.token)), []);

    // Peer hosting: the player who started the table hosts it, and reads what it kept.
    const starter = await s.account("发起的玩家");
    const guest = await s.account("来玩的玩家");
    const guestSheet = await sheetOf(s, guest, "pc", { diary: "客人的日记" }, "peer");
    const starterNpc = await sheetOf(s, starter, "npc", {}, "peer");
    const peerTable = data(
      await req("POST", "/tables", starter.token, { module: "peer", title: "玩家的桌" }),
      201,
    );
    data(
      await req("POST", `/tables/${peerTable.id}/join`, guest.token, { sheetId: guestSheet.id }),
    );
    data(
      await req("POST", `/tables/${peerTable.id}/sheets`, starter.token, {
        sheetId: starterNpc.id,
      }),
    );
    data(await req("POST", `/tables/${peerTable.id}/end`, starter.token));
    const peerKept = data(await req("GET", `/tables/${peerTable.id}/sheets`, starter.token));
    assert.deepEqual(
      peerKept.map((v: any) => v.id),
      [guestSheet.id, starterNpc.id],
    );
    assert.equal(peerKept[0].values.diary, "客人的日记");
    assert.deepEqual(data(await req("GET", `/tables/${peerTable.id}/sheets`, guest.token)), []);
    assert.equal(await db.collection("peerSheetSnapshots").countDocuments(), 2);

    // A keep that failed is made up for: at the next read (or start), and never from later.
    const late = data(
      await req("POST", "/tables", gm.token, { module: "keep", title: "没留上的桌" }),
      201,
    );
    data(await req("POST", `/tables/${late.id}/join`, player.token, { sheetId: playerSheet.id }));
    const failed = breakOnce(t, "keepSheetSnapshots", "bulkWrite", () => true);
    data(await req("POST", `/tables/${late.id}/end`, gm.token));
    assert.ok(failed.taken());
    failed.restore();
    assert.equal(
      (await db.collection<any>("genericTables").findOne({ _id: late.id }))!.snapshotDue,
      true,
    );
    assert.equal(data(await req("GET", `/tables/${late.id}/sheets`, gm.token)).length, 1);
    const marked = (await db.collection<any>("genericTables").findOne({ _id: late.id }))!;
    assert.equal(marked.snapshotDue, undefined);
    assert.ok(marked.snapshotAt);
    // A keep that fails again when the sheets are read says so (503: try again later) instead of
    // answering that nothing sat there; the next read keeps them.
    const failing = data(
      await req("POST", "/tables", gm.token, { module: "keep", title: "读的时候也没留上" }),
      201,
    );
    data(
      await req("POST", `/tables/${failing.id}/join`, player.token, { sheetId: playerSheet.id }),
    );
    const atEnd = breakOnce(t, "keepSheetSnapshots", "bulkWrite", () => true);
    data(await req("POST", `/tables/${failing.id}/end`, gm.token));
    assert.ok(atEnd.taken());
    atEnd.restore();
    const atRead = breakOnce(t, "keepSheetSnapshots", "bulkWrite", () => true);
    fails(await req("GET", `/tables/${failing.id}/sheets`, gm.token), 503, "SHEET_UNAVAILABLE");
    assert.ok(atRead.taken());
    atRead.restore();
    assert.equal(
      (await db.collection<any>("genericTables").findOne({ _id: failing.id }))!.snapshotDue,
      true,
    );
    assert.deepEqual(
      data(await req("GET", `/tables/${failing.id}/sheets`, gm.token)).map((v: any) => v.id),
      [playerSheet.id],
    );
    // Kept, but not marked (the mark failed): a second keep leaves what was kept.
    const unmarked = data(
      await req("POST", "/tables", gm.token, { module: "keep", title: "没标上的桌" }),
      201,
    );
    data(
      await req("POST", `/tables/${unmarked.id}/join`, player.token, { sheetId: playerSheet.id }),
    );
    const mark = breakOnce(t, "genericTables", "updateOne", (args) => !!args[1]?.$set?.snapshotAt);
    data(await req("POST", `/tables/${unmarked.id}/end`, gm.token));
    assert.ok(mark.taken());
    mark.restore();
    data(
      await req("PATCH", "/sheets/" + playerSheet.id, player.token, {
        values: { look: "标记前改的" },
      }),
    );
    const once = data(await req("GET", `/tables/${unmarked.id}/sheets`, gm.token));
    assert.equal(once[0].values.look, "后来改的");
    // At a start: an ended table still due is kept before the module serves.
    const atStart = data(
      await req("POST", "/tables", gm.token, { module: "keep", title: "重启时留的桌" }),
      201,
    );
    data(
      await req("POST", `/tables/${atStart.id}/join`, player.token, { sheetId: playerSheet.id }),
    );
    const again = breakOnce(t, "keepSheetSnapshots", "bulkWrite", () => true);
    data(await req("POST", `/tables/${atStart.id}/end`, gm.token));
    again.restore();
    await s.close();
    const restarted = await serve(t, { installed: modules() }, { dbName: s.dbName });
    await waitUntil(
      async () =>
        !!(await restarted.db.collection<any>("genericTables").findOne({ _id: atStart.id }))
          ?.snapshotAt,
      "the keep at the start",
    );
    assert.equal(
      await restarted.db.collection("keepSheetSnapshots").countDocuments({ tableId: atStart.id }),
      1,
    );

    // A table that ended before tables kept their sheets: nothing, for everyone.
    await restarted.db
      .collection<any>("genericTables")
      .updateOne({ _id: table.id }, { $unset: { snapshotAt: "" } });
    assert.deepEqual(restarted.data(await restarted.req("GET", tp + "/sheets", gm.token)), []);
  },
);

test(
  "一张卡在一张桌上只坐一处：主持人放上桌的卡，卡主交出主持后不能再作为玩家带进来；玩家带来的卡也不能再放成 NPC",
  { timeout: 60000 },
  async (t) => {
    const control: Control = { calls: [] };
    let npcSeat: ReturnType<typeof hold> | undefined;
    const s = await serve(t, {
      installed: [
        keepModule(control, "dual", {
          pcHostSeat: true,
          // Holds the module's decision on a host's seat, so the table can change meanwhile.
          register: (sheets) => {
            const provider = sheets.provider!;
            sheets.use({
              ...provider,
              async seat(user, sheetId, as) {
                const held = as === "npc" ? npcSeat : undefined;
                if (held) {
                  npcSeat = undefined;
                  held.enter();
                  await held.released;
                }
                return provider.seat(user, sheetId, as);
              },
            });
          },
        }),
      ],
    });
    const { req, data, fails, db } = s;
    const first = await s.account("先主持的 GM", "gm");
    const next = await s.account("接手的 GM", "gm");
    const own = await sheetOf(s, first, "pc", {}, "dual");
    const table = data(
      await req("POST", "/tables", first.token, { module: "dual", title: "一卡一座" }),
      201,
    );
    const tp = "/tables/" + table.id;
    data(await req("POST", tp + "/sheets", first.token, { sheetId: own.id }));
    data(
      await req("POST", "/grants", first.token, {
        userId: next.user.id,
        module: "dual",
        tableId: table.id,
      }),
      201,
    );
    // The former host no longer hosts the table and never played there: they may join, but not
    // with the sheet that sits there as an NPC.
    fails(
      await req("POST", tp + "/join", first.token, { sheetId: own.id }),
      409,
      "TABLE_SHEET_SEATED",
    );
    const joined = data(await req("POST", tp + "/join", first.token));
    assert.deepEqual(
      joined.players.map((p: any) => [p.id, p.sheetId]),
      [[first.user.id, null]],
    );
    assert.deepEqual(
      joined.npcs.map((n: any) => n.sheetId),
      [own.id],
    );
    const seen = data(await req("GET", "/sheets/" + own.id, first.token));
    assert.deepEqual(
      seen.tables.map((x: any) => [x.id, x.seat]),
      [[table.id, "npc"]],
    );

    // The other way round no route reaches (a host never plays at their table), so the seat is
    // made in the database while the module decides: the write still refuses a second seat.
    const mine = await sheetOf(s, next, "pc", {}, "dual");
    const gate = hold();
    npcSeat = gate;
    const seating = req("POST", tp + "/sheets", next.token, { sheetId: mine.id });
    await gate.reached;
    await db
      .collection<any>("genericTables")
      .updateOne(
        { _id: table.id },
        { $push: { seats: { userId: next.user.id, sheetId: mine.id } } },
      );
    gate.open();
    fails(await seating, 409, "TABLE_SHEET_SEATED");
    fails(
      await req("POST", tp + "/sheets", next.token, { sheetId: mine.id }),
      409,
      "TABLE_SHEET_SEATED",
    );
    const after = (await db.collection<any>("genericTables").findOne({ _id: table.id }))!;
    assert.deepEqual(
      after.npcs.map((n: any) => n.sheetId),
      [own.id],
    );
  },
);

test(
  "不再声明角色卡的模块：停机留在桌上的卡面工作登记照样清除，不挡住启动",
  { timeout: 60000 },
  async (t) => {
    const control: Control = { calls: [] };
    const first = await serve(t, { installed: [keepModule(control, "fade")] }, { keep: true });
    const gm = await first.account("主持人", "gm");
    const table = first.data(
      await first.req("POST", "/tables", gm.token, { module: "fade", title: "停机时有工作" }),
      201,
    );
    const npc = await sheetOf(first, gm, "npc", {}, "fade");
    first.data(
      await first.req("POST", `/tables/${table.id}/sheets`, gm.token, { sheetId: npc.id }),
    );
    // Work a server that stopped (before servers kept records) left at the table.
    await first.db.collection<any>("genericTables").updateOne(
      { _id: table.id },
      {
        $push: {
          _actions: { _id: randomUUID(), sheetId: npc.id, actorId: gm.user.id, role: "host" },
        },
      },
    );
    await first.close();
    const later = await serve(
      t,
      { installed: [keepModule(control, "fade", { noSheets: true })] },
      {
        dbName: first.dbName,
      },
    );
    const listed = later
      .data(await later.req("GET", "/modules", gm.token))
      .modules.find((m: any) => m.id === "fade");
    assert.equal(listed.state, "running");
    const cleared = (await later.db.collection<any>("genericTables").findOne({ _id: table.id }))!;
    assert.deepEqual(cleared._actions, []);
  },
);
