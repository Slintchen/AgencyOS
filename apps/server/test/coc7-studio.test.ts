import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { type TestContext } from "node:test";
import { strFromU8, unzipSync } from "fflate";
import { io, type Socket } from "socket.io-client";
import { draft as localDraft, parseDraft } from "../../web/src/platform/studio-lab/local.js";
import { releaseContent } from "../../web/src/platform/studio-lab/resources.js";
import { buildApp } from "../src/app.js";
import { contractAjv } from "../src/contract-validator.js";
import { hashPassword, type UserDoc } from "../src/platform/accounts.js";

type Account = { token: string; user: { id: string } };
type Method = "GET" | "POST" | "PUT" | "PATCH";
const studio = "/scenario-studio";
const scenarios = "/coc7/scenarios";
const progress = (id: string) => `/tables/${id}/scenario`;

function story() {
  const key = { id: "key", kind: "线索", name: "铜钥匙", detail: "刻着船锚" };
  const watchman = { id: "guard", kind: "人物", name: "私稿看守", detail: "私稿身份" };
  const second = { id: randomUUID(), title: "灯塔来信", text: "白帆驶近", hostNotes: "私稿结局" };
  const first = {
    id: randomUUID(),
    title: "牢房醒来",
    blocks: [
      { id: "door", kind: "公开描述", text: "铁门紧闭" },
      { id: "note", kind: "主持笔记", text: "私稿证词" },
      { id: "cue", kind: "演出提示", text: "私稿音效" },
      { id: "exit", kind: "分支选择", text: "前往海边", target: second.id },
    ],
    resources: [watchman.id, key.id],
    publicResources: [key.id],
  };
  const manuscript = {
    module: "coc7",
    title: "私稿雾港来信",
    outline: "私稿大纲",
    appendix: "私稿附录",
    chapters: [first, second],
    library: [watchman, key],
  };
  const opening = {
    version: 0,
    chapter: { id: first.id, title: "牢房醒来", text: "铁门紧闭\n\n前往海边", resources: [key] },
  };
  const letter = { version: 1, chapter: { id: second.id, title: "灯塔来信", text: "白帆驶近" } };
  return { manuscript, first, second, opening, letter };
}

async function serve(t: TestContext, openHosting = false, origin?: string) {
  const dbName = "coc7_studio_" + randomUUID().replaceAll("-", "");
  const { app, db } = await buildApp({
    dbName,
    mongoUri: process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017",
    logger: false,
    openHosting,
    webOrigin: origin,
  });
  let socket: Socket | undefined;
  t.after(async () => {
    socket?.disconnect();
    try {
      assert.equal(db.databaseName, dbName);
      await db.dropDatabase();
    } finally {
      await app.close();
    }
  });
  const inject = (method: Method, path: string, who?: Account, payload?: object) =>
    app.inject({
      method,
      url: "/api/v1" + path,
      headers: { ...(origin && { origin }), ...(who && { authorization: `Bearer ${who.token}` }) },
      ...(payload && { payload }),
    });
  // Neither the manuscript nor its private identifiers belong in ordinary CoC7 views.
  const sourceIds = new Set<string>();
  function noManuscript(text: string) {
    assert.doesNotMatch(
      text,
      /私稿|牢房醒来|灯塔来信|铁门紧闭|白帆驶近|铜钥匙|浓雾笼罩|钟声响起|"_studio"|"releaseId"/,
    );
    for (const id of sourceIds) assert.ok(!text.includes(id), "leaked studio identifier");
  }
  const request = async (
    method: Method,
    path: string,
    who?: Account,
    payload?: object,
    status = 200,
  ) => {
    const res = await inject(method, path, who, payload);
    assert.equal(res.statusCode, status, `${method} ${path}: ${res.body.slice(0, 300)}`);
    if (path.endsWith("/scenario")) assert.equal(res.headers["cache-control"], "private, no-store");
    if (path.startsWith(scenarios) || path.startsWith("/offline/") || status >= 400)
      noManuscript(res.body);
    const { data, error } = res.json();
    if (method === "POST" && path.endsWith("/releases") && data) {
      sourceIds.add(data.id);
      sourceIds.add(data.draftId);
      for (const chapter of data.chapters) sourceIds.add(chapter.id);
    }
    return status >= 400 ? error : data;
  };
  const password = "Coc7-studio-test-4621!";
  async function account(displayName: string, role: UserDoc["role"] = "player"): Promise<Account> {
    const email = randomUUID() + "@studio.test";
    if (role === "player")
      return request("POST", "/auth/register", undefined, { displayName, email, password }, 201);
    await db.collection<UserDoc>("users").insertOne({
      _id: randomUUID(),
      email,
      displayName,
      role,
      passwordHash: await hashPassword(password),
      createdAt: new Date(),
    });
    return request("POST", "/auth/login", undefined, { email, password });
  }
  const kp = await account("普通守密人");
  const gm = await account("旁观管理员", "gm");
  const player = await account("在席玩家");
  async function investigator(who: Account) {
    const batch = await request("POST", "/coc7/generation-batches", who, undefined, 201);
    return request(
      "POST",
      "/coc7/characters",
      who,
      {
        batchId: batch.id,
        method: "random",
        choice: 0,
        profile: { name: "调查员", age: 25, occupationId: "occ-2" },
      },
      201,
    );
  }
  const card = await investigator(player);
  async function start(id: string, keeper = kp) {
    const path = `${scenarios}/${id}`;
    const joined = await request("POST", path + "/join", player, { characterId: card.id });
    assert.ok(!("hasScenario" in joined));
    await request("POST", `${path}/reviews/${player.user.id}`, keeper, {
      characterId: card.id,
      cardVersion: card.version,
      decision: "approved",
    });
    return request("POST", path + "/start", keeper);
  }
  const create = async (title: string, scenarioReleaseId: string) => {
    if (!openHosting)
      await request("POST", "/grants", gm, { userId: kp.user.id, module: "coc7" }, 201);
    const body = { title, capacity: 2, scenarioReleaseId, operationId: randomUUID() };
    const table = await request("POST", scenarios, kp, body, 201);
    assert.equal(table.title, title);
    assert.equal(table.status, "recruiting");
    assert.equal(table.hasScenario, true);
    return table;
  };
  async function observe(tableId: string) {
    const address = await app.listen({ host: "127.0.0.1", port: 0 });
    const client = io(address, {
      auth: { token: gm.token },
      reconnection: false,
      transports: ["websocket"],
    });
    socket = client;
    const heard: { event: string; payload: unknown }[] = [];
    client.onAny((event, payload) => heard.push({ event, payload }));
    await new Promise<void>((resolve, reject) => {
      client.once("connect", resolve);
      client.once("connect_error", reject);
    });
    assert.deepEqual(await client.timeout(5000).emitWithAck("table:join", { tableId }), {
      ok: true,
    });
    return heard;
  }
  return {
    db,
    inject,
    request,
    account,
    kp,
    gm,
    player,
    investigator,
    create,
    start,
    observe,
    noManuscript,
  };
}

test("STU-08 T3：按名称导入并用 CoC7 开桌，玩家看不到适配，纯文本新版不改旧桌", async (t) => {
  const { request, kp, player, create, start } = await serve(t, true);
  const { modules } = await request("GET", "/modules", kp);
  const target = modules.find((m: { id: string }) => m.id === "coc7");
  const declaration = target.studio.rules.find((r: { edition?: string }) => !r.edition);
  const rule = { name: "雾港调查" };
  const extra = { name: "另一套玩法" };
  const local = localDraft();
  local.formatVersion = 4;
  local.rules = [{ ...rule, primary: true }, extra];
  const chapter = local.chapters[0];
  chapter.blocks[0].text = "铁门紧闭";
  chapter.blocks[0].adaptations = [
    { ...rule, version: 1, failure: "私稿警报", fields: [{ key: "allowPush", value: false }] },
    { ...extra, version: 1, difficulty: "不可上传" },
  ];
  chapter.resources = ["guard"];
  chapter.publicResources = ["guard"];
  local.library = [
    {
      id: "guard",
      kind: "人物",
      name: "守卫",
      detail: "在岗",
      adaptations: [{ ...rule, version: 1, stats: "私稿力量 55" }],
    },
  ];
  const imported = parseDraft(JSON.stringify(local));
  const body = {
    ...releaseContent(imported, { rule, declaration, targetModule: target.id }),
    module: target.id,
  };
  assert.doesNotMatch(JSON.stringify(body), /雾港调查|另一套玩法|不可上传/);
  assert.deepEqual(await request("POST", studio + "/check", kp, body), {
    module: "coc7",
    valid: true,
  });
  const draft = await request("POST", studio, kp, body, 201);
  const path = `${studio}/${draft.id}`;
  const freeze = (revision: number) => request("POST", path + "/releases", kp, { revision });
  const r1 = await freeze(1);
  assert.equal(r1.adaptation.module, "coc7");
  assert.equal(r1.adaptation.blocks[0].failure, "私稿警报");
  assert.equal(r1.adaptation.blocks[0].fields[0].value, false);
  assert.equal(r1.adaptation.people[0].stats, "私稿力量 55");
  const a = await create("调查甲", r1.id);
  await start(a.id);
  const visible = {
    version: 0,
    chapter: {
      id: chapter.id,
      title: "第一幕",
      text: "铁门紧闭",
      resources: [{ id: "guard", kind: "人物", name: "守卫", detail: "在岗" }],
    },
  };
  assert.deepEqual(await request("GET", progress(a.id), player), visible);
  const plain = { ...releaseContent(imported), revision: 1 };
  const refused = await request("PUT", path, kp, plain, 409);
  assert.equal(refused.code, "STUDIO_ADAPTATION");
  await request("PUT", path, kp, { ...plain, adaptation: null });
  const r2 = await freeze(2);
  assert.equal("adaptation" in r2, false);
  assert.notEqual(r2.id, r1.id);
  const b = await create("调查乙", r2.id);
  assert.deepEqual(await request("GET", progress(b.id), kp), { ...visible, release: r2 });
  assert.deepEqual(await request("GET", progress(a.id), kp), { ...visible, release: r1 });
  assert.deepEqual(await request("GET", progress(a.id), player), visible);
  assert.deepEqual(await freeze(1), r1);
});

test("CoC7 F1：招募 PATCH 兼容旧客户端的额外字段，不能绑定、换版或推进章节", async (t) => {
  const origin = "https://client.example";
  const { db, request, inject, kp, player, create, start, noManuscript } = await serve(
    t,
    true,
    origin,
  );
  const spec = (await inject("GET", "/openapi.json")).json();
  const patch = spec.paths["/coc7/scenarios/{id}"].patch;
  const valid = contractAjv().compile(patch.requestBody.content["application/json"].schema);
  assert.doesNotMatch(patch["x-request-idempotency"], /operationId/);
  const { manuscript, opening } = story();
  const draft = await request("POST", studio, kp, manuscript, 201);
  const release = await request("POST", `${studio}/${draft.id}/releases`, kp, { revision: 1 });
  const other = await request("POST", studio, kp, story().manuscript, 201);
  const target = await request("POST", `${studio}/${other.id}/releases`, kp, { revision: 1 });
  const blank = await request("POST", scenarios, kp, { title: "旧客户端空白桌", capacity: 4 }, 201);
  const bound = await create("已绑定桌", release.id);
  const extras = [
    {},
    { operationId: randomUUID() },
    { scenarioReleaseId: randomUUID() },
    { operationId: randomUUID(), scenarioReleaseId: target.id },
    { operationId: "legacy", scenarioReleaseId: null },
    { operationId: null, scenarioReleaseId: { id: target.id }, _studio: { releaseId: target.id } },
  ];
  for (const table of [blank, bound]) {
    const path = `${scenarios}/${table.id}`;
    let version = table.version;
    for (const extra of extras) {
      const title = `修改后的启事 ${version}`;
      const payload = { title, capacity: 4, version, ...extra };
      assert.equal(valid(payload), true);
      const response = await inject("PATCH", path, kp, payload);
      assert.equal(response.statusCode, 200, response.body);
      assert.equal(
        response.headers["agency-ignored-fields"],
        "scenarioReleaseId" in extra ? "scenarioReleaseId" : undefined,
      );
      if ("scenarioReleaseId" in extra) {
        assert.equal(response.headers["access-control-allow-origin"], origin);
        assert.match(
          String(response.headers["access-control-expose-headers"]),
          /Agency-Ignored-Fields/i,
        );
      }
      noManuscript(response.body);
      const edited = response.json().data;
      assert.equal(edited.title, title);
      version += 1;
      assert.equal(edited.version, version);
      assert.equal(edited.hasScenario, table.hasScenario);
      if (table === bound)
        assert.deepEqual(await request("GET", progress(table.id), kp), { ...opening, release });
      else await request("GET", progress(table.id), kp, undefined, 404);
    }
    const payload = { title: "不能写入", version, capacity: 4, scenarioReleaseId: target.id };
    const denied = async (who: Account, body: object, status: number, code: string) => {
      const response = await inject("PATCH", path, who, body);
      assert.equal(response.statusCode, status);
      assert.equal(response.json().error.code, code);
      assert.equal(response.headers["agency-ignored-fields"], undefined);
    };
    await denied(player, payload, 403, "COC_KEEPER");
    await denied(kp, { ...payload, capacity: 0 }, 400, "VALIDATION_ERROR");
    await denied(kp, { ...payload, version: 0 }, 409, "COC_STALE");
    assert.equal((await request("GET", path, kp)).version, version);
    const started = await start(table.id);
    await denied(kp, { ...payload, version: started.version }, 409, "COC_STARTED");
  }
  const stored = db.collection("coc7Scenarios");
  assert.equal(await stored.countDocuments({ operationId: { $exists: true } }), 0);
  assert.equal(await stored.countDocuments({ scenarioReleaseId: { $exists: true } }), 0);
  assert.equal(await db.collection("coc7ScenarioLaunches").countDocuments(), 1);
  const header = patch.responses[200].headers["Agency-Ignored-Fields"];
  assert.equal(header.schema.const, "scenarioReleaseId");
  assert.notEqual(header.required, true);
});

test("CoC7 F1：本人两版开三桌，旧请求仍可自由开团，编辑招募不能改版", async (t) => {
  const { request, kp, gm, player, create, start } = await serve(t);
  const { modules } = await request("GET", "/modules", kp);
  const coc = modules.find((m: { id: string }) => m.id === "coc7");
  assert.equal(coc.state, "running");
  assert.equal(coc.tables.generic, false);
  assert.ok(coc.capabilities.includes("coc7.scenario-studio-v1"));
  assert.ok(coc.capabilities.includes("coc7.scenario-rules-v1"));
  assert.equal(coc.studio.launch, "module");
  assert.deepEqual(
    coc.studio.rules.map((rule: { version: number; edition?: string }) => [
      rule.version,
      rule.edition,
    ]),
    [
      [1, undefined],
      [1, "7e"],
    ],
  );

  const old = await request("POST", scenarios, gm, { title: "自由调查", capacity: 1 }, 201);
  assert.ok(!("hasScenario" in old));
  const { manuscript, first, second, opening, letter } = story();
  const draft = await request("POST", studio, kp, manuscript, 201);
  const path = `${studio}/${draft.id}`;
  const publish = (revision: number) => request("POST", path + "/releases", kp, { revision });
  const r1 = await publish(1);
  const a = await create("甲桌", r1.id);
  const edit = { title: "甲桌公开启事", summary: "公开简介", capacity: 2, version: a.version };
  const edited = await request("PATCH", `${scenarios}/${a.id}`, kp, edit);
  assert.equal(edited.title, edit.title);
  assert.equal(edited.summary, edit.summary);
  assert.deepEqual(await request("GET", progress(a.id), kp), { ...opening, release: r1 });
  const move = { version: 0, chapterId: second.id };
  await request("PATCH", progress(a.id), kp, move, 409);
  await start(a.id);
  assert.deepEqual(await request("GET", progress(a.id), player), opening);
  assert.deepEqual(await request("PATCH", progress(a.id), kp, move), { ...letter, release: r1 });

  const pier = { id: first.id, title: "码头", text: "浓雾笼罩", hostNotes: "私稿新线索" };
  await request("PUT", path, kp, {
    revision: 1,
    title: "私稿新版",
    chapters: [pier, second],
    library: [],
  });
  const r2 = await publish(2);
  const history = `${studio}/releases?module=coc7&draftId=${draft.id}`;
  const editions = (await request("GET", history, kp)).items;
  assert.deepEqual(
    editions.map((r: { id: string }) => r.id),
    [r2.id, r1.id],
  );
  assert.deepEqual((await request("GET", history, gm)).items, []);
  const b = await create("乙桌", editions[0].id);
  const c = await create("丙桌", editions[1].id);
  assert.equal(new Set([a.id, b.id, c.id]).size, 3);
  await start(b.id);
  await start(c.id);
  await request("PUT", path, kp, {
    revision: 2,
    title: "私稿未发布",
    chapters: [second],
    library: [],
  });
  const dock = { version: 0, chapter: { id: pier.id, title: "码头", text: "浓雾笼罩" } };
  for (const [table, release, visible] of [
    [a, r1, letter],
    [b, r2, dock],
    [c, r1, opening],
  ] as const) {
    assert.deepEqual(await request("GET", progress(table.id), kp), { ...visible, release });
    assert.deepEqual(await request("GET", progress(table.id), player), visible);
  }
  assert.ok(!("hasScenario" in (await start(old.id, gm))));
  const oldRoom = await request("GET", `${scenarios}/${old.id}/room`, player);
  assert.ok(!("hasScenario" in oldRoom.scenario));
  assert.equal(
    (await request("GET", progress(old.id), gm, undefined, 404)).code,
    "STUDIO_NOT_FOUND",
  );
  await request("GET", `${scenarios}/${old.id}/studio/suggestions`, gm, undefined, 404);
});

test("CoC7 F1：审核通过不等于开场，未开场的结束记录不能向在席玩家公开首章", async (t) => {
  const { db, request, kp, player, create, investigator } = await serve(t);
  const { manuscript, opening } = story();
  const draft = await request("POST", studio, kp, manuscript, 201);
  const release = await request("POST", `${studio}/${draft.id}/releases`, kp, { revision: 1 });
  const { id } = await create("尚未开场", release.id);
  const path = `${scenarios}/${id}`;
  const card = await investigator(player);
  await request("POST", path + "/join", player, { characterId: card.id });
  await request("POST", `${path}/reviews/${player.user.id}`, kp, {
    characterId: card.id,
    cardVersion: card.version,
    decision: "approved",
  });
  const denied = async (status: string) => {
    const view = await request("GET", path, player);
    assert.equal(view.status, status);
    assert.ok(!("hasScenario" in view));
    assert.equal(
      (await request("GET", progress(id), player, undefined, 403)).code,
      "STUDIO_ACCESS",
    );
  };
  // CoC7 only seals active investigations; it has no separate cancellation endpoint.
  assert.equal((await request("POST", path + "/end", kp, undefined, 409)).code, "COC_END");
  await denied("recruiting");
  // Model a cancelled recruitment directly in this disposable database. The platform
  // record still says recruiting; neither it nor the remaining seats prove play began.
  const changed = await db
    .collection<{ _id: string; status: string }>("coc7Scenarios")
    .updateOne({ _id: id, status: "recruiting" }, { $set: { status: "completed" } });
  assert.equal(changed.modifiedCount, 1);
  await denied("completed");
  assert.deepEqual(await request("GET", progress(id), kp), opening);
});

test("CoC7 F1：退报、清退、移交、旁观与封存均按本桌当前身份隔离私稿", async (t) => {
  // A table that spent a launch grant cannot be assigned a second hosting grant.
  const {
    request,
    inject,
    account,
    kp,
    gm,
    player,
    investigator,
    create,
    start,
    observe,
    noManuscript,
  } = await serve(t, true);
  const former = await account("退报玩家");
  const successor = await account("接任守密人");
  const card = await investigator(former);
  const { manuscript, first, second, opening } = story();
  const third = { id: randomUUID(), title: "钟楼", text: "钟声响起", hostNotes: "私稿钟楼" };
  const draft = await request(
    "POST",
    studio,
    kp,
    { ...manuscript, chapters: [first, second, third] },
    201,
  );
  const authorPath = `${studio}/${draft.id}`;
  const release = await request("POST", authorPath + "/releases", kp, { revision: 1 });
  const { id } = await create("公开码头调查", release.id);
  const path = `${scenarios}/${id}`;
  const state = progress(id);
  const suggestions = path + "/studio/suggestions";
  const denied = async (who: Account, sealed = false) => {
    if (sealed)
      assert.equal((await request("GET", path, who, undefined, 404)).code, "COC_SCENARIO");
    else assert.ok(!("hasScenario" in (await request("GET", path, who))));
    assert.equal((await request("GET", state, who, undefined, 403)).code, "STUDIO_ACCESS");
  };
  const heard = await observe(id);
  await denied(gm);
  for (const action of ["leave", "dismiss"]) {
    const joined = await request("POST", path + "/join", former, { characterId: card.id });
    await denied(former);
    const target = { version: joined.version, characterId: card.id };
    if (action === "leave") await request("POST", path + "/leave", former, target);
    else await request("POST", path + "/dismiss", kp, { ...target, userId: former.user.id });
    await denied(former);
  }
  assert.equal((await start(id)).hasScenario, true);
  await denied(former);
  await denied(gm);
  await request("GET", suggestions, gm, undefined, 403);
  assert.ok(!("hasScenario" in (await request("GET", path + "/room", gm)).scenario));
  assert.equal((await request("GET", path + "/room", player)).scenario.hasScenario, true);
  assert.deepEqual(await request("GET", state, player), opening);

  await request(
    "POST",
    "/grants",
    gm,
    { module: "coc7", userId: successor.user.id, tableId: id },
    201,
  );
  await denied(kp);
  const moved = await request("GET", path, successor);
  assert.equal(moved.keeperId, successor.user.id);
  assert.equal(moved.createdBy, kp.user.id);
  assert.equal(moved.hasScenario, true);
  assert.deepEqual(await request("GET", state, successor), { ...opening, release });
  await request("GET", authorPath, successor, undefined, 404);
  assert.deepEqual((await request("GET", studio + "/releases?module=coc7", successor)).items, []);

  const move = { version: 0, chapterId: second.id };
  for (const who of [kp, gm, former, player])
    assert.equal((await request("PATCH", state, who, move, 403)).code, "STUDIO_ACCESS");
  const bad = await request("PATCH", state, successor, { ...move, chapterId: randomUUID() }, 409);
  assert.equal(bad.code, "STUDIO_CHAPTER");
  // Two independent clients submit different destinations at the same expected version.
  const responses = await Promise.all(
    [second, third].map(({ id: chapterId }) =>
      inject("PATCH", state, successor, { version: 0, chapterId }),
    ),
  );
  assert.deepEqual(responses.map((r) => r.statusCode).sort(), [200, 409]);
  const stale = responses.find((r) => r.statusCode === 409)!;
  assert.equal(stale.json().error.code, "STUDIO_PROGRESS");
  noManuscript(stale.body);
  const winner = responses[0].statusCode === 200 ? second : third;
  const visible = {
    version: 1,
    chapter: { id: winner.id, title: winner.title, text: winner.text },
  };
  assert.deepEqual(await request("GET", state, player), visible);
  const closed = await request("POST", path + "/end", successor);
  assert.equal(closed.status, "completed");
  assert.equal(closed.hasScenario, true);
  await request("PATCH", state, successor, { version: 1, chapterId: first.id }, 409);
  for (const who of [successor, player]) {
    assert.deepEqual(await request("GET", state, who), visible);
    assert.deepEqual(await request("GET", suggestions, who), { suggestions: [], invitations: [] });
  }
  for (const who of [gm, kp, former]) {
    await denied(who, true);
    await request("GET", suggestions, who, undefined, 403);
  }

  for (const who of [successor, player, gm]) {
    for (const list of [scenarios, scenarios + "/page"]) {
      const result = await request("GET", list, who);
      const row = (result.items ?? result).find((item: { id: string }) => item.id === id);
      if (who === gm) assert.equal(row, undefined);
      else assert.equal(row?.hasScenario, true);
    }
    const snapshot = await request("GET", "/offline/snapshot?module=coc7", who);
    const briefs = snapshot.resources.find((r: { path: string }) => r.path === scenarios).value;
    const brief = briefs.find((item: { id: string }) => item.id === id);
    if (who === gm) {
      assert.equal(brief, undefined);
      for (const suffix of ["/export", "/archive"])
        assert.equal((await request("GET", path + suffix, who, undefined, 403)).code, "COC_ROOM");
      continue;
    }
    assert.ok(brief && !("hasScenario" in brief));
    const text = await inject("GET", path + "/export", who);
    assert.equal(text.statusCode, 200);
    assert.match(text.body, /公开码头调查/);
    noManuscript(text.body);
    const archive = await inject("GET", path + "/archive", who);
    assert.equal(archive.statusCode, 200);
    const files = unzipSync(archive.rawPayload);
    assert.match(strFromU8(files["index.html"]), /公开码头调查/);
    for (const [name, content] of Object.entries(files)) noManuscript(name + strFromU8(content));
  }
  assert.ok(heard.some((entry) => entry.event === "coc7:changed"));
  assert.ok(heard.some((entry) => entry.event === "coc7:scenarios"));
  noManuscript(JSON.stringify(heard));
});
