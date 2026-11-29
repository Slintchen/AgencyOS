import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { buildApp } from "../src/app.js";
import { hashPassword, type UserDoc } from "../src/platform/accounts.js";
import { npcInput, parseNpcText, rollDamage } from "../src/coc7/npc.js";

const source =
  "姓名：旧宅管家\n力量 50 体质 60 体型 55 敏捷 45 智力 65 意志 50\n生命值：9/11 理智：45 魔法值：10\n技能：侦查60%，聆听45%，潜行30%\n格斗（斗殴）40%，伤害1D3+伤害加值\n武器：左轮手枪35%，伤害1D10\n伤害加值：0\n护甲：1";
test("NPC 文本预览：六维、不完整资料、中英文别名、全角字符、武器与伤害加值", () => {
  const p = parseNpcText(source);
  assert.equal(p.draft.name, "旧宅管家");
  assert.deepEqual(p.draft.stats, {
    STR: 50,
    CON: 60,
    SIZ: 55,
    DEX: 45,
    INT: 65,
    POW: 50,
  });
  assert.equal(p.draft.hp, 9);
  assert.equal(p.draft.hpMax, 11);
  assert.equal(p.draft.san, 45);
  assert.equal(p.draft.mp, 10);
  assert.equal(p.draft.skills.find((s) => s.name === "侦查")?.value, 60);
  assert.equal(p.draft.weapons.length, 2);
  assert.equal(p.draft.weapons[0].damage, "1D3+DB");
  assert.equal(p.draft.damageBonus, "0");
  assert.equal(p.draft.sourceText, source);
  assert.ok(npcInput.safeParse(p.draft).success);
  const short = npcInput.parse({ name: "门卫" });
  assert.deepEqual(short.stats, {});
  assert.equal(short.hp, undefined);
  assert.equal(
    parseNpcText("名字:Alice\nSTR 55 CON 60 INT 75 POW 65\nHP 12 SAN 50").draft.stats.INT,
    75,
  );
  assert.equal(
    parseNpcText("STR 50 STR 60").warnings.some((w) => w.includes("多个数值")),
    true,
  );
  assert.equal(rollDamage("1D6+1D4", "", () => 2).total, 4);
  assert.equal(rollDamage("1D3+DB", "-1", () => 1).total, 0);
  assert.equal(rollDamage("1D6+DB", "+1D4", () => 3).total, 6);
  assert.throws(() => rollDamage("1D3+DB"));
  assert.throws(() => rollDamage("999D999"));
  assert.throws(() => rollDamage("process.exit()"));
});
test(
  "NPC：剧本私有简卡、实时增改、原文预览、暗骰与公开检定、伤害及封存边界",
  { timeout: 60000 },
  async () => {
    const dbName = "triangle_npc_test_" + randomUUID().replaceAll("-", "");
    const { app, db } = await buildApp({
      mongoUri: process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017",
      dbName,
      logger: false,
    });
    const password = "Npc-test-password-2026";
    const req = (method: string, path: string, token?: string, payload?: any) =>
      app.inject({
        method: method as any,
        url: "/api/v1" + path,
        headers: token ? { authorization: "Bearer " + token } : {},
        ...(payload === undefined ? {} : { payload }),
      });
    const data = (r: any, code = 200) => {
      assert.equal(r.statusCode, code, r.body);
      return r.json().data;
    };
    try {
      for (const name of ["keeper", "other"])
        await db.collection<UserDoc>("users").insertOne({
          _id: randomUUID(),
          email: name + "@npc.test",
          displayName: name,
          role: "gm",
          passwordHash: await hashPassword(password),
          createdAt: new Date(),
        });
      const gm = data(
          await req("POST", "/auth/login", undefined, {
            email: "keeper@npc.test",
            password,
          }),
        ),
        other = data(
          await req("POST", "/auth/login", undefined, {
            email: "other@npc.test",
            password,
          }),
        );
      const player = data(
        await req("POST", "/auth/register", undefined, {
          email: "player@npc.test",
          displayName: "测试调查员",
          password,
        }),
        201,
      );
      const scenario = data(
          await req("POST", "/coc7/scenarios", gm.token, {
            title: "NPC 测试调查",
            capacity: 3,
          }),
          201,
        ),
        path = "/coc7/scenarios/" + scenario.id;
      assert.equal(
        (await req("POST", path + "/npcs", player.token, { name: "伪造 NPC" })).statusCode,
        403,
      );
      // Another platform GM observes the scenario: reads its NPCs, but cannot change them.
      assert.equal((await req("GET", path + "/npcs", other.token)).statusCode, 200);
      assert.equal(
        (await req("POST", path + "/npcs", other.token, { name: "旁观者的 NPC" })).statusCode,
        403,
      );
      const minimal = data(
        await req("POST", path + "/npcs", gm.token, { name: "未命名门卫" }),
        201,
      );
      assert.equal(minimal.hp, undefined);
      assert.equal(data(await req("GET", "/coc7/characters", gm.token)).length, 0);
      assert.equal(
        (
          await req("POST", path + "/join", player.token, {
            characterId: minimal.id,
          })
        ).statusCode,
        404,
      );
      assert.deepEqual(minimal.stats, {});
      const preview = data(
        await req("POST", path + "/npcs/import-text", gm.token, {
          text: source,
        }),
      );
      assert.equal(data(await req("GET", path + "/npcs", gm.token)).length, 1);
      // An oversized picture gets the route's documented error before any OCR runs.
      const boundary = "----CocNpcBoundary";
      const bigNpc = await app.inject({
        method: "POST",
        url: "/api/v1" + path + "/npcs/import-image",
        headers: {
          authorization: "Bearer " + gm.token,
          "content-type": "multipart/form-data; boundary=" + boundary,
        },
        payload: Buffer.concat([
          Buffer.from(
            `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="npc.png"\r\nContent-Type: image/png\r\n\r\n`,
          ),
          Buffer.alloc(4 * 1024 * 1024 + 1),
          Buffer.from(`\r\n--${boundary}--\r\n`),
        ]),
      });
      assert.equal(bigNpc.statusCode, 413, bigNpc.body);
      assert.equal(bigNpc.json().error.code, "COC_NPC_IMAGE_TOO_LARGE");
      const npc = data(await req("POST", path + "/npcs", gm.token, preview.draft), 201);
      assert.equal((await req("GET", path + "/npcs", player.token)).statusCode, 403);
      const batch = data(await req("POST", "/coc7/generation-batches", player.token), 201);
      assert.equal(batch.generationRule, "coc7-core-3d6-v1");
      const card = data(
        await req("POST", "/coc7/characters", player.token, {
          batchId: batch.id,
          method: "random",
          choice: 0,
          profile: { name: "调查员", age: 25, occupationId: "occ-2" },
        }),
        201,
      );
      data(
        await req("POST", path + "/join", player.token, {
          characterId: card.id,
        }),
      );
      data(
        await req("POST", path + "/reviews/" + player.user.id, gm.token, {
          characterId: card.id,
          cardVersion: card.version,
          decision: "approved",
        }),
      );
      data(await req("POST", path + "/start", gm.token));
      data(await req("POST", path + "/npcs", gm.token, { name: "途中出现的访客" }), 201);
      const updated = data(
        await req("PATCH", path + "/npcs/" + npc.id, gm.token, {
          ...npc,
          hp: 8,
          version: npc.version,
        }),
      );
      assert.equal(updated.hp, 8);
      const cleared = data(
        await req("PATCH", path + "/npcs/" + npc.id, gm.token, {
          ...updated,
          hp: undefined,
          san: undefined,
          version: updated.version,
        }),
      );
      assert.equal(cleared.hp, undefined);
      assert.equal(cleared.san, undefined);
      assert.equal(
        (
          await req("PATCH", path + "/npcs/" + npc.id, gm.token, {
            ...npc,
            hp: 7,
            version: npc.version,
          })
        ).statusCode,
        409,
      );
      const secret = data(
        await req("POST", path + "/npcs/" + npc.id + "/rolls", gm.token, {
          kind: "skill",
          key: npc.skills[0].id,
          purpose: "秘密侦查标记",
        }),
        201,
      );
      assert.equal(secret.visibility, "keeper");
      assert.equal(secret.roll.target, 60);
      assert.equal(
        data(await req("GET", path + "/messages", player.token)).items.some(
          (m: any) => m.id === secret.id,
        ),
        false,
      );
      assert.ok(
        data(await req("GET", path + "/messages", gm.token)).items.some(
          (m: any) => m.id === secret.id,
        ),
      );
      assert.equal(
        (await req("GET", path + "/messages?before=" + secret.id, player.token)).statusCode,
        400,
      );
      assert.doesNotMatch((await req("GET", path + "/export", player.token)).body, /秘密侦查标记/);
      assert.match((await req("GET", path + "/export", gm.token)).body, /秘密侦查标记/);
      const publicRoll = data(
        await req("POST", path + "/npcs/" + npc.id + "/rolls", gm.token, {
          kind: "weapon",
          key: npc.weapons[0].id,
          purpose: "试图阻拦调查员",
          audience: "table",
        }),
        201,
      );
      assert.equal(publicRoll.roll.target, 40);
      assert.ok(
        data(await req("GET", path + "/messages", player.token)).items.some(
          (m: any) => m.id === publicRoll.id,
        ),
      );
      const damage = data(
        await req("POST", path + "/npcs/" + npc.id + "/rolls", gm.token, {
          kind: "damage",
          key: npc.weapons[0].id,
          purpose: "计算攻击伤害",
        }),
        201,
      );
      assert.equal(damage.roll.kind, "damage");
      assert.ok(damage.roll.total >= 1 && damage.roll.total <= 3);
      assert.equal(
        (
          await req("POST", path + "/npcs/" + npc.id + "/rolls", player.token, {
            kind: "attribute",
            key: "STR",
            purpose: "越权",
          })
        ).statusCode,
        403,
      );
      assert.equal(
        (
          await req("POST", path + "/npcs/" + minimal.id + "/rolls", gm.token, {
            kind: "attribute",
            key: "STR",
            purpose: "缺失属性",
          })
        ).statusCode,
        400,
      );
      assert.equal("npcs" in data(await req("GET", path + "/room", player.token)), false);
      await db.collection("coc7GenerationBatches").insertOne({
        _id: randomUUID(),
        ownerId: player.user.id,
        sets: batch.sets.map((x: any) => x.stats),
        characterId: randomUUID(),
        luck: 40,
        expiresAt: new Date(Date.now() + 60000),
      } as any);
      const stale = await db
        .collection("coc7GenerationBatches")
        .findOne({ generationRule: { $exists: false } });
      assert.equal(
        (
          await req("POST", "/coc7/characters", player.token, {
            batchId: stale!._id,
            method: "random",
            profile: { name: "旧批次", age: 25, occupationId: "occ-2" },
          })
        ).statusCode,
        409,
      );
      data(await req("POST", path + "/end", gm.token));
      assert.equal(
        (
          await req("POST", path + "/npcs/" + npc.id + "/rolls", gm.token, {
            kind: "attribute",
            key: "STR",
            purpose: "封存后掷骰",
          })
        ).statusCode,
        409,
      );
      data(
        await req("POST", path + "/npcs", gm.token, {
          name: "结束后补档的证人",
        }),
        201,
      );
    } finally {
      assert.ok(db.databaseName.startsWith("triangle_npc_test_"));
      await db.dropDatabase();
      await app.close();
    }
  },
);
