import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { io, type Socket } from "socket.io-client";
import { buildApp } from "../src/app.js";
import { hashPassword } from "../src/platform/accounts.js";
import diceChat from "../../../examples/modules/dice-chat/index.js";

// Scene channels: whatever way a player reads the table (history, cursors, the roll log, a roll
// by id, images, exports, updates, push), they get nothing of a scene they are not in. Hosts read
// every scene. The same holds for the factions of the map, which have channels only while players
// are in at least two. Checked for the platform's chat (the Generic Troupe) and for CoC7's own.
const mongoUri = process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017";
const password = "scene-chat-test-password";
type Who = { token: string; user: { id: string; displayName: string } };

async function serve(t: test.TestContext) {
  const dbName = "triangle_scenes_" + randomUUID().replaceAll("-", "");
  const { app, db } = await buildApp({ mongoUri, dbName, logger: false, installed: [diceChat] });
  const sockets: Socket[] = [];
  t.after(async () => {
    for (const s of sockets) {
      s.removeAllListeners();
      s.disconnect();
    }
    try {
      assert.match(db.databaseName, /^triangle_scenes_[a-f0-9]{32}$/);
      await db.dropDatabase();
    } finally {
      await app.close();
    }
  });
  const req = (method: string, path: string, who?: Who, payload?: unknown) =>
    app.inject({
      method: method as "GET",
      url: "/api/v1" + path,
      headers: who ? { authorization: "Bearer " + who.token } : {},
      ...(payload === undefined ? {} : { payload: payload as object }),
    });
  const data = (r: Awaited<ReturnType<typeof req>>, status = 200) => {
    assert.equal(r.statusCode, status, r.body);
    return r.json().data;
  };
  const refused = (r: Awaited<ReturnType<typeof req>>, status: number, code: string) => {
    assert.equal(r.statusCode, status, r.body);
    assert.equal(r.json().error.code, code);
  };
  const account = async (displayName: string, role = "player"): Promise<Who> => {
    const email = randomUUID() + "@scene.test";
    await db.collection<{ _id: string }>("users").insertOne({
      _id: randomUUID(),
      email,
      displayName,
      role,
      passwordHash: await hashPassword(password),
      createdAt: new Date(),
    } as { _id: string });
    return data(await req("POST", "/auth/login", undefined, { email, password }));
  };
  const address = await app.listen({ host: "127.0.0.1", port: 0 });
  /** A connection that joined the table's channel and keeps what it is sent. */
  const listen = async (who: Who, tableId: string) => {
    const socket = io(address, {
      auth: { token: who.token },
      reconnection: false,
      transports: ["websocket"],
    });
    sockets.push(socket);
    const heard: { event: string; payload: any }[] = [];
    socket.onAny((event, payload) => heard.push({ event, payload }));
    await new Promise<void>((resolve, reject) => {
      socket.once("connect", resolve);
      socket.once("connect_error", reject);
    });
    const ack = await socket.timeout(5000).emitWithAck("table:join", { tableId });
    assert.equal(ack.ok, true, JSON.stringify(ack));
    // HTTP 201 confirms storage, not dispatch. Wait on a player in the same audience
    // (hosts get a separate push) before testing that a new connection sees no replay.
    const waitForMessage = async (id: string) => {
      const signal = AbortSignal.timeout(5000);
      while (!heard.some((h) => h.event === "table:message" && h.payload.id === id))
        await once(socket, "table:message", { signal });
    };
    return { socket, heard, waitForMessage };
  };
  const layer = () => Array(25).fill(0);
  const map = (id: string) => ({
    id,
    name: id === "hall" ? "大厅" : "地窖",
    width: 5,
    height: 5,
    ground: layer(),
    objects: layer(),
    rugs: layer(),
    props: layer(),
    blocked: layer(),
  });
  /** Runs one tactical action as `who` on the map's current version. */
  const act = async (tableId: string, who: Who, action: object) => {
    const { version } = data(await req("GET", `/tables/${tableId}/tactical`, who));
    return data(await req("POST", `/tables/${tableId}/tactical`, who, { version, action }));
  };
  const settings = async (tableId: string, host: Who, change: object) => {
    const view = data(await req("GET", `/tables/${tableId}/tactical`, host));
    return act(tableId, host, { op: "settings", settings: { ...view.settings, ...change } });
  };
  return { app, db, req, data, refused, account, listen, act, settings, map };
}
const soon = () => new Promise((resolve) => setTimeout(resolve, 250));
/** What GET /tables/{id}/channels adds while every player is in the one default faction. */
const together = (players: string[] | null) => ({
  factionChat: false,
  factions: [{ name: "队伍", players }],
});
const noFactions = { factionChat: false, factions: [] };

test("通用团：场景频道在历史、游标、掷骰记录、单条掷骰、推送里都只给当前场景的人", async (t) => {
  const { db, req, data, refused, account, listen, act, settings, map } = await serve(t);
  const host = await account("主持"),
    ada = await account("艾达"),
    ben = await account("本"),
    watcher = await account("旁观", "gm");
  const { id } = data(
    await req("POST", "/tables", host, { module: "dice-chat", title: "分队" }),
    201,
  );
  for (const p of [ada, ben]) data(await req("POST", `/tables/${id}/join`, p, {}));
  const modules = data(await req("GET", "/modules", host)).modules;
  assert.equal(modules.find((m: any) => m.id === "dice-chat").tables.features.sceneChat, true);
  assert.equal(modules.find((m: any) => m.id === "ta").tables.features.sceneChat, false);

  const say = (who: Who, text: string, scene?: string, operationId?: string) =>
    req("POST", `/tables/${id}/messages`, who, {
      text,
      ...(scene ? { scene } : {}),
      ...(operationId ? { operationId } : {}),
    });
  const read = async (who: Who, query = "") =>
    data(await req("GET", `/tables/${id}/messages?limit=100${query}`, who)).items as any[];
  const texts = async (who: Who, query = "") =>
    (await read(who, query)).filter((m) => m.kind === "text").map((m) => m.text);
  const log = async (who: Who, query = "") =>
    data(await req("GET", `/tables/${id}/rolls?limit=100${query}`, who)).items as any[];
  const channels = async (who: Who) => data(await req("GET", `/tables/${id}/channels`, who));

  // Off by default; a table without a map has none.
  assert.deepEqual(await channels(host), { sceneChat: false, scenes: [], ...noFactions });
  await settings(id, host, { enabled: true });
  await act(id, host, { op: "publish", scenes: [map("hall"), map("cellar")] });
  const view = data(await req("GET", `/tables/${id}/tactical`, host));
  assert.equal(view.settings.sceneChat, false);
  assert.deepEqual(view.supports, { sceneChat: true });
  const cardOf = (who: Who) => view.cards.find((c: any) => c.owner === who.user.id).id as string;
  const place = (who: Who, scene: string, x: number) =>
    act(id, host, { op: "deploy", id: cardOf(who), scene, x, y: 1 });
  await place(ada, "hall", 1);
  await place(ben, "hall", 2);
  data(await req("POST", `/tables/${id}/start`, host));
  refused(await say(ada, "还没开", "hall"), 409, "SCENE_CHAT_OFF");
  // The host may turn it on after the start; a client that does not know it changes nothing.
  await settings(id, host, { sceneChat: true });
  const on = data(await req("GET", `/tables/${id}/tactical`, host));
  const { sceneChat: _, ...older } = on.settings;
  await act(id, host, { op: "settings", settings: { ...older, turn: on.settings.turn } });
  assert.deepEqual(await channels(ada), {
    sceneChat: true,
    scenes: [{ id: "hall", name: "大厅", players: null }],
    ...together(null),
  });
  assert.deepEqual(await channels(host), {
    sceneChat: true,
    scenes: [
      { id: "hall", name: "大厅", players: [ada.user.id, ben.user.id] },
      { id: "cellar", name: "地窖", players: [] },
    ],
    ...together([ada.user.id, ben.user.id]),
  });
  refused(
    await req("GET", `/tables/${id}/channels`, await account("外人")),
    403,
    "TABLE_READ_FORBIDDEN",
  );

  const live = {
    host: await listen(host, id),
    ada: await listen(ada, id),
    ben: await listen(ben, id),
    watcher: await listen(watcher, id),
  };
  const spoken = (who: keyof typeof live) =>
    live[who].heard
      .filter((h) => h.event === "table:message")
      .map((h) => h.payload)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
      .map((m) => m.text);

  // Together in the hall.
  data(await say(ada, "全桌一"), 201);
  const hall = data(await say(ada, "大厅一", "hall"), 201);
  assert.deepEqual(hall.scene, { id: "hall", name: "大厅" });
  assert(!JSON.stringify(hall).includes("audience"));
  assert.deepEqual(await texts(ben), ["全桌一", "大厅一"]);

  // Ben goes down to the cellar.
  await place(ben, "cellar", 1);
  refused(await say(ben, "回大厅", "hall"), 403, "SCENE_CHAT_FORBIDDEN");
  refused(await say(host, "没有这里", "attic"), 404, "SCENE_NOT_FOUND");
  data(await say(ada, "大厅二", "hall"), 201);
  const below = data(await say(ben, "地窖一", "cellar"), 201);
  data(await say(host, "主持在地窖", "cellar"), 201);
  data(await say(host, "全桌二"), 201);
  assert.deepEqual(await texts(ada), ["全桌一", "大厅一", "大厅二", "全桌二"]);
  assert.deepEqual(await texts(ben), ["全桌一", "地窖一", "主持在地窖", "全桌二"]);
  const all = ["全桌一", "大厅一", "大厅二", "地窖一", "主持在地窖", "全桌二"];
  assert.deepEqual(await texts(host), all);
  assert.deepEqual(await texts(watcher), all);
  await soon();
  assert.deepEqual(spoken("ada"), ["全桌一", "大厅一", "大厅二", "全桌二"]);
  assert.deepEqual(spoken("ben"), ["全桌一", "大厅一", "地窖一", "主持在地窖", "全桌二"]);
  assert.deepEqual(spoken("host"), all);
  assert.deepEqual(spoken("watcher"), all);

  // One channel at a time; asking for another scene gives nothing of it.
  assert.deepEqual(await texts(host, "&scene=cellar"), ["地窖一", "主持在地窖"]);
  assert.deepEqual(await texts(host, "&channel=table"), ["全桌一", "全桌二"]);
  assert.deepEqual(await texts(ada, "&scene=cellar"), []);
  // Neither does a cursor into it, nor paging one by one through the whole history.
  refused(await req("GET", `/tables/${id}/messages?before=${below.id}`, ada), 400, "TABLE_CURSOR");
  const paged: string[] = [];
  for (let before = "", more = true; more;) {
    const page = data(
      await req("GET", `/tables/${id}/messages?limit=1${before && `&before=${before}`}`, ben),
    );
    if (page.items[0]?.kind === "text") paged.unshift(page.items[0].text);
    before = page.items[0]?.id;
    more = page.more;
  }
  assert.deepEqual(paged, ["全桌一", "地窖一", "主持在地窖", "全桌二"]);

  // Rolls: free rolls, the module's commands and its system lines follow the channel.
  const roll = data(
    await req("POST", "/dice/rolls", ada, {
      tableId: id,
      expression: "1d6",
      visibility: "table",
      scene: "hall",
    }),
    201,
  );
  assert.deepEqual(roll.scene, { id: "hall", name: "大厅" });
  refused(
    await req("POST", "/dice/rolls", ben, {
      tableId: id,
      expression: "1d6",
      visibility: "table",
      scene: "hall",
    }),
    403,
    "SCENE_CHAT_FORBIDDEN",
  );
  assert.equal((await req("GET", `/dice/rolls/${roll.id}`, ben)).statusCode, 404);
  assert.equal((await req("GET", `/dice/rolls/${roll.id}`, ada)).statusCode, 200);
  assert.equal((await req("GET", `/dice/rolls/${roll.id}`, host)).statusCode, 200);
  refused(await req("GET", `/tables/${id}/rolls?before=${roll.id}`, ben), 400, "TABLE_CURSOR");
  for (const command of ["/r 2d6", "/ra 50 侦查", "/r 2d1"])
    data(await req("POST", `/dice-chat/tables/${id}/command`, ben, { command, scene: "cellar" }));
  refused(
    await req("POST", `/dice-chat/tables/${id}/command`, ben, { command: "/r 1d6", scene: "hall" }),
    403,
    "SCENE_CHAT_FORBIDDEN",
  );
  // So do the quick dice on the module's own sheets.
  data(
    await req("PUT", `/dice-chat/tables/${id}/template`, host, {
      name: "分队卡",
      sheetStyle: "paper",
      widgets: [
        {
          id: "w_dice",
          key: "dice",
          kind: "dice",
          label: "搜查",
          span: 4,
          see: "all",
          edit: "owner",
          expression: "1d20",
        },
      ],
    }),
  );
  const sheet = `/dice-chat/tables/${id}/custom-sheets/${ben.user.id}`;
  data(await req("PUT", sheet, host, { characterName: "本", values: {} }));
  const quick = data(
    await req("POST", `${sheet}/roll`, ben, { widgetId: "w_dice", scene: "cellar" }),
  );
  assert.deepEqual(quick.scene, { id: "cellar", name: "地窖" });
  refused(
    await req("POST", `${sheet}/roll`, ben, { widgetId: "w_dice", scene: "hall" }),
    403,
    "SCENE_CHAT_FORBIDDEN",
  );
  assert.deepEqual([...new Set((await log(ben)).map((r) => r.scene?.id))], ["cellar"]);
  assert((await log(ben)).some((r) => r.id === quick.id));
  assert((await log(ben)).length >= 4);
  assert.deepEqual(
    (await log(ada)).map((r) => r.id),
    [roll.id],
  );
  const below2 = (await read(host, "&scene=cellar")).filter((m) => m.kind === "system");
  assert(below2.length >= 1, "the module's lines go where the command was typed");
  assert(!(await read(ada)).some((m) => m.scene?.id === "cellar"));
  await soon();
  assert(!live.ada.heard.some((h) => h.payload?.scene?.id === "cellar"));

  // Back upstairs: what was said meanwhile stays unheard, the cellar is left behind, and a new
  // connection reads the same.
  await place(ben, "hall", 2);
  const back = [...(await texts(ben))];
  assert.deepEqual(back, ["全桌一", "大厅一", "全桌二"]);
  assert.deepEqual(
    (await log(ben)).map((r) => r.scene?.id ?? null),
    [],
  );
  live.ben.socket.disconnect();
  const missed = data(await say(ada, "大厅三", "hall"), 201);
  await live.ada.waitForMessage(missed.id);
  const again = await listen(ben, id);
  assert.deepEqual(await texts(ben), [...back, "大厅三"]);
  assert.deepEqual(
    again.heard.filter((h) => h.event === "table:message"),
    [],
  );

  // A hidden token is nowhere.
  await act(id, host, { op: "manage", id: cardOf(ben), hidden: true });
  assert.deepEqual((await channels(ben)).scenes, []);
  assert.deepEqual(await texts(ben), ["全桌一", "全桌二"]);
  await act(id, host, { op: "manage", id: cardOf(ben), hidden: false });

  // Repeating an operation in another channel is another message, not a copy.
  const op = randomUUID();
  const first = data(await say(ada, "重复", "hall", op), 201);
  assert.equal(data(await say(ada, "重复", "hall", op)).id, first.id);
  refused(await say(ada, "重复", undefined, op), 409, "TABLE_OPERATION_CONFLICT");

  // Turned off: no new scene talk, and what was said stays where it was.
  await settings(id, host, { sceneChat: false });
  refused(await say(ada, "关了", "hall"), 409, "SCENE_CHAT_OFF");
  // Her scene is still listed: what she heard there can still be read.
  assert.deepEqual(await channels(ada), {
    sceneChat: false,
    scenes: [{ id: "hall", name: "大厅", players: null }],
    ...noFactions,
  });
  assert((await texts(ada)).includes("大厅一"));
  assert(!(await texts(ada)).includes("地窖一"));
  await settings(id, host, { sceneChat: true });

  // Without the saved presence nobody but the hosts reads a scene: never the whole table.
  await db
    .collection<{ _id: string }>("tableTacticalMaps")
    .updateOne({ _id: id }, { $unset: { chat: "" } });
  assert.deepEqual(await texts(ada), ["全桌一", "全桌二"]);
  await settings(id, host, { sceneChat: true });

  // After the end everyone keeps what they heard, and only that.
  data(await req("POST", `/tables/${id}/end`, host));
  assert.deepEqual(await texts(ada), ["全桌一", "大厅一", "大厅二", "全桌二", "大厅三", "重复"]);
  assert.deepEqual(await texts(ben), [
    "全桌一",
    "大厅一",
    "地窖一",
    "主持在地窖",
    "全桌二",
    "大厅三",
    "重复",
  ]);
  refused(await say(host, "结束后", "hall"), 409, "TABLE_ENDED");
});

test("通用团：阵营频道只在玩家分属至少两个阵营时开放，跨场景送达，且只给本阵营的人", async (t) => {
  const { req, data, refused, account, listen, act, settings, map } = await serve(t);
  const host = await account("主持"),
    ada = await account("艾达"),
    ben = await account("本"),
    cyn = await account("辛");
  const { id } = data(
    await req("POST", "/tables", host, { module: "dice-chat", title: "两边" }),
    201,
  );
  for (const p of [ada, ben, cyn]) data(await req("POST", `/tables/${id}/join`, p, {}));
  const say = (who: Who, text: string, to: object = {}, operationId?: string) =>
    req("POST", `/tables/${id}/messages`, who, {
      text,
      ...to,
      ...(operationId ? { operationId } : {}),
    });
  const read = async (who: Who, query = "") =>
    data(await req("GET", `/tables/${id}/messages?limit=100${query}`, who)).items as any[];
  const texts = async (who: Who, query = "") =>
    (await read(who, query)).filter((m) => m.kind === "text").map((m) => m.text);
  const log = async (who: Who) =>
    (data(await req("GET", `/tables/${id}/rolls?limit=100`, who)).items as any[]).map((r) => r.id);
  const channels = async (who: Who) => data(await req("GET", `/tables/${id}/channels`, who));
  const factions = async (who: Who) => {
    const { factionChat, factions } = await channels(who);
    return { factionChat, factions };
  };
  const team = { faction: "队伍" },
    red = { faction: "红队" };

  // Ada and Ben are in different scenes; an NPC stands between them.
  await settings(id, host, { enabled: true, sceneChat: true });
  await act(id, host, {
    op: "publish",
    scenes: [
      { ...map("hall"), pawns: [{ x: 3, y: 3, name: "看门人", portrait: 2, hidden: false }] },
      map("cellar"),
    ],
  });
  const view = data(await req("GET", `/tables/${id}/tactical`, host));
  const tokenOf = (who: Who) => view.cards.find((c: any) => c.owner === who.user.id).id as string;
  const npc = view.scenes[0].pawns.find((t: any) => t.name === "看门人").id as string;
  const manage = (token: string, change: object) =>
    act(id, host, { op: "manage", id: token, ...change });
  for (const [who, scene, x] of [
    [ada, "hall", 1],
    [ben, "cellar", 1],
    [cyn, "cellar", 2],
  ] as const)
    await act(id, host, { op: "deploy", id: tokenOf(who), scene, x, y: 1 });
  data(await req("POST", `/tables/${id}/start`, host));
  const everyone = [ada, ben, cyn].map((p) => p.user.id);

  // One faction: no channel, for nobody. An NPC handed to a player does not make another.
  await manage(npc, { controller: ada.user.id });
  assert.deepEqual(await factions(host), together(everyone));
  assert.deepEqual(await factions(ada), together(null));
  for (const who of [ada, host]) refused(await say(who, "只有我们", team), 409, "FACTION_CHAT_OFF");
  refused(await say(ada, "给看门人", { faction: "NPC" }), 403, "FACTION_CHAT_FORBIDDEN");
  refused(await say(host, "给看门人", { faction: "NPC" }), 409, "FACTION_CHAT_OFF");

  // Cyn changes sides.
  await manage(tokenOf(cyn), red);
  assert.deepEqual(await factions(host), {
    factionChat: true,
    factions: [
      { name: "队伍", players: [ada.user.id, ben.user.id] },
      { name: "红队", players: [cyn.user.id] },
    ],
  });
  assert.deepEqual(await factions(ada), {
    factionChat: true,
    factions: [{ name: "队伍", players: null }],
  });
  assert.deepEqual(await factions(cyn), {
    factionChat: true,
    factions: [{ name: "红队", players: null }],
  });
  const live = {
    host: await listen(host, id),
    ada: await listen(ada, id),
    ben: await listen(ben, id),
    cyn: await listen(cyn, id),
  };
  const spoken = (who: keyof typeof live) =>
    live[who].heard
      .filter((h) => h.event === "table:message")
      .map((h) => h.payload)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
      .map((m) => m.text);

  // It reaches across the scenes, and only this side.
  const plan = data(await say(ada, "从后门进", team), 201);
  assert.equal(plan.faction, "队伍");
  assert.equal(plan.scene, null);
  assert(!JSON.stringify(plan).includes("audience"));
  data(await say(cyn, "他们来了", red), 201);
  data(await say(host, "你们看到烟", red), 201);
  data(await say(ben, "地窖里", { scene: "cellar" }), 201);
  data(await say(ben, "大家好"), 201);
  refused(await say(cyn, "偷听", team), 403, "FACTION_CHAT_FORBIDDEN");
  refused(await say(ada, "没有这队", { faction: "蓝队" }), 403, "FACTION_CHAT_FORBIDDEN");
  refused(await say(host, "没有这队", { faction: "蓝队" }), 409, "FACTION_CHAT_OFF");
  refused(await say(ada, "两处", { ...team, scene: "hall" }), 400, "CHANNEL_AMBIGUOUS");
  refused(await say(ada, "空名", { faction: "  " }), 400, "VALIDATION_ERROR");
  const expected = {
    host: ["从后门进", "他们来了", "你们看到烟", "地窖里", "大家好"],
    ada: ["从后门进", "大家好"],
    ben: ["从后门进", "地窖里", "大家好"],
    cyn: ["他们来了", "你们看到烟", "地窖里", "大家好"],
  };
  await soon();
  for (const [name, who] of Object.entries({ host, ada, ben, cyn }) as [keyof typeof live, Who][]) {
    assert.deepEqual(await texts(who), expected[name], name);
    assert.deepEqual(spoken(name), expected[name], name + " by push");
  }
  const named = (name: string) => `&faction=${encodeURIComponent(name)}`;
  assert.deepEqual(await texts(host, named("红队")), ["他们来了", "你们看到烟"]);
  assert.deepEqual(await texts(host, "&channel=table"), ["大家好"]);
  assert.deepEqual(await texts(cyn, "&channel=table"), ["大家好"]);
  assert.deepEqual(await texts(cyn, named("队伍")), []);
  refused(await req("GET", `/tables/${id}/messages?before=${plan.id}`, cyn), 400, "TABLE_CURSOR");

  // Dice: free rolls, the module's commands, and its system lines.
  const free = (who: Who, to: object) =>
    req("POST", "/dice/rolls", who, { tableId: id, expression: "1d6", visibility: "table", ...to });
  const roll = data(await free(ada, team), 201);
  assert.deepEqual([roll.faction, roll.scene], ["队伍", null]);
  refused(await free(cyn, team), 403, "FACTION_CHAT_FORBIDDEN");
  refused(await free(ada, { ...team, scene: "hall" }), 400, "CHANNEL_AMBIGUOUS");
  assert.equal((await req("GET", `/dice/rolls/${roll.id}`, ben)).statusCode, 200);
  assert.equal((await req("GET", `/dice/rolls/${roll.id}`, host)).statusCode, 200);
  assert.equal((await req("GET", `/dice/rolls/${roll.id}`, cyn)).statusCode, 404);
  refused(await req("GET", `/tables/${id}/rolls?before=${roll.id}`, cyn), 400, "TABLE_CURSOR");
  const command = (who: Who, text: string, to: object) =>
    req("POST", `/dice-chat/tables/${id}/command`, who, { command: text, ...to });
  for (const line of ["/r 2d6", "/ra 50 侦查", "/r 2d1"]) data(await command(cyn, line, red));
  refused(await command(cyn, "/r 1d6", team), 403, "FACTION_CHAT_FORBIDDEN");
  refused(await command(cyn, "/r 1d6", { ...red, scene: "cellar" }), 400, "CHANNEL_AMBIGUOUS");
  refused(await command(cyn, "/r 1d6", { faction: 5 }), 400, "VALIDATION_ERROR");
  assert.deepEqual(await log(ada), [roll.id]);
  assert.deepEqual(await log(ben), [roll.id]);
  assert((await log(cyn)).length >= 3 && !(await log(cyn)).includes(roll.id));
  const lines = (await read(host, named("红队"))).filter((m) => m.kind === "system");
  assert(lines.length >= 1, "the module's lines go where the command was typed");
  assert(!(await read(ada)).some((m) => m.faction === "红队"));
  await soon();
  assert(!live.ada.heard.some((h) => h.payload?.faction === "红队"));
  assert(!live.cyn.heard.some((h) => h.payload?.faction === "队伍"));

  // A hidden token still has its side. One name is not another operation's.
  await manage(tokenOf(ben), { hidden: true });
  assert((await texts(ben)).includes("从后门进"));
  const op = randomUUID();
  const first = data(await say(ben, "我躲好了", team, op), 201);
  assert.equal(data(await say(ben, "我躲好了", team, op)).id, first.id);
  refused(await say(ben, "我躲好了", {}, op), 409, "TABLE_OPERATION_CONFLICT");
  await manage(tokenOf(ben), { hidden: false });

  // Ben goes over: the plans stay behind, and what the others said before is not his to read.
  await manage(tokenOf(ben), red);
  assert.deepEqual(await texts(ben), ["地窖里", "大家好"]);
  refused(await say(ben, "再见", team), 403, "FACTION_CHAT_FORBIDDEN");
  data(await say(cyn, "欢迎", red), 201);
  assert.deepEqual(await texts(ben), ["地窖里", "大家好", "欢迎"]);
  live.ben.socket.disconnect();
  const missed = data(await say(cyn, "掉线时说的", red), 201);
  await live.cyn.waitForMessage(missed.id);
  const again = await listen(ben, id);
  assert.deepEqual(await texts(ben), ["地窖里", "大家好", "欢迎", "掉线时说的"]);
  assert.deepEqual(
    again.heard.filter((h) => h.event === "table:message"),
    [],
  );

  // All on one side again: the channel closes, and its members keep what they were told there.
  await manage(tokenOf(ada), red);
  assert.deepEqual(await factions(ada), {
    factionChat: false,
    factions: [{ name: "红队", players: null }],
  });
  refused(await say(ada, "都在这边了", red), 409, "FACTION_CHAT_OFF");
  assert.deepEqual(await texts(cyn), [...expected.cyn, "欢迎", "掉线时说的"]);
  assert.deepEqual(await texts(ada), ["大家好"]);

  // A player without a character of their own has the side of the tokens handed to them.
  await act(id, host, { op: "manage", id: tokenOf(ada), remove: true });
  assert.deepEqual(await factions(ada), {
    factionChat: true,
    factions: [{ name: "NPC", players: null }],
  });
  data(await say(ada, "看门人在此", { faction: "NPC" }), 201);
  await manage(npc, { controller: null });
  assert.deepEqual(await factions(ada), noFactions);
  assert.deepEqual(await texts(ada), ["大家好"]);

  // Turned off, the names are the host's again; after the end everyone keeps what they heard.
  await settings(id, host, { sceneChat: false });
  assert.deepEqual(await factions(host), noFactions);
  assert.deepEqual(await factions(cyn), noFactions);
  refused(await say(cyn, "关了", red), 409, "SCENE_CHAT_OFF");
  assert.deepEqual(await texts(cyn), [...expected.cyn, "欢迎", "掉线时说的"]);
  data(await req("POST", `/tables/${id}/end`, host));
  assert.deepEqual(await texts(ada), ["从后门进", "大家好", "我躲好了", "看门人在此"]);
  assert.deepEqual(await texts(ben), [
    "从后门进",
    "地窖里",
    "大家好",
    "我躲好了",
    "欢迎",
    "掉线时说的",
  ]);
  assert.deepEqual(await texts(cyn), [...expected.cyn, "欢迎", "掉线时说的"]);
});

test("角色卡动作的掷骰和说明发到所选场景，重试中的写入也不会落到全桌", async (t) => {
  const { db, req, data, refused, account, act, settings, map } = await serve(t);
  const host = await account("主持"),
    ada = await account("艾达"),
    ben = await account("本");
  const { id } = data(
    await req("POST", "/tables", host, { module: "dice-chat", title: "动作" }),
    201,
  );
  const sheet = data(
    await req("POST", "/sheets", ada, { module: "dice-chat", kind: "character", name: "甲" }),
    201,
  );
  data(await req("POST", `/tables/${id}/join`, ada, { sheetId: sheet.id }));
  data(await req("POST", `/tables/${id}/join`, ben, {}));
  await settings(id, host, { enabled: true, sceneChat: true });
  await act(id, host, { op: "publish", scenes: [map("hall"), map("cellar")] });
  const { cards } = data(await req("GET", `/tables/${id}/tactical`, host));
  for (const [who, scene] of [
    [ada, "hall"],
    [ben, "cellar"],
  ] as const) {
    const card = cards.find((c: any) => c.owner === who.user.id);
    await act(id, host, { op: "deploy", id: card.id, scene, x: 1, y: 1 });
  }
  data(await req("POST", `/tables/${id}/start`, host));
  const run = (scene?: string) =>
    req("POST", `/sheets/${sheet.id}/actions/roll`, ada, {
      tableId: id,
      params: { stat: "might" },
      ...(scene ? { scene } : {}),
    });
  refused(await run("cellar"), 403, "SCENE_CHAT_FORBIDDEN");
  const done = data(await run("hall"), 201);
  for (const part of [...done.rolls, ...done.messages]) assert.equal(part.scene?.id, "hall");
  assert(done.rolls.length && done.messages.length);
  const seen = async (who: Who) =>
    (
      data(await req("GET", `/tables/${id}/messages?limit=100`, who)).items as {
        kind: string;
        scene: unknown;
      }[]
    ).filter((m) => m.scene).length;
  assert.equal(await seen(ada), done.rolls.length + done.messages.length);
  assert.equal(await seen(ben), 0);
  data(await run(), 201);
  assert.equal(await seen(ben), 0);
  // Stored copies name their audience; the answers never do.
  const stored = await db.collection("tableMessages").findOne({ scene: { $exists: true } });
  assert.deepEqual(stored?.audience, [ada.user.id]);
  assert(!JSON.stringify(done).includes("audience"));
});

/** A CoC7 investigation under way: 甲 (Ada's) is in the hall, 乙 (Ben's) in the cellar. */
async function investigate(t: test.TestContext) {
  const served = await serve(t);
  const { app, req, data, account, act, settings, map } = served;
  const keeper = await account("守密人", "gm"),
    ada = await account("艾达"),
    ben = await account("本");
  const investigator = async (who: Who, name: string) => {
    const batch = data(await req("POST", "/coc7/generation-batches", who), 201);
    return data(
      await req("POST", "/coc7/characters", who, {
        batchId: batch.id,
        choice: 0,
        method: "random",
        profile: { name, age: 30, occupationId: "occ-2" },
      }),
      201,
    );
  };
  const cards = { ada: await investigator(ada, "甲"), ben: await investigator(ben, "乙") };
  const s = data(
    await req("POST", "/coc7/scenarios", keeper, {
      title: "分头调查",
      capacity: 4,
      pointBuy: false,
    }),
    201,
  );
  const base = `/coc7/scenarios/${s.id}`;
  for (const [who, card] of [
    [ada, cards.ada],
    [ben, cards.ben],
  ] as const) {
    data(await req("POST", base + "/join", who, { characterId: card.id }));
    const current = data(await req("GET", `/coc7/characters/${card.id}`, who));
    data(
      await req("POST", `${base}/reviews/${who.user.id}`, keeper, {
        characterId: card.id,
        cardVersion: current.version,
        decision: "approved",
      }),
    );
  }
  await settings(s.id, keeper, { enabled: true, sceneChat: true });
  await act(s.id, keeper, { op: "publish", scenes: [map("hall"), map("cellar")] });
  const place = (card: { id: string }, scene: string, x: number) =>
    act(s.id, keeper, { op: "deploy", id: `investigator:${card.id}`, scene, x, y: 1 });
  await place(cards.ada, "hall", 1);
  await place(cards.ben, "cellar", 1);
  data(await req("POST", base + "/start", keeper, {}));

  const read = async (who: Who, query = "") =>
    data(await req("GET", `${base}/messages${query}`, who)).items as any[];
  const contents = async (who: Who) =>
    (await read(who)).filter((m) => m.kind === "text").map((m) => m.content);
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "base64",
  );
  const boundary = "scene-boundary";
  /** Shows a picture in the channel the query names. */
  const picture = async (who: Who, query: string) =>
    data(
      await app.inject({
        method: "POST",
        url: `/api/v1${base}/images?${query}`,
        headers: {
          authorization: "Bearer " + who.token,
          "content-type": `multipart/form-data; boundary=${boundary}`,
        },
        payload: Buffer.concat([
          Buffer.from(
            `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.png"\r\nContent-Type: image/png\r\n\r\n`,
          ),
          png,
          Buffer.from(`\r\n--${boundary}--\r\n`),
        ]),
      }),
      201,
    );
  const npc = async (name: string, dex = 50) =>
    data(
      await req("POST", base + "/npcs", keeper, {
        name,
        stats: { STR: 50, SIZ: 50, DEX: dex, CON: 50 },
        hp: 10,
        hpMax: 10,
        skills: [{ id: randomUUID(), name: "格斗：斗殴", value: 40 }],
        weapons: [],
      }),
      201,
    );
  const text = async (who: Who) => (await req("GET", base + "/export", who)).body;
  return { ...served, keeper, ada, ben, cards, s, base, place, read, contents, picture, npc, text };
}

test("CoC7：场景频道覆盖记录、图片、更新、撤回、燃运通知、导出和战斗", async (t) => {
  const { db, req, data, refused, listen, ...at } = await investigate(t);
  const { keeper, ada, ben, cards, s, base, place, read, contents, text } = at;
  const say = (who: Who, content: string, scene?: string) =>
    req("POST", base + "/messages", who, { content, ...(scene ? { scene } : {}) });
  assert.deepEqual(data(await req("GET", `/tables/${s.id}/channels`, ben)), {
    sceneChat: true,
    scenes: [{ id: "cellar", name: "地窖", players: null }],
    ...together(null),
  });
  const live = { ada: await listen(ada, s.id), ben: await listen(ben, s.id) };
  const told = (who: keyof typeof live) =>
    live[who].heard.filter((h) => h.event === "coc7:changed" && h.payload.topic === "chat").length;

  data(await say(keeper, "全桌"), 201);
  const upstairs = data(await say(ada, "楼上", "hall"), 201);
  assert.deepEqual(upstairs.scene, { id: "hall", name: "大厅" });
  refused(await say(ben, "偷听", "hall"), 403, "SCENE_CHAT_FORBIDDEN");
  data(await say(ben, "楼下", "cellar"), 201);
  assert.deepEqual(await contents(ada), ["全桌", "楼上"]);
  assert.deepEqual(await contents(ben), ["全桌", "楼下"]);
  assert.deepEqual(await contents(keeper), ["全桌", "楼上", "楼下"]);
  assert.deepEqual(
    (await read(keeper, "?scene=hall")).map((m) => m.content),
    ["楼上"],
  );
  assert.deepEqual(await read(ben, "?scene=hall"), []);
  await soon();
  assert.equal(told("ada"), 2);
  assert.equal(told("ben"), 2);

  // Every other way to a message of the hall is closed to the one in the cellar.
  refused(await req("GET", `${base}/messages?before=${upstairs.id}`, ben), 400, "COC_CURSOR");
  const picture = await at.picture(ada, "scene=hall");
  assert.equal(picture.scene.id, "hall");
  assert.equal((await req("GET", picture.imageUrl, ada)).statusCode, 200);
  assert.equal((await req("GET", picture.imageUrl, keeper)).statusCode, 200);
  refused(await req("GET", picture.imageUrl, ben), 404, "COC_IMAGE");
  refused(
    await req("POST", `${base}/messages/${upstairs.id}/retract`, ben, {
      operationId: randomUUID(),
    }),
    404,
    "COC_MESSAGE",
  );
  data(
    await req("POST", `${base}/messages/${upstairs.id}/retract`, ada, {
      operationId: randomUUID(),
    }),
  );
  const updates = async (who: Who) =>
    data(await req("POST", `${base}/messages/updates`, who, { ids: [upstairs.id] })).items.length;
  assert.equal(await updates(ada), 1);
  assert.equal(await updates(ben), 0);

  // Dice of every kind, and the records behind them.
  const check = data(
    await req("POST", base + "/rolls", ada, {
      kind: "skill",
      key: "left-25",
      purpose: "大厅检定",
      scene: "hall",
    }),
    201,
  );
  data(
    await req("POST", base + "/dice", ada, {
      operationId: randomUUID(),
      count: 2,
      sides: 6,
      purpose: "大厅自定义",
      scene: "hall",
    }),
    201,
  );
  data(
    await req("POST", "/dice/rolls", ada, {
      tableId: s.id,
      expression: "1d8",
      purpose: "大厅自由",
      visibility: "table",
      scene: "hall",
    }),
    201,
  );
  const npc = await at.npc("管家");
  data(
    await req("POST", `${base}/npcs/${npc.id}/rolls`, keeper, {
      kind: "attribute",
      key: "DEX",
      purpose: "大厅管家",
      audience: "table",
      scene: "hall",
    }),
    201,
  );
  const purposes = async (who: Who) =>
    (await read(who)).filter((m) => m.kind === "roll").map((m) => m.content.split("：")[1]);
  assert.deepEqual(await purposes(ada), ["大厅检定", "大厅自定义", "大厅自由", "大厅管家"]);
  assert.deepEqual(await purposes(ben), []);
  const records = await db.collection<any>("diceRolls").find({ tableId: s.id }).toArray();
  assert.equal(records.length, 4);
  for (const r of records) {
    assert.equal(r.scene?.id, "hall", r.purpose);
    assert.equal((await req("GET", `/dice/rolls/${r._id}`, ben)).statusCode, 404);
    assert.equal((await req("GET", `/dice/rolls/${r._id}`, ada)).statusCode, 200);
  }

  // Notices about an investigator are told where that investigator is.
  const card = data(await req("GET", `/coc7/characters/${cards.ada.id}`, keeper));
  data(
    await req("PATCH", `/coc7/characters/${cards.ada.id}/resources`, keeper, {
      operationId: randomUUID(),
      version: card.version,
      scenarioId: s.id,
      reason: "摔倒",
      ...card.resources,
      hp: card.resources.hp - 1,
    }),
  );
  const system = async (who: Who, word: string) =>
    (await read(who)).some((m) => m.kind === "system" && m.content.includes(word));
  assert.equal(await system(ada, "摔倒"), true);
  assert.equal(await system(keeper, "摔倒"), true);
  assert.equal(await system(ben, "摔倒"), false);

  // Luck: the notice follows the roll, also when its roller has walked away since.
  await db.collection<any>("coc7Messages").updateOne(
    { _id: check.id },
    {
      $set: {
        "roll.value": 60,
        "roll.target": 50,
        "roll.level": "failure",
        "roll.success": false,
      },
    },
  );
  await db
    .collection<any>("coc7Characters")
    .updateOne({ _id: cards.ada.id }, { $set: { "resources.luck": 50 } });
  await place(cards.ada, "cellar", 2);
  await place(cards.ben, "hall", 2);
  const spent = data(
    await req("POST", `${base}/rolls/${check.id}/luck`, ada, {
      operationId: randomUUID(),
      amount: 10,
    }),
  );
  assert.equal(spent.roll.value, 50);
  // Ben is in the hall now, and hears nothing of what happened there before he came.
  assert.equal(await system(ben, "燃烧了"), false);
  assert.deepEqual(await purposes(ben), []);
  assert.deepEqual(await contents(ben), ["全桌"]);
  assert.deepEqual(await contents(ada), ["全桌"]);
  assert.equal(await system(keeper, "燃烧了"), true);

  // A fight in the cellar, where only Ada and the butler are.
  const fight = data(
    await req("POST", base + "/combat/start", keeper, {
      operationId: randomUUID(),
      mode: "manual",
      scene: "cellar",
      members: [
        { kind: "investigator", id: cards.ada.id, side: "调查员" },
        { kind: "npc", id: npc.id, side: "敌人" },
      ],
    }),
  ).combat;
  assert.deepEqual(fight.scene, { id: "cellar", name: "地窖" });
  assert.equal(data(await req("GET", base + "/combat", ada)).combat.combatId, fight.combatId);
  assert.equal(data(await req("GET", base + "/combat", ben)).combat, null);
  assert.equal(await system(ada, "战斗开始"), true);
  assert.equal(await system(ben, "战斗开始"), false);
  data(
    await req("POST", base + "/combat/commands", keeper, {
      operationId: randomUUID(),
      combatId: fight.combatId,
      version: fight.version,
      action: "end",
    }),
  );
  // NPCs fighting by themselves: the log, the dice and the lines they speak stay there too.
  const guard = await at.npc("护卫", 40);
  const ids = async (who: Who) => new Set((await read(who)).map((m) => m.id));
  const before = await ids(keeper);
  const brawl = data(
    await req("POST", base + "/combat/start", keeper, {
      operationId: randomUUID(),
      mode: "auto",
      scene: "cellar",
      members: [
        { kind: "npc", id: npc.id, side: "管家" },
        { kind: "npc", id: guard.id, side: "护卫" },
      ],
    }),
  ).combat;
  const fought = (await read(keeper)).filter((m) => !before.has(m.id));
  assert(fought.some((m) => m.kind === "text" && m.npcId === guard.id));
  assert(fought.some((m) => m.kind === "roll"));
  for (const m of fought) assert.equal(m.scene?.id, "cellar", m.content);
  const [near, far] = [await ids(ada), await ids(ben)];
  assert(fought.some((m) => m.kind === "text" && near.has(m.id)));
  assert(!fought.some((m) => far.has(m.id)));
  if (brawl.status === "active")
    data(
      await req("POST", base + "/combat/commands", keeper, {
        operationId: randomUUID(),
        combatId: brawl.combatId,
        version: brawl.version,
        action: "end",
      }),
    );

  // Exports while it runs, and after the end.
  assert(!(await text(ben)).includes("大厅检定"));
  assert(!(await text(ben)).includes("楼下"));
  assert((await text(keeper)).includes("〔大厅〕"));
  data(await req("POST", base + "/end", keeper, {}));
  assert((await text(ben)).includes("楼下"));
  assert(!(await text(ben)).includes("大厅检定"));
  assert(!(await text(ben)).includes("战斗开始"));
  assert((await text(ada)).includes("大厅检定"));
  assert((await text(ada)).includes("战斗开始"));
  assert(!(await text(ada)).includes("楼下"));
});

test("CoC7：阵营频道跨场景送达，其他阵营没有玩家时不开放，且各种读法都只给本阵营", async (t) => {
  const { db, req, data, refused, listen, act, ...at } = await investigate(t);
  const { keeper, ada, ben, cards, s, base, place, read, contents, text } = at;
  const say = (who: Who, content: string, faction?: string) =>
    req("POST", base + "/messages", who, { content, ...(faction ? { faction } : {}) });
  const join = (card: { id: string }, faction: string) =>
    act(s.id, keeper, { op: "manage", id: `investigator:${card.id}`, faction });
  const channels = async (who: Who) => data(await req("GET", `/tables/${s.id}/channels`, who));

  // Everyone is in the one default faction.
  refused(await say(ada, "还没有", "队伍"), 409, "FACTION_CHAT_OFF");
  refused(await say(keeper, "还没有", "队伍"), 409, "FACTION_CHAT_OFF");

  await join(cards.ben, "教团");
  assert.deepEqual((await channels(ada)).factions, [{ name: "队伍", players: null }]);
  assert.deepEqual((await channels(ben)).factions, [{ name: "教团", players: null }]);
  assert.equal((await channels(keeper)).factionChat, true);
  const live = { ada: await listen(ada, s.id), ben: await listen(ben, s.id) };
  const told = (who: keyof typeof live) =>
    live[who].heard.filter((h) => h.event === "coc7:changed" && h.payload.topic === "chat").length;

  data(await say(keeper, "大家好"), 201);
  const secret = data(await say(ben, "今晚动手", "教团"), 201);
  assert.deepEqual([secret.scene, secret.faction], [null, "教团"]);
  refused(await say(ada, "偷听", "教团"), 403, "FACTION_CHAT_FORBIDDEN");
  data(await say(keeper, "你们察觉到什么", "队伍"), 201);
  assert.deepEqual(await contents(ada), ["大家好", "你们察觉到什么"]);
  assert.deepEqual(await contents(ben), ["大家好", "今晚动手"]);
  assert.deepEqual(await contents(keeper), ["大家好", "今晚动手", "你们察觉到什么"]);
  const named = (name: string) => `?faction=${encodeURIComponent(name)}`;
  assert.deepEqual(
    (await read(keeper, named("教团"))).map((m) => m.content),
    ["今晚动手"],
  );
  assert.deepEqual(await read(ada, named("教团")), []);
  await soon();
  assert.equal(told("ada"), 2);
  assert.equal(told("ben"), 2);

  // Cursors, pictures, retractions, dice and their records.
  refused(await req("GET", `${base}/messages?before=${secret.id}`, ada), 400, "COC_CURSOR");
  const picture = await at.picture(ben, `faction=${encodeURIComponent("教团")}`);
  assert.equal(picture.faction, "教团");
  assert.equal((await req("GET", picture.imageUrl, ben)).statusCode, 200);
  assert.equal((await req("GET", picture.imageUrl, keeper)).statusCode, 200);
  refused(await req("GET", picture.imageUrl, ada), 404, "COC_IMAGE");
  const operation = () => ({ operationId: randomUUID() });
  const retract = `${base}/messages/${secret.id}/retract`;
  refused(await req("POST", retract, ada, operation()), 404, "COC_MESSAGE");
  data(await req("POST", retract, ben, operation()));
  const updates = async (who: Who) =>
    data(await req("POST", `${base}/messages/updates`, who, { ids: [secret.id] })).items.length;
  assert.deepEqual([await updates(ben), await updates(ada)], [1, 0]);
  const check = data(
    await req("POST", base + "/rolls", ben, {
      kind: "skill",
      key: "left-25",
      purpose: "教团检定",
      faction: "教团",
    }),
    201,
  );
  data(
    await req("POST", base + "/dice", ben, {
      ...operation(),
      count: 2,
      sides: 6,
      purpose: "教团自定义",
      faction: "教团",
    }),
    201,
  );
  const priest = await at.npc("祭司");
  data(
    await req("POST", `${base}/npcs/${priest.id}/rolls`, keeper, {
      kind: "attribute",
      key: "DEX",
      purpose: "教团祭司",
      audience: "table",
      faction: "教团",
    }),
    201,
  );
  const purposes = async (who: Who) =>
    (await read(who)).filter((m) => m.kind === "roll").map((m) => m.content.split("：")[1]);
  assert.deepEqual(await purposes(ben), ["教团检定", "教团自定义", "教团祭司"]);
  assert.deepEqual(await purposes(ada), []);
  const records = await db.collection<any>("diceRolls").find({ tableId: s.id }).toArray();
  assert.equal(records.length, 3);
  for (const r of records) {
    assert.equal(r.faction, "教团", r.purpose);
    assert.equal((await req("GET", `/dice/rolls/${r._id}`, ada)).statusCode, 404);
    assert.equal((await req("GET", `/dice/rolls/${r._id}`, ben)).statusCode, 200);
  }

  // Burning luck on it tells the same faction, wherever its investigators are.
  await db.collection<any>("coc7Messages").updateOne(
    { _id: check.id },
    {
      $set: {
        "roll.value": 60,
        "roll.target": 50,
        "roll.level": "failure",
        "roll.success": false,
      },
    },
  );
  await db
    .collection<any>("coc7Characters")
    .updateOne({ _id: cards.ben.id }, { $set: { "resources.luck": 50 } });
  await place(cards.ben, "hall", 2);
  data(await req("POST", `${base}/rolls/${check.id}/luck`, ben, { ...operation(), amount: 10 }));
  const burnt = async (who: Who) =>
    (await read(who)).some((m) => m.kind === "system" && m.content.includes("燃烧了"));
  assert.deepEqual([await burnt(ben), await burnt(keeper), await burnt(ada)], [true, true, false]);
  assert((await text(keeper)).includes("〔阵营：教团〕"));
  assert(!(await text(ada)).includes("教团"));

  // Ada changes sides: nothing of what was said before she came, and nothing of her old side's.
  await join(cards.ada, "教团");
  assert.deepEqual(await contents(ada), ["大家好"]);
  assert.deepEqual(await purposes(ada), []);
  assert.equal((await channels(keeper)).factionChat, false);
  refused(await say(ada, "我来了", "教团"), 409, "FACTION_CHAT_OFF");
  await join(cards.ada, "队伍");
  assert.deepEqual(await contents(ada), ["大家好", "你们察觉到什么"]);

  // After the end everyone keeps what was said to them, and no more.
  data(await req("POST", base + "/end", keeper, {}));
  assert.deepEqual(await contents(ada), ["大家好", "你们察觉到什么"]);
  assert(!(await text(ada)).includes("教团"));
  assert((await text(ben)).includes("教团检定"));
  assert(!(await text(ben)).includes("你们察觉到什么"));
});

test("跨频道骰娘：虚拟群与私聊、发言时的受众、迟到回复及内置骰并存", async (t) => {
  const { app, req, data, account, listen, act, settings, map } = await serve(t);
  const host = await account("主持"),
    ada = await account("甲"),
    ben = await account("乙"),
    cyn = await account("丙");
  const { id } = data(
    await req("POST", "/tables", host, { module: "dice-chat", title: "骰娘与频道" }),
    201,
  );
  for (const who of [ada, ben, cyn]) data(await req("POST", `/tables/${id}/join`, who, {}));
  await settings(id, host, { enabled: true, sceneChat: true });
  await act(id, host, { op: "publish", scenes: [map("hall"), map("cellar")] });
  const view = data(await req("GET", `/tables/${id}/tactical`, host));
  const card = (who: Who) => view.cards.find((c: any) => c.owner === who.user.id).id;
  const place = (who: Who, scene: string, x: number) =>
    act(id, host, { op: "deploy", id: card(who), scene, x, y: 1 });
  await place(ada, "hall", 1);
  await place(ben, "cellar", 1);
  await place(cyn, "hall", 3);
  data(await req("POST", `/tables/${id}/start`, host));
  await act(id, host, { op: "manage", id: card(cyn), faction: "红队" });
  const people = [host, ada, ben, cyn];
  const sockets = await Promise.all(people.map((w) => listen(w, id)));
  const path = `/tables/${id}/messages`;
  const say = async (text: string, to: object = {}, who = ada) =>
    data(await req("POST", path, who, { text, ...to }), 201);
  const history = async (who: Who) => data(await req("GET", path, who)).items as any[];
  const bridgeId = randomUUID(),
    bridgeToken = "q".repeat(43);
  const root = `/api/v1/dice-bridge/bridges/${bridgeId}`;
  const headers = { "x-dice-bridge-token": bridgeToken, "x-dice-bridge-channels": "1" };
  const poll = async () => data(await app.inject({ url: root + "/inbox", headers })).message;
  const answer = async (id: string, text: string, visibility = "table") =>
    data(
      await app.inject({
        method: "POST",
        url: root + "/result",
        headers,
        payload: { requestId: id, outputs: [{ visibility, text }] },
      }),
    );
  const selected = `/dice-bridge/tables/${id}/bot`;
  assert.equal(
    (await req("POST", path, ada, { text: "to bot", botPrivate: true })).statusCode,
    409,
  );
  data(
    await req("POST", "/dice-bridge/bots", host, {
      package: {
        format: "agencyos.dice-connection/v1",
        mode: "onebot",
        name: "test",
        bridgeId,
        bridgeToken,
      },
      scope: "personal",
    }),
    201,
  );
  data(await req("PUT", selected, host, { botId: bridgeId }));
  const scene = { scene: "hall" },
    team = { faction: "队伍" };
  for (const to of [{}, scene, team]) {
    const roll = data(
      await req("POST", `/dice-chat/tables/${id}/command`, ada, {
        command: "/r d6",
        builtin: true,
        ...to,
      }),
    );
    assert.equal(roll.rolls[0].scene?.id, to.scene);
    assert.equal(roll.rolls[0].faction ?? undefined, to.faction);
  }
  await say("他望着大门，手里拿着钥匙。");
  assert.equal(await poll(), null);
  for (const text of [
    "我检查门框 /ra 侦查",
    "我试试 .ra 50",
    "我检查，\\ra 50",
    "／ra 50",
    "。ra 50",
    " .ra 50",
    "第一行\n.ra 50",
  ]) {
    await say(text);
    assert.equal(await poll(), null, text);
  }
  assert.equal(
    (await req("POST", path, ada, { text: "我试试 .ra 50", botPrivate: true })).statusCode,
    400,
  );
  await say(".ra 50 代码不出bug");
  const table = await poll();
  assert.equal(table.text, ".ra 50 代码不出bug");
  assert.match(table.virtualGroup, /^\d{5}0000$/);
  assert.match(table.virtualUser, /^0\d{15}$/);
  await answer(table.requestId, "全桌回应");
  await say(".r d6", scene);
  const legacy = await app.inject({
    url: root + "/inbox",
    headers: { "x-dice-bridge-token": bridgeToken },
  });
  assert.equal(legacy.json().error.code, "DICE_BRIDGE_UPGRADE");
  const hall = await poll();
  assert.equal(hall.virtualUser, table.virtualUser);
  assert.notEqual(hall.virtualGroup, table.virtualGroup);
  assert.equal((await poll()).virtualGroup, hall.virtualGroup);
  await answer(hall.requestId, "大厅回应");
  await say("/rh d6", team);
  const faction = await poll();
  assert.notEqual(faction.virtualGroup, hall.virtualGroup);
  assert.equal(faction.virtualGroup.slice(0, 5), table.virtualGroup.slice(0, 5));
  assert.equal(faction.virtualUser, hall.virtualUser);
  assert.equal(faction.audience, undefined);
  assert.equal(faction.scene, undefined);
  await answer(faction.requestId, "队伍回应");
  await say("/rh d8", team);
  await answer((await poll()).requestId, "个人暗骰", "private");
  const dm = await say(".r d6 给骰娘的私信", { botPrivate: true });
  const privateJob = await poll();
  assert.equal(privateJob.direct, true);
  assert.equal(privateJob.virtualGroup, null);
  assert.equal(privateJob.virtualUser, table.virtualUser);
  await answer(privateJob.requestId, "只给甲的回复");
  assert.equal((await req("GET", path + "?before=" + dm.id, host)).statusCode, 400);
  await soon();
  for (const [index, who] of people.entries()) {
    const read = await history(who);
    const push = sockets[index].heard
      .filter((e) => e.event === "table:message")
      .map((e) => e.payload);
    for (const msgs of [read, push]) {
      assert.equal(
        msgs.some((m) => m.text === "全桌回应"),
        true,
      );
      assert.equal(
        msgs.some((m) => m.text === "大厅回应"),
        who !== ben,
      );
      assert.equal(
        msgs.some((m) => m.text === "队伍回应"),
        who !== cyn,
      );
      for (const text of ["个人暗骰", ".r d6 给骰娘的私信", "只给甲的回复"])
        assert.equal(
          msgs.some((m) => m.text === text),
          who === ada,
          text,
        );
    }
  }
  await say("/r d10", scene);
  const delayed = await poll();
  await place(ada, "cellar", 2);
  await place(ben, "hall", 4);
  await answer(delayed.requestId, "迟到的大厅回应");
  for (const who of people)
    assert.equal(
      (await history(who)).some((m) => m.text === "迟到的大厅回应"),
      who === host || who === cyn,
    );
  await say("/r d10", scene, ben);
  const other = await poll();
  assert.equal(other.virtualGroup, hall.virtualGroup);
  assert.notEqual(other.virtualUser, hall.virtualUser);
});
