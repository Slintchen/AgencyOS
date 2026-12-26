import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { io, type Socket } from "socket.io-client";
import { buildApp } from "../src/app.js";
import { hashPassword } from "../src/platform/accounts.js";
import { coc7Module } from "../src/coc7/module.js";
import { triangleModule } from "../src/ta/module.js";
import { defineModule, int, obj, sdkVersion, type ModuleRealtime } from "../src/sdk/index.js";

// Per-table push: who is admitted to a table's channel, which audience receives which event,
// and that a platform GM who ever played at a table never receives its secrets. A test-only
// module tries to push to CoC7's tables, which it may not.
const mongoUri = process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017/triangle_agency";

let sampleRealtime: ModuleRealtime | undefined;
const pushingModule = defineModule({
  id: "pusher",
  name: "推送样例",
  version: "0.1.0",
  sdk: sdkVersion,
  routePrefixes: ["/pusher"],
  capabilities: [],
  tables: { openHosting: false },
  dice: { freeRolls: false },
  contract: async () => ({ events: { "pusher:poke": obj({ n: int }, ["n"]) } }),
  async register(ctx) {
    sampleRealtime = ctx.realtime;
    return {};
  },
});

type Notice = { tableId: string; topic?: string };

test(
  "按桌推送：入场资格、受众、曾参加过的 GM 永远收不到秘密、模块不能推给别的模块的桌",
  { timeout: 180000 },
  async (t) => {
    const dbName = "triangle_push_" + randomUUID().replaceAll("-", "");
    const {
      app,
      db,
      io: server,
    } = await buildApp({
      mongoUri,
      dbName,
      logger: false,
      taOpenHeadquarters: true,
      modules: [triangleModule, coc7Module, pushingModule],
    });
    const sockets: Socket[] = [];
    t.after(async () => {
      for (const s of sockets) {
        s.removeAllListeners();
        s.disconnect();
      }
      try {
        assert.match(db.databaseName, /^triangle_push_[a-f0-9]{32}$/);
        await db.dropDatabase();
      } finally {
        await app.close();
      }
    });
    const address = await app.listen({ host: "127.0.0.1", port: 0 });
    const req = (method: string, path: string, token?: string, payload?: unknown) =>
      app.inject({
        method: method as "GET",
        url: "/api/v1" + path,
        headers: token ? { authorization: "Bearer " + token } : {},
        ...(payload === undefined ? {} : { payload: payload as object }),
      });
    const data = (r: Awaited<ReturnType<typeof req>>, status = 200) => {
      assert.equal(r.statusCode, status, r.body);
      return r.json().data;
    };

    const password = "table-push-password";
    const account = async (name: string, role: "gm" | "player") => {
      const email = name + "@push.test";
      if (role === "gm")
        await db.collection("users").insertOne({
          _id: randomUUID() as any,
          email,
          displayName: name,
          role,
          passwordHash: await hashPassword(password),
          createdAt: new Date(),
        });
      else
        data(
          await req("POST", "/auth/register", undefined, { email, displayName: name, password }),
          201,
        );
      return data(await req("POST", "/auth/login", undefined, { email, password }));
    };
    const keeper = await account("keeper", "gm"); // hosts the scenarios
    const player = await account("player", "player"); // plays
    const departed = await account("departed", "player"); // joined, then left
    const gmPlayed = await account("gmplayed", "gm"); // a platform GM who joined, then left
    const gmObserver = await account("gmobserver", "gm"); // a platform GM who never played
    const outsider = await account("outsider", "player");
    const late = await account("late", "player"); // joins the second scenario, then leaves
    const card = async (who: { token: string }, name: string) => {
      const batch = data(await req("POST", "/coc7/generation-batches", who.token), 201);
      return data(
        await req("POST", "/coc7/characters", who.token, {
          batchId: batch.id,
          choice: 0,
          method: "random",
          profile: { name, age: 30, occupationId: "occ-2" },
        }),
        201,
      );
    };
    const cards = {
      player: await card(player, "调查员甲"),
      departed: await card(departed, "调查员乙"),
      gmPlayed: await card(gmPlayed, "调查员丙"),
      gmObserver: await card(gmObserver, "调查员丁"),
      late: await card(late, "调查员戊"),
    };
    const scenario = async (title: string) =>
      data(
        await req("POST", "/coc7/scenarios", keeper.token, {
          title,
          summary: "",
          keeperNotes: "真相",
          era: "1920s",
          scheduledAt: "",
          capacity: 4,
          pointBuy: false,
          pointCap: null,
          recommendation: "",
        }),
        201,
      );
    const s1 = await scenario("推送剧本一"),
      p1 = `/coc7/scenarios/${s1.id}`;
    for (const [who, c] of [
      [departed, cards.departed],
      [gmPlayed, cards.gmPlayed],
    ] as const) {
      data(await req("POST", p1 + "/join", who.token, { characterId: c.id }));
      data(await req("POST", p1 + "/leave", who.token));
    }
    data(await req("POST", p1 + "/join", player.token, { characterId: cards.player.id }));
    data(
      await req("POST", `${p1}/reviews/${player.user.id}`, keeper.token, {
        decision: "approved",
        characterId: cards.player.id,
        cardVersion: cards.player.version,
        note: "",
      }),
    );
    data(await req("POST", p1 + "/start", keeper.token));
    const mission = data(
      await req("POST", "/ta/missions", keeper.token, {
        code: "PUSH-1",
        name: "推送任务",
        type: "retrieval",
        scheduledAt: new Date().toISOString(),
        summary: "按桌推送",
        capacity: 2,
      }),
      201,
    );

    // Sockets, each collecting every table notice it receives.
    const connect = async (token: string) => {
      const socket = io(address, {
        auth: { token },
        autoConnect: false,
        reconnection: false,
        transports: ["websocket"],
      });
      sockets.push(socket);
      const notices: Notice[] = [],
        listed: Notice[] = [];
      socket.on("coc7:changed", (n: Notice) => notices.push(n));
      socket.on("coc7:scenarios", (n: Notice) => listed.push(n));
      await new Promise<void>((resolve, reject) => {
        socket.once("connect", () => resolve());
        socket.once("connect_error", reject);
        socket.connect();
      });
      return { socket, notices, listed };
    };
    const join = (s: Socket, tableId: unknown) =>
      new Promise<{ ok: boolean; error?: string }>((resolve, reject) =>
        s
          .timeout(5000)
          .emit("table:join", { tableId }, (e: Error | null, ack: any) =>
            e ? reject(e) : resolve(ack),
          ),
      );
    const K = await connect(keeper.token),
      P = await connect(player.token),
      D = await connect(departed.token),
      GP = await connect(gmPlayed.token),
      GO = await connect(gmObserver.token),
      O = await connect(outsider.token),
      L = await connect(late.token);
    const everyone = { K, P, D, GP, GO, O, L };

    // Admission: host, player and observers; not someone who left, not an outsider.
    assert.deepEqual(await join(K.socket, s1.id), { ok: true });
    assert.deepEqual(await join(P.socket, s1.id), { ok: true });
    assert.deepEqual(await join(GO.socket, s1.id), { ok: true });
    assert.deepEqual(await join(GP.socket, s1.id), { ok: true });
    assert.deepEqual(await join(D.socket, s1.id), { ok: false, error: "TABLE_FORBIDDEN" });
    assert.deepEqual(await join(O.socket, s1.id), { ok: false, error: "TABLE_FORBIDDEN" });
    assert.deepEqual(await join(O.socket, randomUUID()), { ok: false, error: "TABLE_NOT_FOUND" });
    assert.deepEqual(await join(O.socket, "not-a-table"), { ok: false, error: "INVALID_TABLE" });
    // Triangle Agency allows no observers in its channels; its host is admitted.
    assert.deepEqual(await join(GO.socket, mission.id), { ok: false, error: "TABLE_FORBIDDEN" });
    assert.deepEqual(await join(K.socket, mission.id), { ok: true });

    // Events of one table arrive in order. After the action, the keeper toggles the scenario's
    // BGM, which everyone in the channel hears ("music"); whoever heard that and not `topic`
    // never will. The music test itself needs no marker: everyone hears it.
    const toggle = async (tableId: string) => {
      const music = data(await req("GET", `/coc7/scenarios/${tableId}/music`, keeper.token));
      data(
        await req("PATCH", `/coc7/scenarios/${tableId}/music`, keeper.token, {
          version: music.version,
          operationId: randomUUID(),
          action: "loop",
          loop: !music.loop,
        }),
      );
    };
    type Who = keyof typeof everyone;
    const since = (k: Who, from: Record<string, number>, tableId: string, topic: string) =>
      everyone[k].notices.slice(from[k]).filter((n) => n.tableId === tableId && n.topic === topic)
        .length;
    const waitUntil = async (ok: () => boolean, what: string) => {
      const until = Date.now() + 5000;
      while (!ok()) {
        if (Date.now() > until) throw new Error("timed out waiting for " + what);
        await new Promise((r) => setTimeout(r, 20));
      }
    };
    const received = async (
      tableId: string,
      topic: string,
      to: Who[],
      action: () => Promise<{ statusCode: number; body: string }>,
      channel: Who[],
    ) => {
      const from = Object.fromEntries(
        Object.entries(everyone).map(([k, v]) => [k, v.notices.length]),
      );
      const r = await action();
      assert.ok(r.statusCode < 300, r.body);
      if (topic !== "music") await toggle(tableId);
      await waitUntil(
        () => channel.every((k) => since(k, from, tableId, "music") > 0),
        "the marker after " + topic,
      );
      const got = (Object.keys(everyone) as Who[]).filter(
        (k) => since(k, from, tableId, topic) > 0,
      );
      assert.deepEqual(got.sort(), [...to].sort(), "who heard " + topic);
    };
    const channel1: (keyof typeof everyone)[] = ["K", "P", "GO", "GP"];

    // Everyone at the table: a player's chat message.
    await received(
      s1.id,
      "chat",
      channel1,
      () => req("POST", p1 + "/messages", player.token, { content: "出发" }),
      channel1,
    );
    // Secrets: a keeper's NPC and hidden roll reach the keeper and the never-played observer, not
    // the player and not the platform GM who once joined.
    const npc = data(
      await req("POST", p1 + "/npcs", keeper.token, {
        name: "管家",
        stats: { STR: 50, CON: 60, SIZ: 60, DEX: 30 },
        hp: 12,
        hpMax: 12,
        damageBonus: "0",
        skills: [{ name: "闪避", value: 30 }],
        weapons: [{ name: "棍棒", skill: "斗殴", value: 40, damage: "1D6" }],
      }),
      201,
    );
    await received(
      s1.id,
      "npcs",
      ["K", "GO"],
      () =>
        req("PATCH", `${p1}/npcs/${npc.id}`, keeper.token, {
          ...npc,
          version: npc.version,
          notes: "秘密",
        }),
      channel1,
    );
    await received(
      s1.id,
      "chat",
      ["K", "GO"],
      () =>
        req("POST", `${p1}/npcs/${npc.id}/rolls`, keeper.token, {
          kind: "attribute",
          key: "STR",
          purpose: "暗骰",
        }),
      channel1,
    );
    // Named users: a whisper reaches its two people only.
    await received(
      s1.id,
      "whispers",
      ["P", "K"],
      () =>
        req("POST", `${p1}/whispers/${keeper.user.id}/messages`, player.token, {
          operationId: randomUUID(),
          content: "私下说",
        }),
      channel1,
    );
    // Music, combat, cards: everyone at the table.
    await received(
      s1.id,
      "music",
      channel1,
      async () => {
        await toggle(s1.id);
        return { statusCode: 200, body: "" };
      },
      channel1,
    );
    await received(
      s1.id,
      "combat",
      channel1,
      () =>
        req("POST", p1 + "/combat/start", keeper.token, {
          operationId: randomUUID(),
          mode: "manual",
          members: [
            { kind: "investigator", id: cards.player.id, side: "A" },
            { kind: "npc", id: npc.id, side: "B" },
          ],
        }),
      channel1,
    );
    const now = data(await req("GET", "/coc7/characters/" + cards.player.id, player.token));
    await received(
      s1.id,
      "room",
      channel1,
      () =>
        req("PATCH", `/coc7/characters/${cards.player.id}/resources`, keeper.token, {
          version: now.version,
          reason: "受伤",
          scenarioId: s1.id,
          hp: Math.max(0, now.resources.hp - 1),
          mp: now.resources.mp,
          san: now.resources.san,
          luck: now.resources.luck,
        }),
      channel1,
    );
    // A free roll shown in the chat.
    await received(
      s1.id,
      "chat",
      channel1,
      () =>
        req("POST", "/dice/rolls", player.token, {
          tableId: s1.id,
          expression: "1d100",
          purpose: "侦查",
          visibility: "table",
        }),
      channel1,
    );
    // A retracted message.
    const said = data(
      await req("POST", p1 + "/messages", player.token, { content: "说错了" }),
      201,
    );
    await received(
      s1.id,
      "chat",
      channel1,
      () =>
        req("POST", `${p1}/messages/${said.id}/retract`, player.token, {
          operationId: randomUUID(),
        }),
      channel1,
    );

    // Access is read when each event is sent. A never-played observer receives the secrets of a
    // second scenario until they join it as a player; a player who leaves is dropped.
    // A join still being checked when the same connection leaves does not put it back.
    K.socket.emit("table:leave", { tableId: s1.id });
    const racing = join(K.socket, s1.id);
    K.socket.emit("table:leave", { tableId: s1.id });
    assert.deepEqual(await racing, { ok: false, error: "TABLE_JOIN_SUPERSEDED" });
    const raceFrom = Object.fromEntries(
      Object.entries(everyone).map(([k, v]) => [k, v.notices.length]),
    );
    data(await req("POST", p1 + "/messages", keeper.token, { content: "离开后" }), 201);
    await waitUntil(() => since("P", raceFrom, s1.id, "chat") === 1, "the player's chat");
    assert.equal(since("K", raceFrom, s1.id, "chat"), 0, "the leave was not undone by the join");
    assert.deepEqual(await join(K.socket, s1.id), { ok: true });

    const s2 = await scenario("推送剧本二"),
      p2 = `/coc7/scenarios/${s2.id}`;
    data(await req("POST", p2 + "/join", late.token, { characterId: cards.late.id }));
    assert.deepEqual(await join(GO.socket, s2.id), { ok: true });
    assert.deepEqual(await join(L.socket, s2.id), { ok: true });
    assert.deepEqual(await join(K.socket, s2.id), { ok: true });
    const npcOf = async (name: string) =>
      data(await req("POST", p2 + "/npcs", keeper.token, { name, skills: [], weapons: [] }), 201);
    const count = (who: Who, from: Record<string, number>, topic: string) =>
      since(who, from, s2.id, topic);
    let from = Object.fromEntries(Object.entries(everyone).map(([k, v]) => [k, v.notices.length]));
    await npcOf("证人");
    await waitUntil(
      () => count("GO", from, "npcs") === 1 && count("K", from, "npcs") === 1,
      "npcs",
    );
    assert.equal(count("L", from, "npcs"), 0);
    // A card change is a change of the scenarios it is enrolled in: review status and canStart
    // follow its version. The room, the scenario at the table, and the list all hear it.
    from = Object.fromEntries(Object.entries(everyone).map(([k, v]) => [k, v.notices.length]));
    const listedBefore = K.listed.length;
    const lateCard = data(await req("GET", "/coc7/characters/" + cards.late.id, keeper.token));
    data(
      await req("PATCH", "/coc7/characters/" + cards.late.id, keeper.token, {
        version: lateCard.version,
        profile: lateCard.profile,
      }),
    );
    await waitUntil(
      () =>
        (["K", "GO", "L"] as Who[]).every(
          (k) => count(k, from, "room") === 1 && count(k, from, "scenario") === 1,
        ) && K.listed.slice(listedBefore).some((n) => n.tableId === s2.id),
      "the card change at the scenario",
    );
    assert.equal(data(await req("GET", p2, keeper.token)).participants[0].review.status, "pending");

    // The observer joins as a player (scenario A); a secret follows; the late player leaves
    // (scenario B); the observer leaves again (scenario C).
    from = Object.fromEntries(Object.entries(everyone).map(([k, v]) => [k, v.notices.length]));
    data(await req("POST", p2 + "/join", gmObserver.token, { characterId: cards.gmObserver.id }));
    await npcOf("凶手");
    data(await req("POST", p2 + "/leave", late.token));
    data(await req("POST", p2 + "/leave", gmObserver.token));
    await waitUntil(
      () => count("K", from, "scenario") === 3 && count("GO", from, "scenario") === 3,
      "three scenario notices",
    );
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(count("K", from, "npcs"), 1);
    assert.equal(
      count("GO", from, "npcs"),
      0,
      "a platform GM who plays or played at the table hears none of its secrets",
    );
    assert.equal(count("L", from, "scenario"), 1, "a player who left is dropped from the channel");
    // Still an observer (a platform GM), so still admitted, but without the table's secrets.
    assert.deepEqual(await join(GO.socket, s2.id), { ok: true });
    // The player who left is no longer admitted.
    assert.deepEqual(await join(L.socket, s2.id), { ok: false, error: "TABLE_FORBIDDEN" });

    // A combat that changes a card voids its review in another scenario, which hears it.
    const s3 = await scenario("推送剧本三"),
      p3 = `/coc7/scenarios/${s3.id}`;
    const enrolled = data(await req("GET", "/coc7/characters/" + cards.player.id, player.token));
    data(await req("POST", p3 + "/join", player.token, { characterId: cards.player.id }));
    data(
      await req("POST", `${p3}/reviews/${player.user.id}`, keeper.token, {
        decision: "approved",
        characterId: cards.player.id,
        cardVersion: enrolled.version,
        note: "",
      }),
    );
    assert.equal(
      data(await req("GET", p3, keeper.token)).participants[0].review.status,
      "approved",
    );
    const listeners = Object.keys(everyone) as Who[];
    const trackListing = () => {
      const offsets = Object.fromEntries(listeners.map((k) => [k, everyone[k].listed.length]));
      return (k: Who) => everyone[k].listed.slice(offsets[k]).some((n) => n.tableId === s1.id);
    };
    const heardActive = trackListing();
    const listed3 = K.listed.length;
    const fight = data(await req("GET", p1 + "/combat", keeper.token)).combat;
    data(
      await req("POST", p1 + "/combat/commands", keeper.token, {
        operationId: randomUUID(),
        combatId: fight.combatId,
        version: fight.version,
        action: "condition",
        target: "investigator:" + cards.player.id,
        condition: "normal",
        reason: "裁定",
      }),
    );
    await waitUntil(
      () => K.listed.slice(listed3).some((n) => n.tableId === s3.id),
      "the other scenario's notice",
    );
    await waitUntil(() => listeners.every(heardActive), "the public update before sealing");
    assert.equal(data(await req("GET", p3, keeper.token)).participants[0].review.status, "pending");

    data(
      await req("POST", p1 + "/combat/commands", keeper.token, {
        operationId: randomUUID(),
        combatId: data(await req("GET", p1 + "/combat", keeper.token)).combat.combatId,
        version: data(await req("GET", p1 + "/combat", keeper.token)).combat.version,
        action: "end",
      }),
    );
    // Sealing is no longer a public list update, even for GMs already watching the table.
    const heardSeal = trackListing();
    data(await req("POST", p1 + "/end", keeper.token));
    await waitUntil(() => heardSeal("K") && heardSeal("P"), "the final seats' list update");
    for (const { socket } of [D, GP, GO, O, L])
      assert.deepEqual(await join(socket, s1.id), { ok: false, error: "TABLE_FORBIDDEN" });
    assert.deepEqual(listeners.filter(heardSeal), ["K", "P"]);

    // Answered joins and leaves leave no records on the connections.
    for (const socket of await server.fetchSockets())
      assert.equal(socket.data.pendingTableJoins?.size ?? 0, 0, "pending joins of a socket");

    // A module pushes only to its own tables, only events named after it and listed.
    assert.ok(sampleRealtime);
    assert.throws(() => sampleRealtime!.toTable(s2.id, "table", "poke", { n: 1 }), /pusher:/);
    assert.throws(
      () => sampleRealtime!.toTable(s2.id, "table", "pusher:unlisted", { n: 1 }),
      /not in the served contract/,
    );
    const poked: unknown[] = [];
    K.socket.on("pusher:poke", (p) => poked.push(p));
    await sampleRealtime!.toTable(s2.id, "table", "pusher:poke", { n: 1 });
    await sampleRealtime!.toTable(mission.id, "table", "pusher:poke", { n: 2 });
    await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(poked, [], "no module pushes to another module's table");
  },
);

test("通知失败不影响已保存的修改；成长响应带本次结果", { timeout: 120000 }, async (t) => {
  // CoC7 runs on storage whose scenario lookups for card announcements fail on demand. The
  // bundled manifest object itself is wrapped, so the server still serves the published contract.
  const register = coc7Module.register;
  let failing = false;
  coc7Module.register = (ctx) =>
    register.call(coc7Module, {
      ...ctx,
      storage: {
        ...ctx.storage,
        databaseName: ctx.storage.databaseName,
        bucket: (name) => ctx.storage.bucket(name),
        collection: (name) => {
          const collection = ctx.storage.collection(name);
          if (name !== "coc7Scenarios") return collection;
          return new Proxy(collection, {
            get(target, property) {
              if (property === "find")
                return (filter: Record<string, unknown>, ...rest: never[]) => {
                  // Only the announcement's lookup; the routes' own lookups name the keeper.
                  if (
                    failing &&
                    filter &&
                    "participants.characterId" in filter &&
                    !("keeperId" in filter)
                  )
                    throw new Error("the announcement lookup failed");
                  return (target.find as any)(filter, ...rest);
                };
              const value = Reflect.get(target, property, target);
              return typeof value === "function" ? value.bind(target) : value;
            },
          }) as typeof collection;
        },
      },
    });
  t.after(() => {
    coc7Module.register = register;
  });
  const dbName = "triangle_push_fail_" + randomUUID().replaceAll("-", "");
  const { app, db } = await buildApp({ mongoUri, dbName, logger: false, taOpenHeadquarters: true });
  t.after(async () => {
    try {
      assert.match(db.databaseName, /^triangle_push_fail_[a-f0-9]{32}$/);
      await db.dropDatabase();
    } finally {
      await app.close();
    }
  });
  const req = (method: string, path: string, token?: string, payload?: unknown) =>
    app.inject({
      method: method as "GET",
      url: "/api/v1" + path,
      headers: token ? { authorization: "Bearer " + token } : {},
      ...(payload === undefined ? {} : { payload: payload as object }),
    });
  const data = (r: Awaited<ReturnType<typeof req>>, status = 200) => {
    assert.equal(r.statusCode, status, r.body);
    return r.json();
  };
  const password = "push-fail-password";
  await db.collection("users").insertOne({
    _id: randomUUID() as any,
    email: "gm@pushfail.test",
    displayName: "GM",
    role: "gm",
    passwordHash: await hashPassword(password),
    createdAt: new Date(),
  });
  const gm = data(
    await req("POST", "/auth/login", undefined, { email: "gm@pushfail.test", password }),
  ).data;
  const player = data(
    await req("POST", "/auth/register", undefined, {
      email: "player@pushfail.test",
      displayName: "调查员",
      password,
    }),
    201,
  ).data;
  const batch = data(await req("POST", "/coc7/generation-batches", player.token), 201).data;
  const card = data(
    await req("POST", "/coc7/characters", player.token, {
      batchId: batch.id,
      choice: 0,
      method: "random",
      profile: { name: "受伤调查员", age: 30, occupationId: "occ-2" },
    }),
    201,
  ).data;
  const scenario = data(
    await req("POST", "/coc7/scenarios", gm.token, {
      title: "通知失败",
      summary: "",
      keeperNotes: "",
      era: "1920s",
      scheduledAt: "",
      capacity: 2,
      pointBuy: false,
      pointCap: null,
      recommendation: "",
    }),
    201,
  ).data;
  const sp = "/coc7/scenarios/" + scenario.id;
  data(await req("POST", sp + "/join", player.token, { characterId: card.id }));
  data(
    await req("POST", `${sp}/reviews/${player.user.id}`, gm.token, {
      decision: "approved",
      characterId: card.id,
      cardVersion: card.version,
      note: "",
    }),
  );
  data(await req("POST", sp + "/start", gm.token));

  failing = true;
  // The keeper's changes are saved; the failed announcements are only logged.
  const before = data(await req("GET", "/coc7/characters/" + card.id, gm.token)).data;
  const edited = data(
    await req("PATCH", "/coc7/characters/" + card.id, gm.token, {
      version: before.version,
      profile: before.profile,
    }),
  ).data;
  assert.equal(edited.version, before.version + 1);
  // The growth answers with its result as well as the card.
  const skill = edited.skills.find((s: { value: number }) => s.value < 90);
  const grown = data(
    await req("POST", `/coc7/characters/${card.id}/growth`, gm.token, {
      version: edited.version,
      operationId: randomUUID(),
      reason: "训练",
      scenarioId: scenario.id,
      skillId: skill.id,
      mode: "direct",
      amount: 3,
    }),
  );
  assert.deepEqual(grown.growth, {
    mode: "direct",
    check: null,
    success: true,
    gain: 3,
    before: skill.value,
    after: skill.value + 3,
  });
  assert.equal(grown.data.version, edited.version + 1);
  failing = false;
});
