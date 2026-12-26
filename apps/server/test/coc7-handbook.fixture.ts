import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { TestContext } from "node:test";
import { strFromU8, unzipSync } from "fflate";
import { io, type Socket } from "socket.io-client";
import { buildApp } from "../src/app.js";
import { hashPassword, type UserDoc } from "../src/platform/accounts.js";

export type Reader = { token: string; user: { id: string } };
type Method = "GET" | "POST" | "PUT" | "PATCH";
const scenarios = "/coc7/scenarios";
export const confidential =
  /私稿|密刻|铜钥匙|蜡封信|证物袋|_studio|"recipientIds"|(?:key|watch)\.\$1/;

export const action = (version = 0) => ({ version, operationId: randomUUID(), confirm: true });

function story() {
  const guard = { id: "watch.$1", kind: "人物", name: "看守", detail: "私稿暗号：夜莺" };
  const ferryman = { id: "boat", kind: "人物", name: "船夫", detail: "私稿旧伤" };
  const key = { id: "key.$1", kind: "线索", name: "铜钥匙", detail: "密刻甲：鸢尾" };
  const letter = { id: "letter", kind: "线索", name: "蜡封信", detail: "密刻乙：海燕" };
  const bag = { id: "bag", kind: "线索", name: "证物袋", detail: "密刻两人：潮汐" };
  const telegram = { id: "wire", kind: "线索", name: "电报", detail: "渡船明早到达" };
  const notice = { id: "notice", kind: "线索", name: "巡更表", detail: "每两小时换岗" };
  const library = [guard, ferryman, key, letter, bag, telegram, notice];
  const cell = {
    id: randomUUID(),
    title: "牢房醒来",
    text: "铁门紧闭，远处传来潮声。",
    hostNotes: "私稿旧版开场",
    resources: [guard.id, key.id, letter.id, bag.id, telegram.id, notice.id],
    publicResources: [notice.id],
  };
  const tower = {
    id: randomUUID(),
    title: "灯塔来信",
    text: "灯影掠过窗沿。",
    hostNotes: "私稿灯塔",
    resources: [guard.id, ferryman.id],
  };
  const bay = { id: randomUUID(), title: "海湾", text: "浪花拍岸。", hostNotes: "私稿结局" };
  const silent = {
    id: randomUUID(),
    title: "默剧",
    blocks: [{ id: "dark", kind: "演出提示", text: "私稿关灯" }],
  };
  const long = { id: randomUUID(), title: "长卷", text: "海".repeat(6001), hostNotes: "" };
  const pier = {
    id: cell.id,
    title: "码头",
    resources: cell.resources,
    publicResources: cell.publicResources,
    blocks: [
      { id: "fog", kind: "公开描述", text: "浓雾笼罩。" },
      { id: "note", kind: "主持笔记", text: "私稿港口" },
      { id: "voice", kind: "人物对白", text: "谁在那里？" },
      { id: "cue", kind: "演出提示", text: "私稿汽笛" },
      { id: "north", kind: "分支选择", text: "去灯塔", target: tower.id },
      { id: "south", kind: "分支选择", text: "去海湾", target: bay.id },
    ],
  };
  const opening = {
    version: 0,
    chapter: { id: cell.id, title: cell.title, text: cell.text, resources: [notice] },
  };
  const dock = {
    version: 0,
    chapter: {
      id: pier.id,
      title: pier.title,
      text: "浓雾笼罩。\n\n谁在那里？\n\n去灯塔\n\n去海湾",
      resources: [notice],
    },
  };
  return {
    guard,
    ferryman,
    key,
    letter,
    bag,
    telegram,
    library,
    cell,
    tower,
    bay,
    pier,
    silent,
    long,
    opening,
    dock,
  };
}

export async function handbook(t: TestContext, openHosting = false) {
  const dbName = "coc7_handbook_" + randomUUID().replaceAll("-", "");
  const { app, db } = await buildApp({
    dbName,
    mongoUri: process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017",
    logger: false,
    openHosting,
  });
  const sockets: Socket[] = [];
  t.after(async () => {
    for (const socket of sockets) socket.disconnect();
    try {
      assert.equal(db.databaseName, dbName);
      await db.dropDatabase();
    } finally {
      await app.close();
    }
  });
  const origin = await app.listen({ host: "127.0.0.1", port: 0 });
  const send = (method: Method, path: string, who?: Reader, body?: object) =>
    fetch(origin + "/api/v1" + path, {
      method,
      headers: {
        ...(who && { authorization: `Bearer ${who.token}` }),
        ...(body && { "content-type": "application/json" }),
      },
      body: JSON.stringify(body),
    });
  async function req(method: Method, path: string, who?: Reader, body?: object, expected = 200) {
    const response = await send(method, path, who, body);
    const text = await response.text();
    assert.equal(response.status, expected, `${method} ${path}: ${text.slice(0, 300)}`);
    if (path.endsWith("/scenario") || path.includes("/studio/"))
      assert.equal(response.headers.get("cache-control"), "private, no-store");
    if (expected >= 400) assert.doesNotMatch(text, /私稿|密刻|铜钥匙|蜡封信|铁门紧闭|浓雾笼罩/);
    const result = JSON.parse(text);
    return expected >= 400 ? result.error : result.data;
  }
  async function denied(
    path: string,
    who: Reader,
    body: object | undefined,
    status: number,
    code: string,
  ) {
    const error = await req(body ? "POST" : "GET", path, who, body, status);
    assert.equal(error.code, code, path);
  }
  const password = "Handbook-test-4321!";
  const passwordHash = await hashPassword(password);
  async function login(displayName: string, role: UserDoc["role"] = "player"): Promise<Reader> {
    const email = randomUUID() + "@handbook.test";
    await db.collection<UserDoc>("users").insertOne({
      _id: randomUUID(),
      email,
      displayName,
      role,
      passwordHash,
      createdAt: new Date(),
    });
    return req("POST", "/auth/login", undefined, { email, password });
  }
  const [kp, alice, bob, gm] = await Promise.all([
    login("普通守密人"),
    login("玩家甲"),
    login("玩家乙"),
    login("旁观管理员", "gm"),
  ]);
  async function investigator(who: Reader, name: string) {
    const batch = await req("POST", "/coc7/generation-batches", who, undefined, 201);
    const card = await req(
      "POST",
      "/coc7/characters",
      who,
      {
        batchId: batch.id,
        method: "random",
        choice: 0,
        profile: { name, age: 25, occupationId: "occ-2" },
      },
      201,
    );
    return { who, characterId: card.id, cardVersion: card.version };
  }
  const seats = await Promise.all([investigator(alice, "侦探甲"), investigator(bob, "记者乙")]);
  const plot = story();
  const { cell, tower, bay, pier, library } = plot;
  const draft = await req(
    "POST",
    "/scenario-studio",
    kp,
    { module: "coc7", title: "私稿雾港", chapters: [cell, tower, bay], library },
    201,
  );
  const author = `/scenario-studio/${draft.id}`;
  const release = (revision: number) => req("POST", author + "/releases", kp, { revision });
  const r1 = await release(1);
  async function recruit(title: string, scenarioReleaseId: string) {
    if (!openHosting) await req("POST", "/grants", gm, { module: "coc7", userId: kp.user.id }, 201);
    const { id } = await req(
      "POST",
      scenarios,
      kp,
      { title, capacity: 2, scenarioReleaseId, operationId: randomUUID() },
      201,
    );
    const path = `${scenarios}/${id}`;
    for (const { who, characterId, cardVersion } of seats) {
      await req("POST", path + "/join", who, { characterId });
      await req("POST", `${path}/reviews/${who.user.id}`, kp, {
        characterId,
        cardVersion,
        decision: "approved",
      });
    }
    return {
      id: String(id),
      path,
      resources: path + "/studio/resources",
      narrate: path + "/studio/narrate",
      clues: path + "/studio/clues",
      npcs: path + "/studio/npcs",
      progress: `/tables/${id}/scenario`,
      board: `/tables/${id}/board`,
      start: () => req("POST", path + "/start", kp),
    };
  }
  const a = await recruit("甲桌", r1.id);
  async function otherTables() {
    await req("PUT", author, kp, {
      revision: 1,
      title: "私稿雾港新版",
      chapters: [pier, tower, bay, plot.silent, plot.long],
      library,
    });
    const r2 = await release(2);
    const b = await recruit("乙桌", r2.id);
    const c = await recruit("丙桌", r1.id);
    await b.start();
    await c.start();
    await req("PUT", author, kp, {
      revision: 2,
      title: "私稿未发布",
      chapters: [bay],
      library: [],
    });
    return { b, c, r2 };
  }
  async function observe(who: Reader) {
    const socket = io(origin, {
      auth: { token: who.token },
      transports: ["websocket"],
      reconnection: false,
      autoConnect: false,
    });
    sockets.push(socket);
    const heard: { event: string; payload: unknown }[] = [];
    socket.onAny((event, payload) => heard.push({ event, payload }));
    await new Promise<void>((resolve, reject) => {
      socket.once("connect", resolve);
      socket.once("connect_error", reject);
      socket.connect();
    });
    assert.deepEqual(await socket.timeout(5000).emitWithAck("table:join", { tableId: a.id }), {
      ok: true,
    });
    // Table notifications are ordered. A real public chat signal marks the end of
    // the batch; a socket acknowledgement would not wait for queued table events.
    return async (onlyChat = false) => {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          socket.off("coc7:changed", onChange);
          reject(new Error("未收到公开旁白的刷新通知"));
        }, 5000);
        function onChange({ topic }: { topic: string }) {
          if (topic !== "chat") return;
          clearTimeout(timer);
          socket.off("coc7:changed", onChange);
          resolve();
        }
        socket.on("coc7:changed", onChange);
      });
      const batch = heard.splice(0);
      assert.doesNotMatch(JSON.stringify(batch), confidential);
      if (onlyChat)
        assert.deepEqual(
          batch.filter((e) => e.event.startsWith("coc7:")),
          [{ event: "coc7:changed", payload: { tableId: a.id, topic: "chat" } }],
        );
    };
  }
  async function assertNoCopies(
    who: Reader,
    currentKeeper = kp,
    recapClues: { name: string; detail: string; audience: string; createdAt: string }[] = [],
  ) {
    const { studioRecap, ...room } = await req("GET", a.path + "/room", who);
    const expected = recapClues.length ? { clues: recapClues, outcomes: [] } : undefined;
    assert.deepEqual(studioRecap, expected);
    assert.doesNotMatch(JSON.stringify(room), confidential);
    for (const path of [
      a.path,
      a.path + "/messages",
      a.board,
      scenarios,
      scenarios + "/page",
      "/offline/snapshot?module=coc7",
    ]) {
      const data = await req("GET", path, who);
      assert.doesNotMatch(JSON.stringify(data), confidential, path);
    }
    if (who === alice || who === bob) {
      const whispers = await req(
        "GET",
        `${a.path}/whispers/${currentKeeper.user.id}/messages`,
        who,
      );
      assert.deepEqual(whispers.items, []);
    }
    // Only the projected handouts may appear, once per delivery, in each recap.
    function checkTranscript(body: string) {
      assert.match(body, /甲桌/);
      let rest = body;
      for (const { name, detail } of recapClues) {
        assert.ok(rest.includes(name) && rest.includes(detail));
        rest = rest.replace(name, "").replace(detail, "");
      }
      assert.doesNotMatch(rest, confidential);
    }
    const text = await send("GET", a.path + "/export", who);
    assert.equal(text.status, 200);
    checkTranscript(await text.text());
    const archive = await send("GET", a.path + "/archive", who);
    assert.equal(archive.status, 200);
    const files = unzipSync(new Uint8Array(await archive.arrayBuffer()));
    checkTranscript(strFromU8(files["index.html"]));
    for (const [name, bytes] of Object.entries(files)) {
      assert.doesNotMatch(name, confidential);
      if (name !== "index.html") assert.doesNotMatch(strFromU8(bytes), confidential, name);
    }
  }
  async function changeSeat(who: Reader, replacement?: string) {
    // /leave and /dismiss are recruitment-only. Keep the issued snapshot and the
    // platform index intact so a reader trusting either instead of the live seat fails.
    const changed = await db
      .collection<{ _id: string; status: string; participants: { userId: string }[] }>(
        "coc7Scenarios",
      )
      .updateOne(
        { _id: a.id, status: "active", "participants.userId": who.user.id },
        replacement
          ? { $set: { "participants.$.characterId": replacement } }
          : { $pull: { participants: { userId: who.user.id } } },
      );
    assert.equal(changed.modifiedCount, 1);
  }
  return {
    send,
    req,
    denied,
    login,
    kp,
    alice,
    bob,
    gm,
    plot,
    a,
    r1,
    otherTables,
    observe,
    assertNoCopies,
    changeSeat,
  };
}
