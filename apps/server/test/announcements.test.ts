import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { buildApp } from "../src/app.js";
import { hashPassword, type UserDoc } from "../src/platform/accounts.js";

test(
  "公告：GM 发布、重要置顶、员工独立确认、重试去重、分页与重启恢复",
  { timeout: 60000 },
  async () => {
    const dbName = `triangle_announcements_test_${randomUUID().replaceAll("-", "")}`;
    const options = {
      mongoUri: process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017",
      dbName,
      logger: false,
      taOpenHeadquarters: true,
    };
    let { app, db } = await buildApp(options);
    const request = (method: string, path: string, token?: string, payload?: unknown) =>
      app.inject({
        method: method as any,
        url: "/api/v1" + path,
        headers: token ? { authorization: `Bearer ${token}` } : {},
        ...(payload === undefined ? {} : { payload: payload as any }),
      });
    const data = (r: any, status = 200) => {
      assert.equal(r.statusCode, status, r.body);
      return r.json().data;
    };
    try {
      const password = "announcement-test-2026";
      const register = async (email: string) =>
        data(
          await request("POST", "/auth/register", undefined, {
            email,
            displayName: email,
            password,
          }),
          201,
        );
      const a = await register("a@notice.test"),
        b = await register("b@notice.test");
      await db.collection<UserDoc>("users").insertOne({
        _id: randomUUID(),
        email: "gm@notice.test",
        displayName: "总经理",
        role: "gm",
        passwordHash: await hashPassword(password),
        createdAt: new Date(),
      });
      const gm = data(
        await request("POST", "/auth/login", undefined, { email: "gm@notice.test", password }),
      );
      const important = {
        operationId: randomUUID(),
        title: "归岗通知",
        content: "<script>只作为纯文本保存</script>",
        level: "important",
      };
      assert.equal((await request("GET", "/announcements")).statusCode, 401);
      assert.equal((await request("POST", "/announcements", a.token, important)).statusCode, 403);
      const first = data(await request("POST", "/announcements", gm.token, important), 201);
      const second = data(
        await request("POST", "/announcements", gm.token, {
          ...important,
          operationId: randomUUID(),
          title: "第二项重要事项",
        }),
        201,
      );
      const normal = data(
        await request("POST", "/announcements", gm.token, {
          ...important,
          operationId: randomUUID(),
          title: "今日菜单",
          level: "normal",
        }),
        201,
      );
      const list = data(await request("GET", "/announcements", a.token));
      assert.equal(list.total, 3);
      assert.deepEqual(
        list.items.map((n: any) => n.id),
        [second.id, first.id, normal.id],
      );
      assert.equal(list.items[1].content, important.content);
      assert.equal("requestHash" in list.items[0], false);
      assert.equal(
        data(await request("GET", "/announcements?offset=1&limit=1", a.token)).items[0].id,
        first.id,
      );
      assert.equal(data(await request("GET", "/announcements/pending", a.token)).items.length, 2);
      assert.equal((await request("GET", "/announcements/pending", gm.token)).statusCode, 403);
      const ack = await Promise.all([
        request("POST", `/announcements/${first.id}/acknowledge`, a.token, {}),
        request("POST", `/announcements/${first.id}/acknowledge`, a.token, {}),
      ]);
      ack.forEach((r) => assert.equal(data(r).acknowledged, true));
      assert.equal(await db.collection("announcementReceipts").countDocuments(), 1);
      assert.equal(
        data(await request("GET", "/announcements/pending", a.token)).items[0].id,
        second.id,
      );
      assert.equal(data(await request("GET", "/announcements/pending", b.token)).items.length, 2);
      assert.equal(
        (await request("POST", `/announcements/${normal.id}/acknowledge`, a.token, {})).statusCode,
        404,
      );
      assert.equal(
        (await request("POST", `/announcements/${randomUUID()}/acknowledge`, a.token, {}))
          .statusCode,
        404,
      );
      assert.equal(
        (await request("POST", `/announcements/${first.id}/acknowledge`, gm.token, {})).statusCode,
        403,
      );
      assert.equal(data(await request("POST", "/announcements", gm.token, important)).id, first.id);
      assert.equal(
        (await request("POST", "/announcements", gm.token, { ...important, title: "另一个公告" }))
          .statusCode,
        409,
      );
      assert.equal(
        (
          await request("POST", "/announcements", gm.token, {
            ...important,
            operationId: randomUUID(),
            title: " ",
          })
        ).statusCode,
        400,
      );
      assert.equal(
        (
          await request("POST", "/announcements", gm.token, {
            ...important,
            operationId: randomUUID(),
            level: "emergency",
          })
        ).statusCode,
        400,
      );
      await app.close();
      ({ app, db } = await buildApp(options));
      assert.deepEqual(
        data(await request("GET", "/announcements/pending", a.token)).items.map((n: any) => n.id),
        [second.id],
      );
      data(await request("POST", `/announcements/${second.id}/acknowledge`, a.token, {}));
      assert.equal(data(await request("GET", "/announcements/pending", a.token)).items.length, 0);
      assert.equal(data(await request("GET", "/announcements", a.token)).total, 3);
      const newcomer = await register("new@notice.test");
      assert.equal(
        data(await request("GET", "/announcements/pending", newcomer.token)).items.length,
        2,
      );
    } finally {
      assert.equal(db.databaseName, dbName);
      await db.dropDatabase();
      await app.close();
    }
  },
);
