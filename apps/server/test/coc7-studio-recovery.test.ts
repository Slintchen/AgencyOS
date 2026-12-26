import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { type TestContext } from "node:test";
import { Collection, type Document } from "mongodb";
import { buildApp } from "../src/app.js";
import type { Scenario } from "../src/coc7/api.js";
import { hashPassword, type UserDoc } from "../src/platform/accounts.js";

type Account = { token: string; user: { id: string } };
type Action = "narrate" | "npcs" | "clues";
const keeperText = "雾笛响起，灯塔熄灭。";
const watchman = { id: "pier.$guard", kind: "人物", name: "守塔人", detail: "手稿中的秘密" };
const ticket = { id: "pier.$ticket", kind: "线索", name: "船票", detail: "午夜出发" };
const confirm = () => ({ operationId: randomUUID(), version: 0, confirm: true });
const createNpc = () => ({ ...confirm(), mode: "create", name: "老周", resourceId: watchman.id });

function gate() {
  let release!: () => void;
  const ready = new Promise<void>((resolve) => (release = resolve));
  return { ready, release };
}

async function setup(t: TestContext) {
  const options = {
    dbName: "coc7_f2_recovery_" + randomUUID().replaceAll("-", ""),
    mongoUri: process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017",
    logger: false,
    openHosting: true,
  };
  let server = await buildApp(options);
  t.after(async () => {
    try {
      assert.equal(server.db.databaseName, options.dbName);
      await server.db.dropDatabase();
    } finally {
      await server.app.close();
    }
  });
  async function restart() {
    await server.app.close();
    server = await buildApp(options);
  }
  const request = async (
    method: "POST" | "GET" | "PATCH",
    path: string,
    who?: Account,
    payload?: object,
  ) =>
    server.app.inject({
      url: "/api/v1" + path,
      method,
      headers: who ? { authorization: `Bearer ${who.token}` } : {},
      ...(payload && { payload }),
    });
  function check(res: Awaited<ReturnType<typeof request>>, status = 200, code?: string) {
    assert.equal(res.statusCode, status, res.body.slice(0, 300));
    if (code) {
      assert.equal(res.json().error.code, code, res.body);
      assert.doesNotMatch(
        res.body,
        /MongoServerError|validation failed|_studioPending|手稿中的秘密|午夜出发|老周/,
      );
    }
    return res.json().data;
  }
  const post = async (path: string, who: Account, body?: object, status = 200) =>
    check(await request("POST", path, who, body), status);
  const password = "Studio-recovery-7854!";
  const passwordHash = await hashPassword(password);
  async function account(displayName: string, role: UserDoc["role"] = "player"): Promise<Account> {
    const email = randomUUID() + "@recovery.test";
    await server.db.collection<UserDoc>("users").insertOne({
      _id: randomUUID(),
      email,
      displayName,
      role,
      passwordHash,
      createdAt: new Date(),
    });
    return check(await request("POST", "/auth/login", undefined, { email, password }));
  }
  const kp = await account("原主持");
  const player = await account("调查员");
  async function character(name: string) {
    const batch = await post("/coc7/generation-batches", player, undefined, 201);
    return post(
      "/coc7/characters",
      player,
      {
        batchId: batch.id,
        method: "random",
        choice: 0,
        profile: { name, age: 25, occupationId: "occ-2" },
      },
      201,
    );
  }
  const card = await character("调查员");
  const opening = {
    id: randomUUID(),
    title: "码头",
    text: keeperText,
    hostNotes: "私稿",
    resources: [watchman.id, ticket.id],
  };
  const long = { id: randomUUID(), title: "海雾", text: "雾".repeat(6001), hostNotes: "" };
  const draft = await post(
    "/scenario-studio",
    kp,
    {
      module: "coc7",
      title: "灯塔",
      library: [watchman, ticket],
      chapters: [opening, long],
    },
    201,
  );
  const release = await post(`/scenario-studio/${draft.id}/releases`, kp, { revision: 1 });
  async function open() {
    const { id }: { id: string } = await post(
      "/coc7/scenarios",
      kp,
      {
        title: "雾港",
        capacity: 2,
        scenarioReleaseId: release.id,
        operationId: randomUUID(),
      },
      201,
    );
    const path = `/coc7/scenarios/${id}`;
    await post(`${path}/join`, player, { characterId: card.id });
    await post(`${path}/reviews/${player.user.id}`, kp, {
      characterId: card.id,
      cardVersion: card.version,
      decision: "approved",
    });
    await post(`${path}/start`, kp);
    async function state() {
      const row = await server.db.collection<Scenario>("coc7Scenarios").findOne({ _id: id });
      assert.ok(row);
      return row;
    }
    const get = async (part: string, who = kp) =>
      check(await request("GET", `${path}/${part}`, who));
    const messages = async () =>
      (await get("messages", player)).items.filter((m: { kind: string }) => m.kind === "text");
    const act = (action: Action, body: object, who = kp) =>
      request("POST", `${path}/studio/${action}`, who, body);
    async function replaceCardOnly(characterId: string) {
      const changed = await server.db.collection<Scenario>("coc7Scenarios").updateOne(
        {
          _id: id,
          "participants.0.userId": player.user.id,
          "participants.0.characterId": card.id,
        },
        { $set: { "participants.0.characterId": characterId } },
      );
      assert.equal(changed.modifiedCount, 1);
      return state();
    }
    return { id, path, state, get, messages, act, replaceCardOnly };
  }
  // Pause exactly one real CAS after its reads. The competing write runs to
  // completion first; no database result is fabricated and there are no timing sleeps.
  async function race<T>(
    tableId: string,
    field: "status" | "keeperId" | "_studioPending" | "_studioClues",
    start: () => ReturnType<typeof request>,
    during: () => Promise<T>,
  ) {
    const arrived = gate(),
      resume = gate();
    let paused = false;
    const original = Collection.prototype.findOneAndUpdate;
    const hook = t.mock.method(
      Collection.prototype,
      "findOneAndUpdate",
      async function (this: Collection, filter: Document, update: Document, ...args: unknown[]) {
        if (
          !paused &&
          this.dbName === options.dbName &&
          this.collectionName === "coc7Scenarios" &&
          filter._id === tableId &&
          (field === "_studioClues" ? update.$push : update.$set)?.[field] !== undefined
        ) {
          paused = true;
          arrived.release();
          await resume.ready;
        }
        return Reflect.apply(original, this, [filter, update, ...args]);
      },
    );
    const response = start();
    let other: T;
    try {
      await Promise.race([arrived.ready, response]);
      if (!paused) assert.fail(`Expected ${field} CAS, got ${(await response).body}`);
      other = await during();
    } finally {
      resume.release();
      hook.mock.restore();
    }
    return [await response, other] as const;
  }
  // These are real MongoDB write rejections. Only the target table in the disposable
  // database is affected. The reservation itself must commit even when cleanup cannot.
  async function interrupt(
    table: Awaited<ReturnType<typeof open>>,
    action: "narrate" | "npcs",
    body: { operationId: string },
    after: boolean,
  ) {
    const target = action === "narrate" ? "coc7Messages" : "coc7Npcs";
    const collMod = after ? "coc7Scenarios" : target;
    const validator = after
      ? { $or: [{ _id: { $ne: table.id } }, { "_studioPending.operationId": body.operationId }] }
      : { scenarioId: { $ne: table.id } };
    assert.equal(server.db.databaseName, options.dbName);
    await server.db.command({ collMod, validator });
    try {
      check(await table.act(action, body), 409, "COC_BUSY");
    } finally {
      await server.db.command({ collMod, validator: {} });
    }
    const stored = await table.state();
    const pending = stored._studioPending;
    assert.ok(pending);
    assert.equal(pending.operationId, body.operationId);
    assert.equal(pending.kind, action === "narrate" ? "narrate" : "npc");
    const payload = pending.kind === "narrate" ? pending.message : pending.create;
    assert.equal(payload.scenarioId, table.id);
    assert.notEqual(payload._id, body.operationId);
    assert.equal(stored._studioOps?.length, 1);
    assert.equal(stored._studioOps[0].operationId, body.operationId);
    assert.equal(stored._studioOps[0].resultId, payload._id);
    const outputs = () =>
      server.db
        .collection(target)
        .find({ scenarioId: table.id, ...(action === "narrate" && { kind: "text" }) })
        .toArray();
    assert.deepEqual(await outputs(), after ? [payload] : []);
    return { stored, payload, outputs };
  }
  return {
    account,
    kp,
    player,
    character,
    open,
    request,
    check,
    restart,
    interrupt,
    race,
    opening,
    long,
  };
}

for (const action of ["narrate", "npcs"] as const) {
  for (const after of [false, true]) {
    const label = action === "narrate" ? "朗读" : "NPC";
    test(`CoC7 F2：${label}${after ? "已送达但清理中断" : "送前中断"}，同号重试与启动恢复各只交付一份`, async (t) => {
      const { open, check, request, kp, player, interrupt, restart } = await setup(t);
      for (const reboot of [false, true]) {
        const table = await open();
        const body = action === "narrate" ? confirm() : createNpc();
        const { stored, payload, outputs } = await interrupt(table, action, body, after);
        const id = payload._id;
        const expected = action === "narrate" ? { messageId: id } : { npcId: id };
        // Neither a read nor an unauthorized replay may drain the outbox.
        assert.deepEqual(await table.get("studio/resources"), { clues: [], npcs: [] });
        check(await table.act(action, body, player), 403, "STUDIO_ACCESS");
        check(await table.act(action, { ...body, version: 1 }), 409, "COC_OPERATION_CONFLICT");
        if (action === "narrate") {
          assert.equal((await table.messages()).length, after ? 1 : 0);
        } else if (after) {
          check(
            await request("PATCH", `${table.path}/npcs/${id}`, kp, {
              version: 0,
              name: "受伤的老周",
              hp: 1,
              hpMax: 9,
            }),
          );
        }
        assert.deepEqual(await table.state(), stored);
        const verify = async () => {
          const restored = await table.state();
          assert.equal(restored._studioPending, undefined);
          assert.deepEqual(restored._studioOps, stored._studioOps);
          const delivered = await outputs();
          assert.equal(delivered.length, 1);
          assert.equal(delivered[0]._id, id);
          assert.deepEqual(delivered[0].createdAt, payload.createdAt);
          if (action === "narrate") {
            const messages = await table.messages();
            assert.equal(messages.length, 1);
            assert.equal(messages[0].id, id);
            assert.equal(messages[0].content, keeperText);
            assert.equal(messages[0].presentation, "narration");
          } else {
            const npcs = await table.get("npcs");
            assert.equal(npcs.length, 1);
            assert.equal(npcs[0].id, id);
            assert.equal(npcs[0].name, after ? "受伤的老周" : "老周");
            assert.equal(npcs[0].version, after ? 1 : 0);
            if (after) assert.equal(npcs[0].hp, 1);
            assert.deepEqual((await table.get("studio/resources")).npcs, [
              { resourceId: watchman.id, npcId: id },
            ]);
          }
        };
        if (reboot) {
          await restart();
          await verify(); // No POST since restart: a retry must not mask missing startup recovery.
        }
        for (const result of await Promise.all([table.act(action, body), table.act(action, body)]))
          assert.deepEqual(check(result), expected);
        await verify();
      }
    });
  }
}

test("CoC7 F2：预检失败不占号；同号并发只朗读一次，换章后只读重放且不能跨动作", async (t) => {
  const { open, kp, player, check, request, opening, long } = await setup(t);
  const table = await open();
  const before = await table.state();
  const base = confirm();
  const clue = {
    ...base,
    audience: "private",
    resourceId: ticket.id,
    recipientIds: [player.user.id],
  };
  const npc = { ...createNpc(), ...base };
  check(await table.act("narrate", { ...base, text: "伪造" }), 400, "VALIDATION_ERROR");
  check(await table.act("narrate", { ...base, version: 1 }), 409, "STUDIO_PROGRESS");
  check(
    await table.act("clues", { ...clue, recipientIds: [player.user.id, kp.user.id] }),
    400,
    "COC_STUDIO_RECIPIENTS",
  );
  check(await table.act("npcs", { ...npc, resourceId: ticket.id }), 404, "STUDIO_NOT_FOUND");
  check(
    await table.act("npcs", {
      ...base,
      mode: "link",
      resourceId: watchman.id,
      npcId: randomUUID(),
    }),
    404,
    "COC_NPC",
  );
  assert.deepEqual(await table.state(), before);
  const move = async (version: number, chapterId: string) =>
    check(await request("PATCH", `/tables/${table.id}/scenario`, kp, { version, chapterId }));
  await move(0, long.id);
  const tooLong = await table.state();
  check(await table.act("narrate", { ...base, version: 1 }), 409, "COC_STUDIO_NARRATION");
  assert.deepEqual(await table.state(), tooLong);
  assert.deepEqual(await table.get("studio/resources"), { clues: [], npcs: [] });
  assert.deepEqual(await table.get("npcs"), []);
  assert.deepEqual(await table.messages(), []);
  await move(1, opening.id);
  const input = { ...base, version: 2 };
  const [first, duplicate] = await Promise.all([
    table.act("narrate", input),
    table.act("narrate", input),
  ]);
  const delivered = check(first);
  assert.deepEqual(check(duplicate), delivered);
  const saved = await table.state();
  assert.equal(saved.version, before.version);
  assert.equal(saved._studio?.version, 2);
  assert.equal(saved._studioOps?.length, 1);
  await move(2, long.id);
  const changed = await table.state();
  assert.deepEqual(check(await table.act("narrate", input)), delivered);
  check(await table.act("narrate", { ...input, version: 3 }), 409, "COC_OPERATION_CONFLICT");
  check(await table.act("clues", { ...clue, version: 2 }), 409, "COC_OPERATION_CONFLICT");
  check(await table.act("npcs", { ...npc, version: 2 }), 409, "COC_OPERATION_CONFLICT");
  assert.deepEqual(await table.state(), changed);
  assert.deepEqual(
    (await table.messages()).map((m: { id: string }) => m.id),
    [delivered.messageId],
  );
});

test("CoC7 F2：私发预约前只换卡不抬场次版本，不能重算并把线索送给新卡", async (t) => {
  const { open, player, character, race, check } = await setup(t);
  const table = await open();
  const next = await character("替补调查员");
  const before = await table.state();
  const body = {
    ...confirm(),
    resourceId: ticket.id,
    audience: "private",
    recipientIds: [player.user.id],
  };
  const [late, changed] = await race(
    table.id,
    "_studioClues",
    () => table.act("clues", body),
    () => table.replaceCardOnly(next.id),
  );
  assert.equal(changed.version, before.version);
  assert.equal(changed._studio?.version, 0);
  assert.equal(changed.participants[0].characterId, next.id);
  assert.equal(changed._studioOps, undefined);
  assert.equal(changed._studioClues, undefined);
  assert.deepEqual(await table.get("studio/resources", player), { clues: [] });
  check(late, 409, "STUDIO_PROGRESS");
  assert.deepEqual(await table.state(), changed);
  assert.deepEqual(await table.get("studio/resources"), { clues: [], npcs: [] });
  // Only a fresh, explicit confirmation can deliver to the replacement card.
  const { clueId } = check(await table.act("clues", body));
  const rows = (await table.get("studio/resources", player)).clues;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, clueId);
  assert.deepEqual((await table.state())._studioClues?.[0].recipients, [
    { userId: player.user.id, characterId: next.id },
  ]);
});

test("CoC7 F2：不同号并发创建或关联同一人物，后提交者复用既有绑定且不留下孤立 NPC", async (t) => {
  const { open, race, request, kp, check } = await setup(t);
  for (const link of [false, true]) {
    const table = await open();
    const original = check(
      await request("POST", `${table.path}/npcs`, kp, { name: "旧 NPC" }),
      201,
    );
    const late = createNpc();
    const target = { ...confirm(), mode: "link", npcId: original.id, resourceId: watchman.id };
    const early = link ? target : { ...createNpc(), name: "先到者" };
    const [second, first] = await race(
      table.id,
      "_studioPending",
      () => table.act("npcs", late),
      () => table.act("npcs", early),
    );
    const winner = check(first);
    assert.deepEqual(check(second), winner);
    assert.deepEqual(check(await table.act("npcs", late)), winner);
    check(await table.act("npcs", { ...late, name: "改名" }), 409, "COC_OPERATION_CONFLICT");
    if (link) assert.equal(winner.npcId, original.id);
    else {
      assert.notEqual(winner.npcId, original.id);
      check(await table.act("npcs", target), 409, "COC_STUDIO_NPC_BOUND");
    }
    const bindings = [{ resourceId: watchman.id, npcId: winner.npcId }];
    const state = await table.state();
    assert.equal(state._studioPending, undefined);
    assert.deepEqual(
      state._studioOps?.map((r) => r.operationId),
      [early.operationId, late.operationId],
    );
    assert.deepEqual(state._studioNpcs, bindings);
    assert.deepEqual((await table.get("studio/resources")).npcs, bindings);
    const names = (await table.get("npcs")).map((n: { name: string }) => n.name).sort();
    assert.deepEqual(names, (link ? ["旧 NPC"] : ["旧 NPC", "先到者"]).sort());
  }
});

test("CoC7 F2：封存 CAS 前插入已预约的旁白，先补送再封存；反向竞争不产生迟到消息", async (t) => {
  const { open, race, request, kp, check, interrupt } = await setup(t);
  const a = await open();
  const body = confirm();
  const [closed, { payload }] = await race(
    a.id,
    "status",
    () => request("POST", `${a.path}/end`, kp),
    () => interrupt(a, "narrate", body, false),
  );
  assert.equal(check(closed).status, "completed");
  const sealed = await a.state();
  assert.equal(sealed._studioPending, undefined);
  assert.deepEqual(
    (await a.messages()).map((m: { id: string }) => m.id),
    [payload._id],
  );
  assert.deepEqual(check(await a.act("narrate", body)), { messageId: payload._id });
  check(await a.act("narrate", confirm()), 409, "COC_ROOM_CLOSED");
  assert.deepEqual(await a.state(), sealed);
  assert.equal((await a.messages()).length, 1);

  const b = await open();
  const [late, ended] = await race(
    b.id,
    "_studioPending",
    () => b.act("narrate", confirm()),
    () => request("POST", `${b.path}/end`, kp),
  );
  assert.equal(check(ended).status, "completed");
  check(late, 409, "COC_ROOM_CLOSED");
  const skipped = await b.state();
  assert.equal(skipped._studioPending, undefined);
  assert.equal(skipped._studioOps, undefined);
  assert.deepEqual(await b.messages(), []);
});

test("CoC7 F2：移交 CAS 前预约的 NPC 随新 KP；原 KP 不能重放，移交后旧请求不能再预约", async (t) => {
  const { open, race, account, request, check, interrupt } = await setup(t);
  const gm = await account("管理员", "gm");
  const next = await account("接任主持");
  const transfer = (tableId: string) =>
    request("POST", "/grants", gm, {
      tableId,
      module: "coc7",
      userId: next.user.id,
      operationId: randomUUID(),
    });
  const a = await open();
  const body = createNpc();
  const [moved, { payload }] = await race(
    a.id,
    "keeperId",
    () => transfer(a.id),
    () => interrupt(a, "npcs", body, false),
  );
  check(moved, 201);
  const changed = await a.state();
  assert.equal(changed.keeperId, next.user.id);
  assert.equal(changed._studioPending, undefined);
  const npcs = await a.get("npcs", next);
  assert.equal(npcs.length, 1);
  assert.equal(npcs[0].id, payload._id);
  assert.equal(npcs[0].keeperId, next.user.id);
  check(await a.act("npcs", body), 403, "STUDIO_ACCESS");
  check(await a.act("npcs", body, next), 409, "COC_OPERATION_CONFLICT");
  assert.deepEqual(await a.state(), changed);
  assert.deepEqual(await a.get("npcs", next), npcs);

  const b = await open();
  const [late, transferred] = await race(
    b.id,
    "_studioPending",
    () => b.act("npcs", createNpc()),
    () => transfer(b.id),
  );
  check(transferred, 201);
  check(late, 409, "STUDIO_PROGRESS");
  const skipped = await b.state();
  assert.equal(skipped.keeperId, next.user.id);
  assert.equal(skipped._studioPending, undefined);
  assert.equal(skipped._studioOps, undefined);
  assert.equal(skipped._studioNpcs, undefined);
  assert.deepEqual(await b.get("npcs", next), []);
});
