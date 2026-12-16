import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { buildApp } from "../src/app.js";
import { hashPassword, type UserDoc } from "../src/platform/accounts.js";
import { loadYuqueArchiveData } from "../src/ta/archives.js";

test("幕间时间、顺序成长、免费奖励、特许与指数偷看处分", { timeout: 60000 }, async () => {
  const dbName = "triangle_growth_test_" + randomUUID().replaceAll("-", "");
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
    const password = "growth-test-password-2026";
    const player = data(
      await call("POST", "/auth/register", undefined, {
        email: "agent@growth.test",
        displayName: "成长测试特工",
        password,
      }),
      201,
    );
    await db.collection<UserDoc>("users").insertOne({
      _id: randomUUID(),
      email: "gm@growth.test",
      displayName: "总经理",
      role: "gm",
      passwordHash: await hashPassword(password),
      createdAt: new Date(),
    });
    const gm = data(
      await call("POST", "/auth/login", undefined, { email: "gm@growth.test", password }),
    );
    const getCard = async () => data(await call("GET", "/characters/me", player.token));
    let card = await getCard();
    assert.equal(
      (
        await call("POST", "/characters/me/work-life/mark", player.token, {
          track: "anomaly",
          position: 1,
          version: card.version,
          operationId: randomUUID(),
        })
      ).statusCode,
      409,
    );
    assert.equal(
      (
        await call("PATCH", "/characters/me", player.token, {
          version: card.version,
          workLife: card.workLife,
        })
      ).statusCode,
      403,
    );
    const allocation = { version: card.version, availableTime: 3, operationId: randomUUID() };
    assert.equal(
      (await call("POST", `/gm/characters/${card.id}/work-life/time`, player.token, allocation))
        .statusCode,
      403,
    );
    card = data(
      await call("POST", `/gm/characters/${card.id}/work-life/time`, gm.token, allocation),
    );
    assert.equal(
      data(await call("POST", `/gm/characters/${card.id}/work-life/time`, gm.token, allocation))
        .version,
      card.version,
    );
    assert.equal(
      (
        await call("POST", "/characters/me/work-life/mark", player.token, {
          track: "anomaly",
          position: 2,
          version: card.version,
          operationId: randomUUID(),
        })
      ).statusCode,
      409,
    );
    const mark = {
      track: "anomaly",
      position: 1,
      version: card.version,
      operationId: randomUUID(),
    };
    card = data(await call("POST", "/characters/me/work-life/mark", player.token, mark));
    assert.equal(card.workLife.anomaly[0], "marked");
    assert.equal(card.workLife.competency[29], "struck");
    assert.equal(card.workLife.reality[29], "struck");
    assert.equal(card.timeBudget, 2);
    assert.equal(card.timeSpent, 1);
    assert.ok(card.unlockedCodes.includes("H4"));
    assert.equal(
      data(await call("POST", "/characters/me/work-life/mark", player.token, mark)).version,
      card.version,
    );
    assert.equal(
      (
        await call("POST", "/characters/me/work-life/mark", player.token, {
          ...mark,
          track: "reality",
        })
      ).statusCode,
      409,
    );
    const parallel = await Promise.all(
      ["reality", "competency"].map((track) =>
        call("POST", "/characters/me/work-life/mark", player.token, {
          track,
          position: 1,
          version: card.version,
          operationId: randomUUID(),
        }),
      ),
    );
    assert.deepEqual(parallel.map((r) => r.statusCode).sort(), [200, 409]);
    card = await getCard();
    assert.equal(card.timeBudget, 1);
    const beforePrivilege = structuredClone(card.workLife);
    card = data(
      await call("PATCH", `/gm/characters/${card.id}`, gm.token, {
        version: card.version,
        unlockedCodes: [...card.unlockedCodes, "B1"],
      }),
    );
    assert.deepEqual(card.workLife, beforePrivilege);
    data(await call("GET", "/documents/B1", player.token));
    assert.equal(
      data(await call("GET", "/documents", player.token)).documents.find(
        (d: any) => d.code === "B1",
      ).access,
      "privilege",
    );
    // Report approval is required before reward growth; retrying settlement cannot pay twice.
    const mission = data(
      await call("POST", "/missions", gm.token, {
        code: "GROWTH",
        name: "成长奖励测试",
        type: "retrieval",
        scheduledAt: new Date().toISOString(),
        summary: "测试免费成长",
        capacity: 1,
      }),
      201,
    );
    data(await call("POST", `/missions/${mission.id}/join`, player.token));
    data(await call("POST", `/missions/${mission.id}/start`, gm.token));
    data(await call("POST", `/missions/${mission.id}/complete`, gm.token));
    const finalize = {
      outcome: "captured",
      reportQuality: "complete",
      additionalAwards: [
        { playerId: player.user.id, commendations: 0, demerits: 0, growth: { anomaly: 2 } },
      ],
    };
    assert.equal(
      (await call("POST", `/missions/${mission.id}/finalize`, gm.token, finalize)).statusCode,
      409,
    );
    data(
      await call("PUT", `/missions/${mission.id}/reports/me`, player.token, {
        outcome: "captured",
        alias: "测试",
        behavior: "",
        focus: "",
        domain: "",
        reportedChaos: 0,
        looseEnds: 0,
      }),
    );
    data(
      await call("PATCH", `/missions/${mission.id}/reports/${player.user.id}/review`, gm.token, {
        status: "approved",
      }),
    );
    const beforeReward = await getCard();
    data(await call("POST", `/missions/${mission.id}/finalize`, gm.token, finalize));
    const rewarded = await getCard();
    assert.deepEqual(rewarded.workLife.competency, beforeReward.workLife.competency);
    assert.deepEqual(rewarded.workLife.reality, beforeReward.workLife.reality);
    assert.equal(
      rewarded.workLife.anomaly.filter((s: string) => s === "marked").length,
      beforeReward.workLife.anomaly.filter((s: string) => s === "marked").length + 2,
    );
    assert.equal(rewarded.timeBudget, beforeReward.timeBudget);
    assert.equal(rewarded.timeSpent, beforeReward.timeSpent);
    assert.ok(rewarded.unlockedCodes.includes("H3"));
    data(await call("POST", `/missions/${mission.id}/finalize`, gm.token, finalize));
    assert.deepEqual((await getCard()).workLife, rewarded.workLife);
    // Explicit unauthorized reads incur escalating penalties and never become formal grants.
    const baseline = await getCard();
    const peekPath = "/documents/D4/peek";
    const translatedD4 = (await loadYuqueArchiveData()).records.find(
      (record) => record.code === "D4",
    );
    const first = { operationId: randomUUID(), expectedCount: 0 };
    const firstResults = await Promise.all([
      call("POST", peekPath, player.token, first),
      call("POST", peekPath, player.token, first),
    ]);
    for (const result of firstResults) {
      const penalty = data(result).penalty;
      assert.equal(penalty.count, 1);
      assert.equal(
        penalty.message,
        "AgencyOS 谴责：您刚刚未经许可调阅了受限文档。请遵守阅读权限。",
      );
      assert.equal(penalty.commendations, 0);
      assert.equal(penalty.demerits, 0);
    }
    assert.equal((await getCard()).peekCount, 1);
    for (let count = 2; count <= 6; count++) {
      const read = data(
        await call("POST", peekPath, player.token, {
          operationId: randomUUID(),
          expectedCount: count - 1,
        }),
      );
      assert.equal(read.penalty.count, count);
      assert.equal(read.penalty.commendations, count === 2 ? -1 : 0);
      assert.equal(read.penalty.demerits, count < 3 ? 0 : 2 ** (count - 3));
      assert.equal(
        read.penalty.message,
        count === 2
          ? "AgencyOS 警告：由于你的偷看行为，扣除 1 点嘉奖。禁止再次偷看，否则会有恐怖的事情发生。"
          : `由于你的偷看行为，经机构研究决定，对你进行 ${2 ** (count - 3)} 次处分。`,
      );
      assert.ok(
        !read.penalty.message.includes("翻倍") &&
          !read.penalty.message.includes("累计") &&
          !read.penalty.message.includes(`第 ${count} 次`),
      );
      assert.deepEqual(
        read.sections.map((s: any) => s.sourceId),
        translatedD4 ? [translatedD4.id] : ["TA.152", "TA.153"],
      );
    }
    assert.equal(
      (await call("POST", peekPath, player.token, { operationId: randomUUID(), expectedCount: 0 }))
        .statusCode,
      409,
    );
    const peeked = await getCard();
    assert.equal(peeked.commendations, baseline.commendations - 1);
    assert.equal(peeked.demerits, baseline.demerits + 15);
    assert.equal(peeked.unlockedCodes.includes("D4"), false);
    assert.equal((await call("GET", "/documents/D4", player.token)).statusCode, 403);
    const authorized = data(
      await call("POST", "/documents/B1/peek", player.token, {
        operationId: randomUUID(),
        expectedCount: 6,
      }),
    );
    assert.equal(authorized.accessMode, "authorized");
    assert.equal(authorized.penalty, undefined);
    assert.equal((await getCard()).peekCount, 6);
    assert.equal(
      (
        await call("POST", "/documents/Z99/peek", player.token, {
          operationId: randomUUID(),
          expectedCount: 6,
        })
      ).statusCode,
      404,
    );
    assert.equal((await getCard()).peekCount, 6);
  } finally {
    assert.equal(db.databaseName, dbName);
    await db.dropDatabase();
    await app.close();
  }
});
