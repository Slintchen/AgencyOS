import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { type TestContext } from "node:test";
import { BSON } from "mongodb";
import { buildApp } from "../src/app.js";
import { checkManuscriptSize } from "../src/platform/scenario-studio.js";
import {
  defineModule,
  sdkVersion,
  type AuthUser,
  type ModuleContext,
  type StudioTableAdapter,
  type StudioTableState,
} from "../src/sdk/index.js";

const base = "/scenario-studio";
const moduleId = "own-studio";
const first = { id: randomUUID(), title: "入口", text: "天黑了", hostNotes: "暗门在左" };
const second = { id: randomUUID(), title: "大厅", text: "灯亮了", hostNotes: "有人跟踪" };
const content = { title: "夜访", chapters: [first, second] };
const manuscript = { module: moduleId, ...content };

test("STU-05: the BSON manuscript budget excludes release metadata at every stage", () => {
  const limit = 16 * 1024 * 1024 - 64 * 1024;
  const empty = { ...content, outline: "", appendix: "" };
  const outline = "x".repeat(limit - BSON.calculateObjectSize(empty));
  const draft = { ...manuscript, outline };
  const frozen = {
    ...draft,
    appendix: "",
    _id: randomUUID(),
    ownerId: randomUUID(),
    draftId: randomUUID(),
    revision: 1,
    publishedAt: new Date(),
  };
  checkManuscriptSize(draft);
  checkManuscriptSize(frozen);
  assert.throws(() => checkManuscriptSize({ ...draft, outline: outline + "x" }), {
    status: 413,
    code: "STUDIO_SIZE",
  });
});

// A module with its own lifecycle and storage. No generic hook, document or launch endpoint.
async function serve(t: TestContext) {
  const contexts = new Map<string, ModuleContext>();
  const rooms = new Map<string, StudioTableState>();
  const rule = { refuse: false, checks: 0 };
  const adapter: StudioTableAdapter = {
    async check(input) {
      rule.checks++;
      assert.deepEqual(Object.keys(input).sort(), [
        "appendix",
        "chapters",
        ...(input.library ? ["library"] : []),
        "outline",
        "title",
      ]);
      input.chapters[0].title = "不能改写原稿";
      return rule.refuse ? "此模块暂不接受该内容" : undefined;
    },
    async load(id) {
      return structuredClone(rooms.get(id) ?? null);
    },
    async advance({ tableId, hostId, releaseId, chapterId, version }) {
      const room = rooms.get(tableId);
      if (
        !room ||
        !room.hostIds.includes(hostId) ||
        room.status !== "active" ||
        room.scenario.releaseId !== releaseId ||
        room.scenario.version !== version
      )
        return false;
      room.scenario = { releaseId, chapterId, version: version + 1 };
      return true;
    },
  };
  function projection(room: StudioTableState) {
    const { id, module, status, hostIds, participantIds, createdBy } = room;
    return {
      id,
      module,
      status,
      hostIds,
      participantIds,
      createdBy,
      kind: "story",
      title: "夜访",
      createdAt: new Date(0),
    };
  }
  function own(id: string, mode: "ready" | "no-adapter" | "no-flag" | "failed" = "ready") {
    return defineModule({
      id,
      name: id,
      version: "0.1.0",
      sdk: sdkVersion,
      routePrefixes: ["/" + id],
      capabilities: mode === "no-flag" ? [] : [`${id}.scenario-studio-v1`],
      tables: { openHosting: true, features: { tacticalMap: true } },
      dice: { freeRolls: false },
      async register(ctx: ModuleContext) {
        contexts.set(id, ctx);
        ctx.tables.registerModule({
          async load(tableId) {
            const room = rooms.get(tableId);
            return room?.module === id ? projection(room) : null;
          },
          transferHost: async () => "missing",
          ...(mode !== "no-adapter" && { studio: adapter }),
        });
        if (mode === "failed") throw Error("deliberate startup failure");
        return {};
      },
    });
  }
  const dbName = "studio_adapters_" + randomUUID().replaceAll("-", "");
  const { app, db } = await buildApp({
    dbName,
    mongoUri: process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017",
    logger: false,
    openHosting: true,
    installed: [
      own(moduleId),
      own("other-studio"),
      own("flag-only", "no-adapter"),
      own("adapter-only", "no-flag"),
      own("failed-studio", "failed"),
    ],
  });
  t.after(async () => {
    try {
      assert.equal(db.databaseName, dbName);
      await db.dropDatabase();
    } finally {
      await app.close();
    }
  });
  const request = async (
    method: "GET" | "POST" | "PUT" | "PATCH",
    path: string,
    token: string,
    payload?: object,
    status = 200,
  ) => {
    const res = await app.inject({
      method,
      url: "/api/v1" + path,
      payload,
      headers: token ? { authorization: `Bearer ${token}` } : {},
    });
    assert.equal(res.statusCode, status, `${method} ${path}: ${res.body.slice(0, 300)}`);
    if (path.startsWith(base) && status < 400)
      assert.equal(res.headers["cache-control"], "private, no-store");
    return res.json().data ?? res.json().error;
  };
  const account = (displayName: string): Promise<{ token: string; user: AuthUser }> =>
    request(
      "POST",
      "/auth/register",
      "",
      { displayName, email: randomUUID() + "@studio.test", password: "studio-adapter-test" },
      201,
    );
  const author = await account("作者");
  const ctx = contexts.get(moduleId)!;
  async function launch(releaseId: string, player: AuthUser) {
    const scenario = await ctx.studio!.initial(author.user, releaseId);
    const room: StudioTableState = {
      id: randomUUID(),
      module: moduleId,
      createdBy: author.user.id,
      hostIds: [author.user.id],
      participantIds: [player.id],
      status: "recruiting",
      started: false,
      scenario,
    };
    assert.equal(
      await ctx.grants.startTable(
        author.user,
        moduleId,
        room.id,
        async () => {
          rooms.set(room.id, room);
          await ctx.tables.sync(projection(room));
        },
        async () => rooms.has(room.id),
      ),
      true,
    );
    return room;
  }
  return { db, request, author, account, contexts, rule, launch };
}

test("STU-05: require a running adapter and declaration; check never persists or reserves an edition", async (t) => {
  const { db, request, author, contexts, rule } = await serve(t);
  const { token } = author;
  const { modules } = await request("GET", "/modules", token);
  const info = (id: string) => modules.find((m: { id: string }) => m.id === id);
  assert.equal(info(moduleId).tables.generic, false);
  assert.deepEqual(info(moduleId).studio, { launch: "module" });
  assert.equal(info("failed-studio").state, "failed");
  assert.equal(contexts.get("adapter-only")!.studio, undefined);
  const check = base + "/check";
  for (const module of ["flag-only", "adapter-only", "failed-studio"]) {
    assert.equal(info(module).studio, undefined);
    for (const path of [base, check])
      assert.equal(
        (await request("POST", path, token, { ...manuscript, module }, 409)).code,
        "STUDIO_MODULE",
      );
  }
  await request("POST", check, "", manuscript, 401);
  await request("POST", check, token, { ...manuscript, revision: 1 }, 400);
  const library = [
    {
      id: "key",
      kind: "线索",
      name: "钥匙",
      detail: "",
      requires: ["other-studio.scenario-studio-v1"],
    },
  ];
  assert.equal(
    (await request("POST", check, token, { ...manuscript, library }, 409)).code,
    "STUDIO_DEPENDENCY",
  );
  assert.equal(rule.checks, 0);
  assert.deepEqual(await request("POST", check, token, manuscript), {
    module: moduleId,
    valid: true,
  });
  assert.equal(rule.checks, 1);
  rule.refuse = true;
  for (const path of [check, base])
    assert.equal((await request("POST", path, token, manuscript, 409)).code, "STUDIO_RULE");
  for (const name of ["scenarioDrafts", "scenarioReleases", "tables", "genericTables"])
    assert.equal(await db.collection(name).countDocuments(), 0);
  rule.refuse = false;
  const draft = await request("POST", base, token, manuscript, 201);
  assert.deepEqual(draft.chapters, content.chapters);
  const path = base + "/" + draft.id;
  const publish = (status = 200) =>
    request("POST", path + "/releases", token, { revision: 1 }, status);
  rule.refuse = true;
  assert.equal(
    (await request("PUT", path, token, { ...content, revision: 1 }, 409)).code,
    "STUDIO_RULE",
  );
  assert.equal((await publish(409)).code, "STUDIO_RULE");
  assert.deepEqual(await request("GET", path, token), { draft, releases: [] });
  rule.refuse = false;
  const release = await publish();
  assert.deepEqual(release.chapters, content.chapters);
  rule.refuse = true;
  assert.deepEqual(await publish(), release);
  await assert.rejects(contexts.get(moduleId)!.studio!.initial(author.user, release.id), {
    code: "STUDIO_RULE",
  });
});

test("STU-05: module-owned rooms pin private versions, use live seats and advance independently", async (t) => {
  const { db, request, author, account, contexts, launch } = await serve(t);
  const player = await account("玩家"),
    next = await account("新主持");
  const draft = await request("POST", base, author.token, manuscript, 201);
  const release = await request("POST", `${base}/${draft.id}/releases`, author.token, {
    revision: 1,
  });
  const missing = { code: "STUDIO_NOT_FOUND" };
  await assert.rejects(contexts.get(moduleId)!.studio!.initial(next.user, release.id), missing);
  await assert.rejects(
    contexts.get("other-studio")!.studio!.initial(author.user, release.id),
    missing,
  );
  const a = await launch(release.id, player.user),
    b = await launch(release.id, player.user);
  assert.equal(await db.collection("genericTables").countDocuments(), 0);
  assert.deepEqual(a.scenario, { releaseId: release.id, chapterId: first.id, version: 0 });
  const at = (id: string) => `/tables/${id}/scenario`;
  const read = (token: string, status = 200) => request("GET", at(a.id), token, undefined, status);
  const move = (token: string, status = 200) =>
    request("PATCH", at(a.id), token, { version: 0, chapterId: second.id }, status);
  const studio = contexts.get(moduleId)!.studio!;
  const stale = { status: 409, code: "STUDIO_PROGRESS" };
  const denied = { status: 403, code: "STUDIO_ACCESS" };
  await assert.rejects(studio.current(author.user, a.id), stale);
  await read(player.token, 403);
  await move(author.token, 409);
  assert.deepEqual((await read(author.token)).release, release);
  // Intentionally leave the platform's projection stale, including the old host.
  a.status = "active";
  await assert.rejects(studio.current(author.user, a.id), stale);
  a.started = true;
  a.hostIds = [next.user.id];
  await assert.rejects(studio.current(author.user, a.id), denied);
  await assert.rejects(studio.current(player.user, a.id), denied);
  await assert.rejects(studio.current({ ...author.user, role: "gm" }, a.id), denied);
  for (const id of ["other-studio", "flag-only", "failed-studio"])
    await assert.rejects(contexts.get(id)!.studio!.current(next.user, a.id), missing);
  await read(author.token, 403);
  await move(author.token, 403);
  await move(player.token, 403);
  assert.deepEqual((await read(next.token)).release, release);
  await request("GET", base + "/" + draft.id, next.token, undefined, 404);
  assert.equal((await move(next.token)).version, 1);
  assert.deepEqual(await studio.current(next.user, a.id), {
    releaseId: release.id,
    chapterId: second.id,
    version: 1,
    text: second.text,
    resources: [],
  });
  assert.equal((await move(next.token, 409)).code, "STUDIO_PROGRESS");
  const visible = {
    version: 1,
    chapter: { id: second.id, title: second.title, text: second.text },
  };
  assert.deepEqual(await read(player.token), visible);
  assert.equal((await request("GET", at(b.id), author.token)).chapter.id, first.id);
  b.status = "ended";
  await request("GET", at(b.id), player.token, undefined, 403);
  a.status = "settling";
  await assert.rejects(studio.current(next.user, a.id), stale);
  a.status = "ended";
  await assert.rejects(studio.current(next.user, a.id), stale);
  assert.deepEqual(await read(player.token), visible);
  a.participantIds = [];
  await read(player.token, 403);
  a.createdBy = next.user.id;
  await assert.rejects(studio.current(next.user, a.id), missing);
  await read(next.token, 404);
});

test("SDK current: only public prose and the host's bound resource summaries in chapter order", async (t) => {
  const { request, author, account, contexts, launch } = await serve(t);
  const player = await account("玩家");
  const npc = { id: "keeper", kind: "人物", name: "住客", detail: "带着钥匙" };
  const clue = { id: "key", kind: "线索", name: "钥匙", detail: "房号三" };
  const story = {
    ...manuscript,
    outline: "私有大纲",
    appendix: "私有附录",
    library: [
      clue,
      { ...npc, requires: [`${moduleId}.scenario-studio-v1`] },
      { ...clue, id: "later", name: "其他章节的线索" },
    ],
    chapters: [
      {
        id: first.id,
        title: first.title,
        blocks: [
          { id: "a", kind: "公开描述", text: "天黑了" },
          { id: "b", kind: "主持笔记", text: "门没锁" },
          { id: "c", kind: "人物对白", text: "请进" },
          { id: "d", kind: "演出提示", text: "关灯" },
          { id: "e", kind: "分支选择", text: "进门", target: second.id },
        ],
        resources: [npc.id, clue.id],
        publicResources: [clue.id],
      },
      { ...second, resources: ["later"] },
    ],
  };
  async function publish(token: string) {
    const draft = await request("POST", base, token, story, 201);
    return request("POST", `${base}/${draft.id}/releases`, token, { revision: 1 });
  }
  const release = await publish(author.token);
  const room = await launch(release.id, player.user);
  room.status = "active";
  room.started = true;
  const read = () => contexts.get(moduleId)!.studio!.current(author.user, room.id);
  const text = "天黑了\n\n请进\n\n进门";
  const expected = {
    releaseId: release.id,
    chapterId: first.id,
    version: 0,
    text,
    resources: [npc, clue],
  };
  const snapshot = await read();
  assert.deepEqual(snapshot, expected);
  snapshot.resources[0].detail = "不得写回";
  assert.deepEqual(await read(), expected);
  assert.deepEqual(await request("GET", `/tables/${room.id}/scenario`, player.token), {
    version: 0,
    chapter: { id: first.id, title: first.title, text, resources: [clue] },
  });
  room.scenario.chapterId = randomUUID();
  await assert.rejects(read(), { status: 409, code: "STUDIO_CHAPTER" });
  // Even a matching chapter id in another author's edition must not resolve.
  room.scenario.chapterId = first.id;
  room.scenario.releaseId = (await publish(player.token)).id;
  await assert.rejects(read(), { status: 404, code: "STUDIO_NOT_FOUND" });
});

test("STU-05: a module-managed table installs only its pinned opening map during recruitment", async (t) => {
  const { db, request, author, account, launch, contexts } = await serve(t);
  const player = await account("玩家");
  function map(id: string, name: string) {
    return {
      id,
      kind: "地图",
      name,
      detail: "仅供主持部署",
      setup: {
        scenes: [
          {
            id,
            name,
            width: 2,
            height: 1,
            ground: [0, 0],
            objects: [0, 0],
            rugs: [0, 0],
            props: [0, 0],
            blocked: [0, 0],
          },
        ],
        slots: [],
        variables: [],
        events: [],
        utcOffsetMinutes: 480,
      },
    };
  }
  const story = {
    title: manuscript.title,
    chapters: [
      { ...first, resources: ["gate"] },
      { ...second, resources: ["hall"] },
    ],
    library: [map("gate", "旧门楼"), map("hall", "内厅")],
  };
  const draft = await request("POST", base, author.token, { ...story, module: moduleId }, 201);
  const path = `${base}/${draft.id}`;
  const edition = await request("POST", path + "/releases", author.token, { revision: 1 });
  await request("PUT", path, author.token, {
    ...story,
    revision: 1,
    library: [map("gate", "新门楼"), map("hall", "内厅")],
  });
  const room = await launch(edition.id, player.user);
  const board = `/tables/${room.id}/tactical`;
  const install = (token: string, resourceId: string, status: number, version = 0, revision = 0) =>
    request(
      "PUT",
      board + "-setup",
      token,
      { resourceId, version, revision, bindings: [] },
      status,
    );
  await install(player.token, "gate", 403);
  assert.equal((await install(author.token, "hall", 404)).code, "STUDIO_NOT_FOUND");
  await install(author.token, "gate", 200);
  const installed = await request("GET", board, author.token);
  const events = await request("GET", board + "-events", author.token);
  assert.equal(installed.scenes[0].name, "旧门楼");
  room.status = "active";
  room.started = true;
  assert.deepEqual(await contexts.get(moduleId)!.studio!.current(author.user, room.id), {
    releaseId: edition.id,
    chapterId: first.id,
    version: 0,
    text: first.text,
    resources: [{ id: "gate", kind: "地图", name: "旧门楼", detail: "仅供主持部署" }],
  });
  await install(author.token, "gate", 403, installed.version, events.revision);
  assert.deepEqual(await request("GET", board, author.token), installed);
  assert.equal(await db.collection("genericTables").countDocuments(), 0);
});
