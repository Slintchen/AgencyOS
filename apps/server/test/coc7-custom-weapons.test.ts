import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { buildApp } from "../src/app.js";
import { hashPassword, type UserDoc } from "../src/platform/accounts.js";
import { backpackSchema, blankBackpack, equippedWeapons, sheetCatalog } from "../src/coc7/sheet.js";
import {
  fullSkills,
  profileSchema,
  statKeys,
  validateAllocation,
  type Stats,
} from "../src/coc7/rules.js";

const stats = Object.fromEntries(statKeys.map((k) => [k, 50])) as Stats;
const custom = {
  skill: "手枪",
  damage: "2d3+db",
  range: "10米",
  attacks: "1（3）",
  ammo: "6",
  malfunction: "100",
  impale: true,
};

test("CoC7：模板武器可逐卡调整属性，自定义武器保留公式且成功率来自实际技能", () => {
  const gun = sheetCatalog.weaponTypes.find((t) => t.skill === "手枪")!;
  const original = structuredClone(gun);
  const profile = profileSchema.parse({
    name: "武器测试",
    age: 25,
    occupationId: "occ-2",
    skills: [{ id: "left-37", specialty: "手枪", personal: 15 }],
    backpack: {
      ...blankBackpack(),
      weapons: [
        { typeId: "unarmed", name: "肉搏" },
        { typeId: gun.id, name: "平衡版左轮", skillId: "left-37", custom },
        { typeId: "custom", name: "自制发射器", custom: { ...custom, damage: "1D6+半dB" } },
        { typeId: gun.id, name: "原版手枪" },
        null,
        null,
      ],
    },
  });
  validateAllocation(profile, stats);
  const weapons = equippedWeapons(profile.backpack, fullSkills(profile, stats), "+1D4");
  const adjusted = weapons[1]!;
  assert.equal(adjusted.damage, "2d3+db");
  assert.equal(adjusted.damageFormula, "2d3+(+1D4)");
  assert.equal(adjusted.success, 35);
  assert.equal(adjusted.hard, 17);
  assert.equal(adjusted.extreme, 7);
  assert.equal(adjusted.customized, true);
  assert.equal(adjusted.source, gun.source);
  assert.equal(adjusted.type, gun.type);
  assert.equal(weapons[2]!.source, "platform:custom");
  assert.equal(weapons[2]!.damageFormula, "1D6+(+1D4)÷2");
  assert.equal(weapons[3]!.damage, gun.damage);
  assert.equal(weapons[3]!.customized, false);
  assert.equal(weapons[0]!.customized, false);
  assert.deepEqual(gun, original);
  for (const db of ["-2", "-1", "0", "+1D4", "+1D6"])
    assert.equal(
      equippedWeapons(profile.backpack, fullSkills(profile, stats), db)[1]!.damageFormula,
      `2d3+(${db})`,
    );
  profile.backpack.weapons[1]!.skillId = "right-34";
  assert.throws(() => validateAllocation(profile, stats), /武器所选技能/);
});

test("CoC7：自定义武器拒绝缺失、超长与伪造字段，保留六槽及肉搏约束", () => {
  const pack = (slot: unknown) => ({
    ...blankBackpack(),
    weapons: [{ typeId: "unarmed", name: "肉搏" }, slot, null, null, null, null],
  });
  assert.equal(backpackSchema.safeParse(pack({ typeId: "custom", name: "空属性" })).success, false);
  assert.equal(
    backpackSchema.safeParse(pack({ typeId: "unknown", name: "未知模板", custom })).success,
    false,
  );
  for (const [key, value] of Object.entries({
    skill: " ",
    damage: " ",
    range: " ",
    attacks: " ",
    ammo: " ",
    malfunction: " ",
    impale: "true",
  }))
    assert.equal(
      backpackSchema.safeParse(
        pack({ typeId: "custom", name: "无效", custom: { ...custom, [key]: value } }),
      ).success,
      false,
      key,
    );
  for (const [key, max] of Object.entries({
    skill: 80,
    range: 80,
    attacks: 80,
    ammo: 80,
    malfunction: 80,
  })) {
    assert.equal(
      backpackSchema.safeParse(
        pack({ typeId: "custom", name: "边界", custom: { ...custom, [key]: "a".repeat(max) } }),
      ).success,
      true,
      key,
    );
    assert.equal(
      backpackSchema.safeParse(
        pack({ typeId: "custom", name: "超长", custom: { ...custom, [key]: "a".repeat(max + 1) } }),
      ).success,
      false,
      key,
    );
  }
  for (const damage of ["process.exit()", "999D999", "a".repeat(100), "1D3/0"])
    assert.equal(
      backpackSchema.safeParse(
        pack({ typeId: "custom", name: "非法骰式", custom: { ...custom, damage } }),
      ).success,
      false,
    );
  assert.equal(
    backpackSchema.safeParse(
      pack({ typeId: "custom", name: "伪造成功率", custom: { ...custom, success: 999 } }),
    ).success,
    false,
  );
  const badFirst = pack({ typeId: "custom", name: "武器", custom });
  badFirst.weapons[0] = { typeId: "custom", name: "替代肉搏", custom };
  assert.equal(backpackSchema.safeParse(badFirst).success, false);
  const profile = profileSchema.parse({
    name: "未知技能",
    age: 25,
    occupationId: "occ-2",
    backpack: pack({
      typeId: "custom",
      name: "未知武器",
      custom: { ...custom, skill: "不存在的技能" },
    }),
  });
  const w = equippedWeapons(profile.backpack, fullSkills(profile, stats), "0")[1]!;
  assert.equal(w.success, null);
  assert.equal(w.skillId, null);
  assert.equal(w.invalidSkill, false);
});

test(
  "CoC7：自定义武器可保存重读，报名仍锁卡，KP改武器使原审核失效",
  { timeout: 120000 },
  async () => {
    const dbName = "triangle_coc_weapon_" + randomUUID().replaceAll("-", "");
    const { app, db } = await buildApp({
      mongoUri: process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017",
      dbName,
      logger: false,
    });
    const req = (method: string, path: string, token?: string, payload?: unknown) =>
      app.inject({
        method: method as any,
        url: "/api/v1" + path,
        headers: token ? { authorization: "Bearer " + token } : {},
        ...(payload === undefined ? {} : { payload }),
      });
    const data = (response: any, status = 200) => {
      assert.equal(response.statusCode, status, response.body);
      return response.json().data;
    };
    const password = "Custom-weapon-test-4179!";
    try {
      const player = data(
        await req("POST", "/auth/register", undefined, {
          email: randomUUID() + "@weapon.test",
          displayName: "自定义武器调查员",
          password,
        }),
        201,
      );
      const outsider = data(
        await req("POST", "/auth/register", undefined, {
          email: randomUUID() + "@weapon.test",
          displayName: "局外人",
          password,
        }),
        201,
      );
      await db.collection<UserDoc>("users").insertOne({
        _id: randomUUID(),
        email: "keeper@weapon.test",
        displayName: "武器KP",
        role: "gm",
        passwordHash: await hashPassword(password),
        createdAt: new Date(),
      });
      const gm = data(
        await req("POST", "/auth/login", undefined, { email: "keeper@weapon.test", password }),
      );
      const batch = data(await req("POST", "/coc7/generation-batches", player.token), 201);
      const gun = sheetCatalog.weaponTypes.find((t) => t.skill === "手枪")!;
      let card = data(
        await req("POST", "/coc7/characters", player.token, {
          batchId: batch.id,
          method: "point_buy",
          stats,
          profile: {
            name: "持枪调查员",
            age: 25,
            occupationId: "occ-2",
            backpack: {
              ...blankBackpack(),
              weapons: [
                { typeId: "unarmed", name: "肉搏" },
                { typeId: gun.id, name: "平衡版左轮", custom },
                { typeId: "custom", name: "自制武器", custom },
                null,
                null,
                null,
              ],
            },
          },
        }),
        201,
      );
      const cardPath = "/coc7/characters/" + card.id;
      card = data(await req("GET", cardPath, player.token));
      assert.deepEqual(card.profile.backpack.weapons[1].custom, custom);
      assert.equal(card.weapons[1].damage, "2d3+db");
      assert.equal(card.weapons[1].damageFormula, "2d3+(0)");
      assert.equal(card.weapons[1].success, 20);
      assert.equal(card.weapons[2].customized, true);
      assert.equal((await req("GET", cardPath, outsider.token)).statusCode, 404);
      const preview = data(
        await req("POST", "/coc7/sheet-preview", player.token, {
          profile: card.profile,
          stats: card.stats,
          cardId: card.id,
        }),
      );
      assert.equal(preview.weapons[1].damage, "2d3+db");
      const scenario = data(
        await req("POST", "/coc7/scenarios", gm.token, {
          title: "自定义武器审核",
          capacity: 1,
          pointBuy: true,
          pointCap: 400,
          startMode: "when_full",
        }),
        201,
      );
      const scenarioPath = "/coc7/scenarios/" + scenario.id;
      data(await req("POST", scenarioPath + "/join", player.token, { characterId: card.id }));
      const review = () =>
        req("POST", scenarioPath + "/reviews/" + player.user.id, gm.token, {
          characterId: card.id,
          cardVersion: card.version,
          decision: "approved",
        });
      data(await review());
      assert.equal(data(await req("GET", scenarioPath, gm.token)).canStart, true);
      const modified = structuredClone(card.profile);
      modified.backpack.weapons[1].custom.damage = "1D3+DB";
      assert.equal(
        (await req("PATCH", cardPath, player.token, { version: card.version, profile: modified }))
          .statusCode,
        409,
      );
      const oldVersion = card.version;
      card = data(
        await req("PATCH", cardPath, gm.token, { version: card.version, profile: modified }),
      );
      assert.equal(card.weapons[1].damage, "1D3+DB");
      assert.equal(
        data(await req("GET", scenarioPath, gm.token)).participants[0].review.status,
        "pending",
      );
      assert.equal(
        (await req("PATCH", cardPath, gm.token, { version: oldVersion, profile: modified }))
          .statusCode,
        409,
      );
      assert.equal((await req("POST", scenarioPath + "/start", gm.token)).statusCode, 409);
      data(await review());
      data(await req("POST", scenarioPath + "/start", gm.token));
      const room = data(await req("GET", scenarioPath + "/room", player.token));
      assert.equal(room.characters[0].weapons[1].damage, "1D3+DB");
      assert.equal(
        (
          await req("PATCH", cardPath, player.token, {
            version: card.version,
            profile: card.profile,
          })
        ).statusCode,
        409,
      );
      data(await req("POST", scenarioPath + "/end", gm.token));
      const restored = structuredClone(card.profile);
      delete restored.backpack.weapons[1].custom;
      card = data(
        await req("PATCH", cardPath, player.token, { version: card.version, profile: restored }),
      );
      assert.equal(card.weapons[1].damage, gun.damage);
      assert.equal(card.weapons[1].customized, false);
    } finally {
      await db.dropDatabase();
      await app.close();
    }
  },
);
