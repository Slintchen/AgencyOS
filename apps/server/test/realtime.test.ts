import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { io, type Socket } from "socket.io-client";
import { buildApp } from "../src/app.js";
import { hashPassword, type UserDoc } from "../src/platform/accounts.js";

function socketEvent<T>(
  socket: Socket,
  event: string,
  predicate: (value: T) => boolean = () => true,
  timeoutMs = 5000,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const listener = (value: T) => {
      if (predicate(value)) {
        cleanup();
        resolve(value);
      }
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`Timed out waiting for Socket.IO event ${event}`));
    }, timeoutMs);
    const cleanup = () => {
      clearTimeout(timer);
      socket.off(event, listener);
    };
    socket.on(event, listener);
  });
}

function connect(socket: Socket): Promise<void> {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      socket.off("connect", connected);
      socket.off("connect_error", failed);
    };
    const connected = () => {
      cleanup();
      resolve();
    };
    const failed = (error: Error) => {
      cleanup();
      reject(error);
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("Timed out connecting to Socket.IO"));
    }, 5000);
    socket.on("connect", connected);
    socket.on("connect_error", failed);
    socket.connect();
  });
}

function join(socket: Socket, roomId: string): Promise<{ ok: boolean; error?: string }> {
  return new Promise((resolve, reject) => {
    socket
      .timeout(5000)
      .emit(
        "room:join",
        { roomId },
        (error: Error | null, response: { ok: boolean; error?: string }) => {
          if (error) reject(error);
          else resolve(response);
        },
      );
  });
}

test(
  "真实 Socket.IO：会话校验、房间授权、文本/骰子/图片广播及退出撤销",
  { timeout: 60000 },
  async () => {
    // This test owns only this random database. It never starts/stops the shared MongoDB process.
    const dbName = `triangle_realtime_test_${randomUUID().replaceAll("-", "")}`;
    const { app, db } = await buildApp({
      mongoUri:
        process.env.TEST_MONGODB_URI ??
        process.env.MONGODB_TEST_URI ??
        "mongodb://127.0.0.1:27017/triangle_agency",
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
      const data = (response: Awaited<ReturnType<typeof request>>, expectedStatus = 200) => {
        assert.equal(response.status, expectedStatus, response.body);
        return response.json().data;
      };
      const makeSocket = (token: string) => {
        const socket = io(address, {
          auth: { token },
          autoConnect: false,
          reconnection: false,
          transports: ["websocket"],
        });
        sockets.push(socket);
        return socket;
      };
      const password = "realtime-test-password-123";
      const participant = data(
        await request("POST", "/auth/register", undefined, {
          email: "participant@realtime.test",
          displayName: "实时测试特工",
          password,
        }),
        201,
      );
      const outsider = data(
        await request("POST", "/auth/register", undefined, {
          email: "outsider@realtime.test",
          displayName: "未参加特工",
          password,
        }),
        201,
      );
      await db.collection<UserDoc>("users").insertOne({
        _id: randomUUID(),
        email: "gm@realtime.test",
        displayName: "实时测试总经理",
        role: "gm",
        passwordHash: await hashPassword(password),
        createdAt: new Date(),
      });
      const gm = data(
        await request("POST", "/auth/login", undefined, {
          email: "gm@realtime.test",
          password,
          role: "gm",
        }),
      );
      const mission = data(
        await request("POST", "/missions", gm.token, {
          code: "REALTIME-001",
          name: "实时外勤通信验证",
          type: "retrieval",
          scheduledAt: new Date().toISOString(),
          summary: "仅用于独立数据库中的真实 Socket.IO 集成测试。",
          capacity: 2,
        }),
        201,
      );
      data(await request("POST", `/missions/${mission.id}/join`, participant.token));
      const started = data(await request("POST", `/missions/${mission.id}/start`, gm.token));
      assert.equal(started.status, "active");
      assert.equal(started.roomId, mission.id);

      const invalid = makeSocket("not-a-valid-session");
      const rejected = socketEvent<Error>(invalid, "connect_error");
      invalid.connect();
      assert.equal((await rejected).message, "UNAUTHENTICATED");
      assert.equal(invalid.connected, false);
      invalid.disconnect();

      const outsiderSocket = makeSocket(outsider.token);
      const participantSocket = makeSocket(participant.token);
      const managerSocket = makeSocket(gm.token);
      await Promise.all([
        connect(outsiderSocket),
        connect(participantSocket),
        connect(managerSocket),
      ]);
      assert.deepEqual(await join(outsiderSocket, mission.id), {
        ok: false,
        error: "ROOM_FORBIDDEN",
      });
      assert.deepEqual(await join(participantSocket, mission.id), { ok: true });
      assert.deepEqual(await join(managerSocket, mission.id), { ok: true });
      const outsiderMessages: unknown[] = [];
      outsiderSocket.on("message:created", (message) => outsiderMessages.push(message));

      const text = `实时文本 ${randomUUID()}`;
      const textForParticipant = socketEvent<any>(
        participantSocket,
        "message:created",
        (m) => m.kind === "text" && m.text === text,
      );
      const textForManager = socketEvent<any>(
        managerSocket,
        "message:created",
        (m) => m.kind === "text" && m.text === text,
      );
      const postedText = data(
        await request("POST", `/rooms/${mission.id}/messages`, participant.token, {
          kind: "text",
          text,
        }),
        201,
      );
      const [ownText, managerText] = await Promise.all([textForParticipant, textForManager]);
      assert.equal(ownText.id, postedText.id);
      assert.equal(managerText.id, postedText.id);
      assert.equal(managerText.roomId, mission.id);
      assert.equal(managerText.senderId, participant.user.id);

      const currentCard = data(await request("GET", "/characters/me", participant.token));
      const abilityCard = data(
        await request("PATCH", "/characters/me", participant.token, {
          version: currentCard.version,
          anomaly: "whisper",
        }),
      );
      const abilityId = abilityCard.abilities.find((a: any) => a.quality === "empathy").id;
      const rollLabel = `实时能力骰 ${randomUUID()}`;
      const rollForParticipant = socketEvent<any>(
        participantSocket,
        "message:created",
        (m) => m.kind === "roll" && m.roll?.label === rollLabel,
      );
      const rollForManager = socketEvent<any>(
        managerSocket,
        "message:created",
        (m) => m.kind === "roll" && m.roll?.label === rollLabel,
      );
      const updateForParticipant = socketEvent<any>(
        participantSocket,
        "mission:updated",
        (m) => m.id === mission.id,
      );
      const postedRoll = data(
        await request("POST", `/rooms/${mission.id}/rolls`, participant.token, {
          purpose: "ability",
          abilityId,
          label: rollLabel,
        }),
        201,
      );
      const [ownRoll, managerRoll, missionUpdate] = await Promise.all([
        rollForParticipant,
        rollForManager,
        updateForParticipant,
      ]);
      assert.equal(Object.hasOwn(missionUpdate, "chaos"), false);
      assert.equal(Object.hasOwn(missionUpdate, "chaosAtEnd"), false);
      assert.equal(ownRoll.id, postedRoll.id);
      assert.equal(managerRoll.id, postedRoll.id);
      assert.deepEqual(managerRoll.roll.dice, postedRoll.roll.dice);
      assert.equal(managerRoll.roll.dice.length, 6);
      assert.ok(
        managerRoll.roll.dice.every(
          (face: number) => Number.isInteger(face) && face >= 1 && face <= 4,
        ),
      );
      assert.equal(
        await db
          .collection("messages")
          .countDocuments({ _id: postedRoll.id as any, roomId: mission.id }),
        1,
      );

      const png = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j8B8AAAAASUVORK5CYII=",
        "base64",
      );
      const multipart = new FormData();
      multipart.append(
        "file",
        new Blob([new Uint8Array(png)], { type: "image/png" }),
        "realtime-image.png",
      );
      const uploaded = await fetch(`${address}/api/v1/media?purpose=chat&roomId=${mission.id}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${participant.token}` },
        body: multipart,
      });
      assert.equal(uploaded.status, 201, await uploaded.clone().text());
      const image = ((await uploaded.json()) as any).data;
      const imageForParticipant = socketEvent<any>(
        participantSocket,
        "message:created",
        (m) => m.kind === "image" && m.mediaId === image.id,
      );
      const imageForManager = socketEvent<any>(
        managerSocket,
        "message:created",
        (m) => m.kind === "image" && m.mediaId === image.id,
      );
      const postedImage = data(
        await request("POST", `/rooms/${mission.id}/messages`, participant.token, {
          kind: "image",
          mediaId: image.id,
          text: "实时图片测试",
        }),
        201,
      );
      const [ownImage, managerImage] = await Promise.all([imageForParticipant, imageForManager]);
      assert.equal(ownImage.id, postedImage.id);
      assert.equal(managerImage.id, postedImage.id);
      const managerImageResponse = await fetch(`${address}/api/v1/media/${image.id}`, {
        headers: { Authorization: `Bearer ${gm.token}` },
      });
      assert.equal(managerImageResponse.status, 200);
      assert.equal(managerImageResponse.headers.get("content-type"), "image/png");
      assert.deepEqual(Buffer.from(await managerImageResponse.arrayBuffer()), png);
      assert.equal((await request("GET", `/media/${image.id}`, outsider.token)).status, 403);
      assert.deepEqual(
        outsiderMessages,
        [],
        "A connected nonparticipant must not receive private room message broadcasts",
      );

      const disconnected = socketEvent<string>(participantSocket, "disconnect");
      data(await request("POST", "/auth/logout", participant.token));
      assert.equal(await disconnected, "io server disconnect");
      assert.equal(participantSocket.connected, false);
      assert.equal((await request("GET", "/auth/me", participant.token)).status, 401);
      const revokedConnection = socketEvent<Error>(participantSocket, "connect_error");
      participantSocket.connect();
      assert.equal((await revokedConnection).message, "UNAUTHENTICATED");
      assert.equal(participantSocket.connected, false);
    } finally {
      for (const socket of sockets) {
        socket.removeAllListeners();
        socket.disconnect();
      }
      // Guard cleanup: only the random database generated by this test may be dropped.
      assert.equal(db.databaseName, dbName);
      assert.match(dbName, /^triangle_realtime_test_[a-f0-9]{32}$/);
      try {
        await db.dropDatabase();
      } finally {
        await app.close();
      }
    }
  },
);
