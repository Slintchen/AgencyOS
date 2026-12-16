import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { buildApp } from "../src/app.js";
import { createInitialAbilities } from "../src/ta/initial-abilities.js";
import { createTerminology } from "../src/ta/terminology.js";

test("27 项初始能力的完整正文、答案格数与来源边界", async () => {
  const source = await createInitialAbilities();
  assert.equal(source.catalog.anomalies.length, 9);
  assert.equal(source.catalog.anomalies.find((a: any) => a.id === "whisper").zh, "低语者");
  assert.equal(source.catalog.realities.find((r: any) => r.id === "romantic").zh, "海王");
  for (const anomaly of source.catalog.anomalies) {
    const cards = source.make(anomaly.id);
    assert.equal(cards.length, 3);
    assert.deepEqual(
      cards.map((a) => a.name),
      anomaly.abilities.map((a: any) => a.zh),
    );
    assert.deepEqual(
      cards.map((a) => a.quality),
      anomaly.abilities.map((a: any) => a.quality),
    );
    for (const card of cards) {
      assert.ok(
        card.trigger && card.onSuccess && card.onFailure && card.extraEffect && card.question,
      );
      assert.match(card.sourceReference, /^TA\.0(?:3[89]|4[0-6]) ·/);
      assert.equal(card.practiced, false);
      assert.equal(card.answers.length, 2);
      assert.ok(card.answers.every((a) => a.progress === 0 && a.capacity >= 1 && a.code && a.text));
      assert.equal(JSON.stringify(card).includes("source-file:"), false);
    }
  }
  const eyes = source.make("growth")[2];
  assert.equal(eyes.answers.find((a) => a.code === "R7")?.capacity, 1);
  assert.match(eyes.extraEffect, /未来视/);
  const gun = source.make("gun");
  assert.match(gun[0].question, /仅由你回答/);
  assert.match(gun[2].onSuccess, /联系当局/);
  assert.match(gun[0].trigger, /对任何其他人都毫无用处/);
  const first = source.make("whisper"),
    second = source.make("whisper");
  assert.notEqual(first[0].id, second[0].id);
  first[0].answers[0].progress = 2;
  assert.equal(second[0].answers[0].progress, 0);
  const terminology = await createTerminology();
  assert.equal(terminology.translateKnownText("话到嘴边"), "舌尖上的秘密");
  assert.equal(
    terminology.translateKnownText("请求机构并进行市场扰动"),
    "现实改写请求并进行市场破坏",
  );
  assert.equal(terminology.translateKnownText("眼睛记录成长中的变化"), "眼睛记录成长中的变化");
  assert.equal(terminology.translateKnownText("低语者与多眼"), "低语者与多眼");
});

test("选定异常自动填入三项能力，并保留已有编辑与成长", { timeout: 60000 }, async () => {
  const dbName = "triangle_initial_abilities_" + randomUUID().replaceAll("-", "");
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
    const catalog = data(await call("GET", "/catalog"));
    assert.equal(catalog.anomalies.flatMap((a: any) => a.abilities).length, 27);
    const account = data(
      await call("POST", "/auth/register", undefined, {
        email: "agent@initial.test",
        displayName: "初始能力测试",
        password: "initial-abilities-2026",
      }),
      201,
    );
    let card = data(await call("GET", "/characters/me", account.token));
    assert.deepEqual(card.abilities, []);
    card = data(
      await call("PATCH", "/characters/me", account.token, {
        version: card.version,
        anomaly: "whisper",
      }),
    );
    assert.deepEqual(
      card.abilities.map((a: any) => a.name),
      ["再说一遍？", "舌尖上的秘密", "寂静"],
    );
    assert.match(card.abilities[0].trigger, /再说一遍/);
    const abilities = structuredClone(card.abilities);
    abilities[0].trigger = "玩家自己的能力表现";
    abilities[0].practiced = true;
    abilities[0].answers[0].progress = 2;
    card = data(
      await call("PATCH", "/characters/me", account.token, { version: card.version, abilities }),
    );
    card = data(
      await call("PATCH", "/characters/me", account.token, {
        version: card.version,
        name: "保留成长",
      }),
    );
    assert.deepEqual(card.abilities, abilities);
    card = data(
      await call("PATCH", "/characters/me", account.token, {
        version: card.version,
        anomaly: "whisper",
      }),
    );
    assert.deepEqual(card.abilities, abilities);
    assert.equal(
      (
        await call("PATCH", "/characters/me", account.token, {
          version: card.version,
          anomaly: "growth",
        })
      ).statusCode,
      409,
    );
    assert.equal(
      (
        await call("PATCH", "/characters/me", account.token, {
          version: card.version,
          anomaly: "unknown-anomaly",
        })
      ).statusCode,
      400,
    );
    assert.deepEqual(data(await call("GET", "/characters/me", account.token)).abilities, abilities);
    for (const anomaly of catalog.anomalies.filter((a: any) => a.id !== "whisper")) {
      const staleVersion = card.version;
      card = data(
        await call("PATCH", "/characters/me", account.token, {
          version: card.version,
          anomaly: anomaly.id,
          abilities: [],
        }),
      );
      assert.deepEqual(
        card.abilities.map((a: any) => a.name),
        anomaly.abilities.map((a: any) => a.zh),
      );
      assert.ok(card.abilities.every((a: any) => a.trigger && a.onSuccess && a.question));
      assert.equal(
        (
          await call("PATCH", "/characters/me", account.token, {
            version: staleVersion,
            anomaly: "whisper",
            abilities: [],
          })
        ).statusCode,
        409,
      );
    }
    // A UI draft may customize an initial template before the first save.
    const draft = structuredClone(
      catalog.anomalies[0].abilities.map((a: any) => ({ id: randomUUID(), ...a.template })),
    );
    draft[0].trigger = "建卡时填写的自定义表现";
    card = data(
      await call("PATCH", "/characters/me", account.token, {
        version: card.version,
        anomaly: "whisper",
        abilities: draft,
      }),
    );
    assert.equal(card.abilities[0].trigger, "建卡时填写的自定义表现");
    assert.deepEqual(data(await call("GET", "/characters/me", account.token)).abilities, draft);
  } finally {
    assert.equal(db.databaseName, dbName);
    await db.dropDatabase();
    await app.close();
  }
});
