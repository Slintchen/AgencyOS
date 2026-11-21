import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { io, type Socket } from "socket.io-client";
import { buildApp } from "../src/app.js";
import { hashPassword, type UserDoc } from "../src/domain.js";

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
