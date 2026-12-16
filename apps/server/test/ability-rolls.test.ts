import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { buildApp } from "../src/app.js";
import { calculateStandard } from "../src/ta/domain.js";
import { hashPassword, type UserDoc } from "../src/platform/accounts.js";

test("异常能力掷骰：本人能力、绑定素质、必填用途、快照与导出", { timeout: 60000 }, async () => {
  const dbName = "triangle_ability_rolls_" + randomUUID().replaceAll("-", "");
  const { app, db } = await buildApp({
    mongoUri: process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017",
    dbName,
    logger: false,
    taOpenHeadquarters: true,
  });
  const call = (method: string, path: string, token?: string, payload?: unknown) =>
    app.inject({
      method: method as any,
      url: "/api/v1" + path,
      headers: token ? { authorization: `Bearer ${token}` } : {},
      ...(payload === undefined ? {} : { payload: payload as any }),
    });
  const data = (r: any, status = 200) => {
    assert.equal(r.statusCode, status, r.body);
    return r.json().data;
  };
  try {
    const password = "ability-roll-test-2026";
    const register = async (email: string) =>
      data(
        await call("POST", "/auth/register", undefined, { email, password, displayName: email }),
        201,
      );
    const a = await register("a@ability.test"),
      b = await register("b@ability.test");
    await db.collection<UserDoc>("users").insertOne({
      _id: randomUUID(),
      email: "gm@ability.test",
      displayName: "总经理",
      role: "gm",
      passwordHash: await hashPassword(password),
      createdAt: new Date(),
    });
    const gm = data(
      await call("POST", "/auth/login", undefined, { email: "gm@ability.test", password }),
    );
    const getCard = async (token: string) => data(await call("GET", "/characters/me", token));
    let card = await getCard(a.token);
    card = data(
      await call("PATCH", "/characters/me", a.token, { version: card.version, anomaly: "whisper" }),
    );
    const bCard = await getCard(b.token);
    const otherCard = data(
      await call("PATCH", "/characters/me", b.token, { version: bCard.version, anomaly: "growth" }),
    );
    card = data(
      await call("PATCH", `/gm/characters/${card.id}`, gm.token, {
        version: card.version,
        additionalBurnout: 2,
      }),
    );
    const ability = card.abilities.find((a: any) => a.quality === "empathy");
    const mission = data(
      await call("POST", "/missions", gm.token, {
        code: "ABILITY",
        name: "能力选择测试",
        type: "retrieval",
        scheduledAt: new Date().toISOString(),
        summary: "验证自己的能力和用途",
        capacity: 2,
      }),
      201,
    );
    data(await call("POST", `/missions/${mission.id}/join`, a.token));
    data(await call("POST", `/missions/${mission.id}/join`, b.token));
    data(await call("POST", `/missions/${mission.id}/start`, gm.token));
    const path = `/rooms/${mission.id}/rolls`;
    const valid = {
      purpose: "ability",
      abilityId: ability.id,
      label: "  听见值班员没说出口的门禁密码  ",
      additionalBurnout: 4,
    };
    assert.equal(
      (
        await call("POST", path, a.token, {
          purpose: "ability",
          quality: "empathy",
          label: "缺少选择",
        })
      ).statusCode,
      400,
    );
    assert.equal((await call("POST", path, a.token, { ...valid, label: "   " })).statusCode, 400);
    assert.equal(
      (await call("POST", path, a.token, { ...valid, abilityId: otherCard.abilities[0].id }))
        .statusCode,
      400,
    );
    assert.equal((await call("POST", path, b.token, valid)).statusCode, 400);
    assert.equal((await call("POST", path, gm.token, valid)).statusCode, 403);
    assert.equal(
      (await call("POST", path, a.token, { ...valid, quality: "presence" })).statusCode,
      409,
    );
    assert.equal(data(await call("GET", `/rooms/${mission.id}`, gm.token)).mission.chaos, 0);
    const result = data(await call("POST", path, a.token, valid), 201);
    assert.equal(result.roll.abilityId, ability.id);
    assert.equal(result.roll.abilityName, "舌尖上的秘密");
    assert.equal(result.roll.quality, "empathy");
    assert.equal(result.roll.label, valid.label.trim());
    assert.equal(result.roll.burnout, 7);
    assert.match(result.roll.abilitySourceReference, /TA.038/);
    assert.equal(result.roll.extraThrees, result.roll.triscendence ? 2 : 0);
    assert.equal(result.roll.abilityExtraCondition, "每第三个 3");
    assert.match(result.roll.abilityExtraEffect, /询问一个/);
    card = await getCard(a.token);
    const changed = structuredClone(card.abilities);
    changed.find((a: any) => a.id === ability.id).name = "改名后的能力";
    changed.find((a: any) => a.id === ability.id).quality = "presence";
    changed.find((a: any) => a.id === ability.id).extraEffect = "修改后的效果";
    const custom = {
      id: randomUUID(),
      name: "已经获得的新能力",
      quality: "initiative",
      trigger: "测试",
      onSuccess: "测试",
      onFailure: "测试",
      extraCondition: "每个额外的 3",
      extraEffect: "每个额外的 3：可以保护一名额外目标。",
      practiced: false,
    };
    changed.push(custom);
    card = data(
      await call("PATCH", "/characters/me", a.token, { version: card.version, abilities: changed }),
    );
    assert.equal(
      (await call("POST", path, a.token, { ...valid, quality: "empathy" })).statusCode,
      409,
    );
    const snapshot = data(await call("GET", `/rooms/${mission.id}/messages`, a.token)).items.find(
      (m: any) => m.id === result.id,
    );
    assert.equal(snapshot.roll.abilityName, "舌尖上的秘密");
    assert.equal(snapshot.roll.quality, "empathy");
    assert.match(snapshot.roll.abilityExtraEffect, /询问一个/);
    assert.doesNotMatch(snapshot.roll.abilityExtraEffect, /修改后的效果/);
    const txt = await call("GET", `/rooms/${mission.id}/export?format=txt`, a.token);
    assert.equal(txt.statusCode, 200);
    assert.match(
      txt.body,
      /能力：舌尖上的秘密 \| 素质：共情 \| 行动：听见值班员没说出口的门禁密码/,
    );
    assert.match(txt.body, /额外3：\d \| 额外效果条件：每第三个 3/);
    assert.match(txt.body, /询问一个/);
    const json = await call("GET", `/rooms/${mission.id}/export?format=json`, a.token);
    assert.equal(JSON.parse(json.body).messages[0].kind, "system");
    assert.equal(
      JSON.parse(json.body).messages.find((m: any) => m.id === result.id).roll.abilityId,
      ability.id,
    );
    const acquired = data(
      await call("POST", path, a.token, {
        purpose: "ability",
        abilityId: custom.id,
        label: "运用新能力打开封锁",
      }),
      201,
    );
    assert.equal(acquired.roll.quality, "initiative");
    assert.equal(acquired.roll.abilityName, custom.name);
    // 固定骰面只写入本测试独立库，验证 QA 修改后数量重算且不丢失效果快照。
    const dice = [3, 1, 2, 4, 1, 2];
    await db.collection("messages").updateOne({ _id: acquired.id } as any, {
      $set: { roll: { ...acquired.roll, dice, ...calculateStandard(dice) } },
    });
    await db.collection("missions").updateOne({ _id: mission.id } as any, { $set: { chaos: 20 } });
    card = await getCard(a.token);
    card = data(
      await call("PATCH", `/gm/characters/${card.id}`, gm.token, {
        version: card.version,
        qualities: { ...card.qualities, initiative: { current: 2, max: 2 } },
      }),
    );
    const adjusted = data(
      await call("POST", `${path}/${acquired.id}/adjust`, a.token, { dieIndex: 1 }),
    );
    assert.equal(adjusted.roll.effectiveThrees, 2);
    assert.equal(adjusted.roll.extraThrees, 1);
    assert.equal(adjusted.roll.abilityExtraEffect, custom.extraEffect);
    const repeated = data(
      await call("POST", `${path}/${acquired.id}/adjust`, a.token, { dieIndex: 1 }),
    );
    assert.equal(repeated.roll.extraThrees, 1);
    const adjustedAgain = data(
      await call("POST", `${path}/${acquired.id}/adjust`, a.token, { dieIndex: 2 }),
    );
    assert.equal(adjustedAgain.roll.extraThrees, 2);
    assert.equal(adjustedAgain.roll.triscendence, false);
    const ask = data(
      await call("POST", path, a.token, {
        purpose: "ask_the_agency",
        quality: "professionalism",
        label: "请求备用载具",
      }),
      201,
    );
    assert.equal(ask.roll.quality, "professionalism");
    assert.equal(ask.roll.abilityId, undefined);
    const direct = data(
      await call("POST", path, a.token, {
        purpose: "direct_conflict",
        label: "直接冲突",
        additionalBurnout: 20,
      }),
      201,
    );
    assert.equal(direct.roll.quality, null);
    assert.equal(direct.roll.burnout, 0);
    card = await getCard(a.token);
    const withoutAbility = card.abilities.filter((a: any) => a.id !== ability.id);
    card = data(
      await call("PATCH", "/characters/me", a.token, {
        version: card.version,
        abilities: withoutAbility,
      }),
    );
    assert.equal((await call("POST", path, a.token, valid)).statusCode, 400);
  } finally {
    assert.equal(db.databaseName, dbName);
    await db.dropDatabase();
    await app.close();
  }
});
