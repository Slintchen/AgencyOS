import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { type TestContext } from "node:test";
import { MongoServerError } from "mongodb";
import diceChat from "../../../examples/modules/dice-chat/index.js";
import { buildApp } from "../src/app.js";
import { coc7Module } from "../src/coc7/module.js";
import { hashPassword, type ModuleContext } from "../src/sdk/index.js";
import type { UserDoc } from "../src/platform/accounts.js";

const path = "/coc7/scenarios";
type Account = { token: string; user: { id: string } };
const base = { title: "公开调查", capacity: 2, keeperNotes: "招募私记" };

test("工作室开非公开调查：重试保持范围，不公开冻结稿或授权目标", async (t) => {
  const { grant, kp, gm, create, request, check, body } = await setup(t);
  await grant();
  const payload = { ...body, title: "私人调查", visibility: "unlisted" };
  const room = check(await create(payload), 201);
  assert.equal(room.visibility, "unlisted");
  assert.equal(check(await create(payload), 200).id, room.id);
  check(await create({ ...payload, visibility: "public" }), 409);
  for (const who of [gm, kp]) assert.deepEqual(check(await request("GET", path, who)), []);
  check(await request("GET", `${path}/${room.id}`, gm), 404);
  const grants = check(await request("GET", "/grants", gm));
  assert.ok(!JSON.stringify(grants).includes(room.id));
  assert.ok(!JSON.stringify(grants).includes(room.title));
});

function gate() {
  let resolve!: () => void;
  const promise = new Promise<void>((open) => (resolve = open));
  return { promise, resolve };
}

async function setup(t: TestContext) {
  const options = {
    mongoUri: process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017",
    dbName: "coc7_f1_launch_" + randomUUID().replaceAll("-", ""),
    logger: false,
    openHosting: false,
    installed: [diceChat],
  };
  // Inject failures only into this module's SDK boundary, not the MongoDB driver.
  let sdk!: ModuleContext;
  const register = coc7Module.register;
  coc7Module.register = (ctx) => {
    sdk = ctx;
    return register.call(coc7Module, ctx);
  };
  t.after(() => {
    coc7Module.register = register;
  });
  let server = await buildApp(options);
  t.after(async () => {
    try {
      assert.equal(server.db.databaseName, options.dbName);
      await server.db.dropDatabase();
    } finally {
      await server.app.close();
    }
  });
  const restart = async () => {
    await server.app.close();
    server = await buildApp(options);
  };
  async function request(
    method: "GET" | "POST" | "PATCH",
    route: string,
    who?: Account,
    payload?: object,
  ) {
    return server.app.inject({
      method,
      url: "/api/v1" + route,
      headers: who ? { authorization: `Bearer ${who.token}` } : {},
      ...(payload && { payload }),
    });
  }
  const check = (res: Awaited<ReturnType<typeof request>>, status = 200, code?: string) => {
    assert.equal(res.statusCode, status, res.body);
    if (code) assert.equal(res.json().error.code, code, res.body);
    return res.json().data;
  };
  const password = "Coc7-launch-7829!";
  const email = randomUUID() + "@f1.test";
  await server.db.collection<UserDoc>("users").insertOne({
    _id: randomUUID(),
    email,
    passwordHash: await hashPassword(password),
    displayName: "平台管理员",
    role: "gm",
    createdAt: new Date(),
  });
  const gm: Account = check(await request("POST", "/auth/login", undefined, { email, password }));
  const kp: Account = check(
    await request("POST", "/auth/register", undefined, {
      displayName: "发起者",
      email: randomUUID() + "@f1.test",
      password,
    }),
    201,
  );
  const grant = async () =>
    check(
      await request("POST", "/grants", gm, {
        userId: kp.user.id,
        module: "coc7",
      }),
      201,
    );
  async function publish(owner = kp, module = "coc7") {
    const draft = check(
      await request("POST", "/scenario-studio", owner, {
        module,
        title: "冻结稿私名",
        chapters: [{ id: randomUUID(), title: "第一章", text: "雨夜", hostNotes: "秘密" }],
      }),
      201,
    );
    return check(
      await request("POST", `/scenario-studio/${draft.id}/releases`, owner, { revision: 1 }),
    );
  }
  const release = await publish();
  const body = { ...base, scenarioReleaseId: release.id, operationId: randomUUID() };
  const create = (payload: object, who = kp) => request("POST", path, who, payload);
  const grants = () => server.db.collection("hostGrants").find({ userId: kp.user.id }).toArray();
  const tables = () => server.db.collection("coc7Scenarios").find().toArray();
  const claims = () =>
    server.db.collection<{ _id: string; tableId: string; leaseUntil: Date }>(
      "coc7ScenarioLaunches",
    );
  const failWrite = (intercept: (write: () => Promise<unknown>) => Promise<unknown>) => {
    const original = sdk.grants.startTable;
    sdk.grants.startTable = (user, module, id, write, written) => {
      sdk.grants.startTable = original;
      return original(user, module, id, () => intercept(write), written);
    };
  };
  return {
    sdk,
    restart,
    request,
    check,
    kp,
    gm,
    grant,
    publish,
    release,
    body,
    create,
    grants,
    tables,
    claims,
    failWrite,
    db: server.db,
  };
}

test("CoC7 F1：发布不占开桌授权；拒绝无权、异作者、异模块与不完整请求，不降级开空桌", async (t) => {
  const { body, check, create, gm, publish, grant, grants, tables, claims, db } = await setup(t);
  check(await create(body), 403, "COC_KEEPER");
  await grant();
  const foreign = await publish(gm);
  const other = await publish(undefined, "dice-chat");
  for (const scenarioReleaseId of [foreign.id, other.id, randomUUID()]) {
    const response = await create({ ...body, scenarioReleaseId });
    check(response, 404, "STUDIO_NOT_FOUND");
    assert.ok(!response.body.includes(scenarioReleaseId));
  }
  for (const invalid of [
    { operationId: undefined },
    { operationId: "bad" },
    { scenarioReleaseId: "" },
    { scenarioReleaseId: null },
  ])
    check(await create({ ...body, ...invalid }), 400, "VALIDATION_ERROR");
  assert.equal((await grants())[0].usedTableId, undefined);
  assert.equal((await tables()).length, 0);
  assert.equal(await claims().countDocuments(), 0);
  const made = check(await create(body), 201);
  assert.equal(made.hasScenario, true);
  assert.equal((await grants())[0].usedTableId, made.id);
  assert.equal(await db.collection("genericTables").countDocuments(), 0);
  assert.equal(
    check(await create({ ...base, operationId: body.operationId }, gm), 201).hasScenario,
    undefined,
  );
  assert.equal((await tables()).length, 2, "operation ids are scoped to the author");
});

test("CoC7 F1：并发同号只有一桌；改密后重试校验原密码，异参拒绝且不消耗第二份授权", async (t) => {
  const { body, check, create, request, kp, grant, grants, release, tables, claims, sdk } =
    await setup(t);
  await grant();
  await grant();
  const input = { ...body, password: "original-3471" };
  const results = await Promise.all(Array.from({ length: 5 }, () => create(input)));
  assert.deepEqual(results.map((r) => r.statusCode).sort(), [200, 200, 200, 200, 201]);
  const id = results[0].json().data.id;
  for (const res of results) {
    assert.equal(res.json().data.id, id);
    assert.doesNotMatch(res.body, /original-3471|passwordHash|requestHash|冻结稿私名/);
  }
  const [stored] = await tables();
  assert.deepEqual(stored._studio, {
    releaseId: release.id,
    chapterId: release.chapters[0].id,
    version: 0,
  });
  const journal = await claims().find().toArray();
  assert.equal(journal.length, 1);
  assert.doesNotMatch(JSON.stringify(journal), /original-3471|招募私记|冻结稿私名/);
  const edit = { ...base, version: 0, title: "新启事", password: "updated-8910" };
  check(await request("PATCH", `${path}/${id}`, kp, edit));
  // A replay is not a new launch, even when the original release is temporarily unavailable.
  sdk.studio!.initial = async () => {
    throw Error("fixture: no new bindings");
  };
  const current = check(await create(input));
  assert.equal(current.id, id);
  assert.equal(current.title, edit.title);
  for (const change of [
    { password: edit.password },
    { password: null },
    { title: edit.title },
    { keeperNotes: "不同" },
    { scenarioReleaseId: randomUUID() },
    { scenarioReleaseId: undefined },
  ])
    check(await create({ ...input, ...change }), 409, "COC_OPERATION_CONFLICT");
  assert.equal((await tables()).length, 1);
  assert.deepEqual(
    (await grants()).filter((g) => g.usedTableId).map((g) => g.usedTableId),
    [id],
  );
});

test("CoC7 F1：占用授权后断线，重启接管同一桌号，投影中断可由原请求补齐", async (t) => {
  const {
    body,
    check,
    create,
    request,
    kp,
    grant,
    grants,
    tables,
    claims,
    restart,
    failWrite,
    sdk,
    db,
  } = await setup(t);
  await grant();
  const sync = sdk.tables.sync;
  sdk.tables.sync = async () => {
    sdk.tables.sync = sync;
    throw Error("fixture: interrupted table projection");
  };
  check(await create(body), 500, "INTERNAL_ERROR");
  const [first] = await tables();
  assert.equal(await db.collection("tables").countDocuments({ _id: first._id }), 0);
  assert.equal(check(await create(body)).id, first._id);
  check(await request("GET", `/tables/${first._id}/scenario`, kp));
  await grant();
  const next = { ...body, operationId: randomUUID() };
  failWrite(async () => {
    throw Error("fixture: ambiguous insert");
  });
  check(await create(next), 500, "INTERNAL_ERROR");
  const pending = (await grants()).find((g) => g.pending);
  assert.ok(pending);
  const claim = await claims().findOne({ tableId: pending.usedTableId });
  assert.ok(claim);
  await restart();
  check(await create({ ...next, title: "异参" }), 409, "COC_OPERATION_CONFLICT");
  assert.equal(check(await create(next), 201).id, claim.tableId);
  assert.equal(check(await create(next)).id, claim.tableId);
  assert.equal((await tables()).length, 2);
  assert.equal((await grants()).filter((g) => g.usedTableId && !g.pending).length, 2);
});

test(
  "CoC7 F1：晚到的写入不能重复开桌或归还授权；明确拒绝与丢失成功回执分别恢复",
  { timeout: 60000 },
  async (t) => {
    const { body, check, create, grant, grants, tables, claims, failWrite } = await setup(t);
    await grant();
    failWrite(async () => {
      throw new MongoServerError({ message: "fixture: refused", code: 121 });
    });
    check(await create(body), 500, "INTERNAL_ERROR");
    assert.equal((await grants())[0].usedTableId, undefined);
    const paused = gate();
    const resume = gate();
    failWrite(async (write) => {
      paused.resolve();
      await resume.promise;
      return write();
    });
    const late = create(body);
    await paused.promise;
    try {
      await claims().updateOne({}, { $set: { leaseUntil: new Date(0) } });
      const takeover = check(await create(body), 201);
      assert.equal((await grants())[0].usedTableId, takeover.id);
    } finally {
      resume.resolve();
    }
    assert.equal(check(await late).id, (await grants())[0].usedTableId);
    assert.equal((await tables()).length, 1);
    await grant();
    failWrite(async (write) => {
      await write();
      throw Error("fixture: acknowledgement lost");
    });
    const next = { ...body, operationId: randomUUID() };
    const saved = check(await create(next), 201);
    assert.equal(check(await create(next)).id, saved.id);
    assert.equal((await tables()).length, 2);
    assert.ok((await grants()).every((g) => g.usedTableId && !g.pending));
  },
);
