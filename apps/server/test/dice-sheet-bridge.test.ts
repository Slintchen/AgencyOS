import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import test, { type TestContext } from "node:test";
import { buildApp } from "../src/app.js";
import { hashPassword } from "../src/platform/accounts.js";
import diceChat from "../../../examples/modules/dice-chat/index.js";

type Account = { token: string; user: { id: string } };
type Job = {
  id: string;
  virtualUser: string;
  tableId: string;
  requestId: string;
  text: string;
  sheetCommands?: string[];
};

/** Both HTTP-only tests and the opt-in native test use the same real enrolled seats. */
async function fixture(t: TestContext) {
  const { app, db } = await buildApp({
    mongoUri: process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017",
    dbName: "dice_sheet_bridge_" + randomUUID().replaceAll("-", ""),
    logger: false,
    installed: [diceChat],
  });
  t.after(async () => {
    try {
      assert.match(db.databaseName, /^dice_sheet_bridge_[a-f0-9]{32}$/);
      await db.dropDatabase();
    } finally {
      await app.close();
    }
  });
  async function req(
    method: "GET" | "POST" | "PUT",
    path: string,
    who: Account | null,
    payload?: object,
    headers?: Record<string, string>,
  ) {
    const res = await app.inject({
      method,
      url: `/api/v1${path}`,
      headers: who ? { authorization: `Bearer ${who.token}` } : headers,
      ...(payload === undefined ? {} : { payload }),
    });
    assert.ok(
      res.statusCode >= 200 && res.statusCode < 300,
      `${method} ${path}: ${res.statusCode} ${res.body}`,
    );
    return res.json().data;
  }
  async function account(displayName: string, role: "gm" | "player"): Promise<Account> {
    const email = `${randomUUID()}@sheet.test`;
    const password = randomUUID();
    await db.collection<{ _id: string; [k: string]: unknown }>("users").insertOne({
      _id: randomUUID(),
      email,
      role,
      displayName,
      createdAt: new Date(),
      passwordHash: await hashPassword(password),
    });
    return req("POST", "/auth/login", null, { email, password });
  }
  const keeper = await account("Keeper", "gm");
  const player = await account("Player", "player");
  const connection = {
    format: "agencyos.dice-connection/v1",
    mode: "standalone",
    name: "Sheet Dice!",
    bridgeId: randomUUID(),
    bridgeToken: randomBytes(32).toString("base64url"),
  };
  const bot = await req("POST", "/dice-bridge/bots", keeper, {
    package: connection,
    scope: "global",
  });
  const headers = {
    "x-dice-bridge-token": connection.bridgeToken,
    "x-dice-bridge-channels": "1",
    "x-dice-bridge-sheets": "1",
  };
  const root = `/dice-bridge/bridges/${bot.id}`;
  async function poll(): Promise<Job | null> {
    return (await req("GET", `${root}/inbox`, null, undefined, headers)).message;
  }
  async function finish(
    job: Job,
    outputs: { visibility: "private" | "table"; text: string }[] = [],
    ok = true,
  ) {
    const result = await req(
      "POST",
      `${root}/result`,
      null,
      {
        requestId: job.requestId,
        outputs,
        ...(job.sheetCommands?.length ? { sheetOk: ok } : {}),
      },
      headers,
    );
    assert.equal(result.accepted, true);
  }
  async function bind(tableId: string, coc = false) {
    await req("PUT", `/dice-bridge/tables/${tableId}/bot`, keeper, { botId: bot.id });
    const path = `${coc ? "/coc7/scenarios" : "/tables"}/${tableId}/messages`;
    const send = (text: string) => req("POST", path, player, coc ? { content: text } : { text });
    const say = async (text: string) => {
      const sent = await send(text);
      const job = await poll();
      assert.ok(job, `missing bridge job for ${text}`);
      assert.equal(job.tableId, tableId);
      assert.equal(job.id, sent.id);
      return job;
    };
    const history = async (who: Account): Promise<string[]> =>
      (await req("GET", path, who)).items.map((m: { content?: string; text?: string }) =>
        coc ? m.content : m.text,
      );
    const reset = () => req("POST", `/dice-bridge/tables/${tableId}/sheet`, player, {});
    return { tableId, send, say, history, reset };
  }
  return { app, db, connection, req, keeper, player, bind, poll, finish };
}

type Fixture = Awaited<ReturnType<typeof fixture>>;

function assignments(job: Job) {
  return (job.sheetCommands ?? []).flatMap((command) => {
    assert.match(command, /^\.st /u);
    return command.slice(4).trim().split(/\s+/u);
  });
}

async function investigation({ req, keeper, player, bind }: Fixture) {
  const batch = await req("POST", "/coc7/generation-batches", player);
  const card = await req("POST", "/coc7/characters", player, {
    batchId: batch.id,
    method: "random",
    choice: 0,
    profile: {
      name: "侦探",
      age: 30,
      occupationId: "occ-2",
      backstory: "调查员秘密",
      skills: [{ id: "right-34", personal: 23 }],
    },
  });
  const table = await req("POST", "/coc7/scenarios", keeper, {
    title: "调查员自动存卡",
    capacity: 2,
  });
  const base = `/coc7/scenarios/${table.id}`;
  await req("POST", `${base}/join`, player, { characterId: card.id });
  await req("POST", `${base}/reviews/${player.user.id}`, keeper, {
    characterId: card.id,
    cardVersion: card.version,
    decision: "approved",
  });
  await req("POST", `${base}/start`, keeper, {});
  return { ...(await bind(table.id, true)), card };
}

test("Dice! CoC7: approved investigator reaches the bridge, aliases share a sheet, retries don't duplicate chat", async (t) => {
  const served = await fixture(t);
  const { keeper, player, poll, finish } = served;
  const { say, history, card } = await investigation(served);
  const first = await say(".ra 侦察");
  assert.equal(first.text, ".ra 侦查");
  assert.deepEqual(await poll(), first);
  const fields = assignments(first);
  for (const field of [
    "侦查48",
    `力量${card.stats.STR}`,
    `SAN${card.resources.san}`,
    `幸运${card.resources.luck}`,
  ]) {
    assert.ok(fields.includes(field), `missing ${field}`);
  }
  assert.doesNotMatch(JSON.stringify(first), /调查员秘密/);
  const reply = { visibility: "table" as const, text: "侦查检定：成功" };
  await finish(first, [reply]);
  await finish(first, [reply]);
  const again = await say(".ra 侦查");
  assert.equal(again.text, ".ra 侦查");
  assert.deepEqual(assignments(again), []);
  await finish(again, [{ visibility: "private", text: "私骰结果" }]);
  const expanded = await say(".ra" + " ".repeat(1995) + "图书");
  assert.equal(expanded.text, ".ra 图书馆使用");
  await finish(expanded);
  assert.equal(await poll(), null);
  const mine = await history(player);
  assert.equal(mine.filter((line) => line === reply.text).length, 1);
  assert.ok(mine.includes(".ra 侦察"));
  assert.ok(mine.includes("私骰结果"));
  assert.ok(!(await history(keeper)).includes("私骰结果"));
  assert.ok(!mine.some((line) => line.startsWith(".st ")));
});

async function troupe({ req, keeper, player, bind }: Fixture) {
  const table = await req("POST", "/tables", keeper, {
    module: "dice-chat",
    title: "通用团自动存卡",
  });
  await req("POST", `/tables/${table.id}/join`, player, {});
  const base = `/dice-chat/tables/${table.id}`;
  const widgets = [
    { key: "spot", label: "侦查", see: "all" },
    { key: "str", label: "力量", see: "all" },
    { key: "secret", label: "隐藏", see: "hosts" },
    { key: "private", label: "私人", see: "owner" },
  ].map((w) => ({ ...w, id: w.key, kind: "number", span: 4, edit: "both" }));
  await req("PUT", `${base}/template`, keeper, { name: "调查模板", widgets });
  await req("POST", `/tables/${table.id}/start`, keeper, {});
  const save = (spot: number | null, characterName = "调查员") =>
    req("PUT", `${base}/custom-sheets/${player.user.id}`, keeper, {
      characterName,
      values: { spot, str: 65, secret: 98, private: 97 },
    });
  await save(73);
  return { ...(await bind(table.id)), save };
}

test("Dice! dice-chat: public-only .st deltas, native overrides, private failure, retry and explicit resync", async (t) => {
  const served = await fixture(t);
  const { keeper, player, poll, finish } = served;
  const { say, history, reset, save } = await troupe(served);
  const first = await say(".ra 侦察");
  assert.equal(first.text, ".ra 侦查");
  assert.deepEqual(assignments(first).sort(), ["侦查73", "力量65"].sort());
  await finish(first);
  const manual = await say(".st 力量99");
  assert.equal(manual.text, ".st 力量99");
  assert.deepEqual(assignments(manual), []);
  await finish(manual);
  const again = await say(".ra 力量");
  assert.deepEqual(assignments(again), []);
  await finish(again);
  await save(61);
  const changed = await say(".ra 侦查");
  assert.deepEqual(assignments(changed), ["侦查61"]);
  await finish(changed, [], false);
  const failure = /角色卡同步失败/u;
  assert.ok((await history(player)).some((text) => failure.test(text)));
  assert.ok(!(await history(keeper)).some((text) => failure.test(text)));
  const retry = await say(".ra 侦察");
  assert.deepEqual(assignments(retry), ["侦查61"]);
  await finish(retry);
  const sync = await reset();
  assert.equal(sync.pending, true);
  const next = await say(".ra 力量");
  assert.deepEqual(assignments(next).sort(), ["侦查61", "力量65"].sort());
  await finish(next);
  await save(null);
  const cleared = await say(".ra 力量");
  assert.notEqual(cleared.virtualUser, first.virtualUser);
  assert.deepEqual(assignments(cleared), ["力量65"]);
  await finish(cleared);
  await save(62);
  const restored = await say(".ra 侦察");
  assert.deepEqual(assignments(restored).sort(), ["侦查62", "力量65"].sort());
  await finish(restored);
  assert.equal(await poll(), null);
});

test("Dice! sheet jobs require a capable connector, respect resets and isolate replacement cards", async (t) => {
  const served = await fixture(t);
  const { app, req, keeper, player, connection, poll, finish } = served;
  const { tableId, send, say, reset, save, history } = await troupe(served);
  const path = `/dice-bridge/tables/${tableId}/sheet`;
  const status = () => req("GET", path, player);
  const root = `/api/v1/dice-bridge/bridges/${connection.bridgeId}`;
  const headers = { "x-dice-bridge-token": connection.bridgeToken };
  const result = (payload: object) =>
    app.inject({ method: "POST", url: root + "/result", headers, payload });
  assert.deepEqual(await status(), { state: "pending", count: 2 });
  assert.deepEqual(await req("GET", path, keeper), { state: "missing", count: 0 });
  const spoof = await app.inject({
    method: "POST",
    url: "/api/v1" + path,
    headers: { authorization: `Bearer ${keeper.token}` },
    payload: { userId: player.user.id },
  });
  assert.equal(spoof.statusCode, 400);
  await send(".ra 侦察");
  const legacy = await app.inject({ url: root + "/inbox", headers });
  assert.equal(legacy.json().error.code, "DICE_BRIDGE_UPGRADE");
  assert.doesNotMatch(legacy.body, /侦查73|力量65/);
  assert.deepEqual(await status(), { state: "unsupported", count: 0 });
  const first = await poll();
  assert.ok(first);
  assert.deepEqual(await status(), { state: "pending", count: 2 });
  const omitted = await result({ requestId: first.requestId, outputs: [] });
  assert.equal(omitted.json().error.code, "DICE_BRIDGE_RESULT_CONFLICT");
  await reset();
  await finish(first);
  assert.deepEqual(await status(), { state: "pending", count: 2 });
  const second = await say(".ra 侦查");
  assert.deepEqual(assignments(second), assignments(first));
  assert.equal(second.virtualUser, first.virtualUser);
  await finish(second);
  assert.deepEqual(await status(), { state: "synced", count: 2 });
  await save(61);
  const pending = await say(".ra 侦查");
  await save(45, "新调查员");
  const late = await result({
    requestId: pending.requestId,
    sheetOk: true,
    outputs: [{ visibility: "table", text: "旧角色结果" }],
  });
  assert.equal(late.json().error.code, "DICE_BRIDGE_STALE");
  assert.ok(!(await history(player)).includes("旧角色结果"));
  const next = await say(".ra 侦察");
  assert.notEqual(next.virtualUser, first.virtualUser);
  assert.deepEqual(assignments(next).sort(), ["侦查45", "力量65"].sort());
  await finish(next, [], false);
  assert.deepEqual(await status(), { state: "failed", count: 2 });
  await req("PUT", `/dice-bridge/tables/${tableId}/bot`, keeper, { botId: null });
  assert.deepEqual(await status(), { state: "off", count: 0 });
});

test(
  "real standalone Dice! resolves both sheets, retains native overrides across deltas and honours resync",
  {
    skip: !process.env.DICE_RUNTIME_CONFIG,
  },
  async (t) => {
    const runtime = JSON.parse(await readFile(process.env.DICE_RUNTIME_CONFIG!, "utf8"));
    const served = await fixture(t);
    const { app, db, player, connection } = served;
    const coc = await investigation(served);
    const chat = await troupe(served);
    const platformBaseUrl = await app.listen({ host: "127.0.0.1", port: 0 });
    const connector = new URL(
      "../../../examples/modules/dice-chat/dice-bridge-connector.mjs",
      import.meta.url,
    );
    const { runConnector } = await import(connector.href);
    const directory = await mkdtemp(join(tmpdir(), "agencyos-dice-sheet-"));
    const config = join(directory, "connector.json");
    const controller = new AbortController();
    let error: unknown;
    let running: Promise<void> | undefined;
    try {
      await writeFile(
        config,
        JSON.stringify({
          ...connection,
          platformBaseUrl,
          diceWebUiUser: "admin",
          diceWebUiPassword: runtime.password,
          pollIntervalMs: 500,
          diceCommanderUrl: `http://127.0.0.1:${runtime.port ?? 3210}/api/commander`,
        }),
        { flag: "wx", mode: 0o600 },
      );
      running = runConnector(config, controller.signal).catch((err: unknown) => {
        error = err;
      });

      // Match the native check's denominator, not the random result or a previous command's reply.
      async function expectReply(
        room: Awaited<ReturnType<Fixture["bind"]>>,
        text: string,
        expected: RegExp,
      ) {
        const sent = await room.send(text);
        const deadline = Date.now() + 30000;
        for (;;) {
          if (error) throw error;
          const job = await db.collection("diceBridgeJobs").findOne({
            tableId: room.tableId,
            "message.id": sent.id,
            completed: true,
          });
          if (job) {
            const outputs = job.outputs.map((o: { text: string }) => o.text) as string[];
            const reply = outputs.find((line) => expected.test(line));
            assert.ok(reply, `${text}: expected ${expected}, got ${JSON.stringify(outputs)}`);
            assert.ok((await room.history(player)).includes(reply));
            return;
          }
          assert.ok(Date.now() < deadline, `real Dice! should process ${text}`);
          await delay(100);
        }
      }
      const manual = /^已为.+录入1条属性√$/u;
      await expectReply(coc, ".ra 侦察", /侦查检定：D100=\d+\/48(?:\s|$)/u);
      await expectReply(coc, ".ra 侦查", /侦查检定：D100=\d+\/48(?:\s|$)/u);
      await expectReply(coc, ".st 力量99", manual);
      await expectReply(coc, ".ra 力量", /力量检定：D100=\d+\/99(?:\s|$)/u);
      await coc.reset();
      await expectReply(
        coc,
        ".ra 力量",
        new RegExp(`力量检定：D100=\\d+/${coc.card.stats.STR}(?:\\s|$)`, "u"),
      );

      await expectReply(chat, ".ra 侦察", /侦查检定：D100=\d+\/73(?:\s|$)/u);
      await expectReply(chat, ".st 力量99", manual);
      await chat.save(61);
      await expectReply(chat, ".ra 侦查", /侦查检定：D100=\d+\/61(?:\s|$)/u);
      await expectReply(chat, ".ra 力量", /力量检定：D100=\d+\/99(?:\s|$)/u);
      for (const room of [coc, chat]) {
        const lines = await room.history(player);
        assert.equal(
          lines.filter((line) => /录入\d+条属性√/u.test(line)).length,
          1,
          "only the manual .st should be visible",
        );
      }
    } finally {
      controller.abort();
      await running;
      await rm(directory, { recursive: true, force: true });
    }
  },
);
