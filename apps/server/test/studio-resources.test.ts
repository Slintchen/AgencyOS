import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { type TestContext } from "node:test";
import diceChat from "../../../examples/modules/dice-chat/index.js";
import { buildApp } from "../src/app.js";
import { scenarioRequests } from "../src/platform/scenario-studio.js";
import type { TacticalSetup } from "../src/platform/tactical-setup.js";

const clue = { id: "key", kind: "线索", name: "钥匙", detail: "上面刻着三号。" };
const opening = { id: randomUUID(), title: "雨夜", text: "看见一扇门。", hostNotes: "门没锁。" };
const npc = { id: "keeper", kind: "人物", name: "旅店主人", detail: "他偷了钥匙。" };
const map = { id: "plan", kind: "地图", name: "旅店图", detail: "前台在左边。" };
const setup: TacticalSetup = {
  scenes: [
    {
      id: "hall",
      name: "隐藏的后厅",
      width: 2,
      height: 1,
      ground: [0, 0],
      objects: [0, 0],
      rugs: [0, 0],
      props: [0, 0],
      blocked: [0, 0],
      pawns: [{ id: "guard", name: "警卫", x: 1, y: 0, hidden: true, portrait: 0 }],
    },
  ],
  slots: [{ id: "guest", name: "客人", scene: "hall", x: 0, y: 0 }],
  variables: [
    { id: "secret", scope: "scene", scene: "hall", name: "钥匙位置", type: "int", initialValue: 2 },
  ],
  events: [
    {
      id: "arrival",
      title: "进门",
      secretNotes: "警卫盯着客人",
      audience: { kind: "host" },
      triggers: [{ id: "begin", type: "manual" }],
      steps: [
        {
          id: "if",
          kind: "condition",
          branches: [
            {
              id: "present",
              condition: { op: "players_in_scene", scene: "hall" },
              steps: [
                {
                  id: "turn",
                  kind: "tactical_action",
                  action: { op: "face", id: "guard", facing: 1 },
                },
              ],
            },
          ],
        },
      ],
    },
  ],
  utcOffsetMinutes: 480,
};
const moduleId = "dice-chat";
const manuscript = { module: moduleId, title: "旅店", chapters: [opening] };
const base = "/scenario-studio";

async function serve(t: TestContext, module = diceChat) {
  const dbName = "studio_resources_" + randomUUID().replaceAll("-", "");
  const { app, db, tables, studio } = await buildApp({
    dbName,
    mongoUri: process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017",
    logger: false,
    installed: [module],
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
    const response = await app.inject({
      method,
      url: "/api/v1" + path,
      headers: token ? { authorization: "Bearer " + token } : {},
      ...(payload ? { payload } : {}),
    });
    assert.equal(response.statusCode, status, `${method} ${path}: ${response.body.slice(0, 400)}`);
    return status >= 400 ? response.json().error : response.json().data;
  };
  const account = (displayName: string) =>
    request(
      "POST",
      "/auth/register",
      "",
      {
        email: randomUUID() + "@studio.test",
        displayName,
        password: "studio-test-pass",
      },
      201,
    );
  const { token: host, user } = await account("作者");
  return { request, host, account, db, tables, studio, author: user.id };
}

test("STU-02: one dependency per line; local preview fields never enter a private release", () => {
  const create = scenarioRequests["POST /scenario-studio"];
  for (const extra of [
    { requires: ["dice.v1\ntables.generic-v1"] },
    { requires: ["dice.v1\rtables.generic-v1"] },
    { requires: [" dice.v1"] },
    { id: " " },
    { image: "private" },
  ]) {
    const input = { ...manuscript, library: [{ ...clue, ...extra }] };
    assert.equal(create.safeParse(input).success, false, JSON.stringify(extra));
  }
});

test("STU-02: missing links, unsupported dependencies and invalid maps cannot replace a draft", async (t) => {
  const { request, host } = await serve(t);
  const draft = await request("POST", base, host, { ...manuscript, library: [clue] }, 201);
  const path = `${base}/${draft.id}`;
  const edit = { title: "误改", revision: 1, chapters: [opening] };
  for (const invalid of [
    edit,
    { ...edit, library: [clue, clue] },
    { ...edit, library: [{ ...clue, setup }] },
    { ...edit, library: [{ ...clue, requires: ["dice.v1", "dice.v1"] }] },
    { ...edit, library: [clue], chapters: [{ ...opening, resources: ["key", "key"] }] },
    { ...edit, library: [clue], chapters: [{ ...opening, publicResources: ["key"] }] },
    {
      ...edit,
      library: [clue],
      chapters: [{ ...opening, resources: ["key"], publicResources: ["key", "key"] }],
    },
  ]) {
    const error = await request("PUT", path, host, invalid, 400);
    assert.equal(error.code, "STUDIO_RESOURCE");
  }
  const missing = await request(
    "PUT",
    path,
    host,
    {
      ...edit,
      library: [],
      chapters: [{ ...opening, resources: ["lost"] }],
    },
    400,
  );
  assert.equal(missing.code, "STUDIO_RESOURCE");
  assert.match(missing.message, /雨夜.*lost/);
  const unavailable = await request(
    "PUT",
    path,
    host,
    {
      ...edit,
      library: [{ ...clue, requires: ["plugin.not-installed"] }],
    },
    409,
  );
  assert.equal(unavailable.code, "STUDIO_DEPENDENCY");
  assert.match(unavailable.message, /钥匙.*plugin\.not-installed/);
  const unbound = structuredClone(setup);
  unbound.scenes[0].pawns = [];
  const badMap = await request(
    "PUT",
    path,
    host,
    {
      ...edit,
      library: [{ ...map, setup: unbound }],
    },
    409,
  );
  assert.equal(badMap.code, "TACTICAL_RULE");
  assert.match(badMap.message, /旅店图.*guard/);
  assert.deepEqual((await request("GET", path, host)).draft, draft);
  const cleared = await request("PUT", path, host, { ...edit, library: [] });
  assert.deepEqual(cleared.library, []);
  assert.equal(cleared.revision, 2);
  const stale = await request("PUT", path, host, { ...edit, library: [clue] }, 409);
  assert.equal(stale.code, "STUDIO_REVISION");
});

test("STU-02: a dependency must still be available on the selected module at publish and bind", async (t) => {
  const plugin = "dice-chat.extra-clues";
  const capabilities = [...diceChat.capabilities, plugin];
  const { request, host } = await serve(t, { ...diceChat, capabilities });
  const create = (requires: string[], status: number) =>
    request("POST", base, host, { ...manuscript, library: [{ ...clue, requires }] }, status);
  // This capability is installed on the server, but belongs to a different module.
  assert.equal((await create(["coc7.music"], 409)).code, "STUDIO_DEPENDENCY");
  const draft = await create([plugin], 201);
  const path = `${base}/${draft.id}`;
  const publish = (status: number) =>
    request("POST", path + "/releases", host, { revision: 1 }, status);
  capabilities.pop();
  assert.equal((await publish(409)).code, "STUDIO_DEPENDENCY");
  assert.deepEqual((await request("GET", path, host)).releases, []);
  capabilities.push(plugin);
  const { id } = await publish(200);
  capabilities.pop();
  const table = { module: moduleId, title: "试跑", scenarioReleaseId: id };
  assert.equal((await request("POST", "/tables", host, table, 409)).code, "STUDIO_DEPENDENCY");
});

test("STU-02: the same NPC and map are scoped to the pinned edition, current chapter and current host", async (t) => {
  const { request, host, account, tables, studio, author } = await serve(t);
  const { token: player } = await account("住客");
  const successor = await account("接任主持");
  const library = [
    clue,
    npc,
    { ...map, setup, requires: ["tables.tactical-setup-v1", "dice-chat.scenario-studio-v1"] },
  ];
  const next = {
    id: randomUUID(),
    title: "后厅",
    blocks: [
      { id: "body", kind: "公开描述", text: "后厅到了。" },
      { id: "secret", kind: "主持笔记", text: "有人在跟踪。" },
    ],
    resources: ["plan", "keeper", "key"],
    publicResources: ["key", "plan"],
  };
  const chapters = [{ ...opening, resources: ["keeper", "key"], publicResources: ["key"] }, next];
  const draft = await request("POST", base, host, { ...manuscript, chapters, library }, 201);
  const path = `${base}/${draft.id}`;
  const publish = () => request("POST", path + "/releases", host, { revision: 1 });
  const release = await publish();
  assert.deepEqual(release.library, library);
  assert.deepEqual(release.chapters[1].resources, ["plan", "keeper", "key"]);
  await request("PUT", path, host, {
    revision: 1,
    title: "改稿",
    chapters: [opening],
    library: [],
  });
  assert.deepEqual(await publish(), release);
  const table = await request(
    "POST",
    "/tables",
    host,
    {
      module: moduleId,
      title: "试跑",
      scenarioReleaseId: release.id,
    },
    201,
  );
  const at = `/tables/${table.id}`;
  const scenario = at + "/scenario";
  const readMap = (id: string) =>
    studio.loadChapterSetup(successor.user.id, table.id, moduleId, id);
  const missing = { status: 404, code: "STUDIO_NOT_FOUND" };
  await assert.rejects(studio.loadChapterSetup(author, table.id, moduleId, "plan"), missing);
  await assert.rejects(readMap("plan"), { status: 403, code: "STUDIO_ACCESS" });
  await request("POST", at + "/join", player, {});
  await request("GET", scenario, player, undefined, 403);
  assert.deepEqual((await request("GET", scenario, host)).release, release);
  await request("POST", at + "/start", host, {});
  assert.deepEqual(await request("GET", scenario, player), {
    version: 0,
    chapter: { id: opening.id, title: "雨夜", text: "看见一扇门。", resources: [clue] },
  });
  assert.equal(await tables.module(moduleId)!.transferHost(table.id, successor.user), "moved");
  await request("GET", scenario, host, undefined, 403);
  const advance = { version: 0, chapterId: next.id };
  await request("PATCH", scenario, host, advance, 403);
  const state = await request("PATCH", scenario, successor.token, advance);
  assert.deepEqual(state.release, release);
  await request("GET", path, successor.token, undefined, 404);
  const visible = {
    version: 1,
    chapter: { id: next.id, title: "后厅", text: "后厅到了。", resources: [map, clue] },
  };
  assert.deepEqual(await request("GET", scenario, player), visible);
  await assert.rejects(readMap("keeper"), missing);
  await assert.rejects(studio.loadChapterSetup(author, table.id, "ta", "plan"), missing);
  await assert.rejects(studio.loadChapterSetup(author, table.id, moduleId, "plan"), {
    status: 403,
  });
  const local = await readMap("plan");
  assert.deepEqual(local, setup);
  local.scenes[0].ground[0] = 9;
  assert.deepEqual(await readMap("plan"), setup);
  await request("POST", at + "/end", successor.token, {});
  await request("PATCH", scenario, successor.token, { version: 1, chapterId: opening.id }, 409);
  assert.deepEqual(await request("GET", scenario, player), visible);
});
