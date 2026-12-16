import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createHash } from "node:crypto";
import { buildApp } from "../src/app.js";
import type { ArchiveData, ArchiveRecord } from "../src/ta/archives.js";
import { hashPassword, type UserDoc } from "../src/platform/accounts.js";

test("档案：权限前置、本人代码授权、模糊检索与分页计数", { timeout: 60000 }, async () => {
  const make = (
    id: string,
    title: string,
    markdown: string,
    visibility: ArchiveRecord["visibility"] = "public",
    source: ArchiveRecord["source"] = "yuque",
    code: string | null = null,
  ): ArchiveRecord => ({
    id,
    title,
    markdown,
    visibility,
    source,
    code,
    category: code
      ? "playwall"
      : source === "legacy"
        ? "legacy"
        : visibility === "gm"
          ? "gm"
          : "rules",
    categoryLabel: "测试分类",
    path: ["三角机构"],
    headings: ["正文"],
    recommendedAfterFirstMission: false,
    sourceInfo: {
      title: "固定测试译本",
      url: "https://www.yuque.com/example/" + id,
      capturedAt: new Date().toISOString(),
      sha256: createHash("sha256").update(markdown).digest("hex"),
      sourceId: id,
    },
  });
  const records = [
    make("YQ.001", "现实改写请求", "# 申请流程\n\n提交现实改写请求时，请说明您期望改变什么事实。"),
    make("YQ.002", "使用四面骰子", "# 骰子\n\n掷出六枚四面骰子，统计结果为 3 的骰子。"),
    make("YQ.003", "角色素质", "# 素质\n\n精准、决心、力量。"),
    make("YQ.004", "秘密档案", "# 总经理\n\n绝密暗号紫晶蝴蝶，只能总经理阅读。", "gm"),
    make("YQ.005", "H4", "# 特殊能力\n\n隐藏关键词银色独角兽。", "playwall", "yuque", "H4"),
    make("YQ.006", "任务报告", "# 任务报告\n\n每位参与者应当分别提交任务报告。"),
    make("TA.018", "旧译投骰流程", "# 旧译\n\n旧译补充档案仅供GM。", "gm", "legacy"),
    make("TA.119", "旧译 B1", "# 旧译 B1\n\n缺译受限关键词青铜候鸟。", "playwall", "legacy", "B1"),
    make("TA.184", "旧译 H4", "# 旧译 H4\n\n已被新译替代的受限内容。", "playwall", "legacy", "H4"),
  ];
  const fixture: ArchiveData = {
    records,
    aliases: [{ label: "现实改写请求", aliases: ["请求机构", "现实修改申请"] }],
    source: {
      title: "固定测试译本",
      url: "https://www.yuque.com/example",
      capturedAt: new Date().toISOString(),
    },
  };
  const dbName = `triangle_archives_test_${randomUUID().replaceAll("-", "")}`;
  const { app, db } = await buildApp({
    mongoUri: process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017",
    dbName,
    logger: false,
    taOpenHeadquarters: true,
    archiveData: fixture,
  });
  const req = (path: string, token?: string) =>
    app.inject({
      method: "GET",
      url: "/api/v1" + path,
      headers: token ? { authorization: `Bearer ${token}` } : {},
    });
  const result = (response: any, status = 200) => {
    assert.equal(response.statusCode, status, response.body);
    return response.json().data;
  };
  try {
    assert.equal((await req("/archives")).statusCode, 401);
    const register = async (email: string) =>
      (
        await app.inject({
          method: "POST",
          url: "/api/v1/auth/register",
          payload: { email, displayName: email, password: "archive-password-2026" },
        })
      ).json().data;
    const a = await register("a@archives.test"),
      b = await register("b@archives.test");
    const gmId = randomUUID();
    await db.collection<UserDoc>("users").insertOne({
      _id: gmId,
      email: "gm@archives.test",
      displayName: "总经理",
      role: "gm",
      passwordHash: await hashPassword("archive-password-2026"),
      createdAt: new Date(),
    });
    const gm = (
      await app.inject({
        method: "POST",
        url: "/api/v1/auth/login",
        payload: { email: "gm@archives.test", password: "archive-password-2026" },
      })
    ).json().data;
    const first = await req("/archives?scope=all&role=gm&limit=2", a.token);
    assert.equal(first.headers["cache-control"], "private, no-store");
    let page = result(first);
    assert.equal(page.total, 4);
    assert.equal(page.items.length, 2);
    assert.equal(
      page.categories.reduce((sum: number, category: any) => sum + category.count, 0),
      4,
    );
    assert.ok(
      page.items.every((item: any) => item.visibility === "public" && !("markdown" in item)),
    );
    assert.equal(result(await req("/archives?offset=2&limit=2", a.token)).items[0].id, "YQ.003");
    assert.equal((await req("/archives/YQ.004", a.token)).statusCode, 404);
    assert.equal((await req("/archives/TA.018", a.token)).statusCode, 404);
    for (const query of ["绝密暗号紫晶蝴蝶", "秘密档案", "银色独角兽"]) {
      const path = "/archives/search?q=" + encodeURIComponent(query);
      page = result(await req(path, a.token));
      assert.equal(page.total, 0);
      assert.deepEqual(page.items, []);
      assert.equal(result(await req("/archives?q=" + encodeURIComponent(query), a.token)).total, 0);
    }
    assert.equal(result(await req("/archives", gm.token)).total, 9);
    assert.equal(result(await req("/archives/TA.018", gm.token)).sourceInfo.sourceId, "TA.018");
    assert.ok(
      result(
        await req("/archives/search?q=" + encodeURIComponent("紫晶蝴蝶"), gm.token),
      ).items.some((i: any) => i.id === "YQ.004"),
    );
    assert.equal(
      result(await req("/archives/search?q=" + encodeURIComponent("请求机构"), a.token)).items[0]
        .id,
      "YQ.001",
    );
    assert.equal(
      result(await req("/archives/search?q=xianshigaixie", a.token)).items[0].id,
      "YQ.001",
    );
    assert.equal(result(await req("/archives/search?q=rwbg", a.token)).items[0].id, "YQ.006");
    assert.equal(
      result(await req("/archives/search?q=" + encodeURIComponent("四面 色子"), a.token)).items[0]
        .id,
      "YQ.002",
    );
    assert.equal(
      result(await req("/archives/search?q=" + encodeURIComponent("骰子 使用"), a.token)).items[0]
        .id,
      "YQ.002",
    );
    assert.equal(
      result(await req("/archives/search?q=" + encodeURIComponent("骰子使用"), a.token)).items[0]
        .id,
      "YQ.002",
    );
    // A grant is read freshly for each request and never grants another employee access.
    await db
      .collection("characters")
      .updateOne({ ownerId: a.user.id }, { $addToSet: { unlockedCodes: "H4" } });
    page = result(await req("/archives", a.token));
    assert.equal(page.total, 5);
    assert.equal(page.items.find((item: any) => item.id === "YQ.005").visibility, "authorized");
    assert.ok(page.items.every((item: any) => item.id !== "TA.184"));
    assert.equal((await req("/archives/TA.184", a.token)).statusCode, 404);
    assert.equal(result(await req("/archives/YQ.005", a.token)).markdown, records[4].markdown);
    assert.equal(
      result(await req("/archives/search?q=" + encodeURIComponent("银色独角兽"), a.token)).total,
      1,
    );
    assert.equal(
      result(await req("/archives/search?q=" + encodeURIComponent("银色独角兽"), b.token)).total,
      0,
    );
    assert.equal((await req("/archives/YQ.005", b.token)).statusCode, 404);
    assert.equal(
      result(await req("/archives/search?q=" + encodeURIComponent("青铜候鸟"), a.token)).total,
      0,
    );
    await db
      .collection("characters")
      .updateOne({ ownerId: a.user.id }, { $addToSet: { unlockedCodes: "B1" } });
    assert.equal(result(await req("/archives/TA.119", a.token)).visibility, "authorized");
    assert.equal(
      result(await req("/archives/search?q=" + encodeURIComponent("青铜候鸟"), a.token)).total,
      1,
    );
    assert.equal((await req("/archives/TA.119", b.token)).statusCode, 404);
    await db
      .collection("characters")
      .updateOne({ ownerId: a.user.id }, { $pull: { unlockedCodes: "H4" } as any });
    assert.equal((await req("/archives/YQ.005", a.token)).statusCode, 404);
    assert.equal(
      (await req("/archives/search?q=" + encodeURIComponent("a".repeat(101)), a.token)).statusCode,
      400,
    );
    assert.equal((await req("/archives/search?limit=21", a.token)).statusCode, 400);
    const doc = result(await req("/archives/YQ.001", a.token));
    assert.equal(doc.sourceInfo.url, "https://www.yuque.com/example/YQ.001");
    assert.equal(doc.markdown, records[0].markdown);
  } finally {
    assert.equal(db.databaseName, dbName);
    await db.dropDatabase();
    await app.close();
  }
});
