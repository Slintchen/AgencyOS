import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import ExcelJS from "exceljs";
import { buildApp } from "../src/app.js";
import { hashPassword, type UserDoc } from "../src/domain.js";
import {
  percentileResult,
  rollPercentile,
  derived,
  occupationBudget,
  randomSet,
  statKeys,
  baseSkill,
} from "../src/coc7/rules.js";
import { readInvestigator, validateWorkbookZip } from "../src/coc7/import.js";

test("CoC7：检定边界、奖励骰的 00/0、惩罚骰、属性约定与衍生值", () => {
  assert.equal(percentileResult(1, 0).level, "critical");
  assert.equal(percentileResult(96, 49).level, "fumble");
  assert.equal(percentileResult(96, 50).level, "failure");
  assert.equal(percentileResult(100, 99).level, "fumble");
  assert.equal(percentileResult(10, 50).level, "extreme");
  assert.equal(percentileResult(25, 50).level, "hard");
  assert.equal(percentileResult(50, 50, "hard").success, false);
  let values = [0, 0, 5];
  assert.equal(
    rollPercentile(50, "regular", 1, () => values.shift()!).value,
    50,
  );
  values = [0, 0, 5];
  assert.equal(
    rollPercentile(50, "regular", -1, () => values.shift()!).value,
    100,
  );
  const stats = {
    STR: 60,
    CON: 55,
    SIZ: 65,
    DEX: 60,
    APP: 50,
    INT: 70,
    POW: 55,
    EDU: 60,
  };
  assert.equal(derived(stats, 45).hpMax, 12);
  assert.equal(derived(stats, 45).mpMax, 11);
  assert.equal(derived(stats, 45).damageBonus, "+1D4");
  assert.equal(derived(stats, 45).move, 6);
  assert.equal(occupationBudget("occ-2", stats), 240);
  assert.equal(baseSkill("left-37", stats, "步枪/霰弹枪"), 25);
  assert.equal(baseSkill("left-37", stats, "弓术"), 15);
  assert.equal(baseSkill("left-33", stats), 25);
  for (let i = 0; i < 100; i++)
    for (const n of Object.values(randomSet()))
      assert.ok(n >= 15 && n <= 90 && n % 5 === 0);
  const low = randomSet(() => 1),
    high = randomSet(() => 6);
  for (const k of ["STR", "CON", "DEX", "APP", "POW"])
    assert.equal(low[k as keyof typeof low], 15);
  for (const k of ["SIZ", "INT", "EDU"])
    assert.equal(low[k as keyof typeof low], 40);
  assert.ok(Object.values(high).every((n) => n === 90));
});
async function workbook() {
  const w = new ExcelJS.Workbook(),
    s = w.addWorksheet("人物卡");
  for (const [cell, value] of Object.entries({
    B3: "姓名",
    I3: "力量\nSTR",
    L3: "敏捷\nDEX",
    C3: "艾达·怀特",
    C5: "会计师",
    C6: 25,
    F6: "女",
    F4: "1920年代",
    C7: "阿卡姆",
    C8: "波士顿",
    J3: 50,
    J5: 60,
    J7: 60,
    M3: 50,
    M5: 50,
    M7: 70,
    P3: 60,
    P5: 70,
    M10: 45,
    D10: 12,
    Q10: 12,
    H10: 60,
    D15: "会计",
    F15: 5,
    H15: 45,
    J15: { formula: "SUM(F15:I15)", result: 50 },
    D25: "信用评级",
    F25: 0,
    H25: 40,
    J25: 40,
    H61: "一封旧信引我来到这里。",
    D61: "疲惫的旅人",
    G61: "√",
    B53: "祖传黄铜指虎",
    D53: "黄铜指虎",
    Y33: "位于城郊的小屋",
    B71: "手电筒",
  }))
    s.getCell(cell).value = value as any;
  return Buffer.from(await w.xlsx.writeBuffer());
}
test("CoC7：读取指定表格布局与公式缓存，拒绝损坏/超大 ZIP", async () => {
  const buffer = await workbook(),
    p = await readInvestigator(buffer);
  assert.equal(p.profile.name, "艾达·怀特");
  assert.equal(p.stats.EDU, 70);
  assert.equal(p.profile.skills[0].occupation, 45);
  assert.equal(p.resources.hp, 12);
  assert.match(p.profile.backstory, /旧信/);
  assert.match(p.profile.possessions, /手电筒/);
  assert.equal(p.profile.backpack.items[0]?.name, "手电筒");
  assert.equal(p.profile.backpack.weapons[0]?.typeId, "unarmed");
  assert.equal(p.profile.backpack.weapons[1]?.name, "祖传黄铜指虎");
  assert.equal(p.profile.background.rows[0].value, "疲惫的旅人");
  assert.equal(p.profile.background.rows[0].marked, true);
  assert.equal(p.profile.background.story, "一封旧信引我来到这里。");
  assert.equal(p.profile.wealth.description, "位于城郊的小屋");
  await assert.rejects(() => readInvestigator(Buffer.from("not a workbook")));
  const bomb = Buffer.from(buffer);
  const central = bomb.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  bomb.writeUInt32LE(100 * 1024 * 1024, central + 24);
  assert.throws(() => validateWorkbookZip(bomb));
});
test(
  "CoC7：多角色隔离、随机真实性、导入声明、购点报名限制及完整房间流程",
  { timeout: 120000 },
  async () => {
    const dbName = "triangle_coc7_test_" + randomUUID().replaceAll("-", "");
    const { app, db } = await buildApp({
      mongoUri: process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017",
      dbName,
      logger: false,
    });
    const req = (method: string, path: string, token?: string, payload?: any) =>
      app.inject({
        method: method as any,
        url: "/api/v1" + path,
        headers: token ? { authorization: "Bearer " + token } : {},
        ...(payload === undefined ? {} : { payload }),
      });
    const data = (r: any, status = 200) => {
      assert.equal(r.statusCode, status, r.body);
      return r.json().data;
    };
    const password = "Coc7-test-password!";
    try {
      const register = async (name: string) =>
        data(
          await req("POST", "/auth/register", undefined, {
            email: randomUUID() + "@coc.test",
            displayName: name,
            password,
          }),
          201,
        );
      const a = await register("调查员甲"),
        b = await register("调查员乙");
      for (const name of ["keeper", "otherkeeper"])
        await db.collection<UserDoc>("users").insertOne({
          _id: randomUUID(),
          email: name + "@coc.test",
          displayName: name,
          role: "gm",
          passwordHash: await hashPassword(password),
          createdAt: new Date(),
        });
      const gm = data(
          await req("POST", "/auth/login", undefined, {
            email: "keeper@coc.test",
            password,
          }),
        ),
        other = data(
          await req("POST", "/auth/login", undefined, {
            email: "otherkeeper@coc.test",
            password,
          }),
        );
      assert.equal((await req("GET", "/coc7/characters")).statusCode, 401);
      assert.equal(
        (await req("GET", "/coc7/characters", a.token)).statusCode,
        200,
      );
      const oldCards = await db.collection("characters").countDocuments();
      const batch = data(
        await req("POST", "/coc7/generation-batches", a.token),
        201,
      );
      assert.equal(batch.sets.length, 5);
      assert.equal(Object.keys(batch.sets[0].stats).length, 8);
      const profile = { name: "远行者", age: 27, occupationId: "occ-2" };
      const random = data(
        await req("POST", "/coc7/characters", a.token, {
          batchId: batch.id,
          choice: 2,
          method: "random",
          stats: Object.fromEntries(statKeys.map((k) => [k, 90])),
          profile,
        }),
        201,
      );
      assert.deepEqual(random.stats, batch.sets[2].stats);
      assert.equal(random.provenance, "server_random");
      assert.equal(random.initialLuck, batch.luck);
      assert.ok(
        random.skills.every((s: any) => typeof s.specialty === "string"),
      );
      assert.equal(
        data(
          await req("POST", "/coc7/characters", a.token, {
            batchId: batch.id,
            choice: 0,
            method: "random",
            profile,
          }),
        ).id,
        random.id,
      );
      const anotherBatch = data(
        await req("POST", "/coc7/generation-batches", a.token),
        201,
      );
      const manual = data(
        await req("POST", "/coc7/characters", a.token, {
          batchId: anotherBatch.id,
          method: "point_buy",
          stats: Object.fromEntries(statKeys.map((k) => [k, 50])),
          profile: { ...profile, name: "购点者" },
        }),
        201,
      );
      assert.equal(manual.total, 400);
      assert.equal(
        data(await req("GET", "/coc7/characters", a.token)).length,
        2,
      );
      assert.equal(
        await db.collection("characters").countDocuments(),
        oldCards,
      );
      assert.equal(
        (await req("GET", "/coc7/characters/" + random.id, b.token)).statusCode,
        404,
      );
      assert.equal(
        data(await req("GET", "/coc7/characters", gm.token)).length,
        2,
      );
      const badProfile = { ...profile, skills: [{ id: "right-34", base: 90 }] };
      assert.equal(
        (
          await req("POST", "/coc7/characters", b.token, {
            batchId: anotherBatch.id,
            method: "random",
            profile,
          })
        ).statusCode,
        409,
      );
      const badBatch = data(
        await req("POST", "/coc7/generation-batches", b.token),
        201,
      );
      assert.equal(
        (
          await req("POST", "/coc7/characters", b.token, {
            batchId: badBatch.id,
            method: "random",
            profile: badProfile,
          })
        ).statusCode,
        400,
      );
      const scenarioInput = {
        title: "雨夜来信",
        summary: "一封信，一个失踪的人。",
        keeperNotes: "秘密不可公开",
        capacity: 1,
        pointBuy: false,
      };
      assert.equal(
        (await req("POST", "/coc7/scenarios", a.token, scenarioInput))
          .statusCode,
        403,
      );
      const s = data(
        await req("POST", "/coc7/scenarios", gm.token, scenarioInput),
        201,
      );
      assert.equal(
        "keeperNotes" in
          data(await req("GET", "/coc7/scenarios/" + s.id, a.token)),
        false,
      );
      assert.equal(
        "keeperNotes" in
          data(await req("GET", "/coc7/scenarios/" + s.id, other.token)),
        false,
      );
      assert.equal(
        (
          await req("POST", "/coc7/scenarios/" + s.id + "/join", a.token, {
            characterId: manual.id,
          })
        ).statusCode,
        409,
      );
      assert.equal(
        (
          await req("POST", "/coc7/scenarios/" + s.id + "/join", b.token, {
            characterId: random.id,
          })
        ).statusCode,
        404,
      );
      data(
        await req("POST", "/coc7/scenarios/" + s.id + "/join", a.token, {
          characterId: random.id,
        }),
      );
      assert.equal(
        (await req("POST", "/coc7/scenarios/" + s.id + "/start", other.token))
          .statusCode,
        403,
      );
      assert.equal(
        (await req("GET", "/coc7/scenarios/" + s.id + "/room", a.token))
          .statusCode,
        409,
      );
      assert.equal(
        (await req("POST", "/coc7/scenarios/" + s.id + "/start", gm.token))
          .statusCode,
        409,
      );
      data(
        await req(
          "POST",
          "/coc7/scenarios/" + s.id + "/reviews/" + a.user.id,
          gm.token,
          {
            characterId: random.id,
            cardVersion: random.version,
            decision: "approved",
          },
        ),
      );
      data(await req("POST", "/coc7/scenarios/" + s.id + "/start", gm.token));
      assert.equal(
        (await req("GET", "/coc7/scenarios/" + s.id + "/room", b.token))
          .statusCode,
        403,
      );
      data(await req("GET", "/coc7/scenarios/" + s.id + "/room", a.token));
      assert.equal(
        (await req("POST", "/coc7/scenarios/" + s.id + "/leave", a.token))
          .statusCode,
        409,
      );
      data(
        await req("POST", "/coc7/scenarios/" + s.id + "/messages", a.token, {
          content: "我检查信上的印章。",
        }),
        201,
      );
      const roll = data(
        await req("POST", "/coc7/scenarios/" + s.id + "/rolls", a.token, {
          kind: "attribute",
          key: "INT",
          purpose: "分析印章",
          bonus: 1,
        }),
        201,
      );
      assert.equal(roll.roll.target, random.stats.INT);
      assert.equal(roll.roll.tens.length, 2);
      assert.equal(roll.roll.characterId, random.id);
      assert.equal(
        (
          await req("POST", "/coc7/scenarios/" + s.id + "/rolls", a.token, {
            kind: "sanity",
            purpose: "目睹异象",
            bonus: 1,
          })
        ).statusCode,
        400,
      );
      const resources = data(
        await req(
          "PATCH",
          "/coc7/characters/" + random.id + "/resources",
          gm.token,
          {
            ...random.resources,
            hp: 0,
            reason: "调查遭遇",
            version: random.version,
          },
        ),
      );
      assert.equal(resources.resources.hp, 0);
      assert.equal(resources.resourceHistory[0].reason, "调查遭遇");
      assert.equal(resources.resourceHistory[0].before.hp, random.resources.hp);
      assert.equal(
        (
          await req(
            "PATCH",
            "/coc7/characters/" + random.id + "/resources",
            a.token,
            { ...random.resources, reason: "作弊", version: resources.version },
          )
        ).statusCode,
        403,
      );
      assert.match(
        (await req("GET", "/coc7/scenarios/" + s.id + "/export", a.token)).body,
        /分析印章/,
      );
      data(await req("POST", "/coc7/scenarios/" + s.id + "/end", gm.token));
      assert.equal(
        (
          await req("POST", "/coc7/scenarios/" + s.id + "/messages", a.token, {
            content: "结束后",
          })
        ).statusCode,
        409,
      );
      data(await req("GET", "/coc7/scenarios/" + s.id + "/messages", a.token));
      const limited = data(
        await req("POST", "/coc7/scenarios", gm.token, {
          ...scenarioInput,
          title: "购点规则",
          pointBuy: true,
          pointCap: 395,
        }),
        201,
      );
      assert.equal(
        (
          await req(
            "POST",
            "/coc7/scenarios/" + limited.id + "/join",
            a.token,
            { characterId: manual.id },
          )
        ).statusCode,
        409,
      );
      data(
        await req("PATCH", "/coc7/scenarios/" + limited.id, gm.token, {
          ...scenarioInput,
          title: "购点规则",
          pointBuy: true,
          pointCap: 400,
          version: limited.version,
        }),
      );
      data(
        await req("POST", "/coc7/scenarios/" + limited.id + "/join", a.token, {
          characterId: manual.id,
        }),
      );
      const boundary = "----Coc7TestBoundary";
      const buffer = await workbook();
      const multipart = Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="investigator.xlsx"\r\nContent-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet\r\n\r\n`,
        ),
        buffer,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]);
      const preview = data(
        await app.inject({
          method: "POST",
          url: "/api/v1/coc7/imports",
          headers: {
            authorization: "Bearer " + a.token,
            "content-type": "multipart/form-data; boundary=" + boundary,
          },
          payload: multipart,
        }),
        201,
      );
      assert.equal(
        (
          await req(
            "POST",
            "/coc7/imports/" + preview.id + "/confirm",
            a.token,
            { method: "random", name: "导入者", trustDeclaration: false },
          )
        ).statusCode,
        400,
      );
      assert.equal(
        (
          await req(
            "POST",
            "/coc7/imports/" + preview.id + "/confirm",
            b.token,
            { method: "random", name: "窃取导入", trustDeclaration: true },
          )
        ).statusCode,
        409,
      );
      const imported = data(
        await req("POST", "/coc7/imports/" + preview.id + "/confirm", a.token, {
          method: "random",
          name: "导入者",
          trustDeclaration: true,
        }),
        201,
      );
      assert.equal(imported.provenance, "xlsx_self_declared");
      assert.equal(
        imported.skills.find((s: any) => s.id === "left-15").value,
        50,
      );
      assert.ok(imported.sourceHash);
      const png = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jqgAAAABJRU5ErkJggg==",
        "base64",
      );
      const payload = Buffer.concat([
        Buffer.from(
          "--" +
            boundary +
            '\r\nContent-Disposition: form-data; name="file"; filename="clue.png"\r\nContent-Type: image/png\r\n\r\n',
        ),
        png,
        Buffer.from("\r\n--" + boundary + "--\r\n"),
      ]);
      data(
        await req(
          "POST",
          "/coc7/scenarios/" + limited.id + "/reviews/" + a.user.id,
          gm.token,
          {
            characterId: manual.id,
            cardVersion: manual.version,
            decision: "approved",
          },
        ),
      );
      data(
        await req("POST", "/coc7/scenarios/" + limited.id + "/start", gm.token),
      );
      const image = data(
        await app.inject({
          method: "POST",
          url: "/api/v1/coc7/scenarios/" + limited.id + "/images",
          headers: {
            authorization: "Bearer " + a.token,
            "content-type": "multipart/form-data; boundary=" + boundary,
          },
          payload,
        }),
        201,
      );
      // A 200 response alone misses BSON Binary being converted to an empty Buffer.
      for (const token of [a.token, gm.token]) {
        const downloaded = await req("GET", image.imageUrl, token);
        assert.equal(downloaded.statusCode, 200);
        assert.equal(downloaded.headers["content-type"], "image/png");
        assert.match(downloaded.headers["cache-control"] as string, /no-store/);
        assert.equal(downloaded.headers.vary, "Authorization");
        assert.deepEqual(downloaded.rawPayload, png);
      }
      assert.equal((await req("GET", image.imageUrl, b.token)).statusCode, 403);
      assert.equal(
        (await req("GET", image.imageUrl, other.token)).statusCode,
        403,
      );
      const before = await req(
        "GET",
        "/coc7/scenarios/" + limited.id + "/messages?before=" + image.id,
        a.token,
      );
      assert.ok(data(before).items.every((m: any) => m.id !== image.id));
      const roster = data(
        await req("GET", "/coc7/scenarios/" + limited.id + "/room", a.token),
      );
      assert.equal(roster.characters.length, 1);
      assert.equal(roster.characters[0].id, manual.id);
      const capacity = data(
        await req("POST", "/coc7/scenarios", gm.token, {
          ...scenarioInput,
          title: "容量竞争",
        }),
        201,
      );
      const bcard = data(
        await req("POST", "/coc7/characters", b.token, {
          batchId: badBatch.id,
          method: "random",
          profile,
        }),
        201,
      );
      const joins = await Promise.all([
        req("POST", "/coc7/scenarios/" + capacity.id + "/join", a.token, {
          characterId: random.id,
        }),
        req("POST", "/coc7/scenarios/" + capacity.id + "/join", b.token, {
          characterId: bcard.id,
        }),
      ]);
      assert.deepEqual(joins.map((r) => r.statusCode).sort(), [200, 409]);
      assert.equal(
        data(await req("GET", "/characters/me", a.token)).ownerId,
        a.user.id,
      );
    } finally {
      assert.ok(db.databaseName.startsWith("triangle_coc7_test_"));
      await db.dropDatabase();
      await app.close();
    }
  },
);
