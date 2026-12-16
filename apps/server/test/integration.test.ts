import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { buildApp } from "../src/app.js";
import {
  calculateStandard,
  qualityIds,
  type MessageDoc,
  type MissionDoc,
} from "../src/ta/domain.js";
import { hashPassword } from "../src/platform/accounts.js";

test(
  "MongoDB 集成：权限、唯一角色、原子领取、房间、媒体、报告、幂等结算与重启恢复",
  { timeout: 60000 },
  async () => {
    const dbName = "triangle_test_" + randomUUID().replaceAll("-", "");
    const options = {
      mongoUri:
        process.env.TEST_MONGODB_URI ??
        process.env.MONGODB_TEST_URI ??
        "mongodb://127.0.0.1:27017/triangle_agency",
      dbName,
      logger: false,
      taOpenHeadquarters: true,
    };
    let { app, db } = await buildApp(options);
    const request = async (method: string, url: string, token?: string, payload?: unknown) =>
      app.inject({
        method: method as any,
        url,
        headers: token ? { authorization: `Bearer ${token}` } : {},
        ...(payload === undefined ? {} : { payload: payload as any }),
      });
    const data = (res: any, status = 200) => {
      assert.equal(res.statusCode, status, res.body);
      return res.json().data;
    };
    try {
      const password = "test-password-12345";
      const a = data(
        await request("POST", "/api/v1/auth/register", undefined, {
          email: "a@test.example",
          displayName: "特工甲",
          password,
        }),
        201,
      );
      const b = data(
        await request("POST", "/api/v1/auth/register", undefined, {
          email: "b@test.example",
          displayName: "特工乙",
          password,
        }),
        201,
      );
      const outsider = data(
        await request("POST", "/api/v1/auth/register", undefined, {
          email: "c@test.example",
          displayName: "未参团特工",
          password,
        }),
        201,
      );
      assert.equal(
        (
          await request("POST", "/api/v1/auth/register", undefined, {
            email: "bad@test.example",
            displayName: "越权",
            password,
            role: "gm",
          })
        ).statusCode,
        400,
      );
      assert.equal((await request("GET", "/api/v1/gm/characters", a.token)).statusCode, 403);
      await db.collection("users").insertOne({
        _id: randomUUID() as any,
        email: "gm@test.example",
        displayName: "总经理",
        role: "gm",
        passwordHash: await hashPassword(password),
        createdAt: new Date(),
      });
      const gm = data(
        await request("POST", "/api/v1/auth/login", undefined, {
          email: "gm@test.example",
          password,
          role: "gm",
        }),
      );
      const catalog = data(await request("GET", "/api/v1/catalog"));
      assert.equal(catalog.anomalies.length, 9);
      const cards = await Promise.all(
        Array.from({ length: 5 }, () => request("GET", "/api/v1/characters/me", a.token)),
      );
      assert.equal(new Set(cards.map((c) => data(c).id)).size, 1);
      assert.equal(await db.collection("characters").countDocuments({ ownerId: a.user.id }), 1);
      let card = data(cards[0]);
      const qualities = Object.fromEntries(
        qualityIds.map((id) => [
          id,
          {
            current: ["empathy", "presence", "attentiveness"].includes(id) ? 3 : 0,
            max: ["empathy", "presence", "attentiveness"].includes(id) ? 3 : 0,
          },
        ]),
      );
      card = data(
        await request("PATCH", "/api/v1/characters/me", a.token, {
          version: card.version,
          name: "测试角色",
          anomaly: "whisper",
          reality: "caretaker",
          competency: "pr",
          qualities,
        }),
      );
      assert.equal(
        (await request("PATCH", "/api/v1/characters/me", a.token, { version: 0, name: "过期更新" }))
          .statusCode,
        409,
      );
      assert.equal(
        (
          await request("PATCH", "/api/v1/characters/me", a.token, {
            version: card.version,
            commendations: 999,
          })
        ).statusCode,
        403,
      );
      const operationId = randomUUID();
      const spend = { quality: "empathy", amount: 1, reason: "测试保单消耗", operationId };
      const spent = data(await request("POST", "/api/v1/characters/me/qa/spend", a.token, spend));
      assert.equal(spent.character.qualities.empathy.current, 2);
      const retried = data(await request("POST", "/api/v1/characters/me/qa/spend", a.token, spend));
      assert.equal(retried.alreadyApplied, true);
      assert.equal(retried.character.qualities.empathy.current, 2);
      assert.equal(
        (
          await request("POST", "/api/v1/characters/me/qa/spend", a.token, {
            quality: "empathy",
            amount: 9,
            reason: "不足",
          })
        ).statusCode,
        409,
      );
      const mission = data(
        await request("POST", "/api/v1/missions", gm.token, {
          code: "TEST-001",
          name: "并发与结算任务",
          type: "retrieval",
          scheduledAt: new Date().toISOString(),
          summary: "用于数据库真实集成验收",
          capacity: 1,
          gmNotes: "这是不应给玩家的秘密",
        }),
        201,
      );
      const listed = data(await request("GET", "/api/v1/missions", a.token));
      assert.equal(Object.hasOwn(listed[0], "gmNotes"), false);
      assert.equal(Object.hasOwn(listed[0], "reportData"), false);
      const joined = await Promise.all([
        request("POST", `/api/v1/missions/${mission.id}/join`, a.token),
        request("POST", `/api/v1/missions/${mission.id}/join`, b.token),
      ]);
      assert.deepEqual(joined.map((r) => r.statusCode).sort(), [200, 409]);
      data(await request("PATCH", `/api/v1/missions/${mission.id}`, gm.token, { capacity: 2 }));
      assert.equal(
        data(await request("GET", `/api/v1/missions/${mission.id}`, gm.token)).gmNotes,
        "这是不应给玩家的秘密",
      );
      await request("POST", `/api/v1/missions/${mission.id}/join`, a.token);
      await request("POST", `/api/v1/missions/${mission.id}/join`, b.token);
      const starts = await Promise.all([
        request("POST", `/api/v1/missions/${mission.id}/start`, gm.token),
        request("POST", `/api/v1/missions/${mission.id}/start`, gm.token),
      ]);
      starts.forEach((r) => data(r));
      assert.equal(await db.collection("rooms").countDocuments({ missionId: mission.id }), 1);
      assert.equal(
        (await request("GET", `/api/v1/rooms/${mission.id}`, outsider.token)).statusCode,
        403,
      );
      const text = data(
        await request("POST", `/api/v1/rooms/${mission.id}/messages`, a.token, {
          kind: "text",
          text: "外勤测试消息",
        }),
        201,
      );
      assert.equal(text.text, "外勤测试消息");
      const roll = data(
        await request("POST", `/api/v1/rooms/${mission.id}/rolls`, a.token, {
          purpose: "ability",
          abilityId: card.abilities.find((a: any) => a.quality === "empathy").id,
          label: "低语能力",
        }),
        201,
      );
      assert.equal(roll.roll.dice.length, 6);
      assert.ok(roll.roll.dice.every((n: number) => n >= 1 && n <= 4));
      const roomPath = `/api/v1/rooms/${mission.id}`;
      const employeeRoom = data(await request("GET", roomPath, a.token));
      assert.equal(employeeRoom.rollCount, 1);
      assert.equal(Object.hasOwn(employeeRoom.mission, "chaos"), false);
      assert.equal(data(await request("GET", roomPath, gm.token)).mission.chaos, roll.roll.chaos);
      assert.equal(
        (await request("PATCH", `${roomPath}/chaos`, a.token, { value: 11, reason: "越权测试" }))
          .statusCode,
        403,
      );
      data(
        await request("PATCH", `${roomPath}/chaos`, gm.token, { value: 11, reason: "变动测试" }),
      );
      const history = data(await request("GET", `${roomPath}/messages`, a.token)).items;
      assert.ok(
        history.some((m: any) => m.text === `混沌变动 +${11 - roll.roll.chaos}。原因：变动测试`),
      );
      const boundary = "triangle-test-boundary";
      const png = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j8B8AAAAASUVORK5CYII=",
        "base64",
      );
      const payload = Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="portrait.png"\r\nContent-Type: image/png\r\n\r\n`,
        ),
        png,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]);
      const upload = await app.inject({
        method: "POST",
        url: "/api/v1/media?purpose=portrait",
        headers: {
          authorization: `Bearer ${a.token}`,
          "content-type": `multipart/form-data; boundary=${boundary}`,
        },
        payload,
      });
      const image = data(upload, 201);
      // Too large: the route's own documented error, not the multipart plugin's generic one.
      const big = Buffer.concat([png, Buffer.alloc(8 * 1024 * 1024)]);
      const tooLarge = await app.inject({
        method: "POST",
        url: "/api/v1/media?purpose=portrait",
        headers: {
          authorization: `Bearer ${a.token}`,
          "content-type": `multipart/form-data; boundary=${boundary}`,
        },
        payload: Buffer.concat([
          payload.subarray(0, payload.indexOf(png)),
          big,
          Buffer.from(`\r\n--${boundary}--\r\n`),
        ]),
      });
      assert.equal(tooLarge.statusCode, 413, tooLarge.body);
      assert.equal(tooLarge.json().error.code, "IMAGE_TOO_LARGE");
      assert.equal((await request("GET", `/api/v1/media/${image.id}`, b.token)).statusCode, 403);
      const ownImage = await request("GET", `/api/v1/media/${image.id}`, a.token);
      assert.equal(ownImage.statusCode, 200);
      assert.match(ownImage.headers["cache-control"] as string, /no-store/);
      const ended = data(
        await request("POST", `/api/v1/missions/${mission.id}/complete`, gm.token),
      );
      assert.equal(ended.chaosAtEnd, 11);
      assert.equal(
        (
          await request("POST", `/api/v1/rooms/${mission.id}/messages`, a.token, {
            kind: "text",
            text: "结束后不可写",
          })
        ).statusCode,
        409,
      );
      const report = {
        outcome: "captured",
        alias: "测试异常",
        behavior: "记录行为",
        focus: "测试焦点",
        domain: "测试域界",
        reportedChaos: 10,
        looseEnds: 2,
        looseEndEntries: [{ name: "目击者", count: 2, notes: "已记录" }],
        objectives: ["回收录像"],
        objectiveEntries: [{ objective: "回收录像", reward: "1 嘉奖", agent: "特工甲" }],
        narrative: "任务记录",
      };
      const reportPath = `/api/v1/missions/${mission.id}/reports/me`;
      assert.equal(
        (await request("PUT", reportPath, a.token, { ...report, reportedChaos: undefined }))
          .statusCode,
        400,
      );
      assert.equal(
        (await request("PUT", reportPath, a.token, { ...report, chaosAtEnd: 11 })).statusCode,
        400,
      );
      assert.equal(
        (await request("PUT", reportPath, a.token, { ...report, looseEnds: 3 })).statusCode,
        400,
      );
      data(await request("PUT", reportPath, a.token, report));
      const submitted = data(await request("PUT", reportPath, a.token, report));
      assert.equal(submitted.reportedChaos, 10);
      assert.deepEqual(submitted.looseEndEntries, report.looseEndEntries);
      assert.deepEqual(submitted.objectiveEntries, report.objectiveEntries);
      data(await request("PUT", reportPath, b.token, { ...report, reportedChaos: 11 }));
      assert.equal(
        data(await request("GET", `/api/v1/missions/${mission.id}/reports`, a.token)).length,
        1,
      );
      assert.equal(
        data(await request("GET", `/api/v1/missions/${mission.id}/reports`, gm.token)).length,
        2,
      );
      const settle = {
        outcome: "captured",
        reportQuality: "exemplary",
        finalGrade: "AAA",
        additionalAwards: [{ playerId: a.user.id, commendations: 0, demerits: 2 }],
      };
      assert.equal(
        (await request("POST", `/api/v1/missions/${mission.id}/finalize`, gm.token, settle))
          .statusCode,
        409,
      );
      for (const participant of [a, b])
        data(
          await request(
            "PATCH",
            `/api/v1/missions/${mission.id}/reports/${participant.user.id}/review`,
            gm.token,
            { status: "approved" },
          ),
        );
      const finals = await Promise.all([
        request("POST", `/api/v1/missions/${mission.id}/finalize`, gm.token, settle),
        request("POST", `/api/v1/missions/${mission.id}/finalize`, gm.token, settle),
      ]);
      finals.forEach((r) => assert.equal(data(r).status, "completed"));
      for (const participant of [a, b])
        assert.equal(
          data(await request("GET", "/api/v1/characters/me", participant.token)).commendations,
          9,
        );
      assert.equal(
        (await request("PUT", `/api/v1/missions/${mission.id}/reports/me`, a.token, report))
          .statusCode,
        409,
      );
      const exported = await request(
        "GET",
        `/api/v1/rooms/${mission.id}/export?format=json`,
        a.token,
      );
      assert.equal(exported.statusCode, 200);
      assert.ok(exported.json().messages.some((m: any) => m.id === roll.id));
      // Recreate the API and MongoDB client: no process-local state may be required to restore a completed mission.
      await app.close();
      ({ app, db } = await buildApp(options));
      assert.equal(data(await request("GET", "/api/v1/auth/me", a.token)).id, a.user.id);
      const restoredCard = data(await request("GET", "/api/v1/characters/me", a.token));
      assert.equal(restoredCard.id, card.id);
      assert.equal(restoredCard.name, "测试角色");
      assert.equal(restoredCard.commendations, 9);
      assert.equal(restoredCard.demerits, 2);
      assert.equal(data(await request("GET", "/api/v1/characters/me", b.token)).demerits, 0);
      assert.equal(await db.collection("characters").countDocuments({ ownerId: a.user.id }), 1);
      const restoredMission = data(await request("GET", `/api/v1/missions/${mission.id}`, a.token));
      assert.equal(restoredMission.status, "completed");
      assert.deepEqual(restoredMission.participantIds.sort(), [a.user.id, b.user.id].sort());
      assert.equal(Object.hasOwn(restoredMission, "chaos"), false);
      assert.equal(Object.hasOwn(restoredMission, "chaosAtEnd"), false);
      const gmArchive = data(await request("GET", roomPath, gm.token)).mission;
      assert.equal(gmArchive.chaosAtEnd, 11);
      assert.equal(gmArchive.chaos, 0);
      assert.equal(
        data(await request("GET", `/api/v1/missions/${mission.id}/reports`, a.token))[0]
          .reviewStatus,
        "approved",
      );
      const restoredExport = await request(
        "GET",
        `/api/v1/rooms/${mission.id}/export?format=json`,
        a.token,
      );
      assert.equal(restoredExport.statusCode, 200);
      assert.deepEqual(
        restoredExport.json().messages.find((m: any) => m.id === roll.id).roll.dice,
        roll.roll.dice,
      );
      assert.equal((await request("GET", `/api/v1/media/${image.id}`, a.token)).statusCode, 200);
      data(await request("POST", `/api/v1/missions/${mission.id}/finalize`, gm.token, settle));
      assert.equal(data(await request("GET", "/api/v1/characters/me", a.token)).commendations, 9);
      assert.equal(data(await request("GET", "/api/v1/characters/me", a.token)).demerits, 2);
      data(await request("POST", "/api/v1/auth/logout", a.token));
      assert.equal((await request("GET", "/api/v1/auth/me", a.token)).statusCode, 401);
    } finally {
      await db.dropDatabase();
      await app.close();
    }
  },
);

test("QA 改骰只由掷骰本人扣点，重算稳定性并在重启后续做", { timeout: 60000 }, async () => {
  const options = {
    mongoUri:
      process.env.TEST_MONGODB_URI ??
      process.env.MONGODB_TEST_URI ??
      "mongodb://127.0.0.1:27017/triangle_agency",
    dbName: "triangle_qa_" + randomUUID().replaceAll("-", ""),
    logger: false,
    taOpenHeadquarters: true,
  };
  let { app, db } = await buildApp(options);
  const request = (method: "GET" | "POST", url: string, token?: string, payload?: object) =>
    app.inject({
      method,
      url: `/api/v1${url}`,
      headers: token ? { authorization: `Bearer ${token}` } : {},
      payload,
    });
  const data = (res: any, status = 200) => {
    assert.equal(res.statusCode, status, res.body);
    return res.json().data;
  };
  try {
    const password = "test-password-12345";
    const a = data(
      await request("POST", "/auth/register", undefined, {
        email: "a@test.example",
        displayName: "改骰特工",
        password,
      }),
      201,
    );
    const b = data(
      await request("POST", "/auth/register", undefined, {
        email: "b@test.example",
        displayName: "旁观特工",
        password,
      }),
      201,
    );
    await db.collection("users").insertOne({
      email: "gm@test.example",
      displayName: "总经理",
      role: "gm",
      passwordHash: await hashPassword(password),
      createdAt: new Date(),
      _id: randomUUID() as any,
    });
    const gm = data(
      await request("POST", "/auth/login", undefined, {
        email: "gm@test.example",
        password,
        role: "gm",
      }),
    );
    await db
      .collection("characters")
      .updateOne({ ownerId: a.user.id }, { $set: { "qualities.empathy": { current: 2, max: 2 } } });
    const mission = data(
      await request("POST", "/missions", gm.token, {
        code: "QA-01",
        name: "QA 测试任务",
        type: "retrieval",
        scheduledAt: new Date().toISOString(),
        summary: "验证骰面修正与混沌",
        capacity: 2,
      }),
      201,
    );
    for (const player of [a, b])
      data(await request("POST", `/missions/${mission.id}/join`, player.token));
    data(await request("POST", `/missions/${mission.id}/start`, gm.token));
    const missions = db.collection<MissionDoc>("missions");
    const rollId = randomUUID();
    const dice = [3, 3, 1, 2, 4, 1];
    const original = {
      dice,
      ...calculateStandard(dice),
      purpose: "ability" as const,
      quality: "empathy" as const,
      label: "验证稳定性",
      algorithm: "crypto.randomInt/standard-6d4",
      resolution: "raw_no_qa_adjustments" as const,
    };
    await db.collection<MessageDoc>("messages").insertOne({
      _id: rollId,
      roomId: mission.id,
      senderId: a.user.id,
      senderName: a.user.displayName,
      kind: "roll",
      text: original.label,
      createdAt: new Date(),
      roll: original,
    });
    await missions.updateOne({ _id: mission.id }, { $set: { chaos: original.chaos } });
    const roomPath = `/rooms/${mission.id}`;
    const adjustPath = `${roomPath}/rolls/${rollId}/adjust`;
    assert.equal((await request("POST", adjustPath, b.token, { dieIndex: 2 })).statusCode, 403);
    assert.equal((await request("POST", adjustPath, gm.token, { dieIndex: 2 })).statusCode, 403);
    assert.equal((await request("POST", adjustPath, a.token, { dieIndex: 0 })).statusCode, 409);
    const duplicate = await Promise.all([
      request("POST", adjustPath, a.token, { dieIndex: 2 }),
      request("POST", adjustPath, a.token, { dieIndex: 2 }),
    ]);
    assert.ok(duplicate.some((res) => res.statusCode === 200));
    assert.ok(duplicate.every((res) => [200, 409].includes(res.statusCode)));
    const adjusted = data(await request("POST", adjustPath, a.token, { dieIndex: 2 })).roll;
    assert.deepEqual(adjusted.dice, dice);
    assert.deepEqual(adjusted.adjustedDice, [3, 3, 3, 2, 4, 1]);
    assert.equal(adjusted.effectiveThrees, 3);
    assert.equal(adjusted.triscendence, false);
    assert.equal(adjusted.chaos, 0);
    assert.equal(adjusted.adjustments[0].chaosDelta, -4);
    assert.equal(data(await request("GET", roomPath, a.token)).qaRemaining.empathy, 1);
    assert.equal(data(await request("GET", roomPath, b.token)).qaRemaining.empathy, 0);
    assert.equal(data(await request("GET", roomPath, gm.token)).mission.chaos, 0);

    // Simulate interruption after QA was deducted, before the message and pool were updated.
    const pendingId = randomUUID();
    const nextDice = [3, 3, 3, 3, 4, 1];
    const next = {
      ...adjusted,
      ...calculateStandard(nextDice, 0, "ability", 2),
      adjustedDice: nextDice,
      adjustments: [
        { ...adjusted.adjustments[0], at: new Date(adjusted.adjustments[0].at) },
        { dieIndex: 3, from: 2, to: 3, chaosDelta: 2, at: new Date() },
      ],
    };
    await missions.updateOne(
      { _id: mission.id },
      {
        $inc: { rollAdjustmentRevision: 1 },
        $set: {
          pendingRollAdjustment: {
            id: pendingId,
            rollId,
            playerId: a.user.id,
            quality: "empathy",
            roll: next,
            chaosDelta: 2,
          },
        },
      },
    );
    await db.collection("characters").updateOne({ ownerId: a.user.id }, {
      $set: { "qualities.empathy.current": 0 },
      $addToSet: { qaSpendIds: `roll-qa:${pendingId}:charged` },
    } as any);
    await app.close();
    ({ app, db } = await buildApp(options));
    const recovered = data(await request("GET", roomPath, gm.token));
    assert.equal(recovered.mission.chaos, 2);
    const history = data(await request("GET", `${roomPath}/messages`, a.token)).items;
    const finalRoll = history.find((m: any) => m.id === rollId).roll;
    assert.equal(finalRoll.adjustments.length, 2);
    assert.deepEqual(finalRoll.dice, dice);
    assert.deepEqual(finalRoll.adjustedDice, nextDice);
    assert.equal(data(await request("GET", roomPath, a.token)).qaRemaining.empathy, 0);
    assert.equal((await request("POST", adjustPath, a.token, { dieIndex: 4 })).statusCode, 409);
    const text = await request("GET", `${roomPath}/export?format=txt`, a.token);
    assert.match(text.body, /QA改骰：第3骰 1→3/);
    data(await request("POST", `/missions/${mission.id}/complete`, gm.token));
    assert.equal((await request("POST", adjustPath, a.token, { dieIndex: 4 })).statusCode, 409);
  } finally {
    await db.dropDatabase();
    await app.close();
  }
});
