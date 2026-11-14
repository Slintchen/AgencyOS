import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { buildApp } from "../src/app.js";
import { hashPassword, type UserDoc } from "../src/domain.js";
import { statKeys } from "../src/coc7/rules.js";

test(
  "CoC7：报名锁定、调查背包权限、消耗、物资公告与重试恢复",
  { timeout: 120000 },
  async () => {
    const dbName =
      "triangle_coc_backpack_test_" + randomUUID().replaceAll("-", "");
    const options = {
      mongoUri: process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017",
      dbName,
      logger: false,
    };
    let ctx = await buildApp(options);
    const request = (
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
    const password = "Coc-backpack-test-4179!";
    try {
      const players: any[] = [];
      for (const name of ["背包甲", "背包乙", "局外人"])
        players.push(
          data(
            await request("POST", "/auth/register", undefined, {
              email: randomUUID() + "@backpack.test",
              displayName: name,
              password,
            }),
            201,
          ),
        );
      for (const name of ["keeper", "other"])
        await ctx.db.collection<UserDoc>("users").insertOne({
          _id: randomUUID(),
          email: name + "@backpack.test",
          displayName: name,
          role: "gm",
          passwordHash: await hashPassword(password),
          createdAt: new Date(),
        });
      const gm = data(
        await request("POST", "/auth/login", undefined, {
          email: "keeper@backpack.test",
          password,
        }),
      );
      const otherGm = data(
        await request("POST", "/auth/login", undefined, {
          email: "other@backpack.test",
          password,
        }),
      );
      const cards: any[] = [];
      for (const p of players) {
        const batch = data(
          await request("POST", "/coc7/generation-batches", p.token),
          201,
        );
        cards.push(
          data(
            await request("POST", "/coc7/characters", p.token, {
              batchId: batch.id,
              method: "point_buy",
              stats: Object.fromEntries(statKeys.map((k) => [k, 50])),
              profile: {
                name: "调查员" + p.user.displayName,
                age: 25,
                occupationId: "occ-2",
              },
            }),
            201,
          ),
        );
      }
      cards[0].profile.backpack.items[0] = {
        name: "铜制手电筒",
        icon: "🔦",
        quantity: 2,
      };
      cards[0].profile.backpack.items[1] = {
        name: "止血绷带",
        icon: "🩹",
        quantity: 3,
      };
      cards[0].profile.backpack.items[2] = {
        name: "药丸",
        icon: "💊",
        quantity: 1,
      };
      cards[0] = data(
        await request(
          "PATCH",
          "/coc7/characters/" + cards[0].id,
          players[0].token,
          { version: cards[0].version, profile: cards[0].profile },
        ),
      );
      const scenario = data(
        await request("POST", "/coc7/scenarios", gm.token, {
          title: "物资流转",
          capacity: 2,
          pointBuy: true,
          pointCap: 400,
        }),
        201,
      );
      const path = "/coc7/scenarios/" + scenario.id;
      const cardPath = "/coc7/characters/" + cards[0].id;
      const packPath = path + "/characters/" + cards[0].id + "/backpack";
      const payload = (fields: Record<string, unknown>) => ({
        version: cards[0].version,
        operationId: randomUUID(),
        ...fields,
      });
      const apply = async (
        fields: Record<string, unknown>,
        token = players[0].token,
      ) =>
        (cards[0] = data(
          await request("POST", packPath, token, payload(fields)),
        ));
      const getMessages = async () =>
        data(await request("GET", path + "/messages", players[0].token))
          .items as any[];
      const enroll = (index: number) =>
        request("POST", path + "/join", players[index].token, {
          characterId: cards[index].id,
        });

      data(await enroll(0));
      assert.equal(
        (
          await request("PATCH", cardPath, players[0].token, {
            version: cards[0].version,
            profile: cards[0].profile,
          })
        ).statusCode,
        409,
      );
      assert.equal(
        data(await request("GET", cardPath, players[0].token)).editAccess
          .enrolled,
        true,
      );
      const second = data(
        await request("POST", "/coc7/scenarios", gm.token, {
          title: "并行报名",
          capacity: 2,
          pointBuy: true,
          pointCap: 400,
        }),
        201,
      );
      data(
        await request(
          "POST",
          "/coc7/scenarios/" + second.id + "/join",
          players[0].token,
          { characterId: cards[0].id },
        ),
      );
      data(await request("POST", path + "/leave", players[0].token));
      assert.equal(
        data(await request("GET", cardPath, players[0].token)).editAccess
          .enrolled,
        true,
      );
      assert.equal(
        (
          await request("PATCH", cardPath, players[0].token, {
            version: cards[0].version,
            profile: cards[0].profile,
          })
        ).statusCode,
        409,
      );
      data(
        await request(
          "POST",
          "/coc7/scenarios/" + second.id + "/leave",
          players[0].token,
        ),
      );
      cards[0] = data(
        await request("PATCH", cardPath, players[0].token, {
          version: cards[0].version,
          profile: { ...cards[0].profile, birthplace: "阿卡姆" },
        }),
      );
      assert.equal(cards[0].editAccess.enrolled, false);
      data(await enroll(0));
      data(await enroll(1));
      const approve = async (index: number) => {
        cards[index] = data(
          await request("GET", "/coc7/characters/" + cards[index].id, gm.token),
        );
        return data(
          await request(
            "POST",
            path + "/reviews/" + players[index].user.id,
            gm.token,
            {
              characterId: cards[index].id,
              cardVersion: cards[index].version,
              decision: "approved",
            },
          ),
        );
      };
      await approve(0);
      cards[0] = data(
        await request("PATCH", cardPath, gm.token, {
          version: cards[0].version,
          profile: { ...cards[0].profile, residence: "河畔公寓" },
        }),
      );
      assert.equal(
        data(await request("GET", path, gm.token)).participants[0].review
          .status,
        "pending",
      );
      assert.equal(
        (
          await request(
            "POST",
            packPath,
            players[0].token,
            payload({ action: "show", slot: 0 }),
          )
        ).statusCode,
        409,
      );
      await approve(0);
      await approve(1);
      data(await request("POST", path + "/start", gm.token));
      assert.equal(
        (
          await request("PATCH", cardPath, players[0].token, {
            version: cards[0].version,
            profile: cards[0].profile,
          })
        ).statusCode,
        409,
      );
      cards[0] = data(
        await request("PATCH", cardPath, gm.token, {
          version: cards[0].version,
          profile: { ...cards[0].profile, birthplace: "金斯波特" },
        }),
      );
      assert.equal(cards[0].profile.birthplace, "金斯波特");

      await apply({
        action: "show",
        slot: 0,
        quantity: 1,
        reason: "照亮门后的痕迹",
      });
      assert.equal(cards[0].profile.backpack.items[0].quantity, 2);
      await apply({
        action: "use",
        slot: 0,
        quantity: 1,
        consumable: false,
        reason: "检查潮湿的走廊",
      });
      assert.equal(cards[0].profile.backpack.items[0].quantity, 2);
      assert.equal(
        (
          await request(
            "POST",
            packPath,
            players[0].token,
            payload({ action: "use", slot: 0, quantity: 1 }),
          )
        ).statusCode,
        400,
      );
      assert.equal(
        (
          await request(
            "POST",
            packPath,
            players[0].token,
            payload({ action: "use", slot: 0, quantity: 3, consumable: true }),
          )
        ).statusCode,
        409,
      );
      for (const slot of [-1, 10])
        assert.equal(
          (
            await request(
              "POST",
              packPath,
              players[0].token,
              payload({ action: "show", slot }),
            )
          ).statusCode,
          400,
        );
      assert.equal(
        (
          await request(
            "POST",
            packPath,
            players[0].token,
            payload({ action: "use", slot: 0, quantity: 0, consumable: true }),
          )
        ).statusCode,
        400,
      );
      await apply({ action: "use", slot: 1, quantity: 2, consumable: true });
      assert.equal(cards[0].profile.backpack.items[1].quantity, 1);
      const consume = payload({
        action: "use",
        slot: 1,
        quantity: 1,
        consumable: true,
        reason: "包扎最后一道伤口",
      });
      const before = (await getMessages()).length;
      const repeated = await Promise.all([
        request("POST", packPath, players[0].token, consume),
        request("POST", packPath, players[0].token, consume),
      ]);
      repeated.forEach((r) => assert.equal(r.statusCode, 200, r.body));
      cards[0] = data(repeated[0]);
      assert.equal(cards[0].profile.backpack.items[1], null);
      assert.equal((await getMessages()).length, before + 1);
      cards[0] = data(
        await request("POST", packPath, players[0].token, consume),
      );
      assert.equal((await getMessages()).length, before + 1);
      assert.equal(
        (
          await request("POST", packPath, players[0].token, {
            ...consume,
            quantity: 2,
          })
        ).statusCode,
        409,
      );
      await apply({ action: "use", slot: 2, quantity: 1, consumable: true });
      assert.equal(cards[0].profile.backpack.items[2], null);
      assert.equal(
        (
          await request(
            "POST",
            packPath,
            players[0].token,
            payload({ action: "show", slot: 2 }),
          )
        ).statusCode,
        404,
      );

      const add = {
        action: "add",
        slot: 3,
        item: { name: "旧手稿", icon: "📖", quantity: 2 },
        reason: "从密室柜中找到",
      };
      assert.equal(
        (await request("POST", packPath, players[0].token, payload(add)))
          .statusCode,
        403,
      );
      assert.equal(
        (await request("POST", packPath, otherGm.token, payload(add)))
          .statusCode,
        403,
      );
      assert.equal(
        (
          await request(
            "POST",
            packPath,
            gm.token,
            payload({ ...add, reason: "" }),
          )
        ).statusCode,
        400,
      );
      await apply(add, gm.token);
      await apply({ ...add, item: { ...add.item, quantity: 1 } }, gm.token);
      assert.equal(cards[0].profile.backpack.items[3].quantity, 3);
      assert.equal(
        (
          await request(
            "POST",
            packPath,
            gm.token,
            payload({
              ...add,
              item: { name: "另一种物品", quantity: 1, icon: "📦" },
            }),
          )
        ).statusCode,
        409,
      );
      assert.equal(
        data(await request("GET", cardPath, gm.token)).profile.backpack.items[3]
          .name,
        "旧手稿",
      );
      const remove = {
        action: "remove",
        slot: 3,
        quantity: 1,
        lossKind: "lost",
        reason: "逃离时落在走廊",
      };
      assert.equal(
        (await request("POST", packPath, players[0].token, payload(remove)))
          .statusCode,
        403,
      );
      await apply(remove, gm.token);
      await apply(
        { ...remove, lossKind: "damaged", reason: "被腐蚀液浸透" },
        gm.token,
      );
      assert.equal(cards[0].profile.backpack.items[3].quantity, 1);
      for (const token of [players[1].token, players[2].token, otherGm.token])
        assert.equal(
          (
            await request(
              "POST",
              packPath,
              token,
              payload({ action: "show", slot: 0 }),
            )
          ).statusCode,
          403,
        );
      assert.equal(
        (await request("GET", cardPath, players[1].token)).statusCode,
        404,
      );
      assert.equal(
        (
          await request(
            "POST",
            path + "/characters/" + cards[2].id + "/backpack",
            gm.token,
            payload(add),
          )
        ).statusCode,
        404,
      );
      const messages = await getMessages();
      assert.ok(
        messages.some(
          (m) => /展示了/.test(m.content) && /照亮门后的痕迹/.test(m.content),
        ),
      );
      assert.ok(messages.some((m) => /非消耗品，数量不变/.test(m.content)));
      assert.ok(
        messages.some(
          (m) => /获得了/.test(m.content) && /从密室柜中找到/.test(m.content),
        ),
      );
      assert.ok(
        messages.some(
          (m) => /遗失了/.test(m.content) && /逃离时落在走廊/.test(m.content),
        ),
      );
      assert.ok(
        messages.some(
          (m) => /损坏了/.test(m.content) && /被腐蚀液浸透/.test(m.content),
        ),
      );
      assert.ok(messages.some((m) => /消耗品，剩余 0/.test(m.content)));

      data(await request("POST", path + "/end", gm.token));
      assert.equal(
        (
          await request(
            "POST",
            packPath,
            players[0].token,
            payload({ action: "show", slot: 0 }),
          )
        ).statusCode,
        409,
      );
      assert.equal(
        (await request("POST", packPath, gm.token, payload(add))).statusCode,
        409,
      );
      const messageCount = (await getMessages()).length;
      cards[0] = data(
        await request("POST", packPath, players[0].token, consume),
      );
      assert.equal((await getMessages()).length, messageCount);
      cards[0] = data(
        await request("PATCH", cardPath, players[0].token, {
          version: cards[0].version,
          profile: cards[0].profile,
        }),
      );
      assert.equal(cards[0].editAccess.enrolled, false);

      const next = data(
        await request("POST", "/coc7/scenarios", gm.token, {
          title: "旧版报名恢复",
          capacity: 2,
          pointBuy: true,
          pointCap: 400,
        }),
        201,
      );
      data(
        await request(
          "POST",
          "/coc7/scenarios/" + next.id + "/join",
          players[1].token,
          { characterId: cards[1].id },
        ),
      );
      const pending = {
        _id: randomUUID(),
        scenarioId: scenario.id,
        userId: gm.user.id,
        author: "keeper",
        kind: "system",
        content: "中断后补发的背包记录",
        createdAt: new Date(),
      };
      await ctx.db.collection<any>("coc7Characters").updateOne(
        { _id: cards[0].id },
        {
          $push: {
            _pendingMessages: pending,
            enrollmentLocks: {
              scenarioId: scenario.id,
              operationId: randomUUID(),
              phase: "enrolled",
            },
          },
        },
      );
      await ctx.db
        .collection<any>("coc7Characters")
        .updateOne({ _id: cards[1].id }, { $unset: { enrollmentLocks: "" } });
      await ctx.app.close();
      ctx = await buildApp(options);
      assert.equal(
        await ctx.db
          .collection<any>("coc7Messages")
          .countDocuments({ _id: pending._id }),
        1,
      );
      const recovered = await ctx.db
        .collection<any>("coc7Characters")
        .findOne({ _id: cards[0].id });
      assert.deepEqual(recovered?._pendingMessages, []);
      assert.deepEqual(recovered?.enrollmentLocks, []);
      const enrolled = await ctx.db
        .collection<any>("coc7Characters")
        .findOne({ _id: cards[1].id });
      assert.equal(enrolled?.enrollmentLocks.length, 1);
      assert.equal(enrolled?.enrollmentLocks[0].scenarioId, next.id);
      assert.equal(
        data(
          await request(
            "GET",
            "/coc7/characters/" + cards[1].id,
            players[1].token,
          ),
        ).editAccess.enrolled,
        true,
      );
      assert.equal(
        (
          await request(
            "PATCH",
            "/coc7/characters/" + cards[1].id,
            players[1].token,
            { version: cards[1].version, profile: cards[1].profile },
          )
        ).statusCode,
        409,
      );
      data(
        await request(
          "POST",
          "/coc7/scenarios/" + next.id + "/leave",
          players[1].token,
        ),
      );
      const safe = data(await request("GET", cardPath, players[0].token));
      assert.equal(safe._pendingMessages, undefined);
      assert.equal(safe._appliedCocOps, undefined);
      assert.equal(safe.enrollmentLocks, undefined);
    } finally {
      await ctx.db.dropDatabase();
      await ctx.app.close();
    }
  },
);
