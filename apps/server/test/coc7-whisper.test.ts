import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { buildApp } from "../src/app.js";
import { hashPassword, type UserDoc } from "../src/domain.js";

test(
  "CoC7：私聊双方隔离、私骰幂等、只在完成后按权限导出及权威消息样式",
  { timeout: 120000 },
  async () => {
    const dbName = "triangle_whisper_test_" + randomUUID().replaceAll("-", "");
    let ctx = await buildApp({
      mongoUri: process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017",
      dbName,
      logger: false,
    });
    const req = (
      method: string,
      path: string,
      token?: string,
      payload?: unknown,
    ) =>
      ctx.app.inject({
        method: method as any,
        url: "/api/v1" + path,
        headers: token ? { authorization: "Bearer " + token } : {},
        ...(payload === undefined ? {} : { payload }),
      });
    const data = (r: any, status = 200) => {
      assert.equal(r.statusCode, status, r.body);
      return r.json().data;
    };
    const password = "Whisper-test-4179!";
    try {
      const people = [];
      for (const name of ["甲", "乙", "丙", "外人"])
        people.push(
          data(
            await req("POST", "/auth/register", undefined, {
              email: randomUUID() + "@whisper.test",
              displayName: name,
              password,
            }),
            201,
          ),
        );
      for (const name of ["keeper", "otherkeeper"])
        await ctx.db.collection<UserDoc>("users").insertOne({
          _id: randomUUID(),
          email: name + "@whisper.test",
          displayName: name,
          role: "gm",
          passwordHash: await hashPassword(password),
          createdAt: new Date(),
        });
      const gm = data(
          await req("POST", "/auth/login", undefined, {
            email: "keeper@whisper.test",
            password,
          }),
        ),
        other = data(
          await req("POST", "/auth/login", undefined, {
            email: "otherkeeper@whisper.test",
            password,
          }),
        );
      const cards = [];
      for (let i = 0; i < 3; i++) {
        const batch = data(
          await req("POST", "/coc7/generation-batches", people[i].token),
          201,
        );
        cards.push(
          data(
            await req("POST", "/coc7/characters", people[i].token, {
              batchId: batch.id,
              method: "random",
              profile: { name: "调查员" + i, age: 25, occupationId: "occ-2" },
            }),
            201,
          ),
        );
      }
      const s = data(
          await req("POST", "/coc7/scenarios", gm.token, {
            title: "低语测试",
            capacity: 3,
          }),
          201,
        ),
        path = "/coc7/scenarios/" + s.id;
      assert.equal(
        (await req("GET", path + "/whispers/peers", gm.token)).statusCode,
        409,
      );
      for (let i = 0; i < 3; i++) {
        data(
          await req("POST", path + "/join", people[i].token, {
            characterId: cards[i].id,
          }),
        );
        data(
          await req("POST", path + "/reviews/" + people[i].user.id, gm.token, {
            characterId: cards[i].id,
            cardVersion: cards[i].version,
            decision: "approved",
          }),
        );
      }
      data(await req("POST", path + "/start", gm.token));
      const peers = data(
        await req("GET", path + "/whispers/peers", people[0].token),
      );
      assert.equal(peers.length, 3);
      assert.ok(
        peers.some((p: any) => p.userId === gm.user.id && p.role === "gm"),
      );
      assert.equal(
        peers.some((p: any) => p.userId === people[0].user.id),
        false,
      );
      const thread = (peer: any) => path + "/whispers/" + peer.user.id;
      assert.equal(
        (await req("GET", path + "/whispers/peers", people[3].token))
          .statusCode,
        403,
      );
      assert.equal(
        (await req("GET", path + "/whispers/peers", other.token)).statusCode,
        403,
      );
      assert.equal(
        (await req("GET", thread(people[0]) + "/messages", people[0].token))
          .statusCode,
        404,
      );
      assert.equal(
        (await req("GET", thread(people[3]) + "/messages", people[0].token))
          .statusCode,
        404,
      );
      const operationId = randomUUID(),
        body = { operationId, content: "PRIVATE_AB" };
      const concurrent = await Promise.all([
        req("POST", thread(people[1]) + "/messages", people[0].token, body),
        req("POST", thread(people[1]) + "/messages", people[0].token, body),
      ]);
      const ab = data(concurrent[0], 201);
      assert.deepEqual(data(concurrent[1], 201), ab);
      assert.equal(
        await ctx.db
          .collection("coc7Whispers")
          .countDocuments({ _id: operationId } as any),
        1,
      );
      assert.equal(ab.authorRole, "player");
      assert.equal(ab.presentation, "bubble");
      assert.equal(ab.requestHash, undefined);
      assert.equal(
        (
          await req("POST", thread(people[1]) + "/messages", people[0].token, {
            ...body,
            content: "DIFFERENT",
          })
        ).statusCode,
        409,
      );
      assert.equal(
        (
          await req(
            "POST",
            thread(people[2]) + "/messages",
            people[0].token,
            body,
          )
        ).statusCode,
        409,
      );
      data(
        await req("POST", thread(gm) + "/messages", people[0].token, {
          operationId: randomUUID(),
          content: "PRIVATE_AK",
        }),
        201,
      );
      data(
        await req("POST", thread(people[2]) + "/messages", people[1].token, {
          operationId: randomUUID(),
          content: "PRIVATE_BC",
        }),
        201,
      );
      data(
        await req("POST", thread(gm) + "/messages", people[2].token, {
          operationId: randomUUID(),
          content: "PRIVATE_CK",
        }),
        201,
      );
      const rollBody = {
        operationId: randomUUID(),
        kind: "skill",
        key: "right-34",
        purpose: "PRIVATE_DICE",
        characterId: cards[2].id,
        target: 999,
      };
      const rolls = await Promise.all([
        req("POST", thread(people[1]) + "/rolls", people[0].token, rollBody),
        req("POST", thread(people[1]) + "/rolls", people[0].token, rollBody),
      ]);
      const rolled = data(rolls[0], 201);
      assert.deepEqual(data(rolls[1], 201), rolled);
      assert.equal(rolled.roll.characterId, cards[0].id);
      assert.equal(
        rolled.roll.target,
        cards[0].skills.find((x: any) => x.id === "right-34").value,
      );
      assert.equal(rolled.roll.purpose, "PRIVATE_DICE");
      assert.equal(
        (
          await req("POST", thread(people[0]) + "/rolls", gm.token, {
            ...rollBody,
            operationId: randomUUID(),
            characterId: randomUUID(),
          })
        ).statusCode,
        400,
      );
      assert.equal(
        (
          await req("POST", thread(people[0]) + "/rolls", gm.token, {
            ...rollBody,
            operationId: randomUUID(),
            characterId: cards[1].id,
            kind: "sanity",
            bonus: 1,
          })
        ).statusCode,
        400,
      );
      const bThread = data(
        await req("GET", thread(people[0]) + "/messages", people[1].token),
      );
      assert.equal(bThread.items.length, 2);
      assert.deepEqual(
        data(
          await req("GET", thread(people[0]) + "/messages", gm.token),
        ).items.map((m: any) => m.content),
        ["PRIVATE_AK"],
      );
      assert.deepEqual(
        data(
          await req("GET", thread(people[1]) + "/messages", people[2].token),
        ).items.map((m: any) => m.content),
        ["PRIVATE_BC"],
      );
      assert.equal(
        (
          await req(
            "GET",
            thread(people[0]) + "/messages?before=" + rolled.id,
            gm.token,
          )
        ).statusCode,
        400,
      );
      let unread = data(
        await req("GET", path + "/whispers/peers", people[1].token),
      ).find((p: any) => p.userId === people[0].user.id).unread;
      assert.equal(unread, 2);
      data(
        await req("POST", thread(people[0]) + "/read", people[1].token, {
          messageId: rolled.id,
        }),
      );
      data(
        await req("POST", thread(people[0]) + "/read", people[1].token, {
          messageId: ab.id,
        }),
      );
      unread = data(
        await req("GET", path + "/whispers/peers", people[1].token),
      ).find((p: any) => p.userId === people[0].user.id).unread;
      assert.equal(unread, 0);
      assert.equal(
        (
          await req("POST", thread(people[0]) + "/read", gm.token, {
            messageId: ab.id,
          })
        ).statusCode,
        404,
      );
      const normal = data(
          await req("POST", path + "/messages", people[0].token, {
            content: "PUBLIC_PLAYER",
            presentation: "narration",
            authorRole: "gm",
          }),
          201,
        ),
        narration = data(
          await req("POST", path + "/messages", gm.token, {
            content: "PUBLIC_KEEPER",
          }),
          201,
        ),
        bubble = data(
          await req("POST", path + "/messages", gm.token, {
            content: "PUBLIC_KEEPER_BUBBLE",
            presentation: "bubble",
          }),
          201,
        );
      assert.equal(normal.presentation, "bubble");
      assert.equal(normal.authorRole, "player");
      assert.equal(narration.presentation, "narration");
      assert.equal(bubble.presentation, "bubble");
      assert.equal(bubble.authorRole, "gm");
      const png = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jqgAAAABJRU5ErkJggg==",
        "base64",
      );
      async function image(token: string, presentation: string) {
        const boundary = "---whisper-image-" + randomUUID();
        return data(
          await ctx.app.inject({
            method: "POST",
            url: "/api/v1" + path + "/images",
            headers: {
              authorization: "Bearer " + token,
              "content-type": "multipart/form-data; boundary=" + boundary,
            },
            payload: Buffer.concat([
              Buffer.from(
                "--" +
                  boundary +
                  '\r\nContent-Disposition: form-data; name="presentation"\r\n\r\n' +
                  presentation +
                  "\r\n--" +
                  boundary +
                  '\r\nContent-Disposition: form-data; name="file"; filename="test.png"\r\nContent-Type: image/png\r\n\r\n',
              ),
              png,
              Buffer.from("\r\n--" + boundary + "--\r\n"),
            ]),
          }),
          201,
        );
      }
      assert.equal((await image(gm.token, "bubble")).presentation, "bubble");
      assert.equal(
        (await image(people[0].token, "narration")).presentation,
        "bubble",
      );
      data(
        await req("PATCH", "/coc7/characters/" + cards[1].id, gm.token, {
          version: cards[1].version,
          profile: { ...cards[1].profile, name: "改名后的乙" },
        }),
      );
      assert.equal(
        data(await req("GET", path + "/whispers/peers", people[0].token)).find(
          (p: any) => p.userId === people[1].user.id,
        ).name,
        "改名后的乙",
      );
      const secretId = randomUUID();
      await ctx.db.collection<any>("coc7Messages").insertOne({
        _id: secretId,
        scenarioId: s.id,
        userId: gm.user.id,
        author: "keeper",
        visibility: "keeper",
        kind: "image",
        content: "NPC_SECRET",
        image: { mime: "image/png", data: Buffer.from("secret") },
        createdAt: new Date(),
      });
      assert.equal(
        (await req("GET", path + "/images/" + secretId, people[0].token))
          .statusCode,
        404,
      );
      assert.equal(
        (await req("GET", path + "/messages?before=" + ab.id, people[0].token))
          .statusCode,
        400,
      );
      assert.equal(
        (await req("GET", path + "/images/" + ab.id, people[0].token))
          .statusCode,
        404,
      );
      for (const person of [gm, ...people.slice(0, 3)]) {
        const publicList = data(
          await req("GET", path + "/messages", person.token),
        );
        assert.equal(
          publicList.items.some((m: any) => m.content.startsWith("PRIVATE_")),
          false,
        );
        const exported = await req("GET", path + "/export", person.token);
        assert.equal(exported.statusCode, 200);
        assert.doesNotMatch(exported.body, /PRIVATE_/);
        if (person !== gm) assert.doesNotMatch(exported.body, /NPC_SECRET/);
      }
      data(await req("POST", path + "/end", gm.token));
      const exports = await Promise.all(
        [gm, ...people.slice(0, 3)].map((p) =>
          req("GET", path + "/export", p.token),
        ),
      );
      for (const word of [
        "PRIVATE_AB",
        "PRIVATE_AK",
        "PRIVATE_BC",
        "PRIVATE_CK",
        "PRIVATE_DICE",
        "NPC_SECRET",
      ])
        assert.match(exports[0].body, new RegExp(word));
      assert.match(exports[0].body, /\[私聊 调查员0 → 调查员1\]/);
      assert.match(exports[1].body, /PRIVATE_AB/);
      assert.match(exports[1].body, /PRIVATE_AK/);
      assert.match(exports[1].body, /PRIVATE_DICE/);
      assert.doesNotMatch(exports[1].body, /PRIVATE_BC|PRIVATE_CK|NPC_SECRET/);
      assert.match(exports[2].body, /PRIVATE_AB/);
      assert.match(exports[2].body, /PRIVATE_BC/);
      assert.doesNotMatch(exports[2].body, /PRIVATE_AK|PRIVATE_CK|NPC_SECRET/);
      assert.match(exports[3].body, /PRIVATE_BC/);
      assert.match(exports[3].body, /PRIVATE_CK/);
      assert.doesNotMatch(
        exports[3].body,
        /PRIVATE_AB|PRIVATE_AK|PRIVATE_DICE|NPC_SECRET/,
      );
      assert.equal(
        (
          await req("POST", thread(people[1]) + "/messages", people[0].token, {
            operationId: randomUUID(),
            content: "AFTER_END",
          })
        ).statusCode,
        409,
      );
      assert.equal(
        (
          await req("POST", thread(people[1]) + "/rolls", people[0].token, {
            ...rollBody,
            operationId: randomUUID(),
          })
        ).statusCode,
        409,
      );
      assert.equal(
        data(await req("GET", thread(people[1]) + "/messages", people[0].token))
          .items.length,
        2,
      );
      assert.equal(
        (await req("GET", path + "/export", people[3].token)).statusCode,
        403,
      );
      const history = Array.from({ length: 103 }, (_, i) => ({
        _id: randomUUID(),
        scenarioId: s.id,
        senderId: people[0].user.id,
        recipientId: people[1].user.id,
        author: "调查员0",
        recipientName: "调查员1",
        authorRole: "player",
        kind: "text",
        content: "old whisper " + i,
        createdAt: new Date(Date.now() + 1000 + i),
        requestHash: "history",
      }));
      await ctx.db.collection<any>("coc7Whispers").insertMany(history);
      const latest = data(
        await req("GET", thread(people[1]) + "/messages", people[0].token),
      );
      assert.equal(latest.hasMore, true);
      assert.equal(latest.items.length, 100);
      const older = data(
        await req(
          "GET",
          thread(people[1]) + "/messages?before=" + latest.items[0].id,
          people[0].token,
        ),
      );
      assert.equal(older.items.length, 5);
      assert.equal(older.hasMore, false);
      assert.equal(
        new Set([...older.items, ...latest.items].map((m: any) => m.id)).size,
        105,
      );
      await ctx.app.close();
      ctx = await buildApp({
        mongoUri: process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017",
        dbName,
        logger: false,
      });
      assert.equal(
        data(await req("GET", thread(people[1]) + "/messages", people[0].token))
          .items.length,
        100,
      );
      assert.equal(
        data(
          await req(
            "POST",
            thread(people[1]) + "/messages",
            people[0].token,
            body,
          ),
          201,
        ).id,
        ab.id,
      );
      // Export limits must be explicit and cannot silently imply a full transcript.
      const rows = Array.from({ length: 20001 }, (_, i) => ({
        _id: randomUUID(),
        scenarioId: s.id,
        userId: gm.user.id,
        author: "keeper",
        kind: "text",
        content: "limit " + i,
        createdAt: new Date(Date.now() + 1000 + i),
      }));
      await ctx.db.collection<any>("coc7Messages").insertMany(rows);
      assert.match(
        (await req("GET", path + "/export", gm.token)).body,
        /导出已截断/,
      );
    } finally {
      await ctx.db.dropDatabase();
      await ctx.app.close();
    }
  },
);
