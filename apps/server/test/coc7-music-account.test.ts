import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import Fastify from "fastify";
import { MongoClient } from "mongodb";
import { ZodError } from "zod";
import { ApiError } from "../src/domain.js";
import { registerCocMusic } from "../src/coc7/music.js";

test(
  "CoC7音乐账户：加密隔离、会员音源、过期处理与安全传输",
  { timeout: 120000 },
  async () => {
    const mongo = new MongoClient(
      process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017",
    );
    await mongo.connect();
    const db = mongo.db(
        "triangle_music_login_test_" + randomUUID().replaceAll("-", ""),
      ),
      key = randomBytes(32).toString("base64");
    const actors = {
      a: { id: randomUUID(), role: "gm" },
      b: { id: randomUUID(), role: "gm" },
      p: { id: randomUUID(), role: "player" },
    };
    const cookieA = "MUSIC_U=fake-secret-a-0123456789; __csrf=fake-csrf-a",
      cookieB = "MUSIC_U=fake-secret-b-9876543210";
    const calls: { url: URL; headers: Headers; body: any; method: string }[] =
      [];
    let expired = false,
      reflectedNickname: string | null = null,
      offline = false,
      trial = false,
      sourceUrl = "https://m801.music.126.net/member.mp3",
      httpStatus = 200,
      holdStatus: Promise<void> | null = null,
      holdSource: Promise<void> | null = null,
      statusStarted: (() => void) | null = null,
      sourceStarted: (() => void) | null = null;
    const fake = (async (input: any, init: any) => {
      const url = new URL(String(input)),
        body = init?.body ? JSON.parse(init.body) : {},
        headers = new Headers(init?.headers);
      calls.push({ url, headers, body, method: init?.method ?? "GET" });
      if (offline) throw new Error("provider diagnostic " + cookieA);
      if (httpStatus !== 200) return new Response(null, { status: httpStatus });
      if (url.pathname === "/login/status") {
        if (holdStatus) {
          statusStarted?.();
          await holdStatus;
        }
        if (body.cookie === cookieA || body.cookie === cookieB)
          return Response.json({
            data: {
              code: 200,
              profile: {
                userId: body.cookie === cookieA ? 1 : 2,
                nickname:
                  reflectedNickname ??
                  (body.cookie === cookieA ? "会员甲" : "会员乙"),
                vipType: 11,
              },
              account: { id: body.cookie === cookieA ? 1 : 2 },
            },
          });
        return Response.json({
          data: { code: 200, account: null, profile: null },
        });
      }
      if (holdSource) {
        sourceStarted?.();
        await holdSource;
      }
      if (expired) return Response.json({ code: 301 });
      return Response.json({
        data: [
          {
            id: 1963390642,
            code: 200,
            url: sourceUrl,
            payed: 1,
            fee: 8,
            freeTrialInfo: trial ? { start: 0, end: 30 } : null,
          },
        ],
      });
    }) as typeof fetch;
    async function appFor(apiUrl = "http://127.0.0.1:3004", cookieKey = key) {
      const app = Fastify();
      app.decorateRequest("user", null as any);
      app.addHook("onRequest", async (req) => {
        req.user =
          (actors as any)[req.headers["x-actor"] as string] ?? actors.p;
      });
      app.setErrorHandler((e, req, reply) => {
        if (e instanceof ApiError)
          return reply
            .code(e.status)
            .send({ error: { code: e.code, message: e.message } });
        if (e instanceof ZodError)
          return reply.code(400).send({ error: { code: "VALIDATION" } });
        return reply.code(500).send({ error: { code: "INTERNAL" } });
      });
      await registerCocMusic(app, db, { apiUrl, cookieKey, fetcher: fake });
      return app;
    }
    let app = await appFor();
    const request = (
      method: string,
      path: string,
      actor: keyof typeof actors = "a",
      payload?: unknown,
    ) =>
      app.inject({
        method: method as any,
        url: "/api/v1/coc7" + path,
        headers: { "x-actor": actor },
        ...(payload === undefined ? {} : { payload }),
      });
    const data = (r: any, status = 200) => {
      assert.equal(r.statusCode, status, r.body);
      return r.json().data;
    };
    try {
      assert.equal(
        (await request("GET", "/music/account", "p")).statusCode,
        403,
      );
      assert.equal(
        (await request("PUT", "/music/account", "p", { cookie: cookieA }))
          .statusCode,
        403,
      );
      assert.equal(
        (await request("DELETE", "/music/account", "p")).statusCode,
        403,
      );
      assert.deepEqual(data(await request("GET", "/music/account")), {
        configured: true,
        loggedIn: false,
        hasStored: false,
      });
      for (const reflected of [
        cookieA,
        cookieA.repeat(20),
        "Cookie: MUSIC_U=" + cookieA.split("=")[1].slice(0, 14),
        cookieB.split("=")[1].slice(0, 12),
      ]) {
        reflectedNickname = reflected;
        const response = await request("PUT", "/music/account", "a", {
          cookie: reflected.includes("987654") ? cookieB : cookieA,
        });
        assert.equal(data(response).account.nickname, "网易云账号");
        const redacted = await db
          .collection<any>("coc7MusicAccounts")
          .findOne({ _id: actors.a.id });
        assert.equal(redacted.nickname, "网易云账号");
      }
      reflectedNickname = null;
      let status = data(
        await request("PUT", "/music/account", "a", { cookie: cookieA }),
      );
      assert.equal(status.account.nickname, "会员甲");
      assert.equal(status.account.vipType, 11);
      assert.equal(status.loggedIn, true);
      assert.equal(status.hasStored, true);
      assert.equal(
        data(await request("GET", "/music/account", "b")).loggedIn,
        false,
      );
      const stored = await db
        .collection<any>("coc7MusicAccounts")
        .findOne({ _id: actors.a.id });
      assert.ok(
        stored.encrypted?.iv && stored.encrypted?.tag && stored.encrypted?.data,
      );
      assert.ok(!JSON.stringify(stored).includes(cookieA));
      assert.equal(
        (
          await request("PUT", "/music/account", "a", {
            cookie: "MUSIC_U=invalid",
          })
        ).statusCode,
        400,
      );
      assert.equal(
        data(await request("GET", "/music/account")).account.nickname,
        "会员甲",
      );
      const sid = randomUUID();
      await db.collection<any>("coc7Scenarios").insertOne({
        _id: sid,
        status: "active",
        keeperId: actors.a.id,
        participants: [{ userId: actors.p.id }],
      });
      let music = data(
        await request("GET", "/scenarios/" + sid + "/music", "p"),
      );
      assert.equal(music.sourceRevision, stored.revision);
      assert.ok(!JSON.stringify(music).includes("会员甲"));
      assert.equal(music.encrypted, undefined);
      music = data(
        await request("PATCH", "/scenarios/" + sid + "/music", "a", {
          version: 0,
          operationId: randomUUID(),
          action: "add",
          input: "1963390642",
          title: "会员曲目",
        }),
      );
      const source =
        "/scenarios/" + sid + "/music/tracks/" + music.tracks[0].id + "/source";
      const resolved = data(await request("GET", source, "p"));
      assert.match(resolved.url, /member.mp3/);
      assert.equal(resolved.cookie, undefined);
      for (const echo of [
        cookieA,
        encodeURIComponent(cookieA),
        cookieA.split("=")[1].slice(0, 12),
      ]) {
        sourceUrl = "https://m801.music.126.net/member.mp3?echo=" + echo;
        const rejected = await request("GET", source, "p");
        assert.equal(rejected.statusCode, 503);
        assert.ok(!rejected.body.includes(echo));
      }
      sourceUrl = "https://m801.music.126.net/member.mp3";
      for (const call of calls.filter((c) => c.body.cookie)) {
        assert.equal(call.method, "POST");
        assert.equal(call.url.search, "");
        assert.equal(call.headers.get("x-apicache-bypass"), "1");
        assert.equal(call.headers.get("cache-control"), "no-store");
        assert.equal(call.headers.get("cookie"), null);
        assert.equal(call.body.randomCNIP, false);
        assert.ok(call.body.timestamp);
        assert.equal(call.body.unblock, undefined);
      }
      assert.equal(calls.at(-1)!.body.cookie, cookieA);
      trial = true;
      assert.equal((await request("GET", source, "p")).statusCode, 503);
      trial = false;
      offline = true;
      let failure = await request("GET", source, "p");
      assert.equal(failure.statusCode, 503);
      assert.ok(!failure.body.includes(cookieA));
      offline = false;
      assert.equal(data(await request("GET", "/music/account")).loggedIn, true);
      await app.close();
      app = await appFor();
      assert.equal(data(await request("GET", "/music/account")).loggedIn, true);
      data(await request("GET", source, "p"));
      assert.equal(calls.at(-1)!.body.cookie, cookieA);
      expired = true;
      failure = await request("GET", source, "p");
      assert.equal(failure.statusCode, 409);
      expired = false;
      assert.equal(
        data(await request("GET", "/music/account")).loggedIn,
        false,
      );
      const cleared = await db
        .collection<any>("coc7MusicAccounts")
        .findOne({ _id: actors.a.id });
      assert.equal(cleared.encrypted, undefined);
      assert.notEqual(cleared.revision, stored.revision);
      data(await request("PUT", "/music/account", "a", { cookie: cookieA }));
      for (const code of [301, 401]) {
        httpStatus = code;
        assert.equal((await request("GET", source, "p")).statusCode, 409);
        httpStatus = 200;
        assert.equal(
          data(await request("GET", "/music/account")).loggedIn,
          false,
        );
        data(await request("PUT", "/music/account", "a", { cookie: cookieA }));
      }
      // A stale expired-source response cannot delete a replacement login.
      let releaseSource!: () => void;
      holdSource = new Promise((resolve) => (releaseSource = resolve));
      const sourceEntered = new Promise<void>(
          (resolve) => (sourceStarted = resolve),
        ),
        delayed = request("GET", source, "p");
      await sourceEntered;
      data(await request("PUT", "/music/account", "a", { cookie: cookieB }));
      expired = true;
      releaseSource();
      await delayed;
      holdSource = null;
      expired = false;
      assert.equal(
        data(await request("GET", "/music/account")).account.nickname,
        "会员乙",
      );
      // Logout invalidates an in-flight login verification, too.
      let releaseStatus!: () => void;
      holdStatus = new Promise((resolve) => (releaseStatus = resolve));
      const statusEntered = new Promise<void>(
          (resolve) => (statusStarted = resolve),
        ),
        login = request("PUT", "/music/account", "a", { cookie: cookieA });
      await statusEntered;
      data(await request("DELETE", "/music/account"));
      releaseStatus();
      assert.equal((await login).statusCode, 409);
      holdStatus = null;
      assert.equal(
        data(await request("DELETE", "/music/account")).loggedIn,
        false,
      );
      assert.equal(
        data(await request("GET", "/music/account")).loggedIn,
        false,
      );
      await app.close();
      app = await appFor("http://remote.test:3004");
      assert.equal(
        data(await request("GET", "/music/account")).configured,
        false,
      );
      assert.equal(
        (await request("PUT", "/music/account", "a", { cookie: cookieA }))
          .statusCode,
        503,
      );
      await app.close();
      app = await appFor();
      data(await request("PUT", "/music/account", "a", { cookie: cookieA }));
      await app.close();
      app = await appFor("http://127.0.0.1:3004", "invalid");
      assert.equal(
        data(await request("GET", "/music/account")).configured,
        false,
      );
      assert.equal(
        (await request("PUT", "/music/account", "a", { cookie: cookieA }))
          .statusCode,
        503,
      );
      assert.equal(data(await request("GET", "/music/account")).hasStored, true);
      assert.equal(
        data(await request("DELETE", "/music/account")).hasStored,
        false,
      );
      assert.equal(
        (await db.collection<any>("coc7MusicAccounts").findOne({ _id: actors.a.id }))
          .encrypted,
        undefined,
      );
    } finally {
      await app.close();
      try {
        await db.dropDatabase();
      } finally {
        await mongo.close();
      }
    }
  },
);
