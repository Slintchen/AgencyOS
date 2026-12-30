import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { hashPassword, type UserDoc } from "../src/platform/accounts.js";
import { data, fails, startCandidate } from "./fixtures/music-candidate.js";
import { command, musicClient } from "./fixtures/music-client.js";

test(
  "CoC7: six seats keep chatting and rolling through a source outage, switches and closure",
  { timeout: 30000 },
  async (t) => {
    const { app, db, mock } = await startCandidate(t);
    const inject = (
      method: "GET" | "POST" | "PATCH" | "DELETE",
      path: string,
      token?: string,
      payload?: object,
    ) =>
      app.inject({
        method,
        url: `/api/v1${path}`,
        headers: token ? { authorization: `Bearer ${token}` } : {},
        payload,
      });
    async function post(path: string, token?: string, payload?: object, status = 200) {
      const reply = await inject("POST", path, token, payload);
      assert.equal(reply.statusCode, status, `${path}: ${reply.json().error?.code}`);
      return reply.json().data;
    }
    const password = "Party-test-only-4321!";
    // Only the off-table GM is seeded. The regular KP needs a real hosting grant.
    const email = "gm@example.test";
    await db.collection<UserDoc>("users").insertOne({
      _id: randomUUID(),
      email,
      displayName: "管理员",
      role: "gm",
      passwordHash: await hashPassword(password),
      createdAt: new Date(),
    });
    const gm = await post("/auth/login", undefined, { email, password });
    async function register(displayName: string, index: number) {
      const { token, user } = await post(
        "/auth/register",
        undefined,
        {
          email: `seat${index}@example.test`,
          displayName,
          password,
        },
        201,
      );
      const request = (method: "GET" | "PATCH" | "DELETE", path: string, body?: object) =>
        inject(method, path, token, body);
      return {
        id: user.id as string,
        post: (path: string, body?: object, status?: number) => post(path, token, body, status),
        request,
        ...musicClient(request),
      };
    }
    const seats = await Promise.all(
      ["守密人", "记者", "医生", "警探", "水手", "学者"].map(register),
    );
    const [kp, ...players] = seats;
    await post("/grants", gm.token, { module: "coc7", userId: kp.id }, 201);
    const { id } = await kp.post("/coc7/scenarios", { title: "雾港末班船", capacity: 5 }, 201);
    const room = `/coc7/scenarios/${id}`;
    for (const [i, player] of players.entries()) {
      const batch = await player.post("/coc7/generation-batches", undefined, 201);
      const card = await player.post(
        "/coc7/characters",
        {
          batchId: batch.id,
          method: "random",
          choice: 0,
          profile: { name: `调查员${i + 1}`, age: 27, occupationId: "occ-2" },
        },
        201,
      );
      await player.post(`${room}/join`, { characterId: card.id });
      await kp.post(`${room}/reviews/${player.id}`, {
        characterId: card.id,
        cardVersion: card.version,
        decision: "approved",
      });
    }
    assert.equal((await kp.post(`${room}/start`)).status, "active");

    const messages = `${room}/messages`;
    const chat = new Map<string, { userId: string; content: string }>();
    const rolls = new Map<string, { userId: string; total: number }>();
    const elapsed = { chat: [] as number[], roll: [] as number[] };
    async function turn(seat: typeof kp, content: string, purpose: string) {
      const start = performance.now();
      const text = await seat.post(messages, { content }, 201);
      elapsed.chat.push(performance.now() - start);
      assert.equal(text.userId, seat.id);
      assert.equal(text.content, content);
      assert.ok(text.id && !chat.has(text.id));
      chat.set(text.id, { userId: seat.id, content });
      const sent = performance.now();
      const roll = await seat.post(
        "/dice/rolls",
        { tableId: id, expression: "1d100", purpose, visibility: "table" },
        201,
      );
      elapsed.roll.push(performance.now() - sent);
      assert.equal(roll.actorId, seat.id);
      assert.equal(roll.visibility, "table");
      assert.equal(roll.purpose, purpose);
      assert.ok(roll.total >= 1 && roll.total <= 100);
      assert.ok(roll.id && !rolls.has(roll.id));
      rolls.set(roll.id, { userId: seat.id, total: roll.total });
      const read = await kp.request("GET", `/dice/rolls/${roll.id}`);
      assert.equal(read.statusCode, 200);
      assert.deepEqual(read.json().data, roll);
    }
    await turn(kp, "雾里传来一声汽笛。", "天气");
    assert.equal(mock.lookups.length, 0);
    const host = kp.at(id);
    const legacy = `${room}/music`;
    data(await host.command(command(0, "add", { input: "101", title: "雾港" })));
    data(await host.command(command(1, "add", { input: "102", title: "灯塔" })));
    const [a, b] = data(await host.queue()).tracks;
    data(await host.command(command(2, "play")));
    for (const seat of seats) mock.permitted.set(seat.id, "allowed");
    const late = players[4];
    const listeners = seats.slice(0, 5);
    const source = async (seat: typeof kp, trackId: string) => {
      const summary = data(await seat.at(id).read());
      assert.equal(summary.currentId, trackId);
      assert.equal(summary.playing, true);
      assert.equal(data(await seat.at(id).source(trackId)).sourceRevision, summary.sourceRevision);
    };
    await Promise.all(listeners.map((seat) => source(seat, a.id)));
    await Promise.all([
      turn(late, "我先查旧航海日志。", "图书馆使用"),
      host.command(command(3, "select", { trackId: b.id })).then(data),
    ]);
    assert.deepEqual(
      mock.lookups.map((l) => l.listenerId).sort(),
      listeners.map((s) => s.id).sort(),
    );
    await source(late, b.id);

    // Hold one simulated lookup open until its caller has both business receipts.
    const normal = mock.answer;
    let entered!: () => void, release!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    mock.answer = async () => {
      entered();
      await held;
      return { kind: "unavailable" };
    };
    const failed = players[0].at(id).source(b.id);
    const premature = failed.then((reply) => {
      throw new Error(`Source returned before both game receipts: ${reply.statusCode}`);
    });
    try {
      await Promise.race([started, premature]);
      mock.answer = normal;
      await Promise.race([
        Promise.all([source(kp, b.id), turn(players[0], "我去问守塔人。", "话术")]),
        premature,
      ]);
    } finally {
      release();
    }
    fails(await failed, 503, "TABLE_MUSIC_UNAVAILABLE");
    await Promise.all([
      turn(players[1], "我要检查伤口。", "急救"),
      turn(players[2], "墙上有新鲜的划痕。", "侦查"),
      kp.request("PATCH", legacy, command(4, "select", { trackId: a.id })).then(data),
    ]);
    // The sailor leaves listening, not the game. The reporter can get a source again.
    const remaining = seats.filter((seat) => seat !== players[3]);
    const before = mock.lookups.length;
    await Promise.all([
      turn(players[3], "我解开缆绳。", "驾驶船只"),
      ...remaining.map((seat) => source(seat, a.id)),
    ]);
    assert.deepEqual(
      mock.lookups
        .slice(before)
        .map((l) => l.listenerId)
        .sort(),
      remaining.map((s) => s.id).sort(),
    );
    assert.equal(data(await late.request("GET", legacy)).playing, true);
    assert.equal((await kp.post(`${room}/end`)).status, "completed");
    assert.equal(data(await late.at(id).read(5)).playing, false);
    assert.equal(data(await late.request("GET", legacy)).playing, false);
    fails(await late.at(id).source(a.id), 409, "TABLE_STATUS");
    fails(await late.request("GET", `${legacy}/tracks/${a.id}/source`), 409, "COC_MUSIC_CLOSED");

    assert.equal(chat.size, 6);
    assert.equal(rolls.size, 6);
    for (const seat of seats) {
      const history = await seat.request("GET", messages);
      assert.equal(history.statusCode, 200);
      const missingText = new Map(chat),
        missingRoll = new Map(rolls);
      for (const item of history.json().data.items) {
        if (item.kind === "system") continue;
        if (item.kind === "text") {
          assert.deepEqual(missingText.get(item.id), {
            userId: item.userId,
            content: item.content,
          });
          missingText.delete(item.id);
        } else {
          assert.equal(item.kind, "roll");
          assert.deepEqual(missingRoll.get(item.roll.diceRollId), {
            userId: item.userId,
            total: item.roll.total,
          });
          missingRoll.delete(item.roll.diceRollId);
        }
      }
      assert.equal(missingText.size + missingRoll.size, 0);
    }
    t.diagnostic(`Local inject receipt ms (no network shaping): ${JSON.stringify(elapsed)}`);
  },
);
