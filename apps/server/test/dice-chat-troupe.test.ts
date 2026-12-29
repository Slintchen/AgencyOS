import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { io, type Socket } from "socket.io-client";
import { buildApp } from "../src/app.js";
import { hashPassword } from "../src/platform/accounts.js";
import diceChat, {
  BUILTIN_EXAMPLE_TEMPLATE_ID,
  CUSTOM_TROUPE_CAPABILITY,
} from "../../../examples/modules/dice-chat/index.js";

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

test("dice-chat advertises custom troupe capability and returns { data: null } for fresh table template", async (t) => {
  const { req, data, account } = await serve(t);
  const gm = await account("GM", "gm");

  const payload = data(await req("GET", "/modules", gm.token)) as {
    modules: Array<{
      id: string;
      state: string;
      capabilities?: string[];
    }>;
  };
  const mod = payload.modules.find((m) => m.id === "dice-chat");
  assert.ok(mod, "dice-chat module should be listed");
  assert.equal(mod.state, "running");
  assert.ok(
    mod.capabilities?.includes(CUSTOM_TROUPE_CAPABILITY),
    `expected capability ${CUSTOM_TROUPE_CAPABILITY}, got ${JSON.stringify(mod.capabilities)}`,
  );

  const table = data(
    await req("POST", "/tables", gm.token, { module: "dice-chat", title: "Fresh Table" }),
    201,
  );
  const tplRes = await req("GET", `/dice-chat/tables/${table.id}/template`, gm.token);
  assert.equal(tplRes.statusCode, 200, tplRes.body);
  assert.deepEqual(tplRes.json(), { data: null });
});

test("host-only (`see: hosts`) widgets and values are enforced uniformly for host vs player", async (t) => {
  const { req, data, account } = await serve(t);
  const gm = await account("HostGM", "gm");
  const alice = await account("Alice", "player");
  const bob = await account("Bob", "player");

  const table = data(
    await req("POST", "/tables", gm.token, {
      module: "dice-chat",
      title: "Secret Visibility Table",
    }),
    201,
  );
  data(await req("POST", `/tables/${table.id}/join`, alice.token, {}));
  data(await req("POST", `/tables/${table.id}/join`, bob.token, {}));
  data(await req("POST", `/tables/${table.id}/start`, gm.token, {}));

  data(
    await req("PUT", `/dice-chat/tables/${table.id}/template`, gm.token, {
      name: "Visibility Template",
      sheetStyle: "paper",
      widgets: [
        {
          id: "w_str",
          key: "str",
          kind: "number",
          label: "力量",
          span: 4,
          see: "all",
          edit: "owner",
          defaultValue: 60,
        },
        {
          id: "w_san",
          key: "san",
          kind: "resource",
          label: "理智",
          span: 4,
          see: "all",
          edit: "owner",
          max: 99,
          defaultValue: 65,
        },
        {
          id: "w_note",
          key: "secret_note",
          kind: "textarea",
          label: "个人秘密",
          span: 12,
          see: "owner",
          edit: "owner",
          defaultValue: "owner default",
        },
        {
          id: "w_gm_num",
          key: "gm_secret",
          kind: "number",
          label: "幕后腐化值",
          span: 4,
          see: "hosts",
          edit: "host",
          defaultValue: 88,
        },
        {
          id: "w_gm_memo",
          key: "gm_memo",
          kind: "text",
          label: "主持暗记",
          span: 8,
          see: "hosts",
          edit: "host",
          defaultValue: "隐藏陷阱",
        },
        {
          id: "w_gm_dice",
          key: "gm_dice",
          kind: "dice",
          label: "主持暗骰",
          span: 4,
          see: "hosts",
          edit: "host",
          expression: "ra {gm_secret}",
        },
        {
          id: "w_sneaky_dice",
          key: "sneaky_dice",
          kind: "dice",
          label: "公开检定",
          span: 4,
          see: "all",
          edit: "owner",
          expression: "1d20+{gm_secret}",
        },
      ],
    }),
  );

  // Host seeds Alice's sheet including host-only values
  data(
    await req("PUT", `/dice-chat/tables/${table.id}/custom-sheets/${alice.user.id}`, gm.token, {
      characterName: "爱丽丝",
      values: {
        str: 65,
        san: { current: 65, max: 99 },
        secret_note: "爱丽丝的私密日志",
        gm_secret: 88,
        gm_memo: "真身是教团卧底",
      },
    }),
  );

  // 1. Template visibility: host sees hosts widgets; player does not
  const hostTpl = data(await req("GET", `/dice-chat/tables/${table.id}/template`, gm.token));
  assert.ok(hostTpl.widgets.some((w: { key: string }) => w.key === "gm_secret"));
  assert.ok(hostTpl.widgets.some((w: { key: string }) => w.key === "gm_memo"));
  assert.ok(hostTpl.widgets.some((w: { key: string }) => w.key === "gm_dice"));

  const aliceTpl = data(await req("GET", `/dice-chat/tables/${table.id}/template`, alice.token));
  assert.equal(
    aliceTpl.widgets.some((w: { see?: string }) => w.see === "hosts"),
    false,
    "player template must strip all see=hosts widgets",
  );
  assert.equal(
    JSON.stringify(aliceTpl).includes("隐藏陷阱"),
    false,
    "player template must not leak host-only defaultValue",
  );

  // 2. Sheet values visibility across host, owner (alice), and other player (bob)
  const aliceSheets = data(
    await req("GET", `/dice-chat/tables/${table.id}/custom-sheets`, alice.token),
  );
  const aliceViewOfSelf = aliceSheets.find((s: { ownerId: string }) => s.ownerId === alice.user.id);
  assert.equal(aliceViewOfSelf.values.str, 65);
  assert.equal(aliceViewOfSelf.values.secret_note, "爱丽丝的私密日志");
  assert.equal("gm_secret" in aliceViewOfSelf.values, false);
  assert.equal("gm_memo" in aliceViewOfSelf.values, false);

  const bobSheets = data(
    await req("GET", `/dice-chat/tables/${table.id}/custom-sheets`, bob.token),
  );
  const bobViewOfAlice = bobSheets.find((s: { ownerId: string }) => s.ownerId === alice.user.id);
  assert.equal(bobViewOfAlice.values.str, 65);
  assert.equal("secret_note" in bobViewOfAlice.values, false);
  assert.equal("gm_secret" in bobViewOfAlice.values, false);
  assert.equal("gm_memo" in bobViewOfAlice.values, false);

  // 3. Player cannot roll host-only dice widget and cannot read host-only field via public dice widget
  const hiddenRollRes = await req(
    "POST",
    `/dice-chat/tables/${table.id}/custom-sheets/${alice.user.id}/roll`,
    alice.token,
    { widgetId: "w_gm_dice" },
  );
  assert.equal(hiddenRollRes.statusCode, 404, hiddenRollRes.body);

  const sneakyRoll = data(
    await req(
      "POST",
      `/dice-chat/tables/${table.id}/custom-sheets/${alice.user.id}/roll`,
      alice.token,
      { widgetId: "w_sneaky_dice" },
    ),
  );
  assert.ok(
    sneakyRoll.total >= 1 && sneakyRoll.total <= 20,
    `player quick-dice must not read host-only {gm_secret}=88, got total=${sneakyRoll.total}`,
  );

  // 4. Player /st show, /st edit, /ra, /r must not see or modify host-only fields
  const stShow = data(
    await req("POST", `/dice-chat/tables/${table.id}/command`, alice.token, {
      command: "/st show",
    }),
  );
  assert.equal(String(stShow.reply).includes("幕后腐化值"), false, stShow.reply);
  assert.equal(String(stShow.reply).includes("88"), false, stShow.reply);

  const badRa = await req("POST", `/dice-chat/tables/${table.id}/command`, alice.token, {
    command: "/ra gm_secret",
  });
  assert.equal(badRa.statusCode, 400, badRa.body);

  const badSt = await req("POST", `/dice-chat/tables/${table.id}/command`, alice.token, {
    command: "/st gm_secret:1",
  });
  assert.equal(badSt.statusCode, 400, badSt.body);

  const playerRollRef = data(
    await req("POST", `/dice-chat/tables/${table.id}/command`, alice.token, {
      command: "/r 1d20+{gm_secret}",
    }),
  );
  assert.ok(
    playerRollRef.rolls[0].total >= 1 && playerRollRef.rolls[0].total <= 20,
    `player /r must not resolve host-only {gm_secret}=88, got total=${playerRollRef.rolls[0].total}`,
  );

  // 5. Host CAN roll host-only dice widget and /ra host-only field, forced to hosts visibility
  const hostGmDice = data(
    await req(
      "POST",
      `/dice-chat/tables/${table.id}/custom-sheets/${alice.user.id}/roll`,
      gm.token,
      { widgetId: "w_gm_dice" },
    ),
  );
  assert.equal(hostGmDice.visibility, "hosts");

  // Host seeds own sheet with host-only field and runs /ra + /st
  data(
    await req("PUT", `/dice-chat/tables/${table.id}/custom-sheets/${gm.user.id}`, gm.token, {
      characterName: "幕后黑手",
      values: { gm_secret: 88, str: 50 },
    }),
  );
  const hostRa = data(
    await req("POST", `/dice-chat/tables/${table.id}/command`, gm.token, {
      command: "/ra gm_secret",
    }),
  );
  assert.equal(hostRa.rolls[0].visibility, "hosts");
  assert.ok(String(hostRa.reply).includes("暗骰"), hostRa.reply);

  const hostSt = data(
    await req("POST", `/dice-chat/tables/${table.id}/command`, gm.token, {
      command: "/st gm_secret:77",
    }),
  );
  assert.equal(hostSt.sheetUpdated, true);

  // Verify public messages visible to Alice never contain host-only values (88 / 77 / 幕后腐化值)
  const msgsPayload = data(await req("GET", `/tables/${table.id}/messages`, alice.token));
  const msgs = (
    Array.isArray(msgsPayload) ? msgsPayload : (msgsPayload.items ?? msgsPayload.messages ?? [])
  ) as Array<{
    body?: string;
    content?: string;
  }>;
  assert.ok(msgs.length > 0, "expected public messages in table chat");
  const allBodies = msgs.map((m) => m.body ?? m.content ?? "").join("\n");
  assert.equal(allBodies.includes("幕后腐化值"), false, allBodies);
  assert.equal(allBodies.includes("77"), false, allBodies);
  assert.equal(allBodies.includes("真身是教团卧底"), false, allBodies);
});

test("default D100 and multi-digit dice expressions are never folded as D1 constants", async (t) => {
  const { req, data, account } = await serve(t);
  const gm = await account("DiceGM", "gm");
  const table = data(
    await req("POST", "/tables", gm.token, { module: "dice-chat", title: "D100 Table" }),
    201,
  );
  data(await req("POST", `/tables/${table.id}/start`, gm.token, {}));

  // Default die is D100
  const rDefault = data(
    await req("POST", `/dice-chat/tables/${table.id}/command`, gm.token, { command: "/r" }),
  );
  assert.equal(rDefault.rolls[0].expression, "1d100");
  assert.equal(rDefault.rolls[0].terms[0].sides, 100);
  assert.equal(rDefault.rolls[0].modifier, 0);

  // Multi-digit 2d12 must roll 2 dice of 12 sides, NOT constant 22
  const r2d12 = data(
    await req("POST", `/dice-chat/tables/${table.id}/command`, gm.token, { command: "/r 2d12" }),
  );
  assert.equal(r2d12.rolls[0].expression, "2d12");
  assert.equal(r2d12.rolls[0].terms[0].count, 2);
  assert.equal(r2d12.rolls[0].terms[0].sides, 12);
  assert.equal(r2d12.rolls[0].modifier, 0);

  // Mixed 1d10+1d1 folds ONLY 1d1 to +1, keeping 1d10 intact
  const rMixed = data(
    await req("POST", `/dice-chat/tables/${table.id}/command`, gm.token, {
      command: "/r 1d10+1d1",
    }),
  );
  assert.equal(rMixed.rolls[0].expression, "1d10+1");
  assert.equal(rMixed.rolls[0].terms[0].sides, 10);
  assert.equal(rMixed.rolls[0].modifier, 1);
});

test("concurrent custom sheet saves and /st + /sc commands merge atomically per field", async (t) => {
  const { req, data, account } = await serve(t);
  const gm = await account("MergeGM", "gm");
  const alice = await account("MergeAlice", "player");

  const table = data(
    await req("POST", "/tables", gm.token, { module: "dice-chat", title: "Atomic Merge Table" }),
    201,
  );
  data(await req("POST", `/tables/${table.id}/join`, alice.token, {}));
  data(await req("POST", `/tables/${table.id}/start`, gm.token, {}));

  data(
    await req("PUT", `/dice-chat/tables/${table.id}/template`, gm.token, {
      name: "Merge Template",
      widgets: [
        {
          id: "w_str",
          key: "str",
          kind: "number",
          label: "力量",
          span: 4,
          see: "all",
          edit: "owner",
        },
        {
          id: "w_san",
          key: "san",
          kind: "resource",
          label: "理智",
          span: 4,
          see: "all",
          edit: "owner",
          max: 99,
        },
        {
          id: "w_note",
          key: "secret_note",
          kind: "text",
          label: "笔记",
          span: 6,
          see: "owner",
          edit: "owner",
        },
        {
          id: "w_gm",
          key: "gm_secret",
          kind: "number",
          label: "主持值",
          span: 4,
          see: "hosts",
          edit: "host",
        },
      ],
    }),
  );

  // Initial seed
  data(
    await req("PUT", `/dice-chat/tables/${table.id}/custom-sheets/${alice.user.id}`, gm.token, {
      characterName: "爱丽丝",
      values: {
        str: 50,
        san: { current: 60, max: 99 },
        secret_note: "keep me",
        gm_secret: 10,
      },
    }),
  );

  // Concurrent partial saves from player and host touching disjoint fields
  const [pRes, gRes] = await Promise.all([
    req("PUT", `/dice-chat/tables/${table.id}/custom-sheets/${alice.user.id}`, alice.token, {
      values: { str: 75 },
    }),
    req("PUT", `/dice-chat/tables/${table.id}/custom-sheets/${alice.user.id}`, gm.token, {
      values: { gm_secret: 99 },
    }),
  ]);
  assert.equal(pRes.statusCode, 200, pRes.body);
  assert.equal(gRes.statusCode, 200, gRes.body);

  let sheets = data(await req("GET", `/dice-chat/tables/${table.id}/custom-sheets`, gm.token));
  let sheet = sheets.find((s: { ownerId: string }) => s.ownerId === alice.user.id);
  assert.equal(sheet.values.str, 75, "player edit must survive concurrent host edit");
  assert.equal(sheet.values.gm_secret, 99, "host edit must survive concurrent player edit");
  assert.equal(sheet.values.secret_note, "keep me", "untouched fields must remain intact");

  // /st and /sc also update atomically per field without clobbering gm_secret or secret_note
  data(
    await req("POST", `/dice-chat/tables/${table.id}/command`, alice.token, {
      command: "/st 力量:82",
    }),
  );
  data(
    await req("POST", `/dice-chat/tables/${table.id}/command`, alice.token, {
      command: "/sc 0/1d6",
    }),
  );

  sheets = data(await req("GET", `/dice-chat/tables/${table.id}/custom-sheets`, gm.token));
  sheet = sheets.find((s: { ownerId: string }) => s.ownerId === alice.user.id);
  assert.equal(sheet.values.str, 82);
  assert.equal(sheet.values.gm_secret, 99, "/st and /sc must not clobber host-only fields");
  assert.equal(
    sheet.values.secret_note,
    "keep me",
    "/st and /sc must not clobber untouched fields",
  );
});

test("secret-derived dice commands never leak to public chat/rolls or write to more-public fields", async (t) => {
  const { req, data, account } = await serve(t);
  const gm = await account("FlowGM", "gm");
  const alice = await account("FlowAlice", "player");
  const bob = await account("FlowBob", "player");

  const table = data(
    await req("POST", "/tables", gm.token, { module: "dice-chat", title: "Secret Flow Table" }),
    201,
  );
  data(await req("POST", `/tables/${table.id}/join`, alice.token, {}));
  data(await req("POST", `/tables/${table.id}/join`, bob.token, {}));
  data(await req("POST", `/tables/${table.id}/start`, gm.token, {}));

  data(
    await req("PUT", `/dice-chat/tables/${table.id}/template`, gm.token, {
      name: "Flow Template",
      widgets: [
        {
          id: "w_str",
          key: "str",
          kind: "number",
          label: "力量",
          span: 4,
          see: "all",
          edit: "owner",
        },
        {
          id: "w_san",
          key: "san",
          kind: "resource",
          label: "理智",
          span: 4,
          see: "all",
          edit: "owner",
          max: 99,
        },
        {
          id: "w_owner",
          key: "owner_secret",
          kind: "number",
          label: "个人秘数",
          span: 4,
          see: "owner",
          edit: "owner",
        },
        {
          id: "w_gm",
          key: "gm_secret",
          kind: "number",
          label: "主持秘数",
          span: 4,
          see: "hosts",
          edit: "host",
        },
      ],
    }),
  );

  data(
    await req("PUT", `/dice-chat/tables/${table.id}/custom-sheets/${gm.user.id}`, gm.token, {
      characterName: "主持角色",
      values: { str: 50, san: { current: 70, max: 99 }, owner_secret: 13, gm_secret: 42 },
    }),
  );
  data(
    await req("PUT", `/dice-chat/tables/${table.id}/custom-sheets/${alice.user.id}`, gm.token, {
      characterName: "爱丽丝",
      values: { str: 55, san: { current: 65, max: 99 }, owner_secret: 17, gm_secret: 88 },
    }),
  );

  // 1. /st cannot write secret-derived value into a more-public field
  const gmLeakSt = await req("POST", `/dice-chat/tables/${table.id}/command`, gm.token, {
    command: "/st str:{gm_secret}",
  });
  assert.equal(gmLeakSt.statusCode, 403, gmLeakSt.body);
  assert.equal(gmLeakSt.json().error.code, "SECRET_FIELD_FLOW");

  const aliceLeakSt = await req("POST", `/dice-chat/tables/${table.id}/command`, alice.token, {
    command: "/st str+{owner_secret}",
  });
  assert.equal(aliceLeakSt.statusCode, 403, aliceLeakSt.body);
  assert.equal(aliceLeakSt.json().error.code, "SECRET_FIELD_FLOW");

  // 2. /sc with secret target or secret loss forces hosts visibility and never writes public SAN
  const gmScSecretLoss = data(
    await req("POST", `/dice-chat/tables/${table.id}/command`, gm.token, {
      command: "/sc 1d4+{gm_secret}/1d6+{gm_secret}",
    }),
  );
  assert.equal(gmScSecretLoss.sheetUpdated, false, "secret-derived /sc must not update public SAN");
  for (const r of gmScSecretLoss.rolls) {
    assert.equal(r.visibility, "hosts", "all /sc rolls must be hosts-only when referencing secret");
  }
  assert.ok(String(gmScSecretLoss.reply).includes("未回写公开理智栏"));

  const gmScSecretTarget = data(
    await req("POST", `/dice-chat/tables/${table.id}/command`, gm.token, {
      command: "/sc 1/2 {gm_secret}",
    }),
  );
  assert.equal(gmScSecretTarget.sheetUpdated, false);
  assert.equal(gmScSecretTarget.rolls[0].visibility, "hosts");

  // Verify GM's public SAN and str remain untouched
  const gmSheets = data(await req("GET", `/dice-chat/tables/${table.id}/custom-sheets`, gm.token));
  const gmSheet = gmSheets.find((s: { ownerId: string }) => s.ownerId === gm.user.id);
  assert.equal(gmSheet.values.san.current, 70);
  assert.equal(gmSheet.values.str, 50);

  // 3. Player referencing own `see: owner` field in /sc, /ra never leaks to other players (Bob)
  const aliceScOwner = data(
    await req("POST", `/dice-chat/tables/${table.id}/command`, alice.token, {
      command: "/sc {owner_secret}/{owner_secret}",
    }),
  );
  assert.equal(aliceScOwner.sheetUpdated, false);
  assert.equal(aliceScOwner.rolls[0].visibility, "hosts");

  const aliceRaOwner = data(
    await req("POST", `/dice-chat/tables/${table.id}/command`, alice.token, {
      command: "/ra owner_secret",
    }),
  );
  assert.equal(aliceRaOwner.rolls[0].visibility, "hosts");

  // Bob sees neither 42 (gm_secret) nor 17 (alice's owner_secret) in rolls or messages
  const bobMsgsPayload = data(await req("GET", `/tables/${table.id}/messages`, bob.token));
  const bobMsgs = (
    Array.isArray(bobMsgsPayload) ? bobMsgsPayload : (bobMsgsPayload.items ?? [])
  ) as Array<{ text?: string; body?: string }>;
  const bobText = bobMsgs.map((m) => m.text ?? m.body ?? "").join("\n");
  assert.equal(bobText.includes("42"), false, bobText);
  assert.equal(bobText.includes("17"), false, bobText);

  const bobRollsPayload = data(await req("GET", `/tables/${table.id}/rolls`, bob.token));
  const bobRolls = (
    Array.isArray(bobRollsPayload) ? bobRollsPayload : (bobRollsPayload.items ?? [])
  ) as Array<{ id: string }>;
  assert.equal(bobRolls.length, 0, "other player must not see secret-derived rolls in roll log");
});

test("concurrent same-field /st deltas and /sc deductions never lose updates", async (t) => {
  const { req, data, account } = await serve(t);
  const gm = await account("CasGM", "gm");
  const alice = await account("CasAlice", "player");

  const table = data(
    await req("POST", "/tables", gm.token, { module: "dice-chat", title: "CAS Concurrency Table" }),
    201,
  );
  data(await req("POST", `/tables/${table.id}/join`, alice.token, {}));
  data(await req("POST", `/tables/${table.id}/start`, gm.token, {}));

  data(
    await req("PUT", `/dice-chat/tables/${table.id}/template`, gm.token, {
      name: "CAS Template",
      widgets: [
        {
          id: "w_str",
          key: "str",
          kind: "number",
          label: "力量",
          span: 4,
          see: "all",
          edit: "owner",
        },
        {
          id: "w_san",
          key: "san",
          kind: "resource",
          label: "理智",
          span: 4,
          see: "all",
          edit: "owner",
          max: 99,
        },
      ],
    }),
  );

  data(
    await req("PUT", `/dice-chat/tables/${table.id}/custom-sheets/${alice.user.id}`, gm.token, {
      characterName: "爱丽丝",
      values: { str: 50, san: { current: 80, max: 99 } },
    }),
  );

  // 4 concurrent /st str+5 against the SAME field -> must reach 70
  const stResults = await Promise.all([
    req("POST", `/dice-chat/tables/${table.id}/command`, alice.token, { command: "/st str+5" }),
    req("POST", `/dice-chat/tables/${table.id}/command`, alice.token, { command: "/st str+5" }),
    req("POST", `/dice-chat/tables/${table.id}/command`, alice.token, { command: "/st str+5" }),
    req("POST", `/dice-chat/tables/${table.id}/command`, alice.token, { command: "/st str+5" }),
  ]);
  for (const r of stResults) assert.equal(r.statusCode, 200, r.body);

  // 3 concurrent /sc 3/3 against the SAME SAN field -> must reach 71
  const scResults = await Promise.all([
    req("POST", `/dice-chat/tables/${table.id}/command`, alice.token, { command: "/sc 3/3" }),
    req("POST", `/dice-chat/tables/${table.id}/command`, alice.token, { command: "/sc 3/3" }),
    req("POST", `/dice-chat/tables/${table.id}/command`, alice.token, { command: "/sc 3/3" }),
  ]);
  for (const r of scResults) assert.equal(r.statusCode, 200, r.body);

  const sheets = data(await req("GET", `/dice-chat/tables/${table.id}/custom-sheets`, gm.token));
  const sheet = sheets.find((s: { ownerId: string }) => s.ownerId === alice.user.id);
  assert.equal(sheet.values.str, 70, "4 concurrent +5 deltas on str must total 70");
  assert.equal(sheet.values.san.current, 71, "3 concurrent -3 SAN deductions must total 71");
});

test("D100 bonus/penalty rolls record and push adjusted result atomically with matching adjustment id", async (t) => {
  const { req, data, account, connect } = await serve(t);
  const gm = await account("BpGM", "gm");
  const alice = await account("BpAlice", "player");
  const table = data(
    await req("POST", "/tables", gm.token, { module: "dice-chat", title: "BP Roll Table" }),
    201,
  );
  data(await req("POST", `/tables/${table.id}/join`, alice.token, {}));
  data(await req("POST", `/tables/${table.id}/start`, gm.token, {}));

  const aliceSock = await connect(alice);
  assert.equal((await aliceSock.join(table.id)).ok, true);

  const rbRes = data(
    await req("POST", `/dice-chat/tables/${table.id}/command`, gm.token, { command: "/rb 60" }),
  );
  const apiRoll = rbRes.rolls[0];
  assert.ok(Array.isArray(apiRoll.adjustments) && apiRoll.adjustments.length === 1);
  const finalVal = apiRoll.adjustments[0].result.to;
  const adjId = apiRoll.adjustments[0].id;
  assert.equal(typeof finalVal, "number");
  assert.ok(finalVal >= 1 && finalVal <= 100);
  assert.ok(String(apiRoll.adjustments[0].purpose).includes("候选 ["));
  assert.ok(String(apiRoll.purpose).includes(`最终 ${finalVal}`));

  // Wait briefly for realtime push to arrive at Alice's socket
  for (let i = 0; i < 30; i++) {
    if (aliceSock.messages.some((m) => m.kind === "roll" && m.roll?.id === apiRoll.id)) break;
    await new Promise((r) => setTimeout(r, 30));
  }
  const pushedRollMsg = aliceSock.messages.find(
    (m) => m.kind === "roll" && m.roll?.id === apiRoll.id,
  );
  assert.ok(pushedRollMsg, "other client must receive realtime roll push");
  assert.equal(
    pushedRollMsg.roll.adjustments.length,
    1,
    "realtime push must already include the adjustment (never push unadjusted base first)",
  );
  assert.equal(pushedRollMsg.roll.adjustments[0].id, adjId);
  assert.equal(pushedRollMsg.roll.adjustments[0].result?.to, finalVal);

  // Verify persisted roll history matches API response including exact adjustment id
  const rollsPayload = data(await req("GET", `/tables/${table.id}/rolls`, gm.token));
  const historyRolls = (
    Array.isArray(rollsPayload) ? rollsPayload : (rollsPayload.items ?? [])
  ) as Array<{
    id: string;
    purpose: string;
    adjustments: Array<{
      id: string;
      purpose: string;
      result: { from: number; to: number } | null;
    }>;
  }>;
  const persisted = historyRolls.find((r) => r.id === apiRoll.id);
  assert.ok(persisted, "bonus roll should exist in platform roll history");
  assert.equal(persisted.adjustments.length, 1);
  assert.equal(persisted.adjustments[0].id, adjId, "API and persisted adjustment id must match");
  assert.equal(persisted.adjustments[0].result?.to, finalVal);
  assert.ok(persisted.adjustments[0].purpose.includes("候选 ["));

  // Verify chat message uses the exact same finalVal
  const msgsPayload = data(await req("GET", `/tables/${table.id}/messages`, gm.token));
  const msgs = (Array.isArray(msgsPayload) ? msgsPayload : (msgsPayload.items ?? [])) as Array<{
    text?: string;
    body?: string;
  }>;
  assert.ok(
    msgs.some((m) => (m.text ?? m.body ?? "").includes(`D100 = ${finalVal} / 60`)),
    "chat message must match recorded finalVal",
  );
});

test("D1 rolls persist in history with visibility rules and spaced D1 expressions keep all terms", async (t) => {
  const { req, data, account } = await serve(t);
  const gm = await account("D1GM", "gm");
  const alice = await account("D1Alice", "player");
  const table = data(
    await req("POST", "/tables", gm.token, { module: "dice-chat", title: "D1 Table" }),
    201,
  );
  data(await req("POST", `/tables/${table.id}/join`, alice.token, {}));
  data(await req("POST", `/tables/${table.id}/start`, gm.token, {}));
  data(await req("PUT", `/dice-chat/tables/${table.id}/settings`, gm.token, { defaultDie: 1 }));

  // 1. Public D1 roll persists in history & messages for all viewers
  const pubD1 = data(
    await req("POST", `/dice-chat/tables/${table.id}/command`, gm.token, {
      command: "/r",
      expression: "1d1",
      purpose: "必中",
      visibility: "table",
    }),
  );
  assert.equal(pubD1.rolls[0].total, 1);
  assert.equal(pubD1.rolls[0].visibility, "table");

  // 2. Private D1 roll persists in GM history (survives reload) and stays hidden from Alice
  const privD1 = data(
    await req("POST", `/dice-chat/tables/${table.id}/command`, gm.token, {
      command: "/r",
      expression: "1d1",
      purpose: "秘密测试",
      visibility: "private",
    }),
  );
  assert.equal(privD1.rolls[0].total, 1);
  assert.equal(privD1.rolls[0].visibility, "private");
  assert.ok(String(privD1.reply).includes("私密掷骰"));

  // 3. Spaced D1 compound expression (`1d1 + 1d6`) rolls BOTH terms via structured fields & chat text
  const spacedStructured = data(
    await req("POST", `/dice-chat/tables/${table.id}/command`, gm.token, {
      command: "/r",
      expression: "1d1 + 1d6",
      purpose: "复合攻击",
      visibility: "table",
    }),
  );
  assert.equal(spacedStructured.rolls[0].terms[0].sides, 6);
  assert.equal(spacedStructured.rolls[0].modifier, 1);
  assert.ok(spacedStructured.rolls[0].total >= 2 && spacedStructured.rolls[0].total <= 7);
  assert.ok(String(spacedStructured.rolls[0].purpose).includes("复合攻击"));

  const spacedChat = data(
    await req("POST", `/dice-chat/tables/${table.id}/command`, gm.token, {
      command: "/r 1d1 + 1d6 聊天备注",
    }),
  );
  assert.equal(spacedChat.rolls[0].terms[0].sides, 6);
  assert.equal(spacedChat.rolls[0].modifier, 1);
  assert.ok(String(spacedChat.rolls[0].purpose).includes("聊天备注"));

  // Verify persistence in platform roll history (`GET /tables/:id/rolls`)
  const gmRolls = (data(await req("GET", `/tables/${table.id}/rolls`, gm.token)).items ??
    []) as Array<{ id: string; visibility: string; total: number }>;
  assert.ok(
    gmRolls.some((r) => r.id === pubD1.rolls[0].id && r.total === 1),
    "public D1 roll must persist in roll history",
  );
  assert.ok(
    gmRolls.some((r) => r.id === privD1.rolls[0].id && r.visibility === "private"),
    "private D1 roll must persist in roller's roll history across reloads",
  );

  const aliceRolls = (data(await req("GET", `/tables/${table.id}/rolls`, alice.token)).items ??
    []) as Array<{ id: string }>;
  assert.ok(
    aliceRolls.some((r) => r.id === pubD1.rolls[0].id),
    "player must see public D1 roll in history",
  );
  assert.equal(
    aliceRolls.some((r) => r.id === privD1.rolls[0].id),
    false,
    "other player must not see private D1 roll in history",
  );

  // Also verify direct roll lookup enforces private visibility
  assert.equal((await req("GET", `/dice/rolls/${privD1.rolls[0].id}`, gm.token)).statusCode, 200);
  assert.equal(
    (await req("GET", `/dice/rolls/${privD1.rolls[0].id}`, alice.token)).statusCode,
    404,
  );
});

test("concurrent /st attribute formulas re-evaluate on the winning version (serializable) and /help does not flag defaultDieChanged", async (t) => {
  const { req, data, account } = await serve(t);
  const gm = await account("FormulaGM", "gm");
  const alice = await account("FormulaAlice", "player");

  const table = data(
    await req("POST", "/tables", gm.token, { module: "dice-chat", title: "Formula CAS Table" }),
    201,
  );
  data(await req("POST", `/tables/${table.id}/join`, alice.token, {}));
  data(await req("POST", `/tables/${table.id}/start`, gm.token, {}));

  // /help must NOT report defaultDieChanged; /set MUST report defaultDieChanged: true
  const helpRes = data(
    await req("POST", `/dice-chat/tables/${table.id}/command`, gm.token, { command: "/help" }),
  );
  assert.equal(Boolean(helpRes.defaultDieChanged), false);
  const setRes = data(
    await req("POST", `/dice-chat/tables/${table.id}/command`, gm.token, { command: "/set 50" }),
  );
  assert.equal(setRes.defaultDie, 50);
  assert.equal(setRes.defaultDieChanged, true);

  data(
    await req("PUT", `/dice-chat/tables/${table.id}/template`, gm.token, {
      name: "Formula Template",
      widgets: [
        {
          id: "w_str",
          key: "str",
          kind: "number",
          label: "力量",
          span: 4,
          see: "all",
          edit: "owner",
        },
        {
          id: "w_dex",
          key: "dex",
          kind: "number",
          label: "敏捷",
          span: 4,
          see: "all",
          edit: "owner",
        },
      ],
    }),
  );

  // Pair 1 (repeated 5x): str starts at 5; concurrent `str:str+10` and `str:str*2`
  // Only serializable results are (5+10)*2 = 30 or (5*2)+10 = 20 (NEVER stale 15 or 10)
  for (let round = 0; round < 5; round++) {
    data(
      await req("PUT", `/dice-chat/tables/${table.id}/custom-sheets/${alice.user.id}`, gm.token, {
        characterName: "爱丽丝",
        values: { str: 5, dex: 0 },
      }),
    );
    const [r1, r2] = await Promise.all([
      req("POST", `/dice-chat/tables/${table.id}/command`, alice.token, {
        command: "/st str:str+10",
      }),
      req("POST", `/dice-chat/tables/${table.id}/command`, alice.token, {
        command: "/st str:str*2",
      }),
    ]);
    assert.equal(r1.statusCode, 200, r1.body);
    assert.equal(r2.statusCode, 200, r2.body);
    const sheets = data(await req("GET", `/dice-chat/tables/${table.id}/custom-sheets`, gm.token));
    const sheet = sheets.find((s: { ownerId: string }) => s.ownerId === alice.user.id);
    assert.ok(
      sheet.values.str === 20 || sheet.values.str === 30,
      `round ${round}: expected serializable 20 or 30, got ${sheet.values.str}`,
    );
  }

  // Pair 2: cross-field dependency `str:str+10` and `dex:str+5` from str=50, dex=0 -> (60, 55) or (60, 65)
  data(
    await req("PUT", `/dice-chat/tables/${table.id}/custom-sheets/${alice.user.id}`, gm.token, {
      characterName: "爱丽丝",
      values: { str: 50, dex: 0 },
    }),
  );
  const [c1, c2] = await Promise.all([
    req("POST", `/dice-chat/tables/${table.id}/command`, alice.token, {
      command: "/st str:str+10",
    }),
    req("POST", `/dice-chat/tables/${table.id}/command`, alice.token, {
      command: "/st dex:str+5",
    }),
  ]);
  assert.equal(c1.statusCode, 200, c1.body);
  assert.equal(c2.statusCode, 200, c2.body);
  const sheets = data(await req("GET", `/dice-chat/tables/${table.id}/custom-sheets`, gm.token));
  const sheet = sheets.find((s: { ownerId: string }) => s.ownerId === alice.user.id);
  assert.equal(sheet.values.str, 60);
  assert.ok(
    sheet.values.dex === 55 || sheet.values.dex === 65,
    `expected serializable dex 55 or 65, got ${sheet.values.dex}`,
  );
});

test("dynamic dice count and sides in /st, pure constant rolls, settings version ordering, and atomic roll adjustments", async (t) => {
  const { db, req, data, account } = await serve(t);
  const gm = await account("DynGM", "gm");
  const alice = await account("DynAlice", "player");

  // Generic Troupe still targets the patch that introduced tactical exhaustion.
  const modList = data(await req("GET", "/modules", gm.token)) as {
    sdk: string;
    modules: Array<{ id: string; sdk: string }>;
  };
  assert.equal(modList.sdk, "0.3.16");
  assert.equal(modList.modules.find((m) => m.id === "dice-chat")?.sdk, "0.3.16");

  const table = data(
    await req("POST", "/tables", gm.token, { module: "dice-chat", title: "Dynamic Dice Table" }),
    201,
  );
  data(await req("POST", `/tables/${table.id}/join`, alice.token, {}));
  data(await req("POST", `/tables/${table.id}/start`, gm.token, {}));

  // 2. Settings version strictly increases across GET, /set, and PUT /settings
  const s0 = data(await req("GET", `/dice-chat/tables/${table.id}/settings`, gm.token));
  assert.equal(s0.defaultDie, 100);
  assert.equal(s0.version, 0);

  const setViaCmd = data(
    await req("POST", `/dice-chat/tables/${table.id}/command`, gm.token, { command: "/set 6" }),
  );
  assert.equal(setViaCmd.defaultDie, 6);
  assert.equal(setViaCmd.defaultDieChanged, true);
  assert.equal(setViaCmd.defaultDieVersion, 1);

  const setViaPut = data(
    await req("PUT", `/dice-chat/tables/${table.id}/settings`, gm.token, { defaultDie: 100 }),
  );
  assert.equal(setViaPut.defaultDie, 100);
  assert.equal(setViaPut.version, 2);

  // 3. Dynamic dice sides and count in /st (e.g. `1d{sides}`, `{cnt}d6`, `{cnt}d{sides}`, `1d{sides}+{bonus}`)
  data(
    await req("PUT", `/dice-chat/tables/${table.id}/template`, gm.token, {
      name: "Dynamic Dice Template",
      widgets: [
        {
          id: "w_hp",
          key: "hp",
          kind: "number",
          label: "生命",
          span: 3,
          see: "all",
          edit: "owner",
        },
        {
          id: "w_sides",
          key: "sides",
          kind: "number",
          label: "骰面",
          span: 3,
          see: "all",
          edit: "owner",
        },
        {
          id: "w_cnt",
          key: "cnt",
          kind: "number",
          label: "骰数",
          span: 3,
          see: "all",
          edit: "owner",
        },
        {
          id: "w_bonus",
          key: "bonus",
          kind: "number",
          label: "加值",
          span: 3,
          see: "all",
          edit: "owner",
        },
      ],
    }),
  );
  data(
    await req("PUT", `/dice-chat/tables/${table.id}/custom-sheets/${alice.user.id}`, gm.token, {
      characterName: "爱丽丝",
      values: { hp: 0, sides: 6, cnt: 2, bonus: 10 },
    }),
  );

  for (let i = 0; i < 6; i++) {
    data(
      await req("POST", `/dice-chat/tables/${table.id}/command`, alice.token, {
        command: "/st hp:1d{sides}",
      }),
    );
    const sheets = data(await req("GET", `/dice-chat/tables/${table.id}/custom-sheets`, gm.token));
    const hp = sheets.find((s: { ownerId: string }) => s.ownerId === alice.user.id).values.hp;
    assert.ok(hp >= 1 && hp <= 6, `1d{sides} with sides=6 must be in 1..6, got ${hp}`);
  }

  data(
    await req("POST", `/dice-chat/tables/${table.id}/command`, alice.token, {
      command: "/st hp:{cnt}d6",
    }),
  );
  let sheets = data(await req("GET", `/dice-chat/tables/${table.id}/custom-sheets`, gm.token));
  let hp = sheets.find((s: { ownerId: string }) => s.ownerId === alice.user.id).values.hp;
  assert.ok(hp >= 2 && hp <= 12, `{cnt}d6 with cnt=2 must be in 2..12, got ${hp}`);

  data(
    await req("POST", `/dice-chat/tables/${table.id}/command`, alice.token, {
      command: "/st hp:{cnt}d{sides}",
    }),
  );
  sheets = data(await req("GET", `/dice-chat/tables/${table.id}/custom-sheets`, gm.token));
  hp = sheets.find((s: { ownerId: string }) => s.ownerId === alice.user.id).values.hp;
  assert.ok(hp >= 2 && hp <= 12, `{cnt}d{sides} with cnt=2,sides=6 must be in 2..12, got ${hp}`);

  data(
    await req("POST", `/dice-chat/tables/${table.id}/command`, alice.token, {
      command: "/st hp:1d{sides}+{bonus}",
    }),
  );
  sheets = data(await req("GET", `/dice-chat/tables/${table.id}/custom-sheets`, gm.token));
  hp = sheets.find((s: { ownerId: string }) => s.ownerId === alice.user.id).values.hp;
  assert.ok(hp >= 11 && hp <= 16, `1d{sides}+{bonus} must be in 11..16, got ${hp}`);

  // 4. Pure constant expression `2+3` records modifier=5, total=5, terms=[] (no impossible D1 face 5)
  const constRes = data(
    await req("POST", `/dice-chat/tables/${table.id}/command`, gm.token, {
      command: "/r 2+3",
    }),
  );
  assert.equal(constRes.rolls[0].total, 5);
  assert.equal(constRes.rolls[0].modifier, 5);
  assert.deepEqual(constRes.rolls[0].terms, []);

  const constPersisted = data(await req("GET", `/dice/rolls/${constRes.rolls[0].id}`, gm.token));
  assert.equal(constPersisted.total, 5);
  assert.equal(constPersisted.modifier, 5);
  assert.deepEqual(constPersisted.terms, []);

  // 5. D100 bonus roll persists atomically in a single diceRolls document (no separate adjustment write)
  const bpRes = data(
    await req("POST", `/dice-chat/tables/${table.id}/command`, gm.token, {
      command: "/rb 60",
    }),
  );
  const bpId = bpRes.rolls[0].id;
  const separateAdjCount = await db
    .collection("diceRolls")
    .countDocuments({ kind: "adjustment", adjusts: bpId });
  assert.equal(
    separateAdjCount,
    0,
    "initial bp adjustment should be embedded atomically in the roll doc",
  );
  const bpRead = data(await req("GET", `/dice/rolls/${bpId}`, gm.token));
  assert.equal(bpRead.adjustments.length, 1);
  assert.equal(bpRead.adjustments[0].id, bpRes.rolls[0].adjustments[0].id);
});

test("/st preserves braced field names resembling dice notation like {d6} and {2d6}", async (t) => {
  const { req, data, account } = await serve(t);
  const gm = await account("BraceGM", "gm");
  const alice = await account("BraceAlice", "player");
  const table = data(
    await req("POST", "/tables", gm.token, { module: "dice-chat", title: "Braced Field Table" }),
    201,
  );
  data(await req("POST", `/tables/${table.id}/join`, alice.token, {}));
  data(await req("POST", `/tables/${table.id}/start`, gm.token, {}));

  data(
    await req("PUT", `/dice-chat/tables/${table.id}/template`, gm.token, {
      name: "Braced Field Template",
      widgets: [
        {
          id: "w_hp",
          key: "hp",
          kind: "number",
          label: "生命",
          span: 4,
          see: "all",
          edit: "owner",
        },
        {
          id: "w_d6",
          key: "d6",
          kind: "number",
          label: "六面项",
          span: 4,
          see: "all",
          edit: "owner",
        },
        {
          id: "w_2d6",
          key: "2d6",
          kind: "number",
          label: "双六项",
          span: 4,
          see: "all",
          edit: "owner",
        },
      ],
    }),
  );
  data(
    await req("PUT", `/dice-chat/tables/${table.id}/custom-sheets/${alice.user.id}`, gm.token, {
      characterName: "爱丽丝",
      values: { hp: 0, d6: 10, "2d6": 7 },
    }),
  );

  // `1d1+{d6}` with field d6=10 must yield 1 + 10 = 11 (NOT roll d6 inside braces!)
  data(
    await req("POST", `/dice-chat/tables/${table.id}/command`, alice.token, {
      command: "/st hp:1d1+{d6}",
    }),
  );
  let sheets = data(await req("GET", `/dice-chat/tables/${table.id}/custom-sheets`, gm.token));
  let hp = sheets.find((s: { ownerId: string }) => s.ownerId === alice.user.id).values.hp;
  assert.equal(hp, 11, "1d1+{d6} with d6=10 must equal 11");

  // `1d1+{2d6}` with field 2d6=7 must yield 1 + 7 = 8
  data(
    await req("POST", `/dice-chat/tables/${table.id}/command`, alice.token, {
      command: "/st hp:1d1+{2d6}",
    }),
  );
  sheets = data(await req("GET", `/dice-chat/tables/${table.id}/custom-sheets`, gm.token));
  hp = sheets.find((s: { ownerId: string }) => s.ownerId === alice.user.id).values.hp;
  assert.equal(hp, 8, "1d1+{2d6} with 2d6=7 must equal 8");

  // `1d{d6}` with field d6=10 uses d6 as die sides -> 1..10
  data(
    await req("POST", `/dice-chat/tables/${table.id}/command`, alice.token, {
      command: "/st hp:1d{d6}",
    }),
  );
  sheets = data(await req("GET", `/dice-chat/tables/${table.id}/custom-sheets`, gm.token));
  hp = sheets.find((s: { ownerId: string }) => s.ownerId === alice.user.id).values.hp;
  assert.ok(hp >= 1 && hp <= 10, `1d{d6} with d6=10 must be in 1..10, got ${hp}`);
});

test("dynamic dice does not collide with same-named field, failed /st leaves no roll, and OpenAPI publishes all 12 dice-chat routes", async (t) => {
  const { req, data, account } = await serve(t);
  const gm = await account("StrictGM", "gm");
  const alice = await account("StrictAlice", "player");

  // 1. Served OpenAPI contract includes all 14 dice-chat custom-troupe operations
  const contract = (await req("GET", "/openapi.json")).json();
  const expectedOps: Array<[string, string]> = [
    ["/dice-chat/overview", "get"],
    ["/dice-chat/my-sheets", "get"],
    ["/dice-chat/templates", "get"],
    ["/dice-chat/templates", "post"],
    ["/dice-chat/templates/{id}", "patch"],
    ["/dice-chat/templates/{id}", "delete"],
    ["/dice-chat/tables/{tableId}/template", "get"],
    ["/dice-chat/tables/{tableId}/template", "put"],
    ["/dice-chat/tables/{tableId}/settings", "get"],
    ["/dice-chat/tables/{tableId}/settings", "put"],
    ["/dice-chat/tables/{tableId}/custom-sheets", "get"],
    ["/dice-chat/tables/{tableId}/custom-sheets/{ownerId}", "put"],
    ["/dice-chat/tables/{tableId}/custom-sheets/{ownerId}/roll", "post"],
    ["/dice-chat/tables/{tableId}/command", "post"],
  ];
  for (const [p, m] of expectedOps) {
    assert.ok(contract.paths[p]?.[m], `OpenAPI missing ${m.toUpperCase()} ${p}`);
  }

  const table = data(
    await req("POST", "/tables", gm.token, { module: "dice-chat", title: "Strict ST Table" }),
    201,
  );
  data(await req("POST", `/tables/${table.id}/join`, alice.token, {}));
  data(await req("POST", `/tables/${table.id}/start`, gm.token, {}));

  data(
    await req("PUT", `/dice-chat/tables/${table.id}/template`, gm.token, {
      name: "Collision Template",
      widgets: [
        {
          id: "w_hp",
          key: "hp",
          kind: "number",
          label: "生命",
          span: 4,
          see: "all",
          edit: "owner",
        },
        {
          id: "w_d6",
          key: "d6",
          kind: "number",
          label: "骰面",
          span: 4,
          see: "all",
          edit: "owner",
        },
        {
          id: "w_1d10",
          key: "1d10",
          kind: "number",
          label: "同名字段",
          span: 4,
          see: "all",
          edit: "owner",
        },
      ],
    }),
  );
  data(
    await req("PUT", `/dice-chat/tables/${table.id}/custom-sheets/${alice.user.id}`, gm.token, {
      characterName: "爱丽丝",
      values: { hp: 50, d6: 10, "1d10": 99 },
    }),
  );

  // 2. Failed /st command (`/st hp:1d6 hp:1/0`) returns 400, leaves hp=50, AND records ZERO rolls
  const failSt = await req("POST", `/dice-chat/tables/${table.id}/command`, alice.token, {
    command: "/st hp:1d6 hp:1/0",
  });
  assert.equal(failSt.statusCode, 400, failSt.body);
  let rolls = (data(await req("GET", `/tables/${table.id}/rolls`, gm.token)).items ?? []) as Array<{
    id: string;
  }>;
  assert.equal(rolls.length, 0, "failed /st command must not leave any dice roll in history");
  let sheets = data(await req("GET", `/dice-chat/tables/${table.id}/custom-sheets`, gm.token));
  assert.equal(
    sheets.find((s: { ownerId: string }) => s.ownerId === alice.user.id).values.hp,
    50,
    "failed /st command must leave sheet unchanged",
  );

  // 3. `1d{d6}` with d6=10 AND a field literally named `1d10` (=99) MUST roll 1d10 (1..10), NOT read 99!
  data(
    await req("POST", `/dice-chat/tables/${table.id}/command`, alice.token, {
      command: "/st hp:1d{d6}",
    }),
  );
  sheets = data(await req("GET", `/dice-chat/tables/${table.id}/custom-sheets`, gm.token));
  const hpAfterRoll = sheets.find((s: { ownerId: string }) => s.ownerId === alice.user.id).values
    .hp;
  assert.ok(
    hpAfterRoll >= 1 && hpAfterRoll <= 10,
    `1d{d6} with d6=10 must roll 1..10 even when field 1d10=99 exists, got ${hpAfterRoll}`,
  );
  rolls = (data(await req("GET", `/tables/${table.id}/rolls`, gm.token)).items ?? []) as Array<{
    id: string;
  }>;
  assert.equal(rolls.length, 1, "1d{d6} must record a real 1d10 roll in table history");

  // 4. Explicit braced field `{1d10}` still reads field value 99 without rolling
  data(
    await req("POST", `/dice-chat/tables/${table.id}/command`, alice.token, {
      command: "/st hp:{1d10}",
    }),
  );
  sheets = data(await req("GET", `/dice-chat/tables/${table.id}/custom-sheets`, gm.token));
  assert.equal(sheets.find((s: { ownerId: string }) => s.ownerId === alice.user.id).values.hp, 99);
});

test("OpenAPI publishes requestBody for all 7 dice-chat write operations; /st evaluates sequentially, protects rolled literals from numeric keys, and commits dice atomically via _pendingDice", async (t) => {
  const { req, data, account, db } = await serve(t);
  const gm = await account("R7GM", "gm");
  const alice = await account("R7Alice", "player");

  // 1. All 7 write operations in runtime OpenAPI must declare requestBody (never x-request-body: "none")
  const openapi = (await req("GET", "/openapi.json")).json();
  const writeExpectations: Array<[string, string, string[]]> = [
    ["/dice-chat/templates", "post", ["name"]],
    ["/dice-chat/templates/{id}", "patch", []],
    ["/dice-chat/tables/{tableId}/template", "put", ["name"]],
    ["/dice-chat/tables/{tableId}/settings", "put", ["defaultDie"]],
    ["/dice-chat/tables/{tableId}/custom-sheets/{ownerId}", "put", []],
    ["/dice-chat/tables/{tableId}/custom-sheets/{ownerId}/roll", "post", ["widgetId"]],
    ["/dice-chat/tables/{tableId}/command", "post", ["command"]],
  ];
  for (const [path, method, reqFields] of writeExpectations) {
    const op = openapi.paths?.[path]?.[method];
    assert.ok(op, `missing ${method.toUpperCase()} ${path} in runtime OpenAPI`);
    assert.notEqual(
      op["x-request-body"],
      "none",
      `${method.toUpperCase()} ${path} must not be marked x-request-body: none`,
    );
    const bodySchema = op.requestBody?.content?.["application/json"]?.schema;
    assert.ok(bodySchema, `${method.toUpperCase()} ${path} must declare JSON requestBody schema`);
    for (const f of reqFields) {
      assert.ok(
        Array.isArray(bodySchema.required) && bodySchema.required.includes(f),
        `${method.toUpperCase()} ${path} requestBody must require '${f}'`,
      );
    }
  }

  const table = data(
    await req("POST", "/tables", gm.token, { module: "dice-chat", title: "R7 St Evaluation" }),
    201,
  );
  data(await req("POST", `/tables/${table.id}/join`, alice.token, {}));
  data(await req("POST", `/tables/${table.id}/start`, gm.token, {}));

  data(
    await req("PUT", `/dice-chat/tables/${table.id}/template`, gm.token, {
      name: "R7 Template",
      widgets: [
        {
          id: "w_hp",
          key: "hp",
          kind: "number",
          label: "生命",
          span: 4,
          see: "all",
          edit: "owner",
        },
        {
          id: "w_cnt",
          key: "cnt",
          kind: "number",
          label: "次数",
          span: 4,
          see: "all",
          edit: "owner",
        },
        { id: "w_num2", key: "2", kind: "number", label: "2", span: 4, see: "all", edit: "owner" },
      ],
    }),
  );
  data(
    await req("PUT", `/dice-chat/tables/${table.id}/custom-sheets/${alice.user.id}`, gm.token, {
      characterName: "爱丽丝",
      values: { hp: 50, cnt: 3, "2": 92 },
    }),
  );

  // 2. Numeric field named "2" (=92) must NEVER hijack rolled 1d2 values (run 10x to cover both 1 and 2)
  for (let i = 0; i < 10; i++) {
    data(
      await req("POST", `/dice-chat/tables/${table.id}/command`, alice.token, {
        command: "/st hp:1d2",
      }),
    );
    const sheets = data(await req("GET", `/dice-chat/tables/${table.id}/custom-sheets`, gm.token));
    const hp = sheets.find((s: { ownerId: string }) => s.ownerId === alice.user.id).values.hp;
    assert.ok(hp === 1 || hp === 2, `1d2 must write 1 or 2 even when field '2'=92, got ${hp}`);
  }
  // Explicit braced `{2}` still reads 92, while `1d2+{2}` yields 93 or 94
  data(
    await req("POST", `/dice-chat/tables/${table.id}/command`, alice.token, {
      command: "/st hp:1d2+{2}",
    }),
  );
  let sheets = data(await req("GET", `/dice-chat/tables/${table.id}/custom-sheets`, gm.token));
  const hpPlusField2 = sheets.find((s: { ownerId: string }) => s.ownerId === alice.user.id).values
    .hp;
  assert.ok(
    hpPlusField2 === 93 || hpPlusField2 === 94,
    `1d2+{2} must evaluate to 93 or 94, got ${hpPlusField2}`,
  );

  // 3. Sequential evaluation: cnt starts at 3; `/st cnt:1 hp:{cnt}d2` must roll 1d2 (NOT 3d2!)
  const rollsBeforeSeq = (data(await req("GET", `/tables/${table.id}/rolls`, gm.token)).items ??
    []) as Array<{ id: string }>;
  data(
    await req("POST", `/dice-chat/tables/${table.id}/command`, alice.token, {
      command: "/st cnt:1 hp:{cnt}d2",
    }),
  );
  sheets = data(await req("GET", `/dice-chat/tables/${table.id}/custom-sheets`, gm.token));
  const aliceSheet = sheets.find((s: { ownerId: string }) => s.ownerId === alice.user.id);
  assert.equal(aliceSheet.values.cnt, 1);
  const rollsAfterSeq = (data(await req("GET", `/tables/${table.id}/rolls`, gm.token)).items ??
    []) as Array<{ id: string; expression: string; total: number }>;
  const newSeqRolls = rollsAfterSeq.filter((r) => !rollsBeforeSeq.some((prev) => prev.id === r.id));
  assert.equal(newSeqRolls.length, 1);
  assert.equal(
    newSeqRolls[0].expression,
    "1d2",
    `subsequent roll must use updated cnt=1 (1d2), got ${newSeqRolls[0].expression}`,
  );
  assert.equal(aliceSheet.values.hp, newSeqRolls[0].total);

  // 4. Atomic _pendingDice + settleCommitted: when diceRolls write fails transiently,
  //    `/st hp+1d2` still returns 200 (never 500 -> no duplicate retry), keeps `_pendingDice`
  //    on the sheet doc, and background retry settles the exact roll once diceRolls recovers.
  data(
    await req("PUT", `/dice-chat/tables/${table.id}/custom-sheets/${alice.user.id}`, gm.token, {
      values: { hp: 50 },
    }),
  );
  const diceCol = db.collection("diceRolls");
  const colProto = Object.getPrototypeOf(diceCol) as {
    bulkWrite: (...args: unknown[]) => Promise<unknown>;
  };
  const origBulkWrite = colProto.bulkWrite;
  let failOnce = true;
  let interceptedDiceWrite = false;
  colProto.bulkWrite = async function (this: { collectionName?: string }, ...args: unknown[]) {
    if (this.collectionName === "diceRolls" && failOnce) {
      failOnce = false;
      interceptedDiceWrite = true;
      throw new Error("Simulated transient diceRolls write failure");
    }
    return origBulkWrite.apply(this, args);
  };

  let stRes;
  const rollsBeforeFail = (data(await req("GET", `/tables/${table.id}/rolls`, gm.token)).items ??
    []) as Array<{ id: string }>;
  try {
    stRes = await req("POST", `/dice-chat/tables/${table.id}/command`, alice.token, {
      command: "/st hp+1d2",
    });
  } finally {
    colProto.bulkWrite = origBulkWrite;
  }
  assert.equal(interceptedDiceWrite, true, "test must actually intercept the diceRolls bulkWrite");
  assert.equal(
    stRes.statusCode,
    200,
    `committed /st must return 200 even if immediate diceRolls write fails: ${stRes.body}`,
  );
  // Immediately after the failed bulkWrite, _pendingDice must still be durably stored on the sheet
  const pendingDoc = await db
    .collection("dice-chatCustomSheets")
    .findOne({ _id: `${table.id}:${alice.user.id}` as unknown as never });
  assert.equal(
    (pendingDoc?._pendingDice as unknown[] | undefined)?.length,
    1,
    "_pendingDice must remain on sheet until settle retry succeeds",
  );
  sheets = data(await req("GET", `/dice-chat/tables/${table.id}/custom-sheets`, gm.token));
  const hpAfterFault = sheets.find((s: { ownerId: string }) => s.ownerId === alice.user.id).values
    .hp;
  assert.ok(
    hpAfterFault === 51 || hpAfterFault === 52,
    `hp should advance once to 51/52, got ${hpAfterFault}`,
  );

  // Wait for settleCommitted's 500ms background retry to record the pending die & clear _pendingDice
  let settledRoll: { id: string; total: number } | undefined;
  for (let i = 0; i < 40; i++) {
    const curRolls = (data(await req("GET", `/tables/${table.id}/rolls`, gm.token)).items ??
      []) as Array<{ id: string; total: number }>;
    settledRoll = curRolls.find((r) => !rollsBeforeFail.some((prev) => prev.id === r.id));
    if (settledRoll) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.ok(settledRoll, "background settleCommitted retry must record the pending /st dice roll");
  assert.equal(hpAfterFault, 50 + settledRoll.total);
  // Ensure `_pendingDice` was drained from the stored sheet document
  const rawSheetDoc = await db
    .collection("dice-chatCustomSheets")
    .findOne({ _id: `${table.id}:${alice.user.id}` as unknown as never });
  assert.equal(
    (rawSheetDoc?._pendingDice as unknown[] | undefined)?.length ?? 0,
    0,
    "_pendingDice must be pulled after settle completes",
  );

  // 5. System message failure after /st commit must still return 200 (never 500 -> no duplicate HP update)
  //    and deliver the system announcement via background retryCommitted once tableMessages recovers.
  data(
    await req("PUT", `/dice-chat/tables/${table.id}/custom-sheets/${alice.user.id}`, gm.token, {
      values: { hp: 50 },
    }),
  );
  const msgCol = db.collection("tableMessages");
  const msgProto = Object.getPrototypeOf(msgCol) as {
    insertOne: (...args: unknown[]) => Promise<unknown>;
  };
  const origInsertOne = msgProto.insertOne;
  let failSysOnce = true;
  let interceptedSysWrite = false;
  msgProto.insertOne = async function (this: { collectionName?: string }, ...args: unknown[]) {
    if (this.collectionName === "tableMessages" && failSysOnce) {
      failSysOnce = false;
      interceptedSysWrite = true;
      throw new Error("Simulated transient tableMessages write failure");
    }
    return origInsertOne.apply(this, args);
  };

  let stSysRes;
  try {
    stSysRes = await req("POST", `/dice-chat/tables/${table.id}/command`, alice.token, {
      command: "/st hp+1d2",
    });
  } finally {
    msgProto.insertOne = origInsertOne;
  }
  assert.equal(interceptedSysWrite, true, "test must intercept tableMessages insertOne");
  assert.equal(
    stSysRes.statusCode,
    200,
    `committed /st must return 200 even if system message write fails: ${stSysRes.body}`,
  );
  sheets = data(await req("GET", `/dice-chat/tables/${table.id}/custom-sheets`, gm.token));
  const hpAfterSysFault = sheets.find((s: { ownerId: string }) => s.ownerId === alice.user.id)
    .values.hp;
  assert.ok(
    hpAfterSysFault === 51 || hpAfterSysFault === 52,
    `hp must advance once to 51/52, got ${hpAfterSysFault}`,
  );
  // Wait for retryCommitted's 500ms retry to deliver the system message
  let retriedSysMsg: { kind?: string; text?: string } | undefined;
  for (let i = 0; i < 40; i++) {
    const msgsPayload = data(await req("GET", `/tables/${table.id}/messages`, gm.token));
    const msgs = (Array.isArray(msgsPayload) ? msgsPayload : (msgsPayload.items ?? [])) as Array<{
      kind?: string;
      text?: string;
    }>;
    retriedSysMsg = msgs.find(
      (m) => m.kind === "system" && (m.text ?? "").includes(`50 → ${hpAfterSysFault}`),
    );
    if (retriedSysMsg) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.ok(retriedSysMsg, "retryCommitted must deliver the /st system message once DB recovers");

  // 6. Published table template carries strictly monotonic `version` across PUTs and GET
  const tplV1 = data(await req("GET", `/dice-chat/tables/${table.id}/template`, gm.token));
  assert.equal(tplV1.version, 1);
  const tplV2 = data(
    await req("PUT", `/dice-chat/tables/${table.id}/template`, gm.token, {
      name: "R7 Template v2",
      widgets: tplV1.widgets,
    }),
  );
  assert.equal(tplV2.version, 2);
  const tplRead = data(await req("GET", `/dice-chat/tables/${table.id}/template`, gm.token));
  assert.equal(tplRead.version, 2);
  assert.equal(tplRead.name, "R7 Template v2");
});

test("first publication of an unversioned table template advances its public revision", async (t) => {
  const { req, data, account, db } = await serve(t);
  const gm = await account("LegacyTemplateGM", "gm");
  const table = data(
    await req("POST", "/tables", gm.token, { module: "dice-chat", title: "Old template" }),
    201,
  );
  const path = `/dice-chat/tables/${table.id}/template`;
  data(await req("PUT", path, gm.token, { name: "Before upgrade" }));
  const templates = db.collection<{ _id: string; version?: number }>("dice-chatTableTemplates");
  await templates.updateOne({ _id: table.id }, { $unset: { version: "" } });

  const before = data(await req("GET", path, gm.token));
  const published = data(await req("PUT", path, gm.token, { name: "After upgrade" }));
  const after = data(await req("GET", path, gm.token));
  assert.equal(before.name, "Before upgrade");
  assert.equal(before.version, 0);
  assert.equal(published.version, before.version + 1);
  assert.equal(after.version, published.version);
  assert.equal(after.name, "After upgrade");
});

test("a lost system message write acknowledgement recovers one realtime /st announcement", async (t) => {
  const { req, data, account, db, connect } = await serve(t);
  const gm = await account("SystemMessageGM", "gm");
  const player = await account("ListeningPlayer");
  const table = data(
    await req("POST", "/tables", gm.token, { module: "dice-chat", title: "Message retry" }),
    201,
  );
  const path = `/dice-chat/tables/${table.id}`;
  data(await req("POST", `/tables/${table.id}/join`, player.token, {}));
  data(await req("POST", `/tables/${table.id}/start`, gm.token, {}));
  data(
    await req("PUT", `${path}/template`, gm.token, {
      name: "Health",
      widgets: [{ key: "hp", kind: "number", label: "HP" }],
    }),
  );
  data(await req("PUT", `${path}/custom-sheets/${gm.user.id}`, gm.token, { values: { hp: 50 } }));
  const reader = await connect(player);
  assert.equal((await reader.join(table.id)).ok, true);

  const messages = db.collection("tableMessages");
  const prototype = Object.getPrototypeOf(messages) as {
    insertOne: (
      doc: { tableId?: string; kind?: string; text?: string },
      ...args: unknown[]
    ) => Promise<unknown>;
  };
  const insertOne = prototype.insertOne;
  const messageFilter = { tableId: table.id, kind: "system", text: /更新属性/ };
  const pushedMessages = () =>
    reader.messages.filter((m) => m.kind === "system" && messageFilter.text.test(m.text ?? ""));
  let acknowledgementDropped = false;
  let retryWriteFinished = false;
  const dropAcknowledgement = t.mock.method(
    prototype,
    "insertOne",
    async function (
      this: typeof messages,
      doc: Parameters<typeof insertOne>[0],
      ...args: unknown[]
    ) {
      if (
        this.collectionName !== "tableMessages" ||
        doc.tableId !== table.id ||
        doc.kind !== "system" ||
        !messageFilter.text.test(doc.text ?? "")
      ) {
        return insertOne.call(this, doc, ...args);
      }
      if (acknowledgementDropped) {
        try {
          return await insertOne.call(this, doc, ...args);
        } finally {
          retryWriteFinished = true;
        }
      }
      await insertOne.call(this, doc, ...args);
      acknowledgementDropped = true;
      throw new Error("Simulated lost acknowledgement after tableMessages insert");
    },
  );

  try {
    data(await req("POST", `${path}/command`, gm.token, { command: "/st hp+1d2" }));
    assert.equal(acknowledgementDropped, true);
    for (let i = 0; i < 40 && (!retryWriteFinished || !pushedMessages().length); i++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.equal(retryWriteFinished, true, "retry must reach message storage");
    assert.equal(await messages.countDocuments(messageFilter), 1);
    const stored = await messages.findOne(messageFilter);
    assert.ok(stored);
    assert.deepEqual(
      pushedMessages().map((message) => message.id),
      [stored._id],
    );
  } finally {
    dropAcknowledgement.mock.restore();
  }

  const rolls = data(await req("GET", `/tables/${table.id}/rolls`, gm.token)).items;
  assert.equal(rolls.length, 1);
  const sheets = data(await req("GET", `${path}/custom-sheets`, gm.token));
  assert.equal(
    sheets.find((sheet: { ownerId: string }) => sheet.ownerId === gm.user.id).values.hp,
    50 + rolls[0].total,
  );
});

test("system message retries a failed dispatch and a lost clear acknowledgement without losing the notice", async (t) => {
  const { req, data, account, db, realtime, connect } = await serve(t);
  const gm = await account("RetryGM", "gm");
  const player = await account("RetryListener");
  const table = data(
    await req("POST", "/tables", gm.token, { module: "dice-chat", title: "Dispatch retry" }),
    201,
  );
  data(await req("POST", `/tables/${table.id}/join`, player.token, {}));
  const reader = await connect(player);
  assert.equal((await reader.join(table.id)).ok, true);

  const messages = db.collection("tableMessages");
  const prototype = Object.getPrototypeOf(messages) as Pick<
    typeof messages,
    "findOne" | "updateOne"
  >;
  const findOne = prototype.findOne;
  const updateOne = prototype.updateOne;
  const adapter = realtime.sockets.adapter;
  const fetchSockets = adapter.fetchSockets;
  const messageFilter = { tableId: table.id, kind: "system", text: /默认骰面设为 D83/ };
  let failedDispatch = false;
  let pendingAtFailure = false;
  let lostClear = false;
  let replaySawCompleted = false;
  const failDispatch = t.mock.method(
    adapter,
    "fetchSockets",
    async (opts: Parameters<typeof fetchSockets>[0]) => {
      if (opts.rooms.has(`table:${table.id}`) && !failedDispatch) {
        failedDispatch = true;
        pendingAtFailure = (await messages.findOne(messageFilter))?._systemPushPending === true;
        throw new Error("Simulated unavailable table channel at dispatch");
      }
      return fetchSockets.call(adapter, opts);
    },
  );
  const loseClear = t.mock.method(
    prototype,
    "updateOne",
    async function (
      this: typeof messages,
      filter: Parameters<typeof updateOne>[0],
      update: Parameters<typeof updateOne>[1],
      ...args: [Parameters<typeof updateOne>[2]?]
    ) {
      const result = await updateOne.call(this, filter, update, ...args);
      if (
        this.collectionName === "tableMessages" &&
        filter._systemPushPending === true &&
        !lostClear
      ) {
        lostClear = true;
        throw new Error("Simulated lost acknowledgement after clearing the pending marker");
      }
      return result;
    },
  );
  const observeReplay = t.mock.method(
    prototype,
    "findOne",
    async function (this: typeof messages, filter: Record<string, unknown>, ...args: unknown[]) {
      const result = await Reflect.apply(findOne, this, [filter, ...args]);
      if (
        this.collectionName === "tableMessages" &&
        filter._systemPushPending === true &&
        lostClear &&
        !result
      )
        replaySawCompleted = true;
      return result;
    },
  );

  try {
    const path = `/dice-chat/tables/${table.id}`;
    const changed = data(await req("POST", `${path}/command`, gm.token, { command: "/set 83" }));
    assert.equal(changed.defaultDie, 83);
    assert.equal(failedDispatch, true);
    assert.equal(pendingAtFailure, true);
    const notices = () =>
      reader.messages.filter((message) => messageFilter.text.test(message.text ?? ""));
    for (let i = 0; i < 85 && (!replaySawCompleted || !notices().length); i++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.equal(lostClear, true);
    assert.equal(replaySawCompleted, true);
    assert.equal(await messages.countDocuments(messageFilter), 1);
    const stored = await messages.findOne(messageFilter);
    assert.ok(stored);
    assert.equal(stored._systemPushPending, undefined);
    assert.deepEqual(
      notices().map((message) => message.id),
      [stored._id],
    );
    assert.equal(
      data(await req("GET", `${path}/settings`, gm.token)).version,
      changed.defaultDieVersion,
    );
  } finally {
    observeReplay.mock.restore();
    loseClear.mock.restore();
    failDispatch.mock.restore();
  }
});

test("peer GM/player equality, max-1 portrait widget limit, owned sheets bookshelf, and overview workbench", async (t) => {
  // Explicitly verify with deployment-wide openHosting OFF so peerHosting is truly tested!
  const { req, data, account } = await serve(t);
  const gm = await account("PeerGM", "gm");
  const alice = await account("PeerAlice", "player");
  const bob = await account("PeerBob", "player");

  // 1. Player can launch dice-chat tables without a host grant and becomes table-level GM
  const aliceMe = data(await req("GET", "/auth/me", alice.token));
  assert.ok(
    aliceMe.canLaunch.includes("dice-chat"),
    "player must be allowed to launch dice-chat tables as peer",
  );
  const aliceTable = data(
    await req("POST", "/tables", alice.token, {
      module: "dice-chat",
      title: "爱丽丝自建冒险团",
    }),
    201,
  );
  assert.equal(aliceTable.access.host, true, "table creator must be table-level GM");
  assert.deepEqual(
    aliceTable.hosts.map((h: { id: string }) => h.id),
    [alice.user.id],
  );
  // Platform GM is NOT table host of Alice's table (cannot publish table template or start it)
  const gmStartAliceTable = await req("POST", `/tables/${aliceTable.id}/start`, gm.token, {});
  assert.equal(gmStartAliceTable.statusCode, 403);

  // 2. Player can create, list, edit, and isolate their own reusable templates; max 1 portrait widget enforced
  const portraitWidgets = [
    {
      id: "w_av",
      key: "avatar",
      kind: "portrait",
      label: "角色立绘",
      span: 4,
      see: "all",
      edit: "owner",
    },
    {
      id: "w_hp",
      key: "hp",
      kind: "resource",
      label: "生命",
      span: 4,
      see: "all",
      edit: "owner",
      defaultValue: { current: 12, max: 12 },
    },
    {
      id: "w_str",
      key: "str",
      kind: "number",
      label: "力量",
      span: 4,
      see: "all",
      edit: "owner",
      defaultValue: 65,
    },
  ];
  const aliceTpl = data(
    await req("POST", "/dice-chat/templates", alice.token, {
      name: "爱丽丝的像素卡",
      description: "带单立绘",
      sheetStyle: "paper",
      widgets: portraitWidgets,
    }),
    201,
  );
  assert.equal(aliceTpl.createdBy, alice.user.id);
  assert.equal(aliceTpl.builtin, false);
  const aliceTpls = data(await req("GET", "/dice-chat/templates", alice.token));
  assert.equal(aliceTpls.filter((tpl: any) => !tpl.builtin).length, 1);
  assert.ok(aliceTpls.some((tpl: any) => tpl.id === BUILTIN_EXAMPLE_TEMPLATE_ID && tpl.builtin));
  // Peer isolation: GM does NOT see or edit Alice's private library template (only built-in examples)
  const gmTpls = data(await req("GET", "/dice-chat/templates", gm.token));
  assert.equal(gmTpls.filter((tpl: any) => !tpl.builtin).length, 0);
  assert.ok(gmTpls.some((tpl: any) => tpl.id === BUILTIN_EXAMPLE_TEMPLATE_ID && tpl.builtin));
  const gmPatchAliceTpl = await req("PATCH", `/dice-chat/templates/${aliceTpl.id}`, gm.token, {
    name: "篡改",
  });
  assert.equal(gmPatchAliceTpl.statusCode, 403);

  // Reject > 1 portrait widget on POST /templates, PATCH /templates/:id, and PUT /tables/:id/template
  const twoPortraits = [
    { id: "p1", key: "p1", kind: "portrait", label: "立绘1", span: 4 },
    { id: "p2", key: "p2", kind: "portrait", label: "立绘2", span: 4 },
  ];
  const badCreate = await req("POST", "/dice-chat/templates", alice.token, {
    name: "双立绘违规",
    widgets: twoPortraits,
  });
  assert.equal(badCreate.statusCode, 400);
  assert.equal(badCreate.json().error.code, "INVALID_TEMPLATE");
  const badPatch = await req("PATCH", `/dice-chat/templates/${aliceTpl.id}`, alice.token, {
    widgets: twoPortraits,
  });
  assert.equal(badPatch.statusCode, 400);
  const badTableTpl = await req("PUT", `/dice-chat/tables/${aliceTable.id}/template`, alice.token, {
    name: "桌内双立绘违规",
    widgets: twoPortraits,
  });
  assert.equal(badTableTpl.statusCode, 400);

  // 3. Alice publishes her table template, Bob joins, Alice starts table, and Alice also joins GM's table
  data(
    await req("PUT", `/dice-chat/tables/${aliceTable.id}/template`, alice.token, {
      name: "冒险者卡面",
      sheetStyle: "cards",
      sourceTemplateId: aliceTpl.id,
      widgets: portraitWidgets,
    }),
  );
  data(await req("POST", `/tables/${aliceTable.id}/join`, bob.token, {}));
  data(await req("POST", `/tables/${aliceTable.id}/start`, alice.token, {}));
  // Alice creates a sheet on her own table WITH a portrait image
  const portraitDataUri =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j8B8AAAAASUVORK5CYII=";
  data(
    await req(
      "PUT",
      `/dice-chat/tables/${aliceTable.id}/custom-sheets/${alice.user.id}`,
      alice.token,
      {
        characterName: "星光法师",
        values: { avatar: portraitDataUri, hp: { current: 10, max: 12 }, str: 70 },
      },
    ),
  );

  // GM creates a second table with a host-only portrait widget + public stats; Alice joins as player
  const gmTable = data(
    await req("POST", "/tables", gm.token, { module: "dice-chat", title: "迷雾港口调查团" }),
    201,
  );
  data(
    await req("PUT", `/dice-chat/tables/${gmTable.id}/template`, gm.token, {
      name: "调查员卡面",
      sheetStyle: "paper",
      widgets: [
        {
          id: "w_hp2",
          key: "hp",
          kind: "resource",
          label: "生命",
          span: 4,
          see: "all",
          edit: "owner",
        },
        {
          id: "w_sec",
          key: "gm_secret",
          kind: "text",
          label: "守密人暗记",
          span: 8,
          see: "hosts",
          edit: "host",
        },
      ],
    }),
  );
  data(await req("POST", `/tables/${gmTable.id}/join`, alice.token, {}));
  data(await req("POST", `/tables/${gmTable.id}/start`, gm.token, {}));
  // Alice creates a sheet on GM's table WITHOUT a portrait; GM adds a host-only note
  data(
    await req(
      "PUT",
      `/dice-chat/tables/${gmTable.id}/custom-sheets/${alice.user.id}`,
      alice.token,
      {
        characterName: "港口记者",
        values: { hp: { current: 9, max: 11 } },
      },
    ),
  );
  data(
    await req("PUT", `/dice-chat/tables/${gmTable.id}/custom-sheets/${alice.user.id}`, gm.token, {
      values: { gm_secret: "绝对不能给玩家看见" },
    }),
  );

  // Alice rolls twice (one check, one free roll) so overview diceStats are populated
  data(
    await req("POST", `/dice-chat/tables/${gmTable.id}/command`, alice.token, {
      command: "/ra 65",
    }),
  );
  data(
    await req("POST", "/dice/rolls", alice.token, {
      tableId: aliceTable.id,
      expression: "1d20",
      visibility: "table",
    }),
    201,
  );

  // 4. Verify bookshelf endpoint `GET /dice-chat/my-sheets`
  const bookshelf = data(await req("GET", "/dice-chat/my-sheets", alice.token)) as Array<{
    tableId: string;
    tableTitle: string;
    characterName: string;
    portraitUrl: string | null;
    values: Record<string, unknown>;
    widgets: Array<{ key: string }>;
    isHost: boolean;
  }>;
  assert.equal(bookshelf.length, 2);
  const withPortraitCard = bookshelf.find((b) => b.tableId === aliceTable.id);
  const withoutPortraitCard = bookshelf.find((b) => b.tableId === gmTable.id);
  assert.ok(withPortraitCard);
  assert.equal(withPortraitCard.tableTitle, "爱丽丝自建冒险团");
  assert.equal(withPortraitCard.characterName, "星光法师");
  assert.equal(withPortraitCard.portraitUrl, portraitDataUri);
  assert.equal(withPortraitCard.isHost, true);

  assert.ok(withoutPortraitCard);
  assert.equal(withoutPortraitCard.tableTitle, "迷雾港口调查团");
  assert.equal(withoutPortraitCard.characterName, "港口记者");
  assert.equal(withoutPortraitCard.portraitUrl, null);
  assert.equal(withoutPortraitCard.isHost, false);
  // Host-only secret must NEVER leak into Alice's bookshelf view
  assert.equal(Object.hasOwn(withoutPortraitCard.values, "gm_secret"), false);
  assert.equal(
    withoutPortraitCard.widgets.some((w) => w.key === "gm_secret"),
    false,
  );

  // 5. Verify overview workbench endpoint `GET /dice-chat/overview`
  const overview = data(await req("GET", "/dice-chat/overview", alice.token));
  assert.equal(overview.hostedTables.total, 1);
  assert.equal(overview.hostedTables.active, 1);
  assert.equal(overview.joinedTables.total, 1);
  assert.equal(overview.joinedTables.active, 1);
  assert.equal(overview.ownedSheets.total, 2);
  assert.equal(overview.ownedSheets.withPortrait, 1);
  assert.equal(overview.createdTemplates.total, 1);
  assert.equal(overview.createdTemplates.publishedTableTemplates, 1);
  assert.equal(overview.diceStats.totalRolls, 2);
  assert.ok(overview.diceStats.lastRollAt);
  assert.equal(overview.activeTables.length, 2);
  assert.equal(overview.recentSheets.length, 2);
  assert.equal(overview.recentTemplates.length, 1);
});

test("overview and bookshelf leave out what a deleted table left behind; dice stats stay per user, criticals only from the module's checks", async (t) => {
  const { req, data, account, db } = await serve(t);
  const gm = await account("LeftoverGM", "gm");
  const alice = await account("LeftoverAlice");
  const bob = await account("LeftoverBob");

  // One real table: the GM hosts, Alice and Bob play, Alice keeps a sheet there.
  const live = data(
    await req("POST", "/tables", gm.token, { module: "dice-chat", title: "真正的桌" }),
    201,
  );
  data(
    await req("PUT", `/dice-chat/tables/${live.id}/template`, gm.token, {
      name: "卡面",
      widgets: [
        {
          id: "w_hp",
          key: "hp",
          kind: "resource",
          label: "生命",
          span: 4,
          see: "all",
          edit: "owner",
        },
      ],
    }),
  );
  data(await req("POST", `/tables/${live.id}/join`, alice.token, {}));
  data(await req("POST", `/tables/${live.id}/join`, bob.token, {}));
  data(
    await req("PUT", `/dice-chat/tables/${live.id}/custom-sheets/${alice.user.id}`, alice.token, {
      characterName: "真角色",
      values: { hp: { current: 5, max: 5 } },
    }),
  );
  data(await req("POST", `/tables/${live.id}/start`, gm.token, {}));

  // What smoke scripts left after deleting only their generic tables: registry records (one
  // active, one ended) and the module's template, settings and sheets for them, all newer than
  // the real ones, so nothing but the table check keeps them out; and a sheet for a table that
  // has no record at all.
  const later = new Date(Date.now() + 60_000);
  const smoke = [randomUUID(), randomUUID()];
  for (const [i, id] of smoke.entries()) {
    await db.collection("tables").insertOne({
      _id: id as any,
      module: "dice-chat",
      kind: "table",
      title: i ? "__smoke_dice_cmds2__" : "__smoke_dice_cmds__",
      status: i ? "ended" : "active",
      hostIds: [gm.user.id],
      participantIds: [alice.user.id],
      participantHistory: [alice.user.id],
      createdBy: gm.user.id,
      createdAt: later,
      updatedAt: later,
    });
    await db.collection("dice-chatTableTemplates").insertOne({
      _id: id as any,
      name: "smoke",
      description: "",
      widgets: [],
      version: 1,
      updatedBy: gm.user.id,
      updatedAt: later,
    });
    await db.collection("dice-chatTableSettings").insertOne({
      _id: id as any,
      defaultDie: 20,
      version: 1,
      updatedBy: gm.user.id,
      updatedAt: later,
    });
  }
  const nowhere = randomUUID();
  for (const [tableId, who] of [
    [smoke[0], gm],
    [smoke[1], gm],
    [smoke[0], alice],
    [nowhere, alice],
  ] as const)
    await db.collection("dice-chatCustomSheets").insertOne({
      _id: `${tableId}:${who.user.id}` as any,
      tableId,
      ownerId: who.user.id,
      ownerName: who.user.displayName,
      characterName: "烟雾角色",
      values: {},
      version: 1,
      updatedAt: later,
    });
  for (const id of [...smoke, nowhere]) {
    const r = await req("GET", `/tables/${id}`, gm.token);
    assert.equal(r.statusCode, 404, r.body);
    assert.equal(r.json().error.code, "TABLE_NOT_FOUND");
  }

  // The GM's overview counts the one table they host, nothing the smoke left.
  const gmView = data(await req("GET", "/dice-chat/overview", gm.token));
  assert.deepEqual(gmView.hostedTables, { total: 1, active: 1, recruiting: 0, ended: 0 });
  assert.deepEqual(gmView.joinedTables, { total: 0, active: 0, recruiting: 0, ended: 0 });
  assert.deepEqual(gmView.ownedSheets, { total: 0, withPortrait: 0 });
  assert.deepEqual(gmView.recentSheets, []);
  assert.equal(gmView.createdTemplates.publishedTableTemplates, 1);
  assert.deepEqual(
    gmView.activeTables.map((x: { id: string }) => x.id),
    [live.id],
  );
  assert.deepEqual(data(await req("GET", "/dice-chat/my-sheets", gm.token)), []);

  // Alice's: the table she plays at and her sheet there, in both views alike.
  const aliceView = data(await req("GET", "/dice-chat/overview", alice.token));
  assert.deepEqual(aliceView.joinedTables, { total: 1, active: 1, recruiting: 0, ended: 0 });
  assert.equal(aliceView.hostedTables.total, 0);
  assert.equal(aliceView.ownedSheets.total, 1);
  assert.deepEqual(
    aliceView.recentSheets.map((s: any) => [s.tableId, s.tableTitle, s.tableStatus]),
    [[live.id, "真正的桌", "active"]],
  );
  const shelf = data(await req("GET", "/dice-chat/my-sheets", alice.token));
  assert.deepEqual(
    shelf.map((s: any) => [s.tableId, s.tableTitle, s.tableStatus, s.characterName]),
    [[live.id, "真正的桌", "active", "真角色"]],
  );

  // Dice: with a D2 and a target of 1 every check is critical one way or the other (a 1 is 大成功,
  // a 2 大失败), so the module's counts are known from the rolls.
  data(await req("POST", `/dice-chat/tables/${live.id}/command`, gm.token, { command: "/set 2" }));
  const totals: number[] = [];
  for (let i = 0; i < 4; i++) {
    const r = data(
      await req("POST", `/dice-chat/tables/${live.id}/command`, alice.token, {
        command: "/ra 1",
      }),
    );
    totals.push(r.rolls[0].total);
  }
  data(await req("POST", `/dice-chat/tables/${live.id}/command`, bob.token, { command: "/ra 1" }));
  data(
    await req("POST", "/dice/rolls", alice.token, {
      tableId: live.id,
      expression: "1d20",
      visibility: "table",
    }),
    201,
  );
  // A roll whose text says 【大成功】 and whose single d20 shows its top face: the platform no
  // longer reads either, so it is one more roll and no critical.
  await db.collection("diceRolls").insertOne({
    _id: randomUUID() as any,
    kind: "roll",
    module: "dice-chat",
    tableId: live.id,
    actorId: alice.user.id,
    expression: "1d20",
    terms: [{ sign: 1, count: 1, sides: 20, keep: null, faces: [20], kept: [true] }],
    modifier: 0,
    total: 20,
    purpose: "旧记录【大成功】",
    visibility: "table",
    createdAt: new Date(),
  });

  const stats = async (who: Account) =>
    data(await req("GET", "/dice-chat/overview", who.token)).diceStats;
  const ones = totals.filter((n) => n === 1).length;
  const aliceStats = await stats(alice);
  assert.equal(aliceStats.totalRolls, 6);
  assert.equal(aliceStats.checks, 4);
  assert.equal(aliceStats.critSuccess, ones);
  assert.equal(aliceStats.critFail, 4 - ones);
  assert.ok(aliceStats.lastRollAt);
  const bobStats = await stats(bob);
  assert.equal(bobStats.totalRolls, 1);
  assert.equal(bobStats.checks, 1);
  assert.equal(bobStats.critSuccess + bobStats.critFail, 1);
  assert.deepEqual(await stats(gm), {
    totalRolls: 0,
    checks: 0,
    critSuccess: 0,
    critFail: 0,
    lastRollAt: null,
  });

  // A table that ended is still there: her sheet stays on the shelf, marked ended.
  data(await req("POST", `/tables/${live.id}/end`, gm.token, {}));
  assert.deepEqual(
    data(await req("GET", "/dice-chat/my-sheets", alice.token)).map((s: any) => s.tableStatus),
    ["ended"],
  );
  const afterEnd = data(await req("GET", "/dice-chat/overview", alice.token));
  assert.deepEqual(afterEnd.joinedTables, { total: 1, active: 0, recruiting: 0, ended: 1 });
  assert.deepEqual(afterEnd.activeTables, []);
});

test("内置角色卡示例：所有用户默认可见且只读，中文 key 支持 /st 与 /ra 结算", async (t) => {
  const { req, data, account } = await serve(t);
  const gm = await account("builtin-gm", "gm");
  const player = await account("builtin-player", "player");

  for (const who of [gm, player]) {
    const list = data(await req("GET", "/dice-chat/templates", who.token));
    const example = list.find((tpl: any) => tpl.id === BUILTIN_EXAMPLE_TEMPLATE_ID);
    assert.ok(example, "内置示例样板应默认出现在样板库");
    assert.equal(example.name, "角色卡示例");
    assert.equal(example.builtin, true);
    assert.equal(example.sheetStyle, "paper");
    assert.equal(example.widgets.length, 13);
    assert.deepEqual(
      example.widgets.map((w: any) => w.key),
      [
        "基础信息标题",
        "分割线",
        "名称",
        "角色立绘",
        "职业",
        "力量",
        "智力",
        "防御",
        "速度",
        "生命值",
        "魔力值",
        "角色背景",
        "随身物品",
      ],
    );

    // Built-in template is strictly read-only for both players and platform GMs
    const patchRes = await req(
      "PATCH",
      `/dice-chat/templates/${BUILTIN_EXAMPLE_TEMPLATE_ID}`,
      who.token,
      {
        name: "篡改示例",
      },
    );
    assert.equal(patchRes.statusCode, 403);
    assert.equal(patchRes.json().error.code, "FORBIDDEN");

    const deleteRes = await req(
      "DELETE",
      `/dice-chat/templates/${BUILTIN_EXAMPLE_TEMPLATE_ID}`,
      who.token,
    );
    assert.equal(deleteRes.statusCode, 403);
    assert.equal(deleteRes.json().error.code, "FORBIDDEN");

    // Overview counts only user-created templates, not built-in read-only examples
    const overview = data(await req("GET", "/dice-chat/overview", who.token));
    assert.equal(overview.createdTemplates.total, 0);
  }

  // Publish built-in example to a table and verify Chinese-key /st and /ra commands work seamlessly
  const example = data(await req("GET", "/dice-chat/templates", player.token)).find(
    (tpl: any) => tpl.id === BUILTIN_EXAMPLE_TEMPLATE_ID,
  );
  const table = data(
    await req("POST", "/tables", player.token, { module: "dice-chat", title: "示例卡实战桌" }),
    201,
  );
  data(
    await req("PUT", `/dice-chat/tables/${table.id}/template`, player.token, {
      name: example.name,
      description: example.description,
      sheetStyle: example.sheetStyle,
      sourceTemplateId: example.id,
      widgets: example.widgets,
    }),
  );
  data(await req("POST", `/tables/${table.id}/start`, player.token, {}));
  data(
    await req(
      "PUT",
      `/dice-chat/tables/${table.id}/custom-sheets/${player.user.id}`,
      player.token,
      {
        characterName: "见习冒险者",
        values: { 名称: "阿明", 职业: "剑士", 力量: 50, 生命值: { current: 10, max: 10 } },
      },
    ),
  );

  const stRes = data(
    await req("POST", `/dice-chat/tables/${table.id}/command`, player.token, {
      command: "/st 力量+5 生命值-3",
    }),
  );
  assert.equal(stRes.sheetUpdated, true);
  const updatedSheet = data(
    await req("GET", `/dice-chat/tables/${table.id}/custom-sheets`, player.token),
  ).find((s: any) => s.ownerId === player.user.id);
  assert.equal(updatedSheet.values["力量"], 55);
  assert.deepEqual(updatedSheet.values["生命值"], { current: 7, max: 10 });

  const raRes = data(
    await req("POST", `/dice-chat/tables/${table.id}/command`, player.token, {
      command: "/ra 力量",
    }),
  );
  assert.equal(raRes.rolls.length, 1);
  assert.match(String(raRes.rolls[0].purpose), /力量/);
  const msgsPayload = data(await req("GET", `/tables/${table.id}/messages`, player.token));
  const msgs = (Array.isArray(msgsPayload) ? msgsPayload : (msgsPayload.items ?? []))
    .map((m: any) => m.text ?? m.body ?? "")
    .join("\n");
  assert.match(msgs, /力量.*\/ 55/);
});

test("角色卡样板背景图：支持裁切/拉伸/平铺与清除，书架透传，并拒绝非法 URL", async (t) => {
  const { req, data, account } = await serve(t);
  const host = await account("bg-host", "player");
  const png =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j8B8AAAAASUVORK5CYII=";

  // Create template with background image, tile mode, and uniform widget appearance
  const created = data(
    await req("POST", "/dice-chat/templates", host.token, {
      name: "羊皮纸样板",
      description: "带背景",
      sheetStyle: "paper",
      backgroundImage: png,
      backgroundMode: "tile",
      widgetBgColor: "#161925",
      widgetOpacity: 75,
      widgets: [{ id: "w_name", key: "名称", kind: "text", label: "名称", span: 6 }],
    }),
    201,
  );
  assert.equal(created.backgroundImage, png);
  assert.equal(created.backgroundMode, "tile");
  assert.equal(created.widgetBgColor, "#161925");
  assert.equal(created.widgetOpacity, 75);

  // Patch mode to stretch & update widget color/opacity
  const stretched = data(
    await req("PATCH", `/dice-chat/templates/${created.id}`, host.token, {
      backgroundMode: "stretch",
      widgetBgColor: "#FFFFFF",
      widgetOpacity: 60,
    }),
  );
  assert.equal(stretched.backgroundImage, png);
  assert.equal(stretched.backgroundMode, "stretch");
  assert.equal(stretched.widgetBgColor, "#ffffff");
  assert.equal(stretched.widgetOpacity, 60);

  // Reject unsafe backgroundImage schemes and invalid widgetBgColor / widgetOpacity
  for (const badBg of ["javascript:alert(1)", "data:image/svg+xml;base64,PHN2Zz4="]) {
    const badRes = await req("PATCH", `/dice-chat/templates/${created.id}`, host.token, {
      backgroundImage: badBg,
    });
    assert.equal(badRes.statusCode, 400);
    assert.equal(badRes.json().error.code, "INVALID_TEMPLATE");
  }
  for (const badBody of [
    { widgetBgColor: "red" },
    { widgetBgColor: "#fff" },
    { widgetOpacity: -5 },
    { widgetOpacity: 101 },
  ]) {
    const badRes = await req("PATCH", `/dice-chat/templates/${created.id}`, host.token, badBody);
    assert.equal(badRes.statusCode, 400);
    assert.equal(badRes.json().error.code, "INVALID_TEMPLATE");
  }

  // Publish table template with cover background image & uniform widget styling, verify GET template & bookshelf carry them
  const table = data(
    await req("POST", "/tables", host.token, { module: "dice-chat", title: "背景图桌" }),
    201,
  );
  const published = data(
    await req("PUT", `/dice-chat/tables/${table.id}/template`, host.token, {
      name: "桌内羊皮纸",
      description: "",
      sheetStyle: "cards",
      backgroundImage: "https://example.com/parchment.webp",
      backgroundMode: "cover",
      widgetBgColor: "#faf3e0",
      widgetOpacity: 80,
      sourceTemplateId: created.id,
      widgets: created.widgets,
    }),
  );
  assert.equal(published.backgroundImage, "https://example.com/parchment.webp");
  assert.equal(published.backgroundMode, "cover");
  assert.equal(published.widgetBgColor, "#faf3e0");
  assert.equal(published.widgetOpacity, 80);

  const fetched = data(await req("GET", `/dice-chat/tables/${table.id}/template`, host.token));
  assert.equal(fetched.backgroundImage, "https://example.com/parchment.webp");
  assert.equal(fetched.backgroundMode, "cover");
  assert.equal(fetched.widgetBgColor, "#faf3e0");
  assert.equal(fetched.widgetOpacity, 80);

  data(
    await req("PUT", `/dice-chat/tables/${table.id}/custom-sheets/${host.user.id}`, host.token, {
      characterName: "旅人",
      values: { 名称: "旅人" },
    }),
  );
  const shelf = data(await req("GET", "/dice-chat/my-sheets", host.token));
  const entry = shelf.find((s: any) => s.tableId === table.id);
  assert.equal(entry.backgroundImage, "https://example.com/parchment.webp");
  assert.equal(entry.backgroundMode, "cover");
  assert.equal(entry.widgetBgColor, "#faf3e0");
  assert.equal(entry.widgetOpacity, 80);

  // Clear background image & reset widget color explicitly with null
  const cleared = data(
    await req("PATCH", `/dice-chat/templates/${created.id}`, host.token, {
      backgroundImage: null,
      widgetBgColor: null,
      widgetOpacity: 100,
    }),
  );
  assert.equal(cleared.backgroundImage, null);
  assert.equal(cleared.widgetBgColor, null);
  assert.equal(cleared.widgetOpacity, 100);
});

test("角色卡背景图后端安全校验：拦截伪装可执行文件/脚本/尾部拼接多态文件与超 5MB 文件，放行合规 5MB 内图片", async (t) => {
  const { req, data, account } = await serve(t);
  const user = await account("bg-sec-user", "player");

  const validPngBuf = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j8B8AAAAASUVORK5CYII=",
    "base64",
  );
  // Minimal valid 1x1 GIF89a (ends with 0x3b)
  const validGifBuf = Buffer.from(
    "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
    "base64",
  );

  // 1. Disguised executables, scripts, archives, fake-magic scripts, MIME mismatch, and polyglots must ALL be rejected
  const maliciousPayloads: Array<[string, string]> = [
    [
      "Windows PE/EXE disguised as PNG",
      `data:image/png;base64,${Buffer.from("MZ\x90\x00\x03\x00\x00\x00PE\x00\x00" + "A".repeat(64), "latin1").toString("base64")}`,
    ],
    [
      "Linux ELF disguised as JPEG",
      `data:image/jpeg;base64,${Buffer.from("\x7fELF\x02\x01\x01\x00" + "A".repeat(64), "latin1").toString("base64")}`,
    ],
    [
      "Shell script disguised as GIF",
      `data:image/gif;base64,${Buffer.from("#!/bin/sh\nrm -rf /\n").toString("base64")}`,
    ],
    [
      "ZIP/JAR archive disguised as WebP",
      `data:image/webp;base64,${Buffer.from("PK\x03\x04\x14\x00\x00\x00" + "B".repeat(64), "latin1").toString("base64")}`,
    ],
    [
      "Fake PNG magic + HTML/JS script",
      `data:image/png;base64,${Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("<script>alert(1)</script>")]).toString("base64")}`,
    ],
    [
      "PNG + appended EXE polyglot after IEND",
      `data:image/png;base64,${Buffer.concat([validPngBuf, Buffer.from("MZ\x90\x00" + "X".repeat(200), "latin1")]).toString("base64")}`,
    ],
    [
      "MIME mismatch: PNG bytes declared as JPEG",
      `data:image/jpeg;base64,${validPngBuf.toString("base64")}`,
    ],
    [
      "Oversized > 5MB file",
      `data:image/png;base64,${Buffer.concat([validPngBuf.subarray(0, validPngBuf.length - 12), Buffer.alloc(5 * 1024 * 1024 + 128, 0x41), validPngBuf.subarray(validPngBuf.length - 12)]).toString("base64")}`,
    ],
  ];

  for (const [label, payload] of maliciousPayloads) {
    const res = await req("POST", "/dice-chat/templates", user.token, {
      name: `bad-${label.slice(0, 12)}`,
      description: "",
      backgroundImage: payload,
      widgets: [],
    });
    assert.equal(
      res.statusCode,
      400,
      `${label} should be rejected with 400, got ${res.statusCode}`,
    );
    assert.equal(res.json().error.code, "INVALID_TEMPLATE", `${label} error code`);
  }

  // 2. Valid GIF and valid ~4.5 MB PNG (strictly <= 5 MB) are accepted
  const gifTpl = data(
    await req("POST", "/dice-chat/templates", user.token, {
      name: "合规GIF样板",
      description: "",
      backgroundImage: `data:image/gif;base64,${validGifBuf.toString("base64")}`,
      widgets: [],
    }),
    201,
  );
  assert.match(gifTpl.backgroundImage, /^data:image\/gif;base64,/);

  // Build a structurally valid ~4.5 MB PNG (insert a benign tEXt/IDAT padding chunk before IEND)
  const padBytes = 4_500_000;
  const padLen = Buffer.alloc(4);
  padLen.writeUInt32BE(padBytes, 0);
  const padChunk = Buffer.concat([
    padLen,
    Buffer.from("IDAT", "ascii"),
    Buffer.alloc(padBytes, 0),
    Buffer.alloc(4, 0),
  ]);
  const largeValidPng = Buffer.concat([
    validPngBuf.subarray(0, validPngBuf.length - 12),
    padChunk,
    validPngBuf.subarray(validPngBuf.length - 12),
  ]);
  assert.ok(largeValidPng.length > 4 * 1024 * 1024 && largeValidPng.length < 5 * 1024 * 1024);

  const largeUpdated = data(
    await req("PATCH", `/dice-chat/templates/${gifTpl.id}`, user.token, {
      backgroundImage: `data:image/png;base64,${largeValidPng.toString("base64")}`,
    }),
  );
  assert.match(largeUpdated.backgroundImage, /^data:image\/png;base64,/);
  assert.equal(
    Buffer.from(largeUpdated.backgroundImage.split(",")[1], "base64").length,
    largeValidPng.length,
  );
});
