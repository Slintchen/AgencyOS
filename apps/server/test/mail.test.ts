import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { buildApp } from "../src/app.js";
import { hashPassword, type UserDoc } from "../src/platform/accounts.js";

test(
  "内部邮件：私人权限、GM 全员快照、独立已读、幂等投递、分页与重启恢复",
  { timeout: 60000 },
  async () => {
    const dbName = `triangle_mail_test_${randomUUID().replaceAll("-", "")}`;
    const options = {
      mongoUri: process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017",
      dbName,
      logger: false,
      taOpenHeadquarters: true,
    };
    let { app, db } = await buildApp(options);
    const request = (method: string, url: string, token?: string, payload?: unknown) =>
      app.inject({
        method: method as any,
        url: "/api/v1" + url,
        headers: token ? { authorization: `Bearer ${token}` } : {},
        ...(payload === undefined ? {} : { payload: payload as any }),
      });
    const data = (r: any, status = 200) => {
      assert.equal(r.statusCode, status, r.body);
      return r.json().data;
    };
    try {
      const password = "mail-test-password-2026";
      const register = async (email: string) =>
        data(
          await request("POST", "/auth/register", undefined, {
            email,
            displayName: email.split("@")[0],
            password,
          }),
          201,
        );
      const a = await register("a@mail.test"),
        b = await register("b@mail.test"),
        c = await register("c@mail.test");
      for (const email of ["gm@mail.test", "other-gm@mail.test"])
        await db.collection<UserDoc>("users").insertOne({
          _id: randomUUID(),
          email,
          displayName: email,
          role: "gm",
          passwordHash: await hashPassword(password),
          createdAt: new Date(),
        });
      const gm = data(
        await request("POST", "/auth/login", undefined, { email: "gm@mail.test", password }),
      );
      const otherGm = data(
        await request("POST", "/auth/login", undefined, { email: "other-gm@mail.test", password }),
      );
      assert.equal((await request("GET", "/mail")).statusCode, 401);
      const contacts = data(await request("GET", "/mail/contacts", a.token));
      assert.equal(contacts.length, 5);
      assert.ok(contacts.every((u: any) => !("email" in u) && !("passwordHash" in u)));
      const letter = {
        operationId: randomUUID(),
        recipientIds: [b.user.id],
        subject: "异常咖啡机",
        body: "<script>保持原文，不执行。</script>\n请协助调查。",
      };
      const sent = data(await request("POST", "/mail", a.token, letter), 201);
      assert.equal(sent.sender.id, a.user.id);
      assert.equal(sent.body, letter.body);
      assert.equal(data(await request("GET", "/mail?box=sent", a.token)).total, 1);
      assert.equal(data(await request("GET", "/mail", b.token)).unreadCount, 1);
      for (const token of [c.token, gm.token, otherGm.token])
        assert.equal((await request("GET", `/mail/${sent.id}`, token)).statusCode, 404);
      assert.equal((await request("PATCH", `/mail/${sent.id}/read`, a.token, {})).statusCode, 404);
      assert.equal(data(await request("PATCH", `/mail/${sent.id}/read`, b.token, {})).isRead, true);
      assert.equal(data(await request("GET", "/mail", b.token)).unreadCount, 0);
      assert.equal(data(await request("POST", "/mail", a.token, letter)).id, sent.id);
      assert.equal(
        (await request("POST", "/mail", a.token, { ...letter, body: "变更正文" })).statusCode,
        409,
      );
      assert.equal(
        (
          await request("POST", "/mail", a.token, {
            ...letter,
            operationId: randomUUID(),
            audience: "all",
            recipientIds: [],
          })
        ).statusCode,
        403,
      );
      assert.equal(
        (
          await request("POST", "/mail", a.token, {
            ...letter,
            operationId: randomUUID(),
            recipientIds: [b.user.id, c.user.id],
          })
        ).statusCode,
        400,
      );
      assert.equal(
        (
          await request("POST", "/mail", a.token, {
            ...letter,
            operationId: randomUUID(),
            recipientIds: [randomUUID()],
          })
        ).statusCode,
        400,
      );
      assert.equal(
        (
          await request("POST", "/mail", a.token, {
            ...letter,
            operationId: randomUUID(),
            subject: "  ",
          })
        ).statusCode,
        400,
      );
      assert.equal(
        (
          await request("POST", "/mail", a.token, {
            ...letter,
            operationId: randomUUID(),
            sender: { id: gm.user.id },
          })
        ).statusCode,
        400,
      );
      const bulletin = {
        operationId: randomUUID(),
        audience: "all",
        recipientIds: [],
        subject: "机构通知",
        body: "明天准时上班。",
      };
      const parallel = await Promise.all([
        request("POST", "/mail", gm.token, bulletin),
        request("POST", "/mail", gm.token, bulletin),
      ]);
      assert.ok(parallel.every((r) => [200, 201].includes(r.statusCode)));
      const notice = parallel[0].json().data;
      assert.equal(parallel[1].json().data.id, notice.id);
      assert.equal(notice.recipients.length, 3);
      for (const u of [a, b, c])
        assert.equal(data(await request("GET", "/mail", u.token)).unreadCount, 1);
      data(await request("PATCH", `/mail/${notice.id}/read`, a.token, {}));
      assert.equal(data(await request("GET", "/mail", a.token)).unreadCount, 0);
      assert.equal(data(await request("GET", "/mail", b.token)).unreadCount, 1);
      assert.equal(data(await request("GET", "/mail", otherGm.token)).total, 0);
      const newcomer = await register("new@mail.test");
      assert.equal(data(await request("GET", "/mail", newcomer.token)).total, 0);
      assert.equal(data(await request("POST", "/mail", gm.token, bulletin)).recipients.length, 3);
      const page1 = data(await request("GET", "/mail?limit=1", b.token)),
        page2 = data(await request("GET", "/mail?limit=1&offset=1", b.token));
      assert.equal(page1.total, 2);
      assert.equal(page1.items.length, 1);
      assert.notEqual(page1.items[0].id, page2.items[0].id);
      assert.equal("body" in page1.items[0], false);
      await app.close();
      ({ app, db } = await buildApp(options));
      assert.equal(data(await request("GET", `/mail/${sent.id}`, b.token)).body, letter.body);
      assert.equal(data(await request("GET", `/mail/${sent.id}`, b.token)).isRead, true);
      assert.equal(await db.collection("internalMail").countDocuments(), 2);
    } finally {
      assert.equal(db.databaseName, dbName);
      await db.dropDatabase();
      await app.close();
    }
  },
);
