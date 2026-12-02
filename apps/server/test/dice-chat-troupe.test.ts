import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { buildApp } from "../src/app.js";
import { hashPassword } from "../src/platform/accounts.js";
import diceChat, { CUSTOM_TROUPE_CAPABILITY } from "../../../examples/modules/dice-chat/index.js";

const mongoUri = process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017";
const password = "troupe-test-password";

type Account = { token: string; user: { id: string; displayName: string } };

async function serve(t: test.TestContext) {
  const dbName = "triangle_troupe_" + randomUUID().replaceAll("-", "");
  const { app, db } = await buildApp({
    mongoUri,
    dbName,
    logger: false,
    installed: [diceChat],
  });
  let closed = false;
  t.after(async () => {
    if (closed) return;
    closed = true;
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

  return { app, db, req, data, account };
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

test("D100 bonus/penalty rolls record candidates and final value consistently across API, chat, and history", async (t) => {
  const { req, data, account } = await serve(t);
  const gm = await account("BpGM", "gm");
  const table = data(
    await req("POST", "/tables", gm.token, { module: "dice-chat", title: "BP Roll Table" }),
    201,
  );
  data(await req("POST", `/tables/${table.id}/start`, gm.token, {}));

  const rbRes = data(
    await req("POST", `/dice-chat/tables/${table.id}/command`, gm.token, { command: "/rb 60" }),
  );
  const apiRoll = rbRes.rolls[0];
  assert.ok(Array.isArray(apiRoll.adjustments) && apiRoll.adjustments.length === 1);
  const finalVal = apiRoll.adjustments[0].result.to;
  assert.equal(typeof finalVal, "number");
  assert.ok(finalVal >= 1 && finalVal <= 100);
  assert.ok(String(apiRoll.adjustments[0].purpose).includes("候选 ["));
  assert.ok(String(apiRoll.purpose).includes(`最终 ${finalVal}`));

  // Verify persisted roll history matches API response
  const rollsPayload = data(await req("GET", `/tables/${table.id}/rolls`, gm.token));
  const historyRolls = (
    Array.isArray(rollsPayload) ? rollsPayload : (rollsPayload.items ?? [])
  ) as Array<{
    id: string;
    purpose: string;
    adjustments: Array<{ purpose: string; result: { from: number; to: number } | null }>;
  }>;
  const persisted = historyRolls.find((r) => r.id === apiRoll.id);
  assert.ok(persisted, "bonus roll should exist in platform roll history");
  assert.equal(persisted.adjustments.length, 1);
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

test("D1 table setting works cleanly via /r with table and private visibility", async (t) => {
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

  const pubD1 = data(
    await req("POST", `/dice-chat/tables/${table.id}/command`, gm.token, {
      command: "/r 1d1 必中",
      visibility: "table",
    }),
  );
  assert.equal(pubD1.rolls[0].total, 1);
  assert.equal(pubD1.rolls[0].visibility, "table");

  const privD1 = data(
    await req("POST", `/dice-chat/tables/${table.id}/command`, gm.token, {
      command: "/r 1d1 秘密测试",
      visibility: "private",
    }),
  );
  assert.equal(privD1.rolls[0].total, 1);
  assert.equal(privD1.rolls[0].visibility, "private");
  assert.ok(String(privD1.reply).includes("私密掷骰"));

  const aliceMsgsPayload = data(await req("GET", `/tables/${table.id}/messages`, alice.token));
  const aliceMsgs = (
    Array.isArray(aliceMsgsPayload) ? aliceMsgsPayload : (aliceMsgsPayload.items ?? [])
  ) as Array<{ text?: string; body?: string }>;
  const aliceText = aliceMsgs.map((m) => m.text ?? m.body ?? "").join("\n");
  assert.ok(aliceText.includes("必中"));
  assert.equal(aliceText.includes("秘密测试"), false, "private D1 roll must not leak to chat");
});
