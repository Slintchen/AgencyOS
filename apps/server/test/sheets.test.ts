import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Collection } from "mongodb";
import { io, type Socket } from "socket.io-client";
import { buildApp, type AppOptions } from "../src/app.js";
import { hashPassword } from "../src/platform/accounts.js";
import {
  ApiError,
  defineModule,
  sdkVersion,
  type AnyModule,
  type ModuleSheets,
  type SheetActionCall,
  type SheetDeclaration,
} from "../src/sdk/index.js";
import diceChat from "../../../examples/modules/dice-chat/index.js";

// Character sheets (phase 4-2): the declaration a module makes and the registry checks, the
// stored sheets with their types, who reads and changes which field (owner, host, other players,
// observing platform GMs, platform GMs who played, outsiders), computed values, seats at generic
// tables, actions run by the module, the end, a leave and a hand-over waiting for sheet work, and
// the `sheet:changed` push.
const mongoUri = process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017";
const password = "sheets-test-password";

type Account = { token: string; user: { id: string; displayName: string } };

/**
 * A server on its own database, dropped when the test ends; `keep` leaves the database for a
 * later server of the same test (`dbName`), which drops it.
 */
async function serve(
  t: test.TestContext,
  options: AppOptions,
  { dbName, keep = false }: { dbName?: string; keep?: boolean } = {},
) {
  dbName ??= "triangle_sheets_" + randomUUID().replaceAll("-", "");
  const built = await buildApp({ mongoUri, dbName, logger: false, ...options });
  const { app, db } = built;
  const sockets: Socket[] = [];
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    for (const s of sockets) {
      s.removeAllListeners();
      s.disconnect();
    }
    try {
      if (!keep) {
        assert.match(db.databaseName, /^triangle_sheets_[a-f0-9]{32}$/);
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
    const email = randomUUID().slice(0, 8) + "@sheets.test";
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
    const changed: any[] = [],
      messages: any[] = [];
    socket.on("sheet:changed", (n: any) => changed.push(n));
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
    return { socket, changed, messages, join };
  };
  return { ...built, dbName, close, req, data, fails, account, connect };
}

const waitUntil = async (ok: () => boolean | Promise<boolean>, what: string) => {
  const until = Date.now() + 5000;
  while (!(await ok())) {
    if (Date.now() > until) throw new Error("timed out waiting for " + what);
    await new Promise((r) => setTimeout(r, 20));
  }
};

/** A test-only module on the generic table flow; `sheets` as given. */
function sheetModule(
  id: string,
  sheets: SheetDeclaration<any> | undefined,
  extra: Partial<AnyModule> = {},
) {
  return defineModule({
    id,
    name: "测试卡面 " + id,
    version: "0.1.0",
    sdk: sdkVersion,
    routePrefixes: ["/" + id],
    capabilities: [],
    tables: { openHosting: false, generic: {} },
    dice: { freeRolls: false },
    ...(sheets ? { sheets } : {}),
    async register(ctx) {
      return { sheets: ctx.sheets };
    },
    ...extra,
  });
}

/** A list whose first place is a hole (`[, ...items]`), the way a sparse literal makes one. */
const holeFirst = (...items: unknown[]) => {
  const list = new Array(items.length + 1);
  items.forEach((item, i) => (list[i + 1] = item));
  return list;
};

const minimal = (fields: unknown[], more: Record<string, unknown> = {}) =>
  ({
    format: 1,
    kinds: [
      { id: "pc", label: "角色", seat: "optional", groups: [{ id: "g", label: "组", fields }] },
    ],
    ...more,
  }) as unknown as SheetDeclaration;

test("GET /modules：卡面声明按格式检查，坏的声明连同原因被拒绝", { timeout: 120000 }, async (t) => {
  const text = { id: "a", type: "text", label: "甲" };
  const refused: [string, SheetDeclaration | undefined, string][] = [
    ["format-two", { ...minimal([text]), format: 2 } as any, "declares format 2"],
    ["twice", minimal([text, text]), "has the field a twice"],
    [
      "owner-blind",
      minimal([{ ...text, see: "hosts", edit: "owner" }]),
      "is edited by its owner, who cannot see it",
    ],
    [
      "no-compute",
      minimal([{ id: "c", type: "integer", label: "合", computed: true }]),
      "no compute hook",
    ],
    [
      "no-run",
      {
        ...minimal([text]),
        kinds: [{ ...(minimal([text]).kinds[0] as any), actions: [{ id: "x", label: "动" }] }],
      } as any,
      "no run hook",
    ],
    [
      "bad-default",
      minimal([{ id: "n", type: "integer", label: "数", max: 3, default: 5 }]),
      "default",
    ],
    ["min-max", minimal([{ id: "n", type: "number", label: "数", min: 4, max: 3 }]), "min above"],
    [
      "list-in-list",
      minimal([
        {
          id: "l",
          type: "list",
          label: "表",
          item: [{ id: "m", type: "list", label: "内", item: [text] }],
        },
      ]),
      "must have a type",
    ],
    ["unknown-key", minimal([{ ...text, colour: "red" }]), "has a field colour"],
    ["no-language", minimal([{ ...text, label: { en: "A" } }]), "has no zh-CN text"],
    [
      "two-seats",
      {
        format: 1,
        kinds: [
          {
            id: "a",
            label: "甲",
            seat: "optional",
            groups: [{ id: "g", label: "组", fields: [text] }],
          },
          {
            id: "b",
            label: "乙",
            seat: "required",
            groups: [{ id: "g", label: "组", fields: [text] }],
          },
        ],
      } as any,
      "seats more than one kind",
    ],
    [
      "action-list",
      {
        ...minimal([text]),
        run: async () => {},
        kinds: [
          { ...(minimal([text]).kinds[0] as any), actions: [{ id: "x", label: "动", list: "a" }] },
        ],
      } as any,
      "names no list field",
    ],
    // Ids every object inherits would read as given where they are not.
    [
      "reserved-field",
      minimal([{ ...text, id: "constructor" }]),
      "has the reserved id constructor",
    ],
    [
      "reserved-param",
      {
        ...minimal([text]),
        run: async () => {},
        kinds: [
          {
            ...(minimal([text]).kinds[0] as any),
            actions: [{ id: "x", label: "动", params: [{ ...text, id: "toString" }] }],
          },
        ],
      } as any,
      "has the reserved id toString",
    ],
    // A hole in a list is refused, not skipped (it would be served as null).
    [
      "hole-groups",
      {
        format: 1,
        kinds: [
          {
            id: "pc",
            label: "角色",
            seat: "none",
            groups: holeFirst({ id: "g", label: "组", fields: [text] }),
          },
        ],
      } as any,
      "group 1 is no object",
    ],
    [
      "hole-options",
      minimal([
        { id: "c", type: "choice", label: "选", options: holeFirst({ value: "a", label: "甲" }) },
      ]),
      "option 1 has an invalid value",
    ],
  ];
  // A module with its own tables may declare sheets its owners keep, but cannot seat them.
  const ownTables = defineModule({
    ...sheetModule("own-tables", minimal([text])),
    tables: { openHosting: false },
  });
  const ownTablesKept = defineModule({
    ...sheetModule("own-tables-kept", {
      format: 1,
      kinds: [
        {
          id: "npc",
          label: "人物",
          seat: "none",
          groups: [{ id: "g", label: "组", fields: [text] }],
        },
      ],
    }),
    tables: { openHosting: false },
    async register() {
      return {};
    },
  });
  const { req, data, account } = await serve(t, {
    installed: [
      diceChat,
      ...refused.map(([id, sheets]) => sheetModule(id, sheets)),
      ownTables,
      ownTablesKept,
    ],
  });
  const player = await account("模块读者");
  const list = data(await req("GET", "/modules", player.token));
  const byId = new Map(list.modules.map((m: any) => [m.id, m]));
  for (const [id, , reason] of refused) {
    const m: any = byId.get(id);
    assert.equal(m?.state, "refused", id);
    assert.equal(m.reason.code, "MODULE_INVALID", id);
    assert.match(m.reason.message, /has an invalid sheet declaration/, id);
    assert.ok(m.reason.message.includes(reason), `${id}: ${m.reason.message}`);
    assert.equal(m.sheets, null);
  }
  assert.equal((byId.get("own-tables") as any).state, "refused");
  assert.match(
    (byId.get("own-tables") as any).reason.message,
    /does not use the generic table flow/,
  );
  assert.equal((byId.get("own-tables-kept") as any).state, "running");
  // CoC7 declares none; the sample's declaration is served with every property filled in.
  assert.equal((byId.get("coc7") as any).sheets, null);
  const sample: any = byId.get("dice-chat");
  assert.equal(sample.state, "running");
  assert.equal(sample.sdk, diceChat.sdk);
  const kind = sample.sheets.kinds[0];
  assert.deepEqual(
    {
      format: sample.sheets.format,
      language: sample.sheets.language,
      id: kind.id,
      seat: kind.seat,
    },
    { format: 1, language: "zh-CN", id: "character", seat: "optional" },
  );
  assert.deepEqual(kind.label, { "zh-CN": "角色" });
  const fields = kind.groups.flatMap((g: any) => g.fields);
  assert.deepEqual(
    fields.map((f: any) => [f.id, f.type, f.see, f.edit, f.computed]),
    [
      ["concept", "text", "table", "owner", false],
      ["notes", "text", "owner", "owner", false],
      ["hostNote", "text", "hosts", "host", false],
      ["might", "integer", "table", "owner", false],
      ["wits", "integer", "table", "owner", false],
      ["total", "integer", "table", "none", true],
      ["luck", "resource", "table", "both", false],
      ["items", "list", "table", "owner", false],
    ],
  );
  assert.deepEqual(
    fields.find((f: any) => f.id === "luck"),
    {
      id: "luck",
      type: "resource",
      label: { "zh-CN": "运气" },
      hint: null,
      computed: false,
      see: "table",
      edit: "both",
      min: 0,
      max: 10,
      maxLength: null,
      multiline: false,
      options: null,
      maxItems: null,
      item: null,
      default: { current: 3, max: 3 },
    },
  );
  assert.deepEqual(
    kind.actions.map((a: any) => [a.id, a.run, a.activeOnly, a.group, a.list, a.params.length]),
    [
      ["roll", "owner", true, "stats", null, 1],
      ["use", "owner", true, null, "items", 0],
    ],
  );
  const protocol = data(await req("GET", "/protocol"));
  assert.ok(protocol.capabilities.includes("sheets.v1"));
  assert.equal(protocol.contractVersion, "1.31.0");
});

/** A hold inside a hook: `reached` resolves once the hook waits, `open` lets it go on. */
function hold() {
  let open!: () => void;
  let enter!: () => void;
  const reached = new Promise<void>((resolve) => (enter = resolve));
  const released = new Promise<void>((resolve) => (open = resolve));
  return { reached, released, enter, open };
}

type KitControl = {
  /** Holds the next action (or a compute where `mark` is 99) until released. */
  action?: ReturnType<typeof hold>;
  compute?: ReturnType<typeof hold>;
  /** Makes compute fail or return something else. */
  computeWith?: (values: Record<string, unknown>) => unknown;
  /** Overrides `run` for a test-specific scenario. */
  runWith?: (module: { sheets: ModuleSheets }, call: SheetActionCall) => Promise<void>;
  calls: SheetActionCall[];
  /** The module's `ctx.sheets`, once it started. */
  sheets?: ModuleSheets;
};

/**
 * A test module with every field type, a seated kind with actions and a kind kept by its owner.
 * `control` lets a test hold or break its hooks.
 */
function kitModule(control: KitControl, version = "0.1.0", id = "kit") {
  const sheets: SheetDeclaration<{ sheets: ModuleSheets }> = {
    format: 1,
    kinds: [
      {
        id: "pc",
        label: { "zh-CN": "角色", en: "Character" },
        seat: "required",
        limit: 2,
        groups: [
          {
            id: "main",
            label: "主要",
            fields: [
              { id: "title", type: "text", label: "称号", maxLength: 10 },
              { id: "bio", type: "text", label: "生平", multiline: true, see: "owner" },
              { id: "secret", type: "text", label: "秘密", see: "hosts", edit: "host" },
              { id: "weight", type: "number", label: "重量", min: 0, max: 500.5 },
              { id: "level", type: "integer", label: "等级", min: 1, max: 20, default: 1 },
              {
                id: "side",
                type: "choice",
                label: "阵营",
                options: [
                  { value: "a", label: "甲" },
                  { value: "b", label: "乙" },
                ],
              },
              { id: "ready", type: "boolean", label: "准备好" },
              {
                id: "hp",
                type: "resource",
                label: "生命",
                max: 30,
                default: { current: 10, max: 10 },
                edit: "both",
              },
              { id: "mark", type: "integer", label: "标记", edit: "host" },
              { id: "locked", type: "integer", label: "锁定", edit: "none" },
              { id: "double", type: "integer", label: "双倍等级", computed: true },
              { id: "hidden", type: "text", label: "隐藏计算", computed: true, see: "hosts" },
              {
                id: "gear",
                type: "list",
                label: "装备",
                maxItems: 3,
                item: [
                  { id: "name", type: "text", label: "名", maxLength: 20 },
                  { id: "dice", type: "text", label: "骰", maxLength: 20 },
                ],
              },
            ],
          },
        ],
        actions: [
          {
            id: "check",
            label: "检定",
            params: [
              {
                id: "mode",
                type: "choice",
                label: "方式",
                options: [
                  { value: "normal", label: "普通" },
                  { value: "high", label: "高" },
                  { value: "low", label: "低" },
                ],
              },
              { id: "bonus", type: "integer", label: "加值", min: -5, max: 5 },
            ],
          },
          { id: "prep", label: "准备", activeOnly: false },
          { id: "gm", label: "主持人掷骰", run: "host" },
          { id: "both", label: "谁都行", run: "both" },
          { id: "attack", label: "攻击", list: "gear" },
          { id: "spend", label: "花费" },
          // Changes another sheet through ctx.sheets (`target`: its id).
          {
            id: "poke",
            label: "戳",
            params: [{ id: "target", type: "text", label: "目标", maxLength: 40 }],
          },
          { id: "refuse", label: "拒绝" },
          { id: "crash", label: "出错" },
        ],
      },
      {
        id: "npc",
        label: "人物",
        seat: "none",
        limit: 1,
        groups: [{ id: "g", label: "组", fields: [{ id: "x", type: "integer", label: "x" }] }],
      },
    ],
    async compute(_module, sheet) {
      if (sheet.kind !== "pc") return {};
      if (sheet.values.mark === 99 && control.compute) {
        control.compute.enter();
        await control.compute.released;
      }
      if (control.computeWith) return control.computeWith(sheet.values) as Record<string, unknown>;
      const factor = version === "0.1.0" ? 2 : 3;
      return {
        double: (sheet.values.level as number) * factor,
        hidden: `秘密：${sheet.values.secret as string}`,
      };
    },
    async run(module, call) {
      control.calls.push(call);
      const held = control.action;
      if (held) {
        control.action = undefined;
        held.enter();
        await held.released;
      }
      if (control.runWith) return control.runWith(module, call);
      switch (call.action) {
        case "check": {
          const mode = call.params.mode as string;
          const base = mode === "high" ? "2d20kh1" : mode === "low" ? "2d20kl1" : "1d20";
          const bonus = call.params.bonus as number;
          const expression = bonus ? `${base}${bonus > 0 ? "+" : ""}${bonus}` : base;
          const roll = await call.roll(expression);
          await call.say(`检定：${roll.total}`);
          return;
        }
        case "prep":
        case "both":
          await call.say(`${call.role}：${call.action}`);
          return;
        case "gm":
          await call.roll("1d6", { visibility: "hosts", purpose: "暗骰" });
          return;
        case "attack": {
          const roll = await call.roll(call.item!.dice as string, {
            purpose: call.item!.name as string,
          });
          await call.say(`攻击：${roll.total}`);
          return;
        }
        case "spend": {
          const hp = call.sheet.values.hp as { current: number; max: number };
          await module.sheets.update(
            call.sheet.id,
            { hp: { ...hp, current: hp.current - 1 } },
            { version: call.sheet.version },
          );
          return;
        }
        case "poke":
          await module.sheets.update(call.params.target as string, { mark: 1 });
          return;
        case "refuse":
          throw new ApiError(409, "KIT_REFUSED", "不行。");
        case "crash":
          throw new Error("boom");
      }
    },
  };
  return defineModule<{ sheets: ModuleSheets }>({
    id,
    name: "测试卡面 " + id,
    version,
    sdk: sdkVersion,
    routePrefixes: ["/" + id],
    capabilities: [],
    tables: { openHosting: false, generic: {} },
    dice: { freeRolls: false },
    realtime: { spectators: true },
    sheets,
    async register(ctx) {
      control.sheets = ctx.sheets;
      return { sheets: ctx.sheets };
    },
  });
}

const valid = {
  title: "勇者",
  bio: "第一行\n第二行",
  weight: 70.5,
  level: 3,
  side: "b",
  ready: true,
  hp: { current: 8, max: 12 },
  gear: [{ name: "剑", dice: "1d8+2" }],
};

test(
  "建卡与修改：按声明的类型检查，列表行有 id，操作编号重放，数量上限在并发下也成立",
  { timeout: 120000 },
  async (t) => {
    const control: KitControl = { calls: [] };
    const { req, data, fails, account } = await serve(t, { installed: [kitModule(control)] });
    const owner = await account("卡主");
    const other = await account("别人");
    const create = (who: Account, body: Record<string, unknown>) =>
      req("POST", "/sheets", who.token, { module: "kit", kind: "pc", name: "甲", ...body });
    // Every type refuses what does not fit it, and only stored fields may be given.
    const refused: Record<string, unknown>[] = [
      { title: "一二三四五六七八九十十" },
      { title: "两\n行" },
      { weight: 501 },
      { weight: "70" },
      { level: 0 },
      { level: 1.5 },
      { side: "c" },
      { ready: "yes" },
      { hp: { current: 11, max: 10 } },
      { hp: { current: 5, max: 31 } },
      { hp: { current: -1, max: 5 } },
      { hp: { current: 1, max: 5, temp: 1 } },
      { unknown: 1 },
      { double: 4 },
      {
        gear: [
          { name: "a", dice: "1" },
          { name: "b", dice: "1" },
          { name: "c", dice: "1" },
          { name: "d", dice: "1" },
        ],
      },
      { gear: [{ name: "a" }] },
      { gear: [{ name: "a", dice: "1", colour: "red" }] },
      {
        gear: [
          { id: "7d1f0a44-50a4-4f43-9e47-4e9b5b0c8f11", name: "a", dice: "1" },
          { id: "7d1f0a44-50a4-4f43-9e47-4e9b5b0c8f11", name: "b", dice: "1" },
        ],
      },
    ];
    for (const values of refused) fails(await create(owner, { values }), 400, "VALIDATION_ERROR");
    fails(
      await req("POST", "/sheets", owner.token, { module: "kit", kind: "monster", name: "甲" }),
      400,
      "SHEET_KIND",
    );
    fails(
      await req("POST", "/sheets", owner.token, { module: "coc7", kind: "pc", name: "甲" }),
      400,
      "SHEET_MODULE",
    );
    // A new sheet takes only what its owner may change later: a host's field or one only the
    // module writes is refused, and nothing is created.
    for (const values of [{ secret: "自封" }, { mark: 9 }, { locked: 9 }])
      fails(await create(owner, { values }), 403, "SHEET_FIELD_FORBIDDEN");
    assert.deepEqual(data(await req("GET", "/sheets", owner.token)), []);
    // A valid sheet: the given values, defaults for the rest, computed values, row ids.
    const operationId = randomUUID();
    const sheet = data(await create(owner, { values: valid, operationId }), 201);
    assert.equal(sheet.kind, "pc");
    assert.equal(sheet.owner.id, owner.user.id);
    assert.equal(sheet.version, 0);
    const rowId = sheet.values.gear[0].id;
    assert.match(rowId, /^[0-9a-f-]{36}$/);
    assert.deepEqual(sheet.values, {
      ...valid,
      gear: [{ id: rowId, name: "剑", dice: "1d8+2" }],
      mark: 0,
      locked: 0,
      double: 6,
    });
    assert.deepEqual(sheet.access, { owner: true, host: false, secrets: false });
    assert.deepEqual(sheet.editable, [
      "title",
      "bio",
      "weight",
      "level",
      "side",
      "ready",
      "hp",
      "gear",
    ]);
    assert.deepEqual(sheet.tables, []);
    // A replay answers with the same sheet; another request under the same operation is refused.
    const replay = data(await create(owner, { values: valid, operationId }), 200);
    assert.equal(replay.id, sheet.id);
    // The same request with its keys in another order is the same request.
    const reordered = Object.fromEntries(Object.entries(valid).reverse());
    const reorderedReplay = await req("POST", "/sheets", owner.token, {
      operationId,
      values: reordered,
      name: "甲",
      kind: "pc",
      module: "kit",
    });
    assert.equal(data(reorderedReplay, 200).id, sheet.id);
    fails(
      await create(owner, { values: { ...valid, level: 4 }, operationId }),
      409,
      "SHEET_OPERATION_CONFLICT",
    );
    // Updates: checked the same way, with the version, and as the owner may.
    const sheetPath = "/sheets/" + sheet.id;
    fails(
      await req("PATCH", sheetPath, owner.token, { values: { level: 21 } }),
      400,
      "VALIDATION_ERROR",
    );
    fails(
      await req("PATCH", sheetPath, owner.token, { values: { double: 2 } }),
      400,
      "VALIDATION_ERROR",
    );
    for (const field of ["secret", "mark", "locked"])
      fails(
        await req("PATCH", sheetPath, owner.token, {
          values: { [field]: field === "secret" ? "x" : 1 },
        }),
        403,
        "SHEET_FIELD_FORBIDDEN",
      );
    fails(
      await req("PATCH", sheetPath, owner.token, { values: { level: 5 }, version: 7 }),
      409,
      "SHEET_VERSION",
    );
    const updated = data(
      await req("PATCH", sheetPath, owner.token, {
        name: "乙",
        version: 0,
        values: {
          level: 5,
          gear: [
            { id: rowId, name: "长剑", dice: "1d10" },
            { name: "弓", dice: "1d6" },
          ],
        },
      }),
    );
    assert.equal(updated.version, 1);
    assert.equal(updated.name, "乙");
    assert.equal(updated.values.double, 10);
    assert.equal(updated.values.gear[0].id, rowId);
    assert.match(updated.values.gear[1].id, /^[0-9a-f-]{36}$/);
    assert.equal(updated.values.title, "勇者");
    // Nobody else reads it while it is at no table.
    fails(await req("GET", sheetPath, other.token), 404, "SHEET_NOT_FOUND");
    fails(
      await req("PATCH", sheetPath, other.token, { values: { level: 2 } }),
      404,
      "SHEET_NOT_FOUND",
    );
    fails(await req("GET", "/sheets/not-a-sheet", owner.token), 404, "SHEET_NOT_FOUND");
    // Lists: one's own sheets only.
    const npc = data(
      await req("POST", "/sheets", owner.token, { module: "kit", kind: "npc", name: "路人" }),
      201,
    );
    assert.deepEqual(npc.values, { x: 0 });
    assert.deepEqual(
      data(await req("GET", "/sheets?module=kit", owner.token)).map((s: any) => s.id),
      [npc.id, sheet.id],
    );
    assert.deepEqual(data(await req("GET", "/sheets", other.token)), []);
    fails(await req("GET", "/sheets?module=nothing", owner.token), 400, "SHEET_MODULE");
    // The limit: two of the kind, then refused; six at once from another account give exactly two.
    data(await create(owner, {}), 201);
    fails(await create(owner, {}), 409, "SHEET_LIMIT");
    fails(
      await req("POST", "/sheets", owner.token, { module: "kit", kind: "npc", name: "又一个" }),
      409,
      "SHEET_LIMIT",
    );
    const burst = await Promise.all(Array.from({ length: 6 }, () => create(other, {})));
    assert.deepEqual(burst.map((r) => r.statusCode).sort(), [201, 201, 409, 409, 409, 409]);
    assert.equal(data(await req("GET", "/sheets?module=kit", other.token)).length, 2);
  },
);

/** A generic kit table hosted by a platform GM, with the owner and a second player seated. */
async function kitTable(s: Awaited<ReturnType<typeof serve>>) {
  const { req, data, account } = s;
  const host = await account("主持人", "gm");
  const owner = await account("卡主");
  const player = await account("同桌");
  const observer = await account("旁观 GM", "gm");
  const played = await account("玩过的 GM", "gm");
  const outsider = await account("局外人");
  const sheetOf = async (who: Account, values: Record<string, unknown> = {}) =>
    data(
      await req("POST", "/sheets", who.token, {
        module: "kit",
        kind: "pc",
        name: who.user.displayName,
        values,
      }),
      201,
    );
  const ownerSheet = await sheetOf(owner, valid);
  const playerSheet = await sheetOf(player);
  const playedSheet = await sheetOf(played);
  const table = data(
    await req("POST", "/tables", host.token, { module: "kit", title: "卡面桌" }),
    201,
  );
  const t = "/tables/" + table.id;
  data(await req("POST", t + "/join", owner.token, { sheetId: ownerSheet.id }));
  data(await req("POST", t + "/join", player.token, { sheetId: playerSheet.id }));
  data(await req("POST", t + "/join", played.token, { sheetId: playedSheet.id }));
  data(await req("POST", t + "/leave", played.token));
  return { host, owner, player, observer, played, outsider, ownerSheet, playerSheet, table, t };
}

test(
  "谁能读、谁能改：主人、主持人、同桌玩家、旁观的平台 GM、玩过的平台 GM、局外人",
  { timeout: 120000 },
  async (t) => {
    const control: KitControl = { calls: [] };
    const s = await serve(t, { installed: [kitModule(control)] });
    const { req, data, fails } = s;
    const k = await kitTable(s);
    const { host, owner, player, observer, played, outsider, ownerSheet, playerSheet, table } = k;
    // Joining: the seated kind is required, and only one's own sheet of it is accepted.
    const late = await s.account("迟到者");
    const lateNpc = data(
      await req("POST", "/sheets", late.token, { module: "kit", kind: "npc", name: "路人" }),
      201,
    );
    fails(await req("POST", k.t + "/join", late.token, {}), 400, "TABLE_SHEET_REQUIRED");
    fails(
      await req("POST", k.t + "/join", late.token, { sheetId: ownerSheet.id }),
      400,
      "TABLE_SHEET_INVALID",
    );
    fails(
      await req("POST", k.t + "/join", late.token, { sheetId: lateNpc.id }),
      400,
      "TABLE_SHEET_INVALID",
    );
    fails(
      await req("POST", k.t + "/join", late.token, { sheetId: randomUUID() }),
      400,
      "TABLE_SHEET_INVALID",
    );
    // The table view says which sheet each player brought (the one who left is gone).
    const view = data(await req("GET", k.t, outsider.token));
    assert.deepEqual(
      view.players.map((p: any) => [p.id, p.sheetId]),
      [
        [owner.user.id, ownerSheet.id],
        [player.user.id, playerSheet.id],
      ],
    );
    // Host edits first, so there is a secret to keep.
    const path = "/sheets/" + ownerSheet.id;
    data(await req("PATCH", path, host.token, { values: { secret: "被诅咒", mark: 2 } }));
    const tableFields = [
      "title",
      "weight",
      "level",
      "side",
      "ready",
      "hp",
      "mark",
      "locked",
      "double",
      "gear",
    ];
    const sorted = (o: object) => Object.keys(o).sort();
    const read = async (who: Account) => data(await req("GET", path, who.token));
    const ownerView = await read(owner);
    assert.deepEqual(sorted(ownerView.values), [...tableFields, "bio"].sort());
    assert.deepEqual(ownerView.access, { owner: true, host: false, secrets: false });
    assert.deepEqual(ownerView.editable, [
      "title",
      "bio",
      "weight",
      "level",
      "side",
      "ready",
      "hp",
      "gear",
    ]);
    assert.deepEqual(ownerView.tables, [
      { id: table.id, title: "卡面桌", status: "recruiting", seat: "player", actions: ["prep"] },
    ]);
    const hostView = await read(host);
    assert.deepEqual(sorted(hostView.values), [...tableFields, "bio", "secret", "hidden"].sort());
    assert.equal(hostView.values.secret, "被诅咒");
    assert.equal(hostView.values.hidden, "秘密：被诅咒");
    assert.deepEqual(hostView.access, { owner: false, host: true, secrets: true });
    assert.deepEqual(hostView.editable, ["secret", "hp", "mark"]);
    // Only `prep` runs before the start, and only for the owner.
    assert.deepEqual(hostView.tables[0].actions, []);
    const observerView = await read(observer);
    assert.deepEqual(sorted(observerView.values), sorted(hostView.values));
    assert.deepEqual(observerView.access, { owner: false, host: false, secrets: true });
    assert.deepEqual(observerView.editable, []);
    assert.deepEqual(observerView.tables[0].actions, []);
    for (const reader of [player, played]) {
      const v = await read(reader);
      assert.deepEqual(sorted(v.values), [...tableFields].sort(), reader.user.displayName);
      assert.deepEqual(v.access, { owner: false, host: false, secrets: false });
      assert.deepEqual(v.editable, []);
      assert.deepEqual(v.tables[0].actions, []);
    }
    fails(await req("GET", path, outsider.token), 404, "SHEET_NOT_FOUND");
    // Changes: each only what they may.
    fails(
      await req("PATCH", path, host.token, { values: { title: "改名" } }),
      403,
      "SHEET_FIELD_FORBIDDEN",
    );
    fails(await req("PATCH", path, host.token, { name: "改名" }), 403, "SHEET_FIELD_FORBIDDEN");
    fails(
      await req("PATCH", path, host.token, { values: { locked: 1 } }),
      403,
      "SHEET_FIELD_FORBIDDEN",
    );
    for (const reader of [player, played, observer])
      fails(
        await req("PATCH", path, reader.token, { values: { hp: { current: 1, max: 12 } } }),
        403,
        "SHEET_FIELD_FORBIDDEN",
      );
    fails(
      await req("PATCH", path, outsider.token, { values: { hp: { current: 1, max: 12 } } }),
      404,
      "SHEET_NOT_FOUND",
    );
    const hit = data(
      await req("PATCH", path, host.token, { values: { hp: { current: 5, max: 12 } } }),
    );
    assert.deepEqual(hit.values.hp, { current: 5, max: 12 });
    const healed = data(
      await req("PATCH", path, owner.token, { values: { hp: { current: 12, max: 12 } } }),
    );
    assert.deepEqual(healed.values.hp, { current: 12, max: 12 });
    assert.equal(healed.values.secret, undefined);
    // The table's sheets: every seated sheet, each as the reader sees it.
    const atTable = async (who: Account) => data(await req("GET", k.t + "/sheets", who.token));
    const hostList = await atTable(host);
    assert.deepEqual(
      hostList.map((v: any) => v.id),
      [ownerSheet.id, playerSheet.id],
    );
    assert.equal(hostList[0].values.secret, "被诅咒");
    const playerList = await atTable(player);
    assert.deepEqual(
      playerList.map((v: any) => [v.id, v.access.owner, "bio" in v.values]),
      [
        [ownerSheet.id, false, false],
        [playerSheet.id, true, true],
      ],
    );
    assert.equal((await atTable(observer))[0].values.secret, "被诅咒");
    assert.equal((await atTable(played))[0].values.secret, undefined);
    fails(await req("GET", k.t + "/sheets", outsider.token), 403, "TABLE_READ_FORBIDDEN");
    fails(
      await req("GET", "/tables/" + randomUUID() + "/sheets", host.token),
      404,
      "TABLE_NOT_FOUND",
    );
    // A leave takes the sheet off the table: the host neither reads nor changes it any more.
    data(await req("POST", k.t + "/leave", player.token));
    fails(await req("GET", "/sheets/" + playerSheet.id, host.token), 404, "SHEET_NOT_FOUND");
    // So does the end: the table's hosts and readers lose the sheet; its owner keeps it.
    data(await req("POST", k.t + "/end", host.token));
    for (const reader of [host, observer, played])
      fails(await req("GET", path, reader.token), 404, "SHEET_NOT_FOUND");
    fails(
      await req("PATCH", path, host.token, { values: { hp: { current: 1, max: 12 } } }),
      404,
      "SHEET_NOT_FOUND",
    );
    assert.deepEqual((await read(owner)).tables, []);
    // What the table kept of its sheets at the end is for its host only (module-sheets.test.ts).
    assert.deepEqual(
      (await atTable(host)).map((v: any) => [v.id, v.snapshot?.tableId, v.editable]),
      [[ownerSheet.id, table.id, []]],
    );
    for (const reader of [owner, observer, played]) assert.deepEqual(await atTable(reader), []);
  },
);

test(
  "动作：模块决定掷什么、说什么；只有动作允许的人、只在卡所在的桌上、按需在开始之后",
  { timeout: 120000 },
  async (t) => {
    const control: KitControl = { calls: [] };
    const s = await serve(t, { installed: [kitModule(control), diceChat] });
    const { req, data, fails } = s;
    const k = await kitTable(s);
    const { host, owner, player, observer, played, outsider, ownerSheet, table } = k;
    const run = (
      who: Account,
      action: string,
      body: Record<string, unknown> = {},
      sheet = ownerSheet.id,
    ) =>
      req("POST", `/sheets/${sheet}/actions/${action}`, who.token, { tableId: table.id, ...body });
    // Before the start only an action that does not need it runs.
    fails(await run(owner, "check"), 409, "SHEET_ACTION_INACTIVE");
    const prep = data(await run(owner, "prep"), 201);
    assert.deepEqual(prep.rolls, []);
    assert.deepEqual(
      prep.messages.map((m: any) => [m.kind, m.text, m.authorId]),
      [["system", "owner：prep", null]],
    );
    data(await req("POST", k.t + "/start", host.token), 200);
    // The module decides the dice from the parameters; the platform rolls and records them.
    const check = data(await run(owner, "check", { params: { mode: "high", bonus: 2 } }), 201);
    assert.equal(check.rolls.length, 1);
    const [roll] = check.rolls;
    assert.equal(roll.expression, "2d20kh1+2");
    assert.equal(roll.actorId, owner.user.id);
    assert.equal(roll.tableId, table.id);
    assert.equal(roll.visibility, "table");
    assert.equal(roll.purpose, "检定");
    assert.equal(roll.terms[0].faces.length, 2);
    assert.deepEqual(
      check.messages.map((m: any) => m.text),
      [`检定：${roll.total}`],
    );
    const call = control.calls.at(-1)!;
    assert.deepEqual(
      {
        action: call.action,
        role: call.role,
        params: call.params,
        item: call.item,
        table: call.table.status,
      },
      {
        action: "check",
        role: "owner",
        params: { mode: "high", bonus: 2 },
        item: null,
        table: "active",
      },
    );
    assert.equal(call.sheet.id, ownerSheet.id);
    assert.equal(call.sheet.values.secret, "");
    // Defaults fill the parameters not given; wrong ones are refused before the module runs.
    data(await run(owner, "check"), 201);
    assert.deepEqual(control.calls.at(-1)!.params, { mode: "normal", bonus: 0 });
    const before = control.calls.length;
    fails(await run(owner, "check", { params: { bonus: 6 } }), 400, "VALIDATION_ERROR");
    fails(await run(owner, "check", { params: { other: 1 } }), 400, "VALIDATION_ERROR");
    fails(await run(owner, "check", { item: randomUUID() }), 400, "SHEET_ACTION_ITEM");
    assert.equal(control.calls.length, before);
    // The chat has the roll and the module's message, for everyone at the table.
    const chat = data(await req("GET", k.t + "/messages", player.token));
    assert.ok(chat.items.some((m: any) => m.roll?.id === roll.id));
    assert.ok(chat.items.some((m: any) => m.text === `检定：${roll.total}`));
    // Who runs: an owner's action is the owner's; a host's action the host's; `both` either.
    for (const who of [player, observer, played, host])
      fails(await run(who, "check"), 403, "SHEET_ACTION_FORBIDDEN");
    fails(await run(outsider, "check"), 404, "SHEET_NOT_FOUND");
    fails(await run(owner, "gm"), 403, "SHEET_ACTION_FORBIDDEN");
    const gm = data(await run(host, "gm"), 201);
    assert.equal(gm.rolls[0].visibility, "hosts");
    assert.equal(gm.rolls[0].actorId, host.user.id);
    const ownerLog = data(await req("GET", k.t + "/rolls", owner.token));
    assert.ok(!ownerLog.items.some((r: any) => r.id === gm.rolls[0].id));
    assert.equal(data(await run(host, "both"), 201).messages[0].text, "host：both");
    assert.equal(data(await run(owner, "both"), 201).messages[0].text, "owner：both");
    // Where: only at a table the sheet is at, only an action its kind declares.
    fails(await run(owner, "fly"), 404, "SHEET_ACTION_NOT_FOUND");
    const other = data(
      await req("POST", "/tables", host.token, { module: "kit", title: "另一桌" }),
      201,
    );
    fails(await run(owner, "check", { tableId: other.id }), 409, "SHEET_NOT_AT_TABLE");
    fails(await run(owner, "check", { tableId: randomUUID() }), 409, "SHEET_NOT_AT_TABLE");
    // On a list's row: the row is required and handed to the module; a bad expression is a 400.
    const sword = ownerSheet.values.gear[0];
    fails(await run(owner, "attack"), 400, "SHEET_ACTION_ITEM");
    fails(await run(owner, "attack", { item: randomUUID() }), 400, "SHEET_ACTION_ITEM");
    const attack = data(await run(owner, "attack", { item: sword.id }), 201);
    assert.equal(attack.rolls[0].expression, "1d8+2");
    assert.equal(attack.rolls[0].purpose, "剑");
    assert.deepEqual(control.calls.at(-1)!.item, sword);
    data(
      await req("PATCH", "/sheets/" + ownerSheet.id, owner.token, {
        values: { gear: [{ ...sword, dice: "两颗骰子" }] },
      }),
    );
    fails(await run(owner, "attack", { item: sword.id }), 400, "DICE_EXPRESSION");
    // The module may refuse with its own error; a failure of its own is a 500 and is logged.
    fails(await run(owner, "refuse"), 409, "KIT_REFUSED");
    fails(await run(owner, "crash"), 500, "SHEET_ACTION_FAILED");
    // The module changes the sheet through ctx.sheets: checked by type, recomputed, a new version.
    const versionBefore = data(await req("GET", "/sheets/" + ownerSheet.id, owner.token)).version;
    data(await run(owner, "spend"), 201);
    const spent = data(await req("GET", "/sheets/" + ownerSheet.id, owner.token));
    assert.equal(spent.values.hp.current, 7);
    assert.equal(spent.version, versionBefore + 1);
    // ctx.sheets reaches only the module's own sheets, and honours the version it is given.
    const foreign = data(
      await req("POST", "/sheets", owner.token, {
        module: "dice-chat",
        kind: "character",
        name: "别的模块",
      }),
      201,
    );
    assert.equal(await control.sheets!.get(foreign.id), null);
    await assert.rejects(control.sheets!.update(foreign.id, { might: 1 }), {
      code: "SHEET_NOT_FOUND",
    });
    assert.equal((await control.sheets!.get(ownerSheet.id))?.version, spent.version);
    await assert.rejects(
      control.sheets!.update(ownerSheet.id, { level: 2 }, { version: spent.version - 1 }),
      { code: "SHEET_VERSION" },
    );
    await assert.rejects(control.sheets!.update(ownerSheet.id, { level: 21 }), {
      name: "ZodError",
    });
    const byModule = await control.sheets!.update(
      ownerSheet.id,
      { locked: 7 },
      { version: spent.version },
    );
    assert.equal(byModule.values.locked, 7);
    // After the end the sheet is at no table: nothing runs.
    data(await req("POST", k.t + "/end", host.token));
    fails(await run(owner, "check"), 409, "SHEET_NOT_AT_TABLE");
  },
);

const settled = async (p: Promise<unknown>, ms = 300) => {
  let done = false;
  void p.then(
    () => (done = true),
    () => (done = true),
  );
  await new Promise((r) => setTimeout(r, ms));
  return done;
};

test(
  "结束、退出和换主持人等进行中的动作与主持人修改完成；停机留下的登记不挡结束",
  { timeout: 120000 },
  async (t) => {
    const control: KitControl = { calls: [] };
    const s = await serve(t, { installed: [kitModule(control)] }, { keep: true });
    const { req, data, fails, db } = s;
    const k = await kitTable(s);
    const { host, owner, player, ownerSheet, playerSheet, table } = k;
    const run = (who: Account, action: string, tableId = table.id, sheet = ownerSheet.id) =>
      req("POST", `/sheets/${sheet}/actions/${action}`, who.token, { tableId });
    // A leave waits for work on the leaving player's sheet, not for work on another sheet.
    let h = (control.action = hold());
    const prep = run(owner, "prep");
    await h.reached;
    const ownerLeave = req("POST", k.t + "/leave", owner.token);
    assert.equal(await settled(ownerLeave), false, "the leave waits for the owner's action");
    data(await req("POST", k.t + "/leave", player.token));
    // Let the action go: it finishes first, then the leave.
    h.open();
    assert.equal((await prep).statusCode, 201);
    data(await ownerLeave);
    // Seat both again and start.
    data(await req("POST", k.t + "/join", owner.token, { sheetId: ownerSheet.id }));
    data(await req("POST", k.t + "/join", player.token, { sheetId: playerSheet.id }));
    data(await req("POST", k.t + "/start", host.token));
    // A hand-over waits for the old host's action; the action ran as host throughout.
    const grantee = await s.account("接手的人");
    h = control.action = hold();
    const gm = run(host, "gm");
    await h.reached;
    const grant = req("POST", "/grants", host.token, {
      userId: grantee.user.id,
      module: "kit",
      tableId: table.id,
    });
    assert.equal(await settled(grant), false, "the hand-over waits for the host's action");
    h.open();
    assert.equal((await gm).statusCode, 201);
    assert.equal((await grant).statusCode, 201);
    assert.deepEqual(
      data(await req("GET", k.t, owner.token)).hosts.map((h: any) => h.id),
      [grantee.user.id],
    );
    // A host's edit is admitted at the table too: the end waits for it.
    control.compute = hold();
    const edit = req("PATCH", "/sheets/" + ownerSheet.id, grantee.token, { values: { mark: 99 } });
    await control.compute.reached;
    const end = req("POST", k.t + "/end", grantee.token);
    assert.equal(await settled(end), false, "the end waits for the host's edit");
    assert.equal(data(await req("GET", k.t, owner.token)).status, "active");
    control.compute.open();
    control.compute = undefined;
    assert.equal((await edit).statusCode, 200);
    assert.equal(data(await end).status, "ended");
    // And for an action: the action's roll and message come before the end.
    const second = data(
      await req("POST", "/tables", host.token, { module: "kit", title: "第二桌" }),
      201,
    );
    data(await req("POST", `/tables/${second.id}/join`, owner.token, { sheetId: ownerSheet.id }));
    data(await req("POST", `/tables/${second.id}/start`, host.token));
    h = control.action = hold();
    const check = run(owner, "check", second.id);
    await h.reached;
    const secondEnd = req("POST", `/tables/${second.id}/end`, host.token);
    assert.equal(await settled(secondEnd), false, "the end waits for the action");
    h.open();
    const result = data(await check, 201);
    const ended = data(await secondEnd);
    assert.ok(new Date(result.messages[0].createdAt) <= new Date(ended.endedAt));
    assert.ok(new Date(result.rolls[0].createdAt) <= new Date(ended.endedAt));
    fails(await run(owner, "check", second.id), 409, "SHEET_NOT_AT_TABLE");
    // Work holds however old it is (it could still write after an end that passed it): a leave
    // waits about 10 s for it in all, then answers TABLE_BUSY; once it is done the leave goes.
    const third = data(
      await req("POST", "/tables", host.token, { module: "kit", title: "第三桌" }),
      201,
    );
    data(await req("POST", `/tables/${third.id}/join`, owner.token, { sheetId: ownerSheet.id }));
    const tables = db.collection<any>("genericTables");
    const stale = (startedAt: Date) => ({
      _id: randomUUID(),
      actorId: owner.user.id,
      sheetId: ownerSheet.id,
      role: "owner",
      startedAt,
    });
    h = control.action = hold();
    const long = run(owner, "prep", third.id);
    await h.reached;
    // As if it had been running for an hour.
    await tables.updateOne(
      { _id: third.id },
      { $set: { "_actions.$[].startedAt": new Date(Date.now() - 3_600_000) } },
    );
    const waited = Date.now();
    fails(await req("POST", `/tables/${third.id}/leave`, owner.token), 409, "TABLE_BUSY");
    const took = Date.now() - waited;
    assert.ok(took >= 9_000 && took < 20_000, `the leave waited ${took} ms in all`);
    h.open();
    assert.equal((await long).statusCode, 201);
    data(await req("POST", `/tables/${third.id}/leave`, owner.token));
    data(await req("POST", `/tables/${third.id}/join`, owner.token, { sheetId: ownerSheet.id }));
    // A stop in the middle of a hand-over, with a host's work left at the table: the next start
    // clears the work before it resumes the hand-over, which then completes at once.
    const grantee2 = await s.account("重启后接手的人");
    data(
      await req("POST", "/grants", host.token, {
        userId: grantee2.user.id,
        module: "kit",
        tableId: third.id,
      }),
      201,
    );
    await db
      .collection<any>("hostGrants")
      .updateOne({ tableId: third.id, userId: grantee2.user.id }, { $unset: { movedAt: "" } });
    await tables.updateOne({ _id: third.id }, { $set: { hostIds: [host.user.id] } });
    // Work a stop left behind (the owner's and the old host's, as this server's own entries, and
    // one older than the records of servers) is cleared by the next start: this server is marked
    // stopped when it closes.
    const self = (await db.collection<any>("workRunners").findOne({}))!._id;
    await tables.updateOne(
      { _id: third.id },
      {
        $push: {
          _actions: {
            $each: [
              { ...stale(new Date()), runner: self, seq: 1_000_000 },
              {
                ...stale(new Date()),
                _id: randomUUID(),
                actorId: host.user.id,
                role: "host",
                runner: self,
                seq: 1_000_001,
              },
              { ...stale(new Date()), _id: randomUUID() },
            ],
          },
        },
      },
    );
    await s.close();
    const restarted = Date.now();
    const again = await serve(t, { installed: [kitModule(control)] }, { dbName: s.dbName });
    assert.ok(
      Date.now() - restarted < 5000,
      "the start did not wait for work of the stopped server",
    );
    const moved = again.data(await again.req("GET", `/tables/${third.id}`, grantee2.token));
    assert.deepEqual(
      moved.hosts.map((h: any) => h.id),
      [grantee2.user.id],
    );
    const ending = Date.now();
    again.data(await again.req("POST", `/tables/${third.id}/end`, grantee2.token));
    assert.ok(Date.now() - ending < 2000, "the end did not wait for work of the stopped server");
  },
);

test(
  "计算值：模块失败或给错时修改被拒绝；模块换版本后重新计算；存储的多余内容从不出现",
  { timeout: 120000 },
  async (t) => {
    const control: KitControl = { calls: [] };
    const s = await serve(t, { installed: [kitModule(control)] }, { keep: true });
    const { req, data, fails, db } = s;
    const owner = await s.account("卡主");
    const sheet = data(
      await req("POST", "/sheets", owner.token, {
        module: "kit",
        kind: "pc",
        name: "甲",
        values: { level: 4 },
      }),
      201,
    );
    assert.equal(sheet.values.double, 8);
    const path = "/sheets/" + sheet.id;
    const broken: ((values: Record<string, unknown>) => unknown)[] = [
      () => {
        throw new Error("compute failed");
      },
      () => ({ double: "8", hidden: "" }),
      () => ({ double: 8 }),
      () => ({ double: 8, hidden: "", extra: 1 }),
      () => null,
      // Not even serialisable: the answer is still the documented error.
      () => ({ double: 10n, hidden: "" }),
    ];
    for (const computeWith of broken) {
      control.computeWith = computeWith;
      fails(
        await req("PATCH", path, owner.token, { values: { level: 5 } }),
        500,
        "SHEET_COMPUTE_FAILED",
      );
      fails(
        await req("POST", "/sheets", owner.token, { module: "kit", kind: "pc", name: "乙" }),
        500,
        "SHEET_COMPUTE_FAILED",
      );
    }
    control.computeWith = undefined;
    const unchanged = data(await req("GET", path, owner.token));
    assert.equal(unchanged.version, 0);
    assert.equal(unchanged.values.level, 4);
    assert.equal(data(await req("GET", "/sheets?module=kit", owner.token)).length, 1);
    // Stored content the declaration does not describe never reaches a view: undeclared values,
    // undeclared computed values, other fields of the document; a stored value that no longer fits
    // its field shows the field's default.
    const row = randomUUID();
    await db.collection<any>("kitSheets").updateOne(
      { _id: sheet.id },
      {
        $set: {
          "values.canary": "CANARY-SHEET",
          "values.level": 99,
          // Rows and pools keep what still fits (a module that drops or adds a column keeps the
          // rest): the first of each row id, declared columns only, defaults where they misfit.
          "values.hp": { current: 4, max: 9, canary: "CANARY-SHEET" },
          "values.gear": [
            { id: row, name: "盾", canary: "CANARY-SHEET" },
            { id: row, name: "重复的行" },
            { name: "没有 id 的行", dice: "1d4" },
            { id: randomUUID(), name: "太长的名字太长的名字太长的名字太长的名字太长", dice: "1d4" },
          ],
          "computed.canary": "CANARY-SHEET",
          canary: "CANARY-SHEET",
        },
      },
    );
    const shown = data(await req("GET", path, owner.token));
    assert.ok(!JSON.stringify(shown).includes("CANARY"), JSON.stringify(shown));
    assert.equal(shown.values.level, 1);
    assert.deepEqual(shown.values.hp, { current: 4, max: 9 });
    assert.deepEqual(
      shown.values.gear.map((r: any) => [r.name, r.dice]),
      [
        ["盾", ""],
        ["", "1d4"],
      ],
    );
    // A newer module version computes differently: its sheets are computed again at its start.
    await s.close();
    const upgraded = await serve(
      t,
      { installed: [kitModule(control, "0.2.0")] },
      { dbName: s.dbName },
    );
    const stored = () => upgraded.db.collection<any>("kitSheets").findOne({ _id: sheet.id });
    await waitUntil(async () => (await stored())?.computedFor === "0.2.0", "the recomputation");
    const recomputed = upgraded.data(await upgraded.req("GET", path, owner.token));
    assert.equal(recomputed.values.double, 3);
    assert.equal(recomputed.version, 1);
    // The undeclared stored value is still kept (a module may go back to a version that had it).
    assert.equal((await stored())?.values.canary, "CANARY-SHEET");
  },
);

test(
  "推送：sheet:changed 给卡主本人和卡所在桌的频道，别人收不到；桌结束后不再推给那张桌",
  { timeout: 120000 },
  async (t) => {
    const control: KitControl = { calls: [] };
    const s = await serve(t, { installed: [kitModule(control)] });
    const { req, data } = s;
    const k = await kitTable(s);
    const { host, owner, player, observer, outsider, ownerSheet } = k;
    const sockets = {
      owner: await s.connect(owner),
      host: await s.connect(host),
      player: await s.connect(player),
      observer: await s.connect(observer),
      outsider: await s.connect(outsider),
    };
    for (const who of ["host", "player", "observer"] as const)
      assert.deepEqual(await sockets[who].join(k.table.id), { ok: true });
    // The owner hears of a change to their own sheet on every connection, without joining a table.
    const fresh = data(
      await req("POST", "/sheets", owner.token, { module: "kit", kind: "npc", name: "新卡" }),
      201,
    );
    await waitUntil(
      () => sockets.owner.changed.some((n) => n.sheetId === fresh.id),
      "the owner's notice",
    );
    // A change of a seated sheet reaches the table's channel and the owner, as a notice only.
    const changed = data(
      await req("PATCH", "/sheets/" + ownerSheet.id, host.token, { values: { mark: 3 } }),
    );
    const notice = { sheetId: ownerSheet.id, module: "kit", version: changed.version };
    for (const who of ["owner", "host", "player", "observer"] as const)
      await waitUntil(
        () =>
          sockets[who].changed.some(
            (n) => n.sheetId === notice.sheetId && n.version === notice.version,
          ),
        who + "'s notice",
      );
    assert.deepEqual(
      sockets.player.changed.find((n) => n.version === notice.version),
      notice,
    );
    // Once the table ended, a change reaches the owner only.
    data(await req("POST", k.t + "/end", host.token));
    const later = data(
      await req("PATCH", "/sheets/" + ownerSheet.id, owner.token, { values: { level: 9 } }),
    );
    await waitUntil(
      () => sockets.owner.changed.some((n) => n.version === later.version),
      "the owner's late notice",
    );
    // A marker after it, so nothing is still on its way: the player's own sheet changes.
    const marker = data(
      await req("PATCH", "/sheets/" + k.playerSheet.id, player.token, { values: { level: 2 } }),
    );
    await waitUntil(
      () =>
        sockets.player.changed.some(
          (n) => n.version === marker.version && n.sheetId === k.playerSheet.id,
        ),
      "the marker",
    );
    for (const who of ["host", "player", "observer"] as const)
      assert.ok(
        !sockets[who].changed.some(
          (n) => n.sheetId === ownerSheet.id && n.version === later.version,
        ),
        who,
      );
    assert.deepEqual(sockets.outsider.changed, []);
  },
);

test("样例模块：卡、入座、掷骰动作和用掉物品，全部只经过 SDK", { timeout: 120000 }, async (t) => {
  const s = await serve(t, { installed: [diceChat] });
  const { req, data, fails } = s;
  const host = await s.account("样例主持", "gm");
  const owner = await s.account("样例玩家");
  const sheet = data(
    await req("POST", "/sheets", owner.token, {
      module: "dice-chat",
      kind: "character",
      name: "阿甲",
      values: { might: 4, wits: 6, items: [{ name: "火把", count: 1 }] },
    }),
    201,
  );
  assert.equal(sheet.values.total, 10);
  const table = data(
    await req("POST", "/tables", host.token, { module: "dice-chat", title: "样例桌" }),
    201,
  );
  const tp = "/tables/" + table.id;
  data(await req("POST", tp + "/join", owner.token, { sheetId: sheet.id }));
  data(await req("POST", tp + "/start", host.token));
  const action = (name: string, body: Record<string, unknown> = {}) =>
    req("POST", `/sheets/${sheet.id}/actions/${name}`, owner.token, { tableId: table.id, ...body });
  const rolled = data(await action("roll", { params: { stat: "wits" } }), 201);
  assert.equal(rolled.rolls[0].expression, "1d20+6");
  assert.equal(rolled.messages[0].text, `阿甲以智掷骰：${rolled.rolls[0].total}。`);
  const torch = sheet.values.items[0];
  data(await action("use", { item: torch.id }), 201);
  const after = data(await req("GET", "/sheets/" + sheet.id, host.token));
  assert.deepEqual(after.values.items, [{ ...torch, count: 0 }]);
  fails(await action("use", { item: torch.id }), 409, "DICE_CHAT_NONE_LEFT");
  // Hosts write their own note; the owner never sees it, and cannot set it when creating a sheet.
  fails(
    await req("POST", "/sheets", owner.token, {
      module: "dice-chat",
      kind: "character",
      name: "自带备注",
      values: { hostNote: "自己写的主持人备注" },
    }),
    403,
    "SHEET_FIELD_FORBIDDEN",
  );
  data(await req("PATCH", "/sheets/" + sheet.id, host.token, { values: { hostNote: "知道真相" } }));
  assert.equal(
    data(await req("GET", "/sheets/" + sheet.id, owner.token)).values.hostNote,
    undefined,
  );
  // The sample seats sheets optionally: joining without one still works.
  const second = data(
    await req("POST", "/tables", host.token, { module: "dice-chat", title: "无卡桌" }),
    201,
  );
  data(await req("POST", `/tables/${second.id}/join`, owner.token, {}));
});

/**
 * Holds the next call of a driver method on `genericTables` whose arguments match, until
 * `open()`. Every other call passes; the change is undone after the test.
 */
function holdWrite(
  t: test.TestContext,
  method: "updateOne" | "findOneAndUpdate" | "findOne",
  match: (args: any[]) => boolean,
) {
  const proto = Collection.prototype as any;
  const original = proto[method];
  const gate = hold();
  let taken = false;
  proto[method] = function (this: Collection, ...args: any[]) {
    if (!taken && this.collectionName === "genericTables" && match(args)) {
      taken = true;
      gate.enter();
      return gate.released.then(() => original.apply(this, args));
    }
    return original.apply(this, args);
  };
  const restore = () => {
    proto[method] = original;
  };
  t.after(restore);
  return { ...gate, restore };
}
const admission = (args: any[]) => !!args[1]?.$push?._actions;

test(
  "登记与桌的变化互不越过：检查后桌结束、玩家退出或换主持人时不登记；登记了的工作让结束、退出和换主持人等它",
  { timeout: 120000 },
  async (t) => {
    const control: KitControl = { calls: [] };
    const s = await serve(t, { installed: [kitModule(control)] });
    const { req, data, fails, db } = s;
    const k = await kitTable(s);
    const { host, owner, player, ownerSheet, playerSheet, table } = k;
    const run = (who: Account, action: string, tableId = table.id, sheet = ownerSheet.id) =>
      req("POST", `/sheets/${sheet}/actions/${action}`, who.token, { tableId });
    const rolls = () => db.collection("diceRolls").countDocuments({ tableId: table.id });
    // A host's edit checked while the player sat there, admitted after the player left: refused,
    // and the sheet is unchanged.
    let held = holdWrite(t, "updateOne", admission);
    const edit = req("PATCH", "/sheets/" + playerSheet.id, host.token, { values: { mark: 5 } });
    await held.reached;
    data(await req("POST", k.t + "/leave", player.token));
    held.open();
    fails(await edit, 404, "SHEET_NOT_FOUND");
    assert.equal(data(await req("GET", "/sheets/" + playerSheet.id, player.token)).values.mark, 0);
    // The owner's action checked while their sheet sat there, admitted after they left and came
    // back with another sheet: refused (the admission requires this sheet in their seat).
    const before = control.calls.length;
    const spare = data(
      await req("POST", "/sheets", owner.token, { module: "kit", kind: "pc", name: "备用" }),
      201,
    );
    held = holdWrite(t, "updateOne", admission);
    const prepping = run(owner, "prep");
    await held.reached;
    data(await req("POST", k.t + "/leave", owner.token));
    data(await req("POST", k.t + "/join", owner.token, { sheetId: spare.id }));
    held.open();
    fails(await prepping, 409, "SHEET_NOT_AT_TABLE");
    assert.equal(control.calls.length, before);
    data(await req("POST", k.t + "/leave", owner.token));
    data(await req("POST", k.t + "/join", owner.token, { sheetId: ownerSheet.id }));
    data(await req("POST", k.t + "/start", host.token));
    // An action checked while the table was open, admitted after it ended: refused, nothing run.
    const calls = control.calls.length;
    held = holdWrite(t, "updateOne", admission);
    const late = run(owner, "check");
    await held.reached;
    const ended = data(await req("POST", k.t + "/end", host.token));
    assert.equal(ended.status, "ended");
    held.open();
    fails(await late, 409, "SHEET_NOT_AT_TABLE");
    assert.equal(control.calls.length, calls);
    assert.equal(await rolls(), 0);
    // A host's action checked before a hand-over, admitted after it: refused.
    const second = data(
      await req("POST", "/tables", host.token, { module: "kit", title: "第二桌" }),
      201,
    );
    data(await req("POST", `/tables/${second.id}/join`, owner.token, { sheetId: ownerSheet.id }));
    data(await req("POST", `/tables/${second.id}/start`, host.token));
    const grantee = await s.account("接手的人");
    held = holdWrite(t, "updateOne", admission);
    const gm = run(host, "gm", second.id);
    await held.reached;
    data(
      await req("POST", "/grants", host.token, {
        userId: grantee.user.id,
        module: "kit",
        tableId: second.id,
      }),
      201,
    );
    held.open();
    fails(await gm, 403, "SHEET_ACTION_FORBIDDEN");
    const tables = db.collection<any>("genericTables");
    // A late leave (it read the owner's first seat) after the owner left and came back with
    // another sheet, whose action is under way: it neither takes the new seat away while the
    // action runs nor skips waiting for it; it reads again and leaves once the action is done.
    const lateTable = data(
      await req("POST", "/tables", host.token, { module: "kit", title: "迟到的退出" }),
      201,
    );
    const lt = "/tables/" + lateTable.id;
    data(await req("POST", lt + "/join", owner.token, { sheetId: ownerSheet.id }));
    const leaveWrite = holdWrite(t, "findOneAndUpdate", (args) => !!args[1]?.$pull?.participantIds);
    const lateLeave = req("POST", lt + "/leave", owner.token);
    await leaveWrite.reached;
    data(await req("POST", lt + "/leave", owner.token));
    data(await req("POST", lt + "/join", owner.token, { sheetId: spare.id }));
    const work = (control.action = hold());
    const acting = run(owner, "prep", lateTable.id, spare.id);
    await work.reached;
    leaveWrite.open();
    assert.equal(await settled(lateLeave), false, "the late leave waits for the new seat's action");
    assert.deepEqual((await tables.findOne({ _id: lateTable.id }))?.seats, [
      { userId: owner.user.id, sheetId: spare.id },
    ]);
    work.open();
    assert.equal((await acting).statusCode, 201);
    assert.equal(data(await lateLeave).access.member, false);
    leaveWrite.restore();
    // A host's change answers with the sheet as written, also when the table ends right after
    // the work is released and before the answer is made.
    const replyTable = data(
      await req("POST", "/tables", host.token, { module: "kit", title: "回执" }),
      201,
    );
    data(
      await req("POST", `/tables/${replyTable.id}/join`, player.token, { sheetId: playerSheet.id }),
    );
    const release = holdWrite(t, "updateOne", (args) => !!args[1]?.$pull?._actions);
    const patch = req("PATCH", "/sheets/" + playerSheet.id, host.token, { values: { mark: 4 } });
    await release.reached;
    const ending = req("POST", `/tables/${replyTable.id}/end`, host.token);
    // The release lands (by hand), the end goes through, then the held release call returns.
    await tables.updateOne({ _id: replyTable.id }, { $set: { _actions: [] } });
    assert.equal(data(await ending).status, "ended");
    release.open();
    const answered = data(await patch);
    assert.equal(answered?.id, playerSheet.id);
    assert.equal(answered.values.mark, 4);
    release.restore();
    // The other way round: an end, a hand-over and a leave whose own write was decided before an
    // action was admitted wait for that action all the same (their write requires no live work).
    for (const [step, transition, action] of [
      ["end", (args: any[]) => args[1]?.$set?.status === "ended", "check"],
      ["hand-over", (args: any[]) => Array.isArray(args[1]?.$set?.hostIds), "both"],
      ["leave", (args: any[]) => !!args[1]?.$pull?.participantIds, "prep"],
    ] as const) {
      const tableDoc = data(
        await req("POST", "/tables", host.token, { module: "kit", title: step }),
        201,
      );
      const at = "/tables/" + tableDoc.id;
      data(await req("POST", at + "/join", owner.token, { sheetId: ownerSheet.id }));
      if (step !== "leave") data(await req("POST", at + "/start", host.token));
      const write = holdWrite(t, "findOneAndUpdate", transition);
      const next = await s.account("接手 " + step);
      const change =
        step === "end"
          ? req("POST", at + "/end", host.token)
          : step === "hand-over"
            ? req("POST", "/grants", host.token, {
                userId: next.user.id,
                module: "kit",
                tableId: tableDoc.id,
              })
            : req("POST", at + "/leave", owner.token);
      await write.reached;
      const work = (control.action = hold());
      const acting = run(step === "hand-over" ? host : owner, action, tableDoc.id);
      await work.reached;
      write.open();
      assert.equal(await settled(change), false, `the ${step} waits for the action`);
      work.open();
      assert.equal((await acting).statusCode, 201, step);
      assert.ok((await change).statusCode < 300, step);
      write.restore();
    }
  },
);

/**
 * Makes the next matching `updateOne` on `genericTables` fail: `reject` before it reaches the
 * database, `landThenThrow` after it was written (the reply lost). Undone after the test.
 */
function breakWrite(
  t: test.TestContext,
  match: (args: any[]) => boolean,
  mode: "reject" | "landThenThrow",
) {
  const proto = Collection.prototype as any;
  const original = proto.updateOne;
  let taken = false;
  proto.updateOne = async function (this: Collection, ...args: any[]) {
    if (!taken && this.collectionName === "genericTables" && match(args)) {
      taken = true;
      if (mode === "reject") throw new Error("Fixture: the database did not answer");
      await original.apply(this, args);
      throw new Error("Fixture: the answer was lost");
    }
    return original.apply(this, args);
  };
  const restore = () => {
    proto.updateOne = original;
  };
  t.after(restore);
  return { restore, taken: () => taken };
}

test(
  "数据库短暂出错留下的登记：下一次等待时清除本进程已结束的和已停止进程的登记，仍在运行的不动",
  { timeout: 120000 },
  async (t) => {
    const control: KitControl = { calls: [] };
    const s = await serve(t, { installed: [kitModule(control)] });
    const { req, data, fails, db } = s;
    const k = await kitTable(s);
    const { host, owner, ownerSheet, table } = k;
    const tables = db.collection<any>("genericTables");
    const entries = async (id: string) => (await tables.findOne({ _id: id }))?._actions ?? [];
    const run = (action: string, tableId = table.id) =>
      req("POST", `/sheets/${ownerSheet.id}/actions/${action}`, owner.token, { tableId });
    data(await req("POST", k.t + "/start", host.token));
    // The release fails: the action has answered, its entry stays.
    const release = breakWrite(
      t,
      (args) => typeof args[1]?.$pull?._actions?._id === "string",
      "reject",
    );
    const calls = control.calls.length;
    assert.equal((await run("check")).statusCode, 201);
    assert.ok(release.taken());
    // The admission lands but reports a failure: the request fails, and the entry is released
    // at once.
    const landed = breakWrite(t, (args) => !!args[1]?.$push?._actions, "landThenThrow");
    fails(await run("check"), 500, "INTERNAL_ERROR");
    assert.ok(landed.taken());
    assert.equal((await entries(table.id)).length, 1);
    // The admission lands but reports a failure, and the release that follows fails too: the
    // request fails, the module never runs, the entry stays.
    const admission = breakWrite(t, (args) => !!args[1]?.$push?._actions, "landThenThrow");
    const secondRelease = breakWrite(
      t,
      (args) => typeof args[1]?.$pull?._actions?._id === "string",
      "reject",
    );
    fails(await run("check"), 500, "INTERNAL_ERROR");
    assert.ok(admission.taken() && secondRelease.taken());
    assert.equal(control.calls.length, calls + 1);
    assert.equal((await entries(table.id)).length, 2);
    // Neither work runs any more: the end removes both entries and goes through at once.
    const ending = Date.now();
    assert.equal(data(await req("POST", k.t + "/end", host.token)).status, "ended");
    assert.ok(Date.now() - ending < 2000, "the end did not wait for leftovers");
    assert.deepEqual(await entries(table.id), []);
    // Entries of other server processes: one that runs (its record fresh) is kept and holds the
    // table; one that stopped cleanly, and one whose record went silent for two minutes (a crash),
    // are removed by the next wait.
    const second = data(
      await req("POST", "/tables", host.token, { module: "kit", title: "别的进程" }),
      201,
    );
    data(await req("POST", `/tables/${second.id}/join`, owner.token, { sheetId: ownerSheet.id }));
    const runners = db.collection<any>("workRunners");
    const [alive, stopped, silent] = [randomUUID(), randomUUID(), randomUUID()];
    const now = new Date();
    await runners.insertMany([
      { _id: alive, startedAt: now, beatAt: now },
      { _id: stopped, startedAt: now, beatAt: now, stoppedAt: now },
      { _id: silent, startedAt: now, beatAt: new Date(Date.now() - 120_000) },
    ]);
    const foreign = (runner: string) => ({
      _id: randomUUID(),
      actorId: owner.user.id,
      sheetId: ownerSheet.id,
      role: "owner",
      startedAt: now,
      runner,
      seq: 0,
    });
    await tables.updateOne(
      { _id: second.id },
      { $push: { _actions: { $each: [foreign(alive), foreign(stopped), foreign(silent)] } } },
    );
    fails(await req("POST", `/tables/${second.id}/end`, host.token), 409, "TABLE_BUSY");
    assert.deepEqual(
      (await entries(second.id)).map((e: any) => e.runner),
      [alive],
    );
    await tables.updateOne({ _id: second.id }, { $set: { _actions: [] } });
    data(await req("POST", `/tables/${second.id}/start`, host.token));
    // A purge built before an admission was written never takes that admission for a leftover:
    // the end's purge is held while an action is admitted and held; released, the end still waits.
    // (Held at its read of the table's entries, after it noted what runs.)
    const purge = holdWrite(t, "findOne", (args) => !!args[0]?.["_actions.0"]);
    const end = req("POST", `/tables/${second.id}/end`, host.token);
    await purge.reached;
    const h = (control.action = hold());
    const acting = run("check", second.id);
    await h.reached;
    purge.open();
    try {
      assert.equal(await settled(end), false, "the end waits for the action admitted meanwhile");
      assert.equal((await entries(second.id)).length, 1);
    } finally {
      h.open();
    }
    assert.equal((await acting).statusCode, 201);
    assert.equal(data(await end).status, "ended");
  },
);

test(
  "同一个数据库上再启动一个服务端：它不会清掉仍在运行的服务端的登记",
  { timeout: 120000 },
  async (t) => {
    const control: KitControl = { calls: [] };
    const s = await serve(t, { installed: [kitModule(control)] });
    const { req, data } = s;
    const k = await kitTable(s);
    const { host, owner, ownerSheet, table } = k;
    data(await req("POST", k.t + "/start", host.token));
    const h = (control.action = hold());
    const acting = req("POST", `/sheets/${ownerSheet.id}/actions/check`, owner.token, {
      tableId: table.id,
    });
    await h.reached;
    // A second server on the same database (for example one that then fails to bind its port):
    // its start keeps the first server's work.
    const second = await serve(
      t,
      { installed: [kitModule({ calls: [] })] },
      { dbName: s.dbName, keep: true },
    );
    await second.close();
    const tables = s.db.collection<any>("genericTables");
    assert.equal((await tables.findOne({ _id: table.id }))?._actions?.length, 1);
    // A server never judges its own work by its record: even marked stopped, its running work
    // holds the table.
    const own = s.db.collection<any>("workRunners");
    await own.updateMany({ stoppedAt: { $exists: false } }, { $set: { stoppedAt: new Date() } });
    const end = req("POST", k.t + "/end", host.token);
    try {
      assert.equal(await settled(end), false, "the end waits for the first server's action");
    } finally {
      h.open();
    }
    assert.equal((await acting).statusCode, 201);
    assert.equal(data(await end).status, "ended");
  },
);

/** Holds the next matching call of a driver method on any collection, until `open()`. */
function holdOn(
  t: test.TestContext,
  collection: string,
  method: "updateOne" | "updateMany" | "findOne",
  match: (args: any[]) => boolean,
) {
  const proto = Collection.prototype as any;
  const original = proto[method];
  const gate = hold();
  let taken = false;
  proto[method] = function (this: Collection, ...args: any[]) {
    if (!taken && this.collectionName === collection && match(args)) {
      taken = true;
      gate.enter();
      return gate.released.then(() => original.apply(this, args));
    }
    return original.apply(this, args);
  };
  const restore = () => {
    proto[method] = original;
  };
  t.after(restore);
  return { ...gate, restore };
}

test(
  "被接管的操作写不进去：另一服务端接管后，原服务端恢复的改卡、掷骰、发言和改别的卡都被拒绝",
  { timeout: 120000 },
  async (t) => {
    const control: KitControl = { calls: [] };
    const s = await serve(t, { installed: [kitModule(control)] }, { keep: true });
    const { req, data, fails, db } = s;
    const k = await kitTable(s);
    const { host, owner, ownerSheet, playerSheet, table } = k;
    const run = (action: string, params?: Record<string, unknown>) =>
      req("POST", `/sheets/${ownerSheet.id}/actions/${action}`, owner.token, {
        tableId: table.id,
        ...(params ? { params } : {}),
      });
    data(await req("POST", k.t + "/start", host.token));
    const sheets = db.collection<any>("kitSheets");
    const before = {
      owner: await sheets.findOne({ _id: ownerSheet.id }),
      player: await sheets.findOne({ _id: playerSheet.id }),
    };
    // Work held at every kind of write: a roll (check), the action's own sheet (spend), a
    // message (prep), a host's edit (held in compute), another sheet (poke, held as it is given
    // its token there).
    const holds: ReturnType<typeof hold>[] = [];
    const pending: Promise<any>[] = [];
    for (const action of ["check", "spend", "prep"]) {
      const h = (control.action = hold());
      pending.push(run(action));
      await h.reached;
      holds.push(h);
    }
    control.compute = hold();
    pending.push(req("PATCH", "/sheets/" + ownerSheet.id, host.token, { values: { mark: 99 } }));
    await control.compute.reached;
    const grant = holdOn(
      t,
      "kitSheets",
      "updateOne",
      (args) => args[0]?._id === playerSheet.id && !!args[1]?.$addToSet?.works,
    );
    pending.push(run("poke", { target: playerSheet.id }));
    await grant.reached;
    const tables = db.collection<any>("genericTables");
    assert.equal((await tables.findOne({ _id: table.id }))?._actions?.length, 5);
    // This server looks stopped (as after 60 s without its record refreshed); another server on
    // the database takes its work over.
    await db
      .collection<any>("workRunners")
      .updateMany({ stoppedAt: { $exists: false } }, { $set: { stoppedAt: new Date() } });
    // Its takeover is held after the first entry (the check) is marked revoked and before that
    // entry is removed: the check, let go now, is refused all the same.
    const removal = holdWrite(
      t,
      "updateOne",
      (args) => typeof args[1]?.$pull?._actions?._id === "string",
    );
    const starting = serve(
      t,
      { installed: [kitModule({ calls: [] })] },
      { dbName: s.dbName, keep: true },
    );
    await removal.reached;
    // Every hold is let go if an assertion fails, so the servers can close.
    const letGo = () => {
      removal.open();
      grant.open();
      for (const h of holds) h.open();
      control.compute?.open();
    };
    t.after(letGo);
    holds[0].open();
    try {
      assert.equal((await pending[0]).json().error?.code, "TABLE_BUSY");
    } finally {
      removal.open();
    }
    const other = await starting;
    assert.deepEqual((await tables.findOne({ _id: table.id }))?._actions, []);
    assert.deepEqual((await sheets.findOne({ _id: ownerSheet.id }))?.works ?? [], []);
    // The table ends at once; then everything the old work does is refused.
    assert.equal(data(await req("POST", k.t + "/end", host.token)).status, "ended");
    grant.open();
    for (const h of holds) h.open();
    control.compute.open();
    control.compute = undefined;
    for (const response of await Promise.all(pending))
      assert.equal(response.json().error?.code, "TABLE_BUSY", response.body);
    const after = {
      owner: await sheets.findOne({ _id: ownerSheet.id }),
      player: await sheets.findOne({ _id: playerSheet.id }),
    };
    assert.deepEqual(
      [after.owner.version, after.owner.values.hp, after.owner.values.mark],
      [before.owner.version, before.owner.values.hp, before.owner.values.mark],
    );
    assert.deepEqual(
      [after.player.version, after.player.values.mark],
      [before.player.version, before.player.values.mark],
    );
    assert.equal(await db.collection("diceRolls").countDocuments({ tableId: table.id }), 0);
    assert.equal(
      await db.collection("tableMessages").countDocuments({ tableId: table.id, authorId: null }),
      0,
    );
    fails(await req("POST", k.t + "/end", host.token), 409, "TABLE_STATUS");
    await other.close();
    await s.close();
    // A last server on the database, which drops it.
    await serve(t, { installed: [kitModule({ calls: [] })] }, { dbName: s.dbName });
  },
);

test(
  "关停时先停止接收新操作、等已登记的操作结束，才把本服务端标为已停止",
  { timeout: 120000 },
  async (t) => {
    const control: KitControl = { calls: [] };
    const s = await serve(t, { installed: [kitModule(control)] }, { keep: true });
    const { req, data, db } = s;
    const k = await kitTable(s);
    const { host, owner, ownerSheet, table } = k;
    data(await req("POST", k.t + "/start", host.token));
    const h = (control.action = hold());
    const acting = req("POST", `/sheets/${ownerSheet.id}/actions/prep`, owner.token, {
      tableId: table.id,
    });
    await h.reached;
    const record = () => db.collection<any>("workRunners").findOne({});
    // A second action already under way (held at its first read) when the close begins.
    const read = holdOn(t, "kitSheets", "findOne", (args) => args[0]?._id === ownerSheet.id);
    const late = req("POST", `/sheets/${ownerSheet.id}/actions/prep`, owner.token, {
      tableId: table.id,
    });
    await read.reached;
    // The server closes while the action runs (its client may have gone): the record is not
    // marked stopped until the action has ended, and nothing new is admitted meanwhile.
    const closing = s.close();
    assert.equal(await settled(closing), false, "the close waits for the action");
    assert.equal((await record())?.stoppedAt, undefined);
    read.open();
    const refused = await late;
    assert.equal(refused.statusCode, 503, refused.body);
    assert.equal(refused.json().error.code, "TABLE_UNAVAILABLE");
    h.open();
    assert.equal((await acting).statusCode, 201);
    await closing;
    const last = await serve(t, { installed: [kitModule({ calls: [] })] }, { dbName: s.dbName });
    const runners = await last.db.collection<any>("workRunners").find().toArray();
    assert.equal(runners.filter((r) => r.stoppedAt).length, 1, JSON.stringify(runners));
  },
);

/**
 * Makes the next matching call of a driver method on `collection` fail: `reject` before it reaches
 * the database, `landThenThrow` after it was written (the reply lost). Undone after the test.
 */
function breakOn(
  t: test.TestContext,
  collection: string,
  method: "updateOne" | "updateMany" | "findOne",
  match: (args: any[]) => boolean,
  mode: "reject" | "landThenThrow" = "reject",
) {
  const proto = Collection.prototype as any;
  const original = proto[method];
  let taken = false;
  proto[method] = async function (this: Collection, ...args: any[]) {
    if (!taken && this.collectionName === collection && match(args)) {
      taken = true;
      if (mode === "reject") throw new Error("Fixture: the database did not answer");
      await original.apply(this, args);
      throw new Error("Fixture: the answer was lost");
    }
    return original.apply(this, args);
  };
  const restore = () => {
    proto[method] = original;
  };
  t.after(restore);
  return { restore, taken: () => taken };
}

test(
  "令牌清理失败时保留桌上登记；同进程遗留登记须先撤销令牌再移除，迟到的改卡写不进去",
  { timeout: 120000 },
  async (t) => {
    const control: KitControl = { calls: [] };
    const s = await serve(t, { installed: [kitModule(control)] });
    const { req, data, fails, db } = s;
    const k = await kitTable(s);
    const { host, owner, ownerSheet, playerSheet, table } = k;
    const tables = db.collection<any>("genericTables");
    const sheets = db.collection<any>("kitSheets");
    data(await req("POST", k.t + "/start", host.token));
    const before = await sheets.findOne({ _id: ownerSheet.id });
    // Simulate an uncertain sheet write (its MongoDB update is still in flight when the caller
    // sees a failure) combined with a failing token cleanup in `finally`.
    let delayedWrite: (() => Promise<any>) | undefined;
    {
      const proto = Collection.prototype as any;
      const original = proto.findOneAndUpdate;
      let intercepted = false;
      proto.findOneAndUpdate = function (this: Collection, ...args: any[]) {
        if (
          !intercepted &&
          this.collectionName === "kitSheets" &&
          args[0]?._id === ownerSheet.id &&
          typeof args[0]?.works === "string"
        ) {
          intercepted = true;
          delayedWrite = () => original.apply(this, args);
          return Promise.reject(new Error("Fixture: uncertain sheet write"));
        }
        return original.apply(this, args);
      };
      t.after(() => {
        proto.findOneAndUpdate = original;
      });
    }
    const failFinally = breakOn(t, "kitSheets", "updateMany", (args) => !!args[1]?.$pull?.works);
    fails(
      await req("PATCH", "/sheets/" + ownerSheet.id, host.token, { values: { mark: 77 } }),
      500,
      "INTERNAL_ERROR",
    );
    assert.ok(delayedWrite, "sheet write was captured");
    assert.ok(failFinally.taken(), "finally token cleanup failed");
    failFinally.restore();
    // Because revoking the sheet token failed, the table entry stays (and the token is still on
    // the sheet), so the table cannot end until the token is revoked.
    const kept = (await tables.findOne({ _id: table.id }))?._actions ?? [];
    assert.equal(kept.length, 1);
    const workId: string = kept[0]._id;
    assert.deepEqual((await sheets.findOne({ _id: ownerSheet.id }))?.works, [workId]);
    // If revoking still fails when the end purges this process's leftover, the end must fail and
    // leave the entry in place instead of pulling it directly.
    const failPurge = breakOn(t, "kitSheets", "updateMany", (args) => !!args[1]?.$pull?.works);
    fails(await req("POST", k.t + "/end", host.token), 500, "INTERNAL_ERROR");
    assert.ok(failPurge.taken());
    failPurge.restore();
    assert.equal((await tables.findOne({ _id: table.id }))?.status, "active");
    assert.equal(((await tables.findOne({ _id: table.id }))?._actions ?? []).length, 1);
    assert.deepEqual((await sheets.findOne({ _id: ownerSheet.id }))?.works, [workId]);
    // Once token revocation succeeds, the end revokes the token, removes the entry, and ends the
    // table; the delayed write then cannot land.
    const ending = Date.now();
    assert.equal(data(await req("POST", k.t + "/end", host.token)).status, "ended");
    assert.ok(Date.now() - ending < 2000, "the end purged the leftover once revoke worked");
    assert.deepEqual((await tables.findOne({ _id: table.id }))?._actions, []);
    const afterEnd = await sheets.findOne({ _id: ownerSheet.id });
    assert.deepEqual(afterEnd?.works ?? [], []);
    assert.ok((afterEnd?.revokedWorks ?? []).includes(workId));
    assert.equal(await delayedWrite!(), null, "the delayed sheet write was fenced out");
    const afterLate = await sheets.findOne({ _id: ownerSheet.id });
    assert.equal(afterLate.version, before.version);
    assert.equal(afterLate.values.mark, before.values.mark);
    // Also when a write finished cleanly, a failed token release keeps the entry until the next
    // wait revokes the token and removes it.
    const second = data(
      await req("POST", "/tables", host.token, { module: "kit", title: "第二桌" }),
      201,
    );
    data(await req("POST", `/tables/${second.id}/join`, owner.token, { sheetId: ownerSheet.id }));
    data(await req("POST", `/tables/${second.id}/start`, host.token));
    const failRelease = breakOn(t, "kitSheets", "updateMany", (args) => !!args[1]?.$pull?.works);
    const ok = data(
      await req("PATCH", "/sheets/" + ownerSheet.id, host.token, { values: { mark: 11 } }),
    );
    assert.equal(ok.values.mark, 11);
    assert.ok(failRelease.taken());
    failRelease.restore();
    const kept2 = (await tables.findOne({ _id: second.id }))?._actions ?? [];
    assert.equal(kept2.length, 1);
    assert.deepEqual((await sheets.findOne({ _id: ownerSheet.id }))?.works, [kept2[0]._id]);
    assert.equal(data(await req("POST", `/tables/${second.id}/end`, host.token)).status, "ended");
    assert.deepEqual((await tables.findOne({ _id: second.id }))?._actions, []);
    assert.deepEqual((await sheets.findOne({ _id: ownerSheet.id }))?.works ?? [], []);
    // If granting a token on a second sheet (`extendWork`) lands with a lost reply, `finally`
    // revokes that second sheet's token too before removing the table entry.
    const third = data(
      await req("POST", "/tables", host.token, { module: "kit", title: "第三桌" }),
      201,
    );
    data(await req("POST", `/tables/${third.id}/join`, owner.token, { sheetId: ownerSheet.id }));
    data(await req("POST", `/tables/${third.id}/start`, host.token));
    const lostGrant = breakOn(
      t,
      "kitSheets",
      "updateOne",
      (args) => args[0]?._id === playerSheet.id && !!args[1]?.$addToSet?.works,
      "landThenThrow",
    );
    fails(
      await req("POST", `/sheets/${ownerSheet.id}/actions/poke`, owner.token, {
        tableId: third.id,
        params: { target: playerSheet.id },
      }),
      500,
      "SHEET_ACTION_FAILED",
    );
    assert.ok(lostGrant.taken());
    lostGrant.restore();
    assert.deepEqual((await tables.findOne({ _id: third.id }))?._actions ?? [], []);
    assert.deepEqual((await sheets.findOne({ _id: ownerSheet.id }))?.works ?? [], []);
    const afterPoke = await sheets.findOne({ _id: playerSheet.id });
    assert.deepEqual(afterPoke?.works ?? [], []);
    assert.ok((afterPoke?.revokedWorks ?? []).length >= 1);
  },
);

test(
  "登记前查询桌失败时不残留运行中计数，关停立即完成并标记已停止",
  { timeout: 120000 },
  async (t) => {
    const control: KitControl = { calls: [] };
    const s = await serve(t, { installed: [kitModule(control)] }, { keep: true });
    const { req, data, fails, db } = s;
    const k = await kitTable(s);
    const { host, owner, ownerSheet, table } = k;
    data(await req("POST", k.t + "/start", host.token));
    // Fail the table module lookup inside `withWork` once: the action is never admitted, and no
    // ghost entry may remain in `running` to stall shutdown for 30 s.
    const failLookup = breakOn(
      t,
      "genericTables",
      "findOne",
      (args) => args[0]?._id === table.id && args[1]?.projection?.module === 1,
    );
    fails(
      await req("POST", `/sheets/${ownerSheet.id}/actions/prep`, owner.token, {
        tableId: table.id,
      }),
      500,
      "INTERNAL_ERROR",
    );
    assert.ok(failLookup.taken());
    failLookup.restore();
    assert.deepEqual(
      (await db.collection<any>("genericTables").findOne({ _id: table.id }))?._actions ?? [],
      [],
    );
    const startedClose = Date.now();
    await s.close();
    const closeMs = Date.now() - startedClose;
    assert.ok(closeMs < 5_000, `close should finish at once, took ${closeMs} ms`);
    const last = await serve(t, { installed: [kitModule({ calls: [] })] }, { dbName: s.dbName });
    const runners = await last.db.collection<any>("workRunners").find().toArray();
    assert.equal(runners.filter((r) => r.stoppedAt).length, 1, JSON.stringify(runners));
  },
);

test(
  "并行改卡失败或遗留未等分支时：先禁止新增目标再按数据库完整卡列表撤令牌，迟到写入越不过桌结束",
  { timeout: 120000 },
  async (t) => {
    const control: KitControl = { calls: [] };
    const s = await serve(t, { installed: [kitModule(control)] });
    const { req, data, fails, db } = s;
    const k = await kitTable(s);
    const { host, owner, ownerSheet, playerSheet, table } = k;
    const tables = db.collection<any>("genericTables");
    const sheets = db.collection<any>("kitSheets");
    data(await req("POST", k.t + "/start", host.token));
    const before = await sheets.findOne({ _id: playerSheet.id });

    /** Lets the matching `updateOne` on `genericTables` land in MongoDB, then holds its reply. */
    const holdReply = (match: (args: any[]) => boolean) => {
      const proto = Collection.prototype as any;
      const original = proto.updateOne;
      const landed = hold();
      const reply = hold();
      let taken = false;
      proto.updateOne = async function (this: Collection, ...args: any[]) {
        if (!taken && this.collectionName === "genericTables" && match(args)) {
          taken = true;
          const result = await original.apply(this, args);
          landed.enter();
          await reply.released;
          return result;
        }
        return original.apply(this, args);
      };
      const restore = () => {
        proto.updateOne = original;
      };
      t.after(() => {
        reply.open();
        restore();
      });
      return { landed, reply, restore };
    };

    // Case 1: Promise.all rejects while a sibling `extendWork` already wrote `playerSheet.id` into
    // `_actions.$.sheetIds` in MongoDB, with its reply not yet returned to this process.
    const ext = holdReply((args) => args[1]?.$addToSet?.["_actions.$.sheetIds"] === playerSheet.id);
    let sibling!: Promise<unknown>;
    control.runWith = async (module) => {
      const failing = (async () => {
        await ext.landed.reached;
        throw new ApiError(409, "KIT_REFUSED", "并行分支失败。");
      })();
      sibling = module.sheets.update(playerSheet.id, { mark: 42 });
      await Promise.all([failing, sibling]);
    };
    fails(
      await req("POST", `/sheets/${ownerSheet.id}/actions/check`, owner.token, {
        tableId: table.id,
      }),
      409,
      "KIT_REFUSED",
    );
    control.runWith = undefined;
    ext.restore();
    // Cleanup read the full sheet list from DB, revoked `playerSheet` too, and removed `_actions`.
    assert.deepEqual((await tables.findOne({ _id: table.id }))?._actions ?? [], []);
    assert.equal(data(await req("POST", k.t + "/end", host.token)).status, "ended");
    // Now the held reply returns: granting the token on `playerSheet` must be refused.
    ext.reply.open();
    await assert.rejects(sibling, { code: "TABLE_BUSY" });
    const after1 = await sheets.findOne({ _id: playerSheet.id });
    assert.equal(after1.version, before.version);
    assert.equal(after1.values.mark, before.values.mark);
    assert.deepEqual(after1.works ?? [], []);
    assert.ok((after1.revokedWorks ?? []).length >= 1);

    // Case 2: Promise.all rejects while a sibling update has not yet called `extendWork` (held in
    // `compute`); even if `extendWork` arrives before `_actions` is pulled, `revoked: true` stops
    // it from adding a new target or acquiring a token.
    const second = data(
      await req("POST", "/tables", host.token, { module: "kit", title: "并行第二桌" }),
      201,
    );
    data(await req("POST", `/tables/${second.id}/join`, owner.token, { sheetId: ownerSheet.id }));
    data(await req("POST", `/tables/${second.id}/start`, host.token));
    const computeHold = (control.compute = hold());
    const pullHold = holdWrite(
      t,
      "updateOne",
      (args) => typeof args[1]?.$pull?._actions?._id === "string",
    );
    t.after(() => {
      computeHold.open();
      pullHold.open();
    });
    let lateSibling!: Promise<unknown>;
    control.runWith = async (module) => {
      const failing = (async () => {
        await computeHold.reached;
        throw new ApiError(409, "KIT_REFUSED", "另一分支先失败。");
      })();
      lateSibling = module.sheets.update(playerSheet.id, { mark: 99 });
      await Promise.all([failing, lateSibling]);
    };
    const act2 = req("POST", `/sheets/${ownerSheet.id}/actions/check`, owner.token, {
      tableId: second.id,
    });
    await pullHold.reached;
    // `_actions` is still present on the table, but already marked `revoked: true`.
    computeHold.open();
    control.compute = undefined;
    await assert.rejects(lateSibling, { code: "TABLE_BUSY" });
    pullHold.open();
    pullHold.restore();
    fails(await act2, 409, "KIT_REFUSED");
    control.runWith = undefined;
    assert.equal(data(await req("POST", `/tables/${second.id}/end`, host.token)).status, "ended");
    const after2 = await sheets.findOne({ _id: playerSheet.id });
    assert.equal(after2.version, before.version);
    assert.equal(after2.values.mark, before.values.mark);

    // Case 3: even when the action returns normally, an unawaited `ctx.sheets.update` whose
    // `extendWork` landed in DB before its reply arrived is revoked instead of only released.
    const third = data(
      await req("POST", "/tables", host.token, { module: "kit", title: "遗留分支桌" }),
      201,
    );
    data(await req("POST", `/tables/${third.id}/join`, owner.token, { sheetId: ownerSheet.id }));
    data(await req("POST", `/tables/${third.id}/start`, host.token));
    const ext3 = holdReply(
      (args) => args[1]?.$addToSet?.["_actions.$.sheetIds"] === playerSheet.id,
    );
    let stray!: Promise<unknown>;
    control.runWith = async (module) => {
      stray = module.sheets.update(playerSheet.id, { mark: 55 });
      await ext3.landed.reached;
      // Returns cleanly without awaiting `stray`.
    };
    assert.equal(
      (
        await req("POST", `/sheets/${ownerSheet.id}/actions/check`, owner.token, {
          tableId: third.id,
        })
      ).statusCode,
      201,
    );
    control.runWith = undefined;
    ext3.restore();
    assert.equal(data(await req("POST", `/tables/${third.id}/end`, host.token)).status, "ended");
    ext3.reply.open();
    await assert.rejects(stray, { code: "TABLE_BUSY" });
    const after3 = await sheets.findOne({ _id: playerSheet.id });
    assert.equal(after3.version, before.version);
    assert.equal(after3.values.mark, before.values.mark);
  },
);

test(
  "同一张卡的并行更新共享授权，桌结束后迟到写入无法重新拿到令牌",
  { timeout: 120000 },
  async (t) => {
    const control: KitControl = { calls: [] };
    const s = await serve(t, { installed: [kitModule(control)] });
    const { req, data, db } = s;
    const k = await kitTable(s);
    const { host, owner, ownerSheet, playerSheet, table } = k;
    const sheets = db.collection<any>("kitSheets");
    data(await req("POST", k.t + "/start", host.token));

    // Case 1: two parallel updates target the same sheet (`playerSheet`); the first finishes and
    // the action returns while the second is still in flight. Both must share a single grant so no
    // second grant can re-arm the token after the table ends.
    let grantCount = 0;
    const secondGrantHold = hold();
    let secondGrantHit = false;
    {
      const proto = Collection.prototype as any;
      const original = proto.updateOne;
      proto.updateOne = function (this: Collection, ...args: any[]) {
        if (
          this.collectionName === "kitSheets" &&
          args[0]?._id === playerSheet.id &&
          typeof args[1]?.$addToSet?.works === "string"
        ) {
          grantCount++;
          if (grantCount === 2) {
            secondGrantHit = true;
            secondGrantHold.enter();
            return secondGrantHold.released.then(() => original.apply(this, args));
          }
        }
        return original.apply(this, args);
      };
      t.after(() => {
        secondGrantHold.open();
        proto.updateOne = original;
      });
    }
    // Hold the second update's write (`mark: 20`) so it only runs after the table ends.
    const writeHold = hold();
    let writeHeld = false;
    {
      const proto = Collection.prototype as any;
      const original = proto.findOneAndUpdate;
      proto.findOneAndUpdate = function (this: Collection, ...args: any[]) {
        if (
          !writeHeld &&
          this.collectionName === "kitSheets" &&
          args[0]?._id === playerSheet.id &&
          args[1]?.$set?.values?.mark === 20
        ) {
          writeHeld = true;
          writeHold.enter();
          return writeHold.released.then(() => original.apply(this, args));
        }
        return original.apply(this, args);
      };
      t.after(() => {
        writeHold.open();
        proto.findOneAndUpdate = original;
      });
    }
    let secondUpdate!: Promise<unknown>;
    control.runWith = async (module) => {
      const firstUpdate = module.sheets.update(playerSheet.id, { mark: 10 });
      secondUpdate = module.sheets.update(playerSheet.id, { mark: 20 });
      await firstUpdate;
    };
    assert.equal(
      (
        await req("POST", `/sheets/${ownerSheet.id}/actions/check`, owner.token, {
          tableId: table.id,
        })
      ).statusCode,
      201,
    );
    control.runWith = undefined;
    assert.equal(data(await req("POST", k.t + "/end", host.token)).status, "ended");
    secondGrantHold.open();
    writeHold.open();
    await assert.rejects(secondUpdate, { code: "TABLE_BUSY" });
    assert.equal(grantCount, 1, "parallel updates on the same sheet share one grant");
    assert.equal(secondGrantHit, false);
    const after1 = await sheets.findOne({ _id: playerSheet.id });
    assert.equal(after1.values.mark, 10);
    assert.deepEqual(after1.works ?? [], []);

    // Case 2: an unawaited update whose `grant` is still in flight when the action returns cleanly
    // must be revoked (not merely released) so the in-flight grant cannot land after table end.
    const second = data(
      await req("POST", "/tables", host.token, { module: "kit", title: "在途授权桌" }),
      201,
    );
    data(await req("POST", `/tables/${second.id}/join`, owner.token, { sheetId: ownerSheet.id }));
    data(await req("POST", `/tables/${second.id}/start`, host.token));
    const inFlightGrant = holdOn(
      t,
      "kitSheets",
      "updateOne",
      (args) => args[0]?._id === playerSheet.id && typeof args[1]?.$addToSet?.works === "string",
    );
    t.after(() => inFlightGrant.open());
    let inFlightUpdate!: Promise<unknown>;
    control.runWith = async (module) => {
      inFlightUpdate = module.sheets.update(playerSheet.id, { mark: 33 });
      await inFlightGrant.reached;
    };
    assert.equal(
      (
        await req("POST", `/sheets/${ownerSheet.id}/actions/check`, owner.token, {
          tableId: second.id,
        })
      ).statusCode,
      201,
    );
    control.runWith = undefined;
    assert.equal(data(await req("POST", `/tables/${second.id}/end`, host.token)).status, "ended");
    inFlightGrant.open();
    inFlightGrant.restore();
    await assert.rejects(inFlightUpdate, { code: "TABLE_BUSY" });
    const after2 = await sheets.findOne({ _id: playerSheet.id });
    assert.equal(after2.values.mark, 10);
    assert.deepEqual(after2.works ?? [], []);
    assert.ok((after2.revokedWorks ?? []).length >= 1);

    // Case 3: properly awaited parallel updates on the same fresh sheet share one grant, both
    // succeed, and cleanup releases cleanly without growing `revokedWorks`.
    const spare = data(
      await req("POST", "/sheets", owner.token, { module: "kit", kind: "pc", name: "并行正常" }),
      201,
    );
    const third = data(
      await req("POST", "/tables", host.token, { module: "kit", title: "正常并行桌" }),
      201,
    );
    data(await req("POST", `/tables/${third.id}/join`, owner.token, { sheetId: ownerSheet.id }));
    data(await req("POST", `/tables/${third.id}/start`, host.token));
    let spareGrants = 0;
    {
      const proto = Collection.prototype as any;
      const original = proto.updateOne;
      proto.updateOne = function (this: Collection, ...args: any[]) {
        if (
          this.collectionName === "kitSheets" &&
          args[0]?._id === spare.id &&
          typeof args[1]?.$addToSet?.works === "string"
        )
          spareGrants++;
        return original.apply(this, args);
      };
      t.after(() => {
        proto.updateOne = original;
      });
    }
    control.runWith = async (module) => {
      await Promise.all([
        module.sheets.update(spare.id, { mark: 5 }),
        module.sheets.update(spare.id, { title: "并行写" }),
      ]);
    };
    assert.equal(
      (
        await req("POST", `/sheets/${ownerSheet.id}/actions/check`, owner.token, {
          tableId: third.id,
        })
      ).statusCode,
      201,
    );
    control.runWith = undefined;
    assert.equal(spareGrants, 1);
    const after3 = await sheets.findOne({ _id: spare.id });
    assert.equal(after3.values.mark, 5);
    assert.equal(after3.values.title, "并行写");
    assert.deepEqual(after3.works ?? [], []);
    assert.deepEqual(after3.revokedWorks ?? [], []);
  },
);
