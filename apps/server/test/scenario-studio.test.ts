import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { buildApp } from "../src/app.js";
import diceChat from "../../../examples/modules/dice-chat/index.js";

test("BASE-01: an immutable release serves independent tables and only their current participants", async (t) => {
  const dbName = "triangle_studio_" + randomUUID().replaceAll("-", "");
  const { app, db } = await buildApp({
    mongoUri: process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017",
    dbName,
    logger: false,
    installed: [diceChat],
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
    method: string,
    path: string,
    token: string,
    payload?: object,
    status = 200,
  ) => {
    const r = await app.inject({
      method: method as "GET",
      url: "/api/v1" + path,
      headers: token ? { authorization: "Bearer " + token } : {},
      ...(payload ? { payload } : {}),
    });
    assert.equal(r.statusCode, status, `${method} ${path}: ${r.body}`);
    return status >= 400 ? r.json().error : r.json().data;
  };
  const account = async (displayName: string) =>
    (
      await request(
        "POST",
        "/auth/register",
        "",
        { displayName, email: randomUUID() + "@studio.test", password: "studio-test-pass" },
        201,
      )
    ).token;
  const host = await account("主持"),
    player = await account("玩家");
  const chapters = [
    { id: randomUUID(), title: "牢房", text: "醒来", hostNotes: "未揭露的身份" },
    { id: randomUUID(), title: "现场", text: "发现线索", hostNotes: "真相" },
  ];
  const base = "/scenario-studio";
  const input = { module: "dice-chat", title: "旧旅馆", chapters };
  await request("POST", base, host, { ...input, chapters: [chapters[0], chapters[0]] }, 400);
  await request("POST", base, host, { ...input, module: "ta" }, 409);
  const branchId = randomUUID();
  const longStory = {
    module: "dice-chat",
    title: "迷雾",
    outline: "大纲秘密",
    appendix: "附录秘密",
    chapters: Array.from({ length: 270 }, (_, i) => ({
      id: i === 269 ? branchId : randomUUID(),
      title: `第 ${i + 1} 幕`,
      blocks: [
        { id: "body", kind: "公开描述", text: "雨".repeat(220) },
        { id: "notes", kind: "主持笔记", text: "笔记秘密" },
      ],
    })),
  };
  longStory.chapters[0].blocks.push(
    { id: "act", kind: "演出提示", text: "隐藏演出" },
    { id: "voice", kind: "人物对白", text: "醒了吗？" },
  );
  const structured = {
    ...longStory,
    chapters: longStory.chapters.map((c, i) =>
      i
        ? c
        : {
            ...c,
            blocks: [
              ...c.blocks,
              { id: "cross", kind: "分支选择", text: "向东", target: branchId },
            ],
          },
    ),
  };
  const large = await request("POST", base, host, structured, 201);
  const largePath = `${base}/${large.id}`;
  assert.equal(large.chapters.length, 270);
  assert.equal(
    (await request("GET", largePath, host)).draft.chapters[0].blocks[1].text,
    "笔记秘密",
  );
  await request("GET", largePath, player, undefined, 404);
  const release = await request("POST", largePath + "/releases", host, { revision: 1 });
  const launchLarge = await request(
    "POST",
    "/tables",
    host,
    { module: "dice-chat", title: "迷雾", scenarioReleaseId: release.id },
    201,
  );
  const game = `/tables/${launchLarge.id}`;
  assert.equal(launchLarge.hasScenario, true);
  await request("POST", game + "/join", player, {});
  assert.equal((await request("GET", game, player)).hasScenario, false);
  await request("POST", game + "/start", host, {});
  assert.equal((await request("GET", game, player)).hasScenario, true);
  const view = await request("GET", game + "/scenario", player);
  assert.deepEqual(view, {
    version: 0,
    chapter: {
      id: structured.chapters[0].id,
      title: "第 1 幕",
      text: "雨".repeat(220) + "\n\n醒了吗？\n\n向东",
    },
  });
  await request("PATCH", game + "/scenario", host, { chapterId: branchId, version: 0 });
  assert.equal((await request("GET", game + "/scenario", player)).chapter.title, "第 270 幕");
  await request("POST", game + "/end", host, {});
  const draft = await request("POST", base, host, input, 201);
  const path = base + "/" + draft.id;
  assert.deepEqual(await request("GET", base, player), []);
  await request("GET", path, player, undefined, 404);
  const publish = (revision: number) => request("POST", path + "/releases", host, { revision });
  const [first, again] = await Promise.all([publish(1), publish(1)]);
  assert.equal(first.id, again.id);
  const launch = {
    module: "dice-chat",
    title: "甲",
    scenarioReleaseId: first.id,
    operationId: randomUUID(),
  };
  await request("POST", "/tables", player, launch, 404);
  const a = await request("POST", "/tables", host, launch, 201);
  assert.equal((await request("POST", "/tables", host, launch)).id, a.id);
  const table = "/tables/" + a.id;
  const state = table + "/scenario";
  await request("POST", table + "/join", player, {});
  await request("GET", state, player, undefined, 403);
  await request("POST", table + "/start", host, {});
  const move = { chapterId: chapters[1].id, version: 0 };
  await request("PATCH", state, player, move, 403);
  await request("PATCH", state, host, { ...move, chapterId: randomUUID() }, 409);
  assert.equal((await request("PATCH", state, host, move)).version, 1);
  await request("PATCH", state, host, move, 409);
  assert.deepEqual(await request("GET", state, player), {
    version: 1,
    chapter: { id: chapters[1].id, title: "现场", text: "发现线索" },
  });
  const edit = { title: "改稿", revision: 1, chapters: [{ ...chapters[0], text: "新开场" }] };
  await request("PUT", path, player, edit, 404);
  await request("PUT", path, host, edit);
  await request("PUT", path, host, edit, 409);
  const second = await publish(2);
  assert.notEqual(first.id, second.id);
  assert.deepEqual(await publish(1), first);
  assert.equal((await request("GET", path, host)).releases.length, 2);
  const history = `${base}/releases?module=dice-chat&draftId=${draft.id}`;
  const editions = await request("GET", history, host);
  assert.deepEqual(
    editions.items.map((r: { id: string }) => r.id),
    [second.id, first.id],
  );
  for (const [index, release] of [second, first].entries()) {
    const { publishedAt, ...summary } = editions.items[index];
    assert.equal(new Date(publishedAt).toISOString(), publishedAt);
    assert.deepEqual(summary, {
      id: release.id,
      draftId: draft.id,
      module: "dice-chat",
      title: index === 0 ? "改稿" : "旧旅馆",
      revision: index === 0 ? 2 : 1,
      firstChapterTitle: "牢房",
    });
  }
  assert.deepEqual(await request("GET", history, player), { items: [] });
  await request("POST", "/tables", host, { ...launch, scenarioReleaseId: second.id }, 409);
  for (const [release, opening] of [
    [first, "醒来"],
    [second, "新开场"],
  ]) {
    const other = await request(
      "POST",
      "/tables",
      host,
      { ...launch, scenarioReleaseId: release.id, operationId: randomUUID() },
      201,
    );
    const progress = await request("GET", `/tables/${other.id}/scenario`, host);
    assert.equal(progress.version, 0);
    assert.equal(progress.release.id, release.id);
    assert.equal(progress.chapter.text, opening);
    // Cancelling recruitment must not disclose the opening to people who never played.
    const cancelled = `/tables/${other.id}`;
    await request("POST", cancelled + "/join", player, {});
    await request("POST", cancelled + "/end", host, {});
    assert.equal((await request("GET", cancelled, player)).hasScenario, false);
    await request("GET", cancelled + "/scenario", player, undefined, 403);
    assert.deepEqual(await request("GET", cancelled + "/scenario", host), progress);
  }
  const resumed = await request("GET", state, host);
  assert.equal(resumed.release.id, first.id);
  assert.equal(resumed.chapter.id, chapters[1].id);
  assert.ok(!JSON.stringify(await request("GET", "/tables", player)).includes(first.id));
  await request("POST", table + "/end", host, {});
  assert.equal((await request("GET", table, player)).hasScenario, true);
  assert.equal((await request("GET", state, player)).chapter.id, chapters[1].id);
  await request("PATCH", state, host, { ...move, version: 1 }, 409);
  assert.deepEqual(await request("GET", state, host), resumed);
});
