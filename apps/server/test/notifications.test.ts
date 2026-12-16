import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { MongoClient } from "mongodb";
import { io, type Socket } from "socket.io-client";
import { buildApp } from "../src/app.js";
import { hashPassword, type UserDoc } from "../src/platform/accounts.js";

type Note = {
  id: string;
  kind: "mail" | "announcement";
  sourceId: string;
  title: string;
  actor: { id: string; displayName: string };
  level: string | null;
  createdAt: string;
};

test(
  "通知：新邮件与公告只推送给收件人，离线积压按时间排列，展示回报幂等且不越权",
  { timeout: 60000 },
  async () => {
    const dbName = `triangle_notification_test_${randomUUID().replaceAll("-", "")}`;
    const { app, db } = await buildApp({
      mongoUri: process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017",
      dbName,
      logger: false,
      taOpenHeadquarters: true,
    });
    const sockets: Socket[] = [];
    try {
      const address = await app.listen({ host: "127.0.0.1", port: 0 });
      const request = async (method: string, path: string, token?: string, payload?: unknown) => {
        const response = await fetch(`${address}/api/v1${path}`, {
          method,
          headers: {
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...(payload !== undefined ? { "Content-Type": "application/json" } : {}),
          },
          ...(payload !== undefined ? { body: JSON.stringify(payload) } : {}),
        });
        const text = await response.text();
        return { status: response.status, body: text, json: () => JSON.parse(text) };
      };
      const data = (r: Awaited<ReturnType<typeof request>>, status = 200) => {
        assert.equal(r.status, status, r.body);
        return r.json().data;
      };
      const password = "notification-test-password-2026";
      const register = async (email: string) =>
        data(
          await request("POST", "/auth/register", undefined, {
            email,
            displayName: email.split("@")[0],
            password,
          }),
          201,
        );
      const a = await register("a@notify.test"),
        b = await register("b@notify.test");
      await db.collection<UserDoc>("users").insertOne({
        _id: randomUUID(),
        email: "gm@notify.test",
        displayName: "通知总经理",
        role: "gm",
        passwordHash: await hashPassword(password),
        createdAt: new Date(),
      });
      const gm = data(
        await request("POST", "/auth/login", undefined, { email: "gm@notify.test", password }),
      );

      // Player A is online; everything addressed to A arrives as notification:created.
      const received: Note[] = [];
      const socket = io(address, {
        auth: { token: a.token },
        autoConnect: false,
        reconnection: false,
        transports: ["websocket"],
      });
      sockets.push(socket);
      socket.on("notification:created", (n: Note) => received.push(n));
      await new Promise<void>((resolve, reject) => {
        socket.once("connect", () => resolve());
        socket.once("connect_error", reject);
        socket.connect();
      });
      const waitFor = async (count: number) => {
        for (let i = 0; i < 100 && received.length < count; i++)
          await new Promise((r) => setTimeout(r, 20));
        assert.equal(received.length, count);
      };

      const letter = {
        operationId: randomUUID(),
        recipientIds: [a.user.id],
        subject: "咖啡机又响了",
        body: "请前往三楼茶水间。",
      };
      const mail = data(await request("POST", "/mail", b.token, letter), 201);
      await waitFor(1);
      assert.deepEqual(
        {
          kind: received[0].kind,
          sourceId: received[0].sourceId,
          title: received[0].title,
          actor: received[0].actor,
          level: received[0].level,
        },
        {
          kind: "mail",
          sourceId: mail.id,
          title: "咖啡机又响了",
          actor: { id: b.user.id, displayName: "b" },
          level: null,
        },
      );
      // Replaying the same send neither duplicates the notification nor pushes it again.
      data(await request("POST", "/mail", b.token, letter));
      await new Promise((r) => setTimeout(r, 200));
      assert.equal(received.length, 1);
      assert.equal(data(await request("GET", "/notifications/pending", a.token)).total, 1);
      assert.equal(
        data(await request("GET", "/notifications/pending", b.token)).total,
        0,
        "the sender is not notified",
      );

      // B is offline for these: a mail to all players, then an important announcement.
      data(
        await request("POST", "/mail", gm.token, {
          operationId: randomUUID(),
          audience: "all",
          subject: "全员通知",
          body: "下午三点例会。",
        }),
        201,
      );
      const notice = data(
        await request("POST", "/announcements", gm.token, {
          operationId: randomUUID(),
          title: "现实稳定度提醒",
          content: "请勿在走廊奔跑。",
          level: "important",
        }),
        201,
      );
      await waitFor(3);
      assert.deepEqual(
        received.map((n) => n.kind),
        ["mail", "mail", "announcement"],
      );
      assert.equal(received[2].level, "important");
      assert.equal(
        data(await request("GET", "/notifications/pending", gm.token)).total,
        0,
        "the author is not notified",
      );

      const backlog = data(await request("GET", "/notifications/pending", b.token));
      assert.equal(backlog.total, 2);
      assert.deepEqual(
        backlog.items.map((n: Note) => [n.kind, n.title]),
        [
          ["mail", "全员通知"],
          ["announcement", "现实稳定度提醒"],
        ],
      );
      assert.equal(backlog.items[1].sourceId, notice.id);
      const first = data(await request("GET", "/notifications/pending?limit=1", b.token));
      assert.equal(first.items.length, 1);
      assert.equal(first.total, 2);
      assert.equal(first.items[0].id, backlog.items[0].id);

      // Accounts created after an announcement are not notified about it.
      const late = await register("late@notify.test");
      assert.equal(data(await request("GET", "/notifications/pending", late.token)).total, 0);

      // Only the recipient can mark a notification shown; replays change nothing.
      const ids = backlog.items.map((n: Note) => n.id);
      assert.equal(
        data(await request("POST", "/notifications/delivered", a.token, { ids })).delivered,
        0,
      );
      assert.equal(data(await request("GET", "/notifications/pending", b.token)).total, 2);
      assert.equal(
        data(await request("POST", "/notifications/delivered", b.token, { ids })).delivered,
        2,
      );
      assert.equal(
        data(await request("POST", "/notifications/delivered", b.token, { ids })).delivered,
        0,
      );
      assert.deepEqual(data(await request("GET", "/notifications/pending", b.token)), {
        items: [],
        total: 0,
      });
      assert.equal(
        data(
          await request("POST", "/notifications/delivered", a.token, {
            ids: received.map((n) => n.id),
          }),
        ).delivered,
        3,
      );

      assert.equal(
        (await request("POST", "/notifications/delivered", a.token, { ids: [] })).status,
        400,
      );
      assert.equal(
        (await request("POST", "/notifications/delivered", a.token, { ids: ["not-a-uuid"] }))
          .status,
        400,
      );
      assert.equal(
        (
          await request("POST", "/notifications/delivered", a.token, {
            ids: [randomUUID()],
            extra: true,
          })
        ).status,
        400,
      );
      assert.equal((await request("GET", "/notifications/pending?limit=0", a.token)).status, 400);
      assert.equal((await request("GET", "/notifications/pending")).status, 401);
    } finally {
      for (const socket of sockets) {
        socket.removeAllListeners();
        socket.disconnect();
      }
      try {
        await db.dropDatabase();
      } finally {
        await app.close();
      }
    }
  },
);

test(
  "通知投递失败时仍可发信和发布公告，后台重试与重启补齐收件人",
  {
    timeout: 60000,
  },
  async (t) => {
    const mongoUri = process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017";
    const dbName = `triangle_notification_retry_${randomUUID().replaceAll("-", "")}`;
    const client = new MongoClient(mongoUri, { serverSelectionTimeoutMS: 5000 });
    const db = client.db(dbName);
    const options = { mongoUri, dbName, logger: false, taOpenHeadquarters: true };
    let context: Awaited<ReturnType<typeof buildApp>> | undefined;
    t.after(async () => {
      try {
        await context?.app.close();
        await db.dropDatabase();
      } finally {
        await client.close();
      }
    });

    context = await buildApp(options);
    const address = await context.app.listen({ host: "127.0.0.1", port: 0 });
    const request = (method: "GET" | "POST", url: string, token?: string, payload?: object) =>
      context!.app.inject({
        method,
        url: "/api/v1" + url,
        headers: token ? { authorization: "Bearer " + token } : undefined,
        payload,
      });
    const data = (response: Awaited<ReturnType<typeof request>>, status = 200) => {
      assert.equal(response.statusCode, status, response.body);
      return response.json().data;
    };
    async function until(description: string, done: () => Promise<boolean>) {
      const deadline = Date.now() + 12_000;
      do {
        if (await done()) return;
        await delay(25);
      } while (Date.now() < deadline);
      assert.fail(description);
    }
    const password = "notification-retry-test-2026";
    const register = async (name: string) =>
      data(
        await request("POST", "/auth/register", undefined, {
          email: name + "@notify.test",
          displayName: name,
          password,
        }),
        201,
      );
    const a = await register("a");
    const b = await register("b");
    const gmId = randomUUID();
    const gmEmail = "gm@notify.test";
    await db.collection<UserDoc>("users").insertOne({
      _id: gmId,
      email: gmEmail,
      displayName: "通知总经理",
      role: "gm",
      passwordHash: await hashPassword(password),
      createdAt: new Date(),
    });
    const gm = data(await request("POST", "/auth/login", undefined, { email: gmEmail, password }));
    const pushed: Note[] = [];
    const socket = io(address, {
      auth: { token: a.token },
      autoConnect: false,
      reconnection: false,
      transports: ["websocket"],
    });
    t.after(() => {
      socket.disconnect();
    });
    socket.on("notification:created", (note: Note) => pushed.push(note));
    await new Promise<void>((resolve, reject) => {
      socket.once("connect", resolve);
      socket.once("connect_error", reject);
      socket.connect();
    });
    const setValidator = (validator: object) => db.command({ collMod: "notifications", validator });
    await setValidator({ userId: { $ne: b.user.id } });
    const letter = {
      operationId: randomUUID(),
      recipientIds: [a.user.id, b.user.id],
      subject: "失败后补投的邮件",
      body: "投递失败时邮件仍应可读。",
    };
    const announcement = {
      operationId: randomUUID(),
      title: "重启后补投的公告",
      content: "投递失败时公告仍应可读。",
      level: "important",
    };
    const mail = data(await request("POST", "/mail", gm.token, letter), 201);
    const notice = data(await request("POST", "/announcements", gm.token, announcement), 201);
    assert.equal("_notificationDueAt" in mail || "_notificationDueAt" in notice, false);
    assert.equal(data(await request("GET", "/mail/" + mail.id, b.token)).body, letter.body);
    assert.equal(data(await request("GET", "/announcements", b.token)).items[0].id, notice.id);
    assert.equal(data(await request("POST", "/mail", gm.token, letter)).id, mail.id);
    assert.equal(
      data(await request("POST", "/announcements", gm.token, announcement)).id,
      notice.id,
    );
    const late = await register("late");

    await until("部分成功的记录应实时送达 A", async () => pushed.length === 2);
    assert.deepEqual(pushed.map((note) => note.sourceId).sort(), [mail.id, notice.id].sort());
    assert.equal(data(await request("GET", "/notifications/pending", b.token)).total, 0);
    const notifications = db.collection("notifications");

    await setValidator({ $or: [{ userId: { $ne: b.user.id } }, { kind: "mail" }] });
    await until(
      "无需重启即可补齐 B 的邮件通知",
      async () =>
        (await notifications.countDocuments({ sourceId: mail.id, userId: b.user.id })) === 1,
    );
    assert.equal(pushed.length, 2);
    assert.equal(await notifications.countDocuments({ sourceId: notice.id, userId: b.user.id }), 0);
    socket.disconnect();
    await context.app.close();
    context = undefined;
    await setValidator({});
    context = await buildApp(options);
    await context.app.ready();

    await until(
      "重启后补齐 B 的公告通知",
      async () =>
        (await notifications.countDocuments({ sourceId: notice.id, userId: b.user.id })) === 1,
    );
    const backlog = data(await request("GET", "/notifications/pending", b.token));
    assert.deepEqual(
      backlog.items.map((note: Note) => note.sourceId).sort(),
      [mail.id, notice.id].sort(),
    );
    assert.equal(backlog.total, 2);
    assert.equal(data(await request("GET", "/notifications/pending", late.token)).total, 0);
    assert.equal(data(await request("GET", "/notifications/pending", gm.token)).total, 0);
    assert.equal(
      await notifications.countDocuments({ sourceId: { $in: [mail.id, notice.id] } }),
      4,
    );

    // Simulate a pre-outbox mail with a missing notification. Replaying it repairs only the gap.
    await db
      .collection("internalMail")
      .updateOne({ _id: mail.id }, { $unset: { _notificationDueAt: "" } });
    await notifications.deleteOne({ sourceId: mail.id, userId: b.user.id });
    assert.equal(data(await request("GET", "/notifications/pending", b.token)).total, 1);
    assert.equal(data(await request("POST", "/mail", gm.token, letter)).id, mail.id);
    await until(
      "重放旧版邮件时补齐缺失的通知",
      async () =>
        (await notifications.countDocuments({ sourceId: mail.id, userId: b.user.id })) === 1,
    );
    assert.equal(await notifications.countDocuments({ sourceId: mail.id }), 2);
  },
);
