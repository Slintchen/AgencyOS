import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { buildApp } from "../src/app.js";
import { hashPassword, type UserDoc } from "../src/domain.js";
import {
  profileSchema,
  fullSkills,
  statKeys,
  validateAllocation,
} from "../src/coc7/rules.js";
import {
  blankWealth,
  wealthView,
  backpackSchema,
  blankBackpack,
  equippedWeapons,
  sheetCatalog,
} from "../src/coc7/sheet.js";
import { growthResult } from "../src/coc7/progress.js";

const stats = Object.fromEntries(statKeys.map((k) => [k, 50])) as Record<
  (typeof statKeys)[number],
  number
>;
test("CoC7：六档资产、年代货币、武器技能与槽位约束", () => {
  const crs = [0, 1, 9, 10, 49, 50, 89, 90, 98, 99],
    tiers = [0, 1, 1, 2, 2, 3, 3, 4, 4, 5];
  for (let k = 0; k < crs.length; k++) {
    const credit = crs[k],
      tier = tiers[k],
      w = blankWealth(),
      old = wealthView(credit, "1920年代", w),
      modern = wealthView(credit, "现代", w);
    assert.equal(old.tier, tier);
    assert.equal(modern.tier, tier);
    assert.equal(
      old.cash,
      [0.5, credit, credit * 2, credit * 5, credit * 20, 50000][tier],
    );
    assert.equal(
      old.assets,
      ["没有", credit * 10, credit * 50, credit * 500, credit * 2000, "$5M+"][
        tier
      ],
    );
    assert.equal(
      modern.cash,
      [10, credit * 20, credit * 40, credit * 100, credit * 400, 1000000][tier],
    );
    assert.equal(
      modern.assets,
      [
        "没有",
        credit * 200,
        credit * 1000,
        credit * 10000,
        credit * 40000,
        "$100M+",
      ][tier],
    );
    assert.equal(old.spending, [0.5, 2, 10, 50, 250, 5000][tier]);
    assert.equal(modern.spending, [10, 40, 200, 1000, 5000, 100000][tier]);
  }
  const custom = blankWealth();
  custom.currency = "里弗";
  custom.customTiers[2] = { cash: "20", assets: "一间商铺", spending: "2" };
  assert.equal(wealthView(20, "中世纪", custom).cash, "20");
  assert.equal(wealthView(20, "中世纪", blankWealth()).cash, null);
  const p = profileSchema.parse({
    name: "测试",
    age: 25,
    occupationId: "occ-2",
    skills: [{ id: "left-33", personal: 30 }],
  });
  let w = equippedWeapons(p.backpack, fullSkills(p, stats), "+1D4")[0]!;
  assert.equal(w.success, 55);
  assert.equal(w.damageFormula, "1D3+(+1D4)");
  assert.equal(w.attacks, "1");
  const gun = sheetCatalog.weaponTypes.find((t) => t.skill === "手枪")!;
  p.backpack.weapons[1] = { typeId: gun.id, name: "父亲的手枪" };
  w = equippedWeapons(p.backpack, fullSkills(p, stats), "0")[1]!;
  assert.equal(w.success, 20);
  assert.equal(w.name, "父亲的手枪");
  assert.equal(w.ammo, gun.ammo);
  p.backpack.weapons[1]!.skillId = "right-34";
  assert.throws(() => validateAllocation(p, stats), /武器所选技能/);
  assert.equal(
    backpackSchema.safeParse({
      ...blankBackpack(),
      items: Array(11).fill(null),
    }).success,
    false,
  );
  assert.equal(
    backpackSchema.safeParse({
      ...blankBackpack(),
      weapons: Array(6).fill(null),
    }).success,
    false,
  );
});
test("CoC7：成长骰严格高于技能或高于95，成功才掷D10，可超过100", () => {
  const check = (value: number, die: number) => {
    const dice = [die, 10];
    return growthResult(value, "check", 0, () => dice.shift()!);
  };
  assert.equal(check(50, 50).gain, 0);
  assert.equal(check(50, 51).gain, 10);
  assert.equal(check(110, 95).gain, 0);
  assert.equal(check(110, 96).after, 120);
  assert.equal(growthResult(99, "direct", 4).after, 103);
});
test(
  "CoC7：审核版本、人工开场、公开成长状态、权限与重试恢复",
  { timeout: 120000 },
  async () => {
    const dbName =
      "triangle_coc_sheet_test_" + randomUUID().replaceAll("-", "");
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
    const password = "Coc-sheet-test-4179!";
    try {
      const players = [];
      for (const name of ["甲", "乙"])
        players.push(
          data(
            await req("POST", "/auth/register", undefined, {
              email: randomUUID() + "@sheet.test",
              displayName: name,
              password,
            }),
            201,
          ),
        );
      for (const name of ["keeper", "other"])
        await ctx.db.collection<UserDoc>("users").insertOne({
          _id: randomUUID(),
          email: name + "@sheet.test",
          displayName: name,
          role: "gm",
          passwordHash: await hashPassword(password),
          createdAt: new Date(),
        });
      const gm = data(
          await req("POST", "/auth/login", undefined, {
            email: "keeper@sheet.test",
            password,
          }),
        ),
        other = data(
          await req("POST", "/auth/login", undefined, {
            email: "other@sheet.test",
            password,
          }),
        );
      const cards = [];
      for (const player of players) {
        const batch = data(
          await req("POST", "/coc7/generation-batches", player.token),
          201,
        );
        cards.push(
          data(
            await req("POST", "/coc7/characters", player.token, {
              batchId: batch.id,
              method: "point_buy",
              stats,
              profile: {
                name: "调查员" + player.user.displayName,
                age: 25,
                occupationId: "occ-2",
                skills: [
                  { id: "right-17", personal: 60 },
                  { id: "left-25", occupation: 40 },
                ],
              },
            }),
            201,
          ),
        );
      }
      assert.equal(cards[0].assets.cash, 80);
      assert.equal(cards[0].profile.backpack.items.length, 10);
      assert.equal(cards[0].weapons[0].success, 25);
      assert.equal(
        (
          await req("POST", "/coc7/scenarios", gm.token, {
            title: "无日期",
            capacity: 2,
            startMode: "scheduled",
          })
        ).statusCode,
        400,
      );
      const date = data(
        await req("POST", "/coc7/scenarios", gm.token, {
          title: "定时",
          capacity: 2,
          startMode: "scheduled",
          scheduledFor: "2026-12-01T20:00:00+08:00",
        }),
        201,
      );
      assert.equal(
        new Date(date.scheduledFor).toISOString(),
        "2026-12-01T12:00:00.000Z",
      );
      const s = data(
          await req("POST", "/coc7/scenarios", gm.token, {
            title: "合规审核",
            capacity: 2,
            pointBuy: true,
            pointCap: 400,
            startMode: "when_full",
          }),
          201,
        ),
        path = "/coc7/scenarios/" + s.id;
      for (let i = 0; i < 2; i++)
        data(
          await req("POST", path + "/join", players[i].token, {
            characterId: cards[i].id,
          }),
        );
      assert.equal(data(await req("GET", path, gm.token)).status, "recruiting");
      assert.equal(
        (await req("POST", path + "/start", gm.token)).statusCode,
        409,
      );
      const review = (i: number, decision = "approved", note = "") =>
        req("POST", path + "/reviews/" + players[i].user.id, gm.token, {
          characterId: cards[i].id,
          cardVersion: cards[i].version,
          decision,
          note,
        });
      assert.equal(
        (
          await req(
            "POST",
            path + "/reviews/" + players[0].user.id,
            players[0].token,
            { characterId: cards[0].id, cardVersion: 0, decision: "approved" },
          )
        ).statusCode,
        403,
      );
      assert.equal((await review(0, "changes_requested")).statusCode, 400);
      data(await review(0, "changes_requested", "请移除坦克"));
      data(await review(1));
      assert.equal(data(await req("GET", path, gm.token)).canStart, false);
      assert.equal(
        data(await req("GET", path, players[1].token)).participants[0].review
          .note,
        undefined,
      );
      assert.equal(
        data(await req("GET", path, players[0].token)).participants[0].review
          .note,
        "请移除坦克",
      );
      data(await review(0));
      assert.equal(data(await req("GET", path, gm.token)).canStart, true);
      const oldVersion = cards[0].version;
      assert.equal(
        (
          await req(
            "PATCH",
            "/coc7/characters/" + cards[0].id,
            players[0].token,
            { version: oldVersion, profile: cards[0].profile },
          )
        ).statusCode,
        409,
      );
      cards[0] = data(
        await req("PATCH", "/coc7/characters/" + cards[0].id, gm.token, {
          version: oldVersion,
          profile: {
            ...cards[0].profile,
            background: {
              ...cards[0].profile.background,
              story: "修改后的背景",
            },
          },
        }),
      );
      assert.equal(
        data(await req("GET", path, gm.token)).participants[0].review.status,
        "pending",
      );
      assert.equal(
        (
          await req("POST", path + "/reviews/" + players[0].user.id, gm.token, {
            characterId: cards[0].id,
            cardVersion: oldVersion,
            decision: "approved",
          })
        ).statusCode,
        409,
      );
      assert.equal(
        (await req("POST", path + "/start", gm.token)).statusCode,
        409,
      );
      data(await review(0));
      const starting = await Promise.all([
        req("POST", path + "/start", gm.token),
        req("POST", path + "/start", gm.token),
      ]);
      assert.deepEqual(starting.map((r) => r.statusCode).sort(), [200, 409]);
      assert.equal(
        (
          await req(
            "PATCH",
            "/coc7/characters/" + cards[0].id,
            players[0].token,
            { version: cards[0].version, profile: cards[0].profile },
          )
        ).statusCode,
        409,
      );
      const resource = {
        version: cards[0].version,
        operationId: randomUUID(),
        scenarioId: s.id,
        reason: "被倒下的书架砸中",
        ...cards[0].resources,
        hp: cards[0].resources.hp - 2,
      };
      assert.equal(
        (
          await req(
            "PATCH",
            "/coc7/characters/" + cards[0].id + "/resources",
            other.token,
            resource,
          )
        ).statusCode,
        403,
      );
      const updated = await Promise.all([
        req(
          "PATCH",
          "/coc7/characters/" + cards[0].id + "/resources",
          gm.token,
          resource,
        ),
        req(
          "PATCH",
          "/coc7/characters/" + cards[0].id + "/resources",
          gm.token,
          resource,
        ),
      ]);
      updated.forEach((r) => assert.equal(r.statusCode, 200, r.body));
      cards[0] = data(updated[0]);
      assert.equal(
        (
          await req(
            "PATCH",
            "/coc7/characters/" + cards[0].id + "/resources",
            gm.token,
            { ...resource, hp: 1 },
          )
        ).statusCode,
        409,
      );
      let messages = data(
        await req("GET", path + "/messages", players[0].token),
      ).items;
      assert.equal(
        messages.filter((m: any) => m.content.includes("书架")).length,
        1,
      );
      assert.match(
        messages.find((m: any) => m.content.includes("书架")).content,
        /失去了 2 HP/,
      );
      const grant = {
        version: cards[0].version,
        scenarioId: s.id,
        operationId: randomUUID(),
        skillId: "right-17",
        mode: "direct",
        amount: 10,
        reason: "听出了关键的低语",
      };
      assert.equal(
        (
          await req(
            "POST",
            "/coc7/characters/" + cards[0].id + "/growth",
            players[0].token,
            grant,
          )
        ).statusCode,
        403,
      );
      assert.equal(
        (
          await req(
            "POST",
            "/coc7/characters/" + cards[0].id + "/growth",
            other.token,
            grant,
          )
        ).statusCode,
        403,
      );
      cards[0] = data(
        await req(
          "POST",
          "/coc7/characters/" + cards[0].id + "/growth",
          gm.token,
          grant,
        ),
      );
      const skill = cards[0].skills.find((s: any) => s.id === "right-17");
      assert.equal(skill.value, 90);
      assert.equal(
        cards[0].profile.skills.find((s: any) => s.id === "right-17").growth,
        0,
      );
      assert.ok(cards[0].resources.san >= 52 && cards[0].resources.san <= 62);
      data(
        await req(
          "POST",
          "/coc7/characters/" + cards[0].id + "/growth",
          gm.token,
          grant,
        ),
      );
      const growthCheck = {
        ...grant,
        version: cards[0].version,
        operationId: randomUUID(),
        mode: "check",
        experienceConfirmed: true,
      };
      assert.equal(
        (
          await req(
            "POST",
            "/coc7/characters/" + cards[0].id + "/growth",
            gm.token,
            { ...growthCheck, skillId: "left-25" },
          )
        ).statusCode,
        400,
      );
      assert.equal(
        (
          await req(
            "POST",
            "/coc7/characters/" + cards[0].id + "/growth",
            gm.token,
            { ...growthCheck, experienceConfirmed: false },
          )
        ).statusCode,
        400,
      );
      cards[0] = data(
        await req(
          "POST",
          "/coc7/characters/" + cards[0].id + "/growth",
          gm.token,
          growthCheck,
        ),
      );
      const once = cards[0].version;
      cards[0] = data(
        await req(
          "POST",
          "/coc7/characters/" + cards[0].id + "/growth",
          gm.token,
          growthCheck,
        ),
      );
      assert.equal(cards[0].version, once);
      cards[0] = data(
        await req(
          "POST",
          "/coc7/characters/" + cards[0].id + "/growth",
          gm.token,
          {
            ...grant,
            version: cards[0].version,
            operationId: randomUUID(),
            amount: 30,
          },
        ),
      );
      assert.ok(
        cards[0].skills.find((s: any) => s.id === "right-17").value >= 120,
      );
      messages = data(
        await req("GET", path + "/messages", players[0].token),
      ).items;
      assert.equal(
        messages.filter((m: any) => m.content.includes("首次达到 90")).length,
        1,
      );
      assert.equal(
        messages.filter((m: any) => m.content.includes("成长检定 D100="))
          .length,
        1,
      );
      data(await req("POST", path + "/end", gm.token));
      cards[0] = data(
        await req(
          "PATCH",
          "/coc7/characters/" + cards[0].id,
          players[0].token,
          { version: cards[0].version, profile: cards[0].profile },
        ),
      );
      assert.ok(
        cards[0].skills.find((s: any) => s.id === "right-17").value >= 120,
      );
      assert.equal(
        (
          await req(
            "POST",
            "/coc7/characters/" + cards[0].id + "/growth",
            gm.token,
            { ...grant, version: cards[0].version, operationId: randomUUID() },
          )
        ).statusCode,
        403,
      );
      // A committed character update may outlive a process interruption before its message is delivered.
      const pending = {
        _id: randomUUID(),
        scenarioId: s.id,
        userId: gm.user.id,
        author: "keeper",
        kind: "system",
        content: "中断后的成长公告",
        createdAt: new Date(),
      };
      await ctx.db.collection<any>("coc7Characters").updateOne(
        { _id: cards[0].id },
        {
          $push: {
            _pendingMessages: pending,
            editLocks: {
              scenarioId: s.id,
              operationId: randomUUID(),
              phase: "starting",
            },
          },
        },
      );
      await ctx.app.close();
      ctx = await buildApp({
        mongoUri: process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017",
        dbName,
        logger: false,
      });
      assert.equal(
        await ctx.db
          .collection("coc7Messages")
          .countDocuments({ _id: pending._id } as any),
        1,
      );
      const stored = await ctx.db
        .collection("coc7Characters")
        .findOne({ _id: cards[0].id } as any);
      assert.deepEqual(stored?._pendingMessages, []);
      assert.deepEqual(stored?.editLocks, []);
      const visible = data(
        await req("GET", "/coc7/characters/" + cards[0].id, gm.token),
      );
      assert.equal(visible._appliedCocOps, undefined);
      assert.equal(visible._pendingMessages, undefined);
      assert.equal(visible.editLocks, undefined);
    } finally {
      await ctx.db.dropDatabase();
      await ctx.app.close();
    }
  },
);
