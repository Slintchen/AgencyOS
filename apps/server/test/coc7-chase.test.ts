import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { buildApp } from "../src/app.js";
import type { ChaseCommand, ChaseOption, ChaseStart, ChaseView } from "../src/coc7/chase-schema.js";
import type { CombatActor } from "../src/coc7/combat-rules.js";
import { blankBackpack } from "../src/coc7/sheet.js";
import { hashPassword, type UserDoc } from "../src/platform/accounts.js";
import type { DiceRollDoc } from "../src/platform/dice/service.js";

type Who = { token: string; user: { id: string } };
type Action<T = ChaseCommand> = T extends ChaseCommand
  ? Omit<T, "operationId" | "chaseId" | "version">
  : never;

test("CoC7：载具追逐、跨身份裁定与战斗交接", { timeout: 120000 }, async (t) => {
  const dbName = "triangle_chase_" + randomUUID().replaceAll("-", "");
  const { app, db } = await buildApp({
    mongoUri: process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017",
    dbName,
    logger: false,
  });
  t.after(async () => {
    try {
      assert.equal(db.databaseName, dbName);
      await db.dropDatabase();
    } finally {
      await app.close();
    }
  });
  const origin = await app.listen({ host: "127.0.0.1", port: 0 });
  async function req(path: string, who?: Who, body?: object, expected = 200) {
    const response = await fetch(origin + "/api/v1" + path, {
      method: body ? "POST" : "GET",
      headers: {
        ...(who && { authorization: `Bearer ${who.token}` }),
        ...(body && { "content-type": "application/json" }),
      },
      body: JSON.stringify(body),
    });
    const text = await response.text();
    assert.equal(response.status, expected, `${path}: ${text}`);
    const result = JSON.parse(text);
    return expected >= 400 ? result.error : result.data;
  }
  const password = "Test-Chase-872!";
  const passwordHash = await hashPassword(password);
  async function login(displayName: string, role: UserDoc["role"]): Promise<Who> {
    const email = randomUUID() + "@chase.test";
    await db.collection<UserDoc>("users").insertOne({
      _id: randomUUID(),
      email,
      displayName,
      role,
      passwordHash,
      createdAt: new Date(),
    });
    return req("/auth/login", undefined, { email, password });
  }
  const kp = await login("本桌 KP", "gm"),
    driver = await login("司机", "player"),
    passenger = await login("后座枪手", "player"),
    observer = await login("旁观 GM", "gm"),
    outsider = await login("未入桌玩家", "player");
  async function card(who: Who, name: string): Promise<string> {
    const batch = await req("/coc7/generation-batches", who, {}, 201);
    const c = await req(
      "/coc7/characters",
      who,
      {
        batchId: batch.id,
        method: "random",
        choice: 0,
        profile: {
          name,
          age: 25,
          occupationId: "occ-2",
          backpack: {
            ...blankBackpack(),
            weapons: [
              { typeId: "unarmed", name: "肉搏" },
              { typeId: "weapon-62", name: "12号泵动霰弹枪" },
              null,
              null,
              null,
              null,
            ],
          },
        },
      },
      201,
    );
    return c.id;
  }
  async function room(sharedGunnerId?: string) {
    const { id } = await req("/coc7/scenarios", kp, { title: "湿滑急弯", capacity: 2 }, 201);
    const base = `/coc7/scenarios/${id}`,
      api = base + "/chase",
      commands = api + "/commands";
    async function join(who: Who, characterId: string) {
      const { version } = await req("/coc7/characters/" + characterId, who);
      await req(base + "/join", who, { characterId });
      await req(`${base}/reviews/${who.user.id}`, kp, {
        characterId,
        cardVersion: version,
        decision: "approved",
      });
    }
    const driverId = await card(driver, "轿车司机");
    const gunnerId = sharedGunnerId ?? (await card(passenger, "后座枪手"));
    await join(driver, driverId);
    await join(passenger, gunnerId);
    await req(base + "/start", kp, {});
    const npc = await req(
      base + "/npcs",
      kp,
      {
        name: "黑帮司机",
        stats: { DEX: 40, CON: 70 },
        hp: 16,
        hpMax: 16,
        notes: "密注：雇主住在北岸",
        skills: [{ name: "汽车驾驶", value: 65 }],
        weapons: [{ name: "自动手枪", skill: "手枪", value: 60, damage: "1D10", ammo: "7" }],
      },
      201,
    );
    const car = randomUUID(),
      truck = randomUUID(),
      wheel = `investigator:${driverId}`,
      gunner = `investigator:${gunnerId}`,
      enemy = `npc:${npc.id}`;
    const setup: ChaseStart = {
      operationId: randomUUID(),
      mode: "guided",
      finish: 8,
      nodes: [{ at: 4, kind: "hazard", label: "湿滑急弯" }],
      units: [
        {
          id: car,
          side: "escape",
          label: "调查员轿车",
          kind: "vehicle",
          driver: wheel,
          passengers: [gunner],
          position: 2,
          mov: 10,
          dex: 80,
          skill: "drive",
        },
        {
          id: truck,
          side: "pursue",
          label: "黑帮卡车",
          kind: "vehicle",
          driver: enemy,
          passengers: [],
          position: 0,
          mov: 11,
          dex: 40,
          skill: "drive",
        },
      ],
    };
    const deploy = {
      operationId: randomUUID(),
      mode: "manual",
      members: [
        { kind: "investigator", side: "A", id: gunnerId, weapon: 1 },
        { kind: "npc", side: "B", id: npc.id, weapon: 0 },
      ],
    };
    const sheet = () => req("/coc7/characters/" + gunnerId, passenger);
    const options = async (): Promise<ChaseOption[]> => (await req(api + "/options", kp)).options;
    const view = async (who = kp): Promise<ChaseView> => {
      const { chase } = await req(api, who);
      assert.ok(chase);
      return chase;
    };
    let state: ChaseView;
    const start = async (): Promise<ChaseView> =>
      (state = (await req(api + "/start", kp, setup)).chase);
    const command = (action: Action): ChaseCommand => ({
      operationId: randomUUID(),
      chaseId: state.id,
      version: state.version,
      ...action,
    });
    const send = async (who: Who, body: ChaseCommand): Promise<ChaseView> =>
      (state = (await req(commands, who, body)).chase);
    const act = (who: Who, action: Action) => send(who, command(action));
    return {
      id,
      base,
      api,
      commands,
      car,
      truck,
      wheel,
      gunner,
      gunnerId,
      enemy,
      setup,
      deploy,
      sheet,
      options,
      view,
      start,
      command,
      send,
      act,
    };
  }

  await t.test("在线契约登记全部追逐操作，避免响应校验静默跳过未登记路径", async () => {
    const response = await fetch(origin + "/api/v1/openapi.json");
    assert.equal(response.status, 200);
    const { paths } = JSON.parse(await response.text());
    const root = "/coc7/scenarios/{id}/chase";
    assert.ok(paths[root]?.get);
    assert.ok(paths[root + "/options"]?.get);
    assert.ok(paths[root + "/start"]?.post);
    assert.ok(paths[root + "/commands"]?.post);
  });

  await t.test("S07 途中转战：乘客移动射击待裁，已确认的伤害与耗弹只交接一次", async () => {
    const f = await room();
    assert.equal((await req(f.api, kp)).chase, null);
    const initial = await f.start();
    assert.deepEqual(
      initial.units.map((u) => [u.position, u.max]),
      [
        [2, 1],
        [0, 2],
      ],
    );
    await f.act(driver, { action: "move", unitId: f.car, steps: 1 });
    const shot = await f.act(passenger, {
      action: "propose",
      unitId: f.car,
      actor: f.gunner,
      kind: "shoot",
      target: f.truck,
    });
    assert.equal(shot.pending[0].kind, "shoot");
    const shooter = (await f.options()).find((a) => a.key === f.gunner)!;
    assert.equal(shooter.weapons.find((w) => w.slot === 1)?.rounds, 5);
    const before = await f.sheet();
    const effect = f.command({
      action: "effect",
      actor: f.gunner,
      actorVersion: shooter.version,
      damage: 2,
      slot: 1,
      shots: 1,
    });
    const [result, replay] = await Promise.all([f.send(kp, effect), f.send(kp, effect)]);
    assert.deepEqual(replay, result);
    const after = await f.sheet();
    assert.equal(after.resources.hp, before.resources.hp - 2);
    assert.equal(after.ammunition[1].rounds, 4);
    assert.equal(after.version, shooter.version + 1);
    assert.equal(result.pending.length, 1);
    const late = f.command({
      action: "effect",
      actor: f.gunner,
      actorVersion: after.version,
      damage: 1,
      slot: 1,
      shots: 1,
    });
    // 追逐版本仍正确，但角色已更新，或剩余弹药不足：整笔拒绝，不能先扣 HP。
    await req(
      f.commands,
      kp,
      { ...late, operationId: randomUUID(), actorVersion: shooter.version },
      409,
    );
    await req(f.commands, kp, { ...late, operationId: randomUUID(), shots: 5 }, 400);
    assert.deepEqual(await f.sheet(), after);
    assert.deepEqual(await f.view(), result);
    const combat = f.base + "/combat";
    const opened = await req(combat + "/start", kp, f.deploy);
    const actors: CombatActor[] = opened.combat.actors;
    assert.deepEqual(actors.map((a) => a.key).sort(), [f.gunner, f.enemy].sort());
    const gun = actors.find((a) => a.key === f.gunner)!;
    assert.equal(gun.hp, before.resources.hp - 2);
    assert.equal(gun.weapons.find((w) => w.slot === 1)?.rounds, 4);
    const closed = await f.view();
    assert.equal(closed.status, "combat");
    assert.deepEqual(closed.pending, []);
    assert.equal(closed.version, result.version + 1);
    await req(f.commands, kp, late, 409);
    assert.deepEqual(await f.send(kp, effect), closed);
    assert.deepEqual(await req(combat + "/start", kp, f.deploy), opened);
    assert.deepEqual(await f.sheet(), after);
    assert.deepEqual(await f.view(), closed);
  });

  await t.test(
    "S07 追上后转战：速度骰按人入账，领航与射击由 KP 确认，急弯前同格不自动开战",
    async () => {
      const f = await room();
      await f.start();
      const speed = f.command({ action: "speed", unitId: f.car });
      const [first, retry] = await Promise.all([f.send(driver, speed), f.send(driver, speed)]);
      assert.deepEqual(retry, first);
      const rolls = await f.act(kp, { action: "speed", unitId: f.truck });
      assert.deepEqual(await f.send(driver, speed), await f.view(driver));
      await req(f.commands, driver, f.command({ action: "speed", unitId: f.car }), 409);
      // 平台没有列举骰号的 HTTP 接口。隔离库仅取本桌记录 ID，掷骰人、骰面和可见性均从正式接口读取。
      const ids = await db
        .collection<DiceRollDoc>("diceRolls")
        .find({ tableId: f.id, kind: "roll" })
        .project<{ _id: string }>({ _id: 1 })
        .toArray();
      assert.equal(ids.length, 2);
      const ledger = await Promise.all(ids.map(({ _id }) => req("/dice/rolls/" + _id, passenger)));
      for (const [who, unitId] of [
        [driver, f.car],
        [kp, f.truck],
      ] as const) {
        const entry = ledger.find((d) => d.actorId === who.user.id);
        assert.equal(entry.module, "coc7");
        assert.equal(entry.purpose, "追逐 · 速度检定");
        assert.equal(entry.expression, "1d10+1d10");
        assert.equal(entry.visibility, "table");
        const units = entry.terms[0].faces[0] % 10,
          tens = entry.terms[1].faces[0] % 10;
        assert.equal(rolls.units.find((u) => u.id === unitId)?.roll, tens * 10 + units || 100);
      }
      // 保留真实骰面，用 KP 裁定回到 S07 指定的 MOV，避免随机骰改变验收路线。
      await f.act(kp, { action: "adjust", unitId: f.car, speed: 10 });
      const fixed = await f.act(kp, { action: "adjust", unitId: f.truck, speed: 11 });
      assert.deepEqual(
        fixed.units.map((u) => [u.speed, u.actions]),
        [
          [10, 1],
          [11, 2],
        ],
      );
      const navigation = await f.act(passenger, {
        action: "propose",
        kind: "navigate",
        unitId: f.car,
        actor: f.gunner,
      });
      assert.equal(navigation.pending[0].kind, "navigate");
      await f.act(kp, {
        action: "resolve",
        pendingId: navigation.pending[0].id,
        accept: true,
        note: "下次奖励骰",
      });
      await f.act(driver, { action: "move", unitId: f.car, steps: 1 });
      await f.act(driver, { action: "next" });
      await f.act(kp, { action: "move", unitId: f.truck, steps: 2 });
      await f.act(kp, { action: "next" });
      const stopped = await f.act(driver, { action: "move", unitId: f.car, steps: 1 });
      assert.equal(stopped.units[0].position, 3);
      assert.match(stopped.log.at(-1)!, /湿滑急弯/);
      const shot = await f.act(passenger, {
        action: "propose",
        kind: "shoot",
        unitId: f.car,
        actor: f.gunner,
        target: f.truck,
      });
      const prior = await f.options();
      await f.act(kp, { action: "resolve", pendingId: shot.pending[0].id, accept: true });
      assert.deepEqual(await f.options(), prior);
      const npc = prior.find((a) => a.key === f.enemy)!;
      await f.act(kp, {
        action: "effect",
        actor: f.enemy,
        actorVersion: npc.version,
        damage: 3,
        slot: 0,
        shots: 2,
      });
      await f.act(driver, { action: "next" });
      const caught = await f.act(kp, { action: "move", unitId: f.truck, steps: 1 });
      assert.deepEqual(
        caught.units.map((u) => u.position),
        [3, 3],
      );
      assert.equal(caught.status, "active");
      assert.equal((await req(f.base + "/combat", kp)).combat, null);
      const { combat } = await req(f.base + "/combat/start", kp, f.deploy);
      const enemy = combat.actors.find((a: CombatActor) => a.key === f.enemy);
      assert.deepEqual([enemy.hp, enemy.weapons[0].rounds], [13, 5]);
      assert.equal((await f.view(passenger)).status, "combat");
    },
  );

  await t.test(
    "同卡在另一桌战斗中：开战失败不收起追逐、不双扣，解除占用后原操作可续办",
    async () => {
      const f = await room();
      const other = await room(f.gunnerId);
      await f.start();
      await f.act(passenger, {
        action: "propose",
        kind: "navigate",
        unitId: f.car,
        actor: f.gunner,
      });
      const before = await f.view();
      const { combat } = await req(other.base + "/combat/start", kp, other.deploy);
      const sheet = await f.sheet();
      const effect = f.command({
        action: "effect",
        actor: f.gunner,
        actorVersion: sheet.version,
        damage: 1,
        slot: 1,
        shots: 1,
      });
      assert.equal(
        (await req(f.base + "/combat/start", kp, f.deploy, 409)).code,
        "COC_COMBAT_RULE",
      );
      assert.deepEqual(await f.view(), before);
      assert.equal((await req(f.commands, kp, effect, 409)).code, "COC_CHASE_CONFLICT");
      assert.deepEqual(await f.sheet(), sheet);
      assert.deepEqual(await f.view(), before);
      const moved = await f.act(driver, { action: "move", unitId: f.car, steps: 1 });
      assert.equal(moved.units[0].position, 3);
      await req(other.base + "/combat/commands", kp, {
        operationId: randomUUID(),
        combatId: combat.combatId,
        version: combat.version,
        action: "end",
      });
      const resumed = await req(f.base + "/combat/start", kp, f.deploy);
      assert.equal(resumed.combat.status, "active");
      assert.equal((await f.view()).status, "combat");
    },
  );

  await t.test("玩家仅见轨道、仅控本人；同号重放绑定身份和内容，不复用他人投影", async () => {
    const f = await room();
    await req(f.base + "/npcs", kp, { name: "未登场的线人", notes: "藏身北岸" }, 201);
    const options = await f.options();
    assert.ok(options.some((a) => a.name === "未登场的线人"));
    assert.doesNotMatch(JSON.stringify(options), /密注|藏身北岸|雇主住在北岸/);
    for (const who of [observer, outsider, driver, passenger]) {
      await req(f.api + "/options", who, undefined, 403);
      await req(f.api + "/start", who, f.setup, 403);
    }
    const initial = await f.start();
    assert.equal(initial.version, 0);
    assert.deepEqual(await f.start(), initial);
    for (const who of [observer, outsider]) {
      await req(f.api, who, undefined, 403);
      await req(f.commands, who, f.command({ action: "end" }), 403);
    }
    for (const who of [kp, driver, passenger]) {
      const c = await f.view(who);
      const people = c.units.flatMap((u) => [u.driver, ...u.passengers]);
      assert.deepEqual(
        people.filter((p) => p.mine).map((p) => p.key),
        who === kp ? [] : [who === driver ? f.wheel : f.gunner],
      );
      assert.doesNotMatch(
        JSON.stringify(c),
        /未登场的线人|北岸|"(?:hp|weapons|rounds|ownerId|notes|con|drive|ride|pilot|actorVersion|_chaseOps)":/,
      );
    }
    const move = f.command({ action: "move", unitId: f.car, steps: 1 });
    await req(f.commands, passenger, move, 403);
    await req(
      f.commands,
      driver,
      f.command({ action: "propose", unitId: f.car, actor: f.gunner, kind: "shoot" }),
      403,
    );
    await req(
      f.commands,
      driver,
      f.command({ action: "effect", actor: f.wheel, actorVersion: 0, damage: 1 }),
      403,
    );
    await req(f.commands, driver, f.command({ action: "adjust", unitId: f.car, position: 5 }), 403);
    await req(f.commands, driver, { ...move, speed: 10 }, 400);
    assert.deepEqual(await f.view(), initial);
    const moved = await f.send(driver, move);
    assert.equal(moved.version, 1);
    for (const [who, body] of [
      [driver, { ...move, steps: 2 }],
      [kp, move],
    ] as const)
      assert.equal((await req(f.commands, who, body, 409)).code, "COC_OPERATION_CONFLICT");
    assert.equal(
      (await req(f.commands, driver, { ...move, operationId: randomUUID() }, 409)).code,
      "COC_CHASE_CONFLICT",
    );
    const shot = await f.act(passenger, {
      action: "propose",
      unitId: f.car,
      actor: f.gunner,
      kind: "shoot",
    });
    await req(
      f.commands,
      passenger,
      f.command({ action: "resolve", pendingId: shot.pending[0].id, accept: true }),
      403,
    );
    const replay = await f.send(driver, move);
    assert.deepEqual(replay, await f.view(driver));
    assert.equal(replay.version, shot.version);
    assert.equal(replay.units[0].driver.mine, true);
    assert.equal(replay.units[0].passengers[0].mine, false);
    assert.deepEqual(await f.start(), await f.view());
    assert.equal((await req(f.base + "/messages", passenger)).items.length, 1);
  });

  await t.test("纯口述可越序跨险情但不得代人操作；无理由结束后仍可自由投骰", async () => {
    const f = await room();
    await f.start();
    await f.act(driver, { action: "move", unitId: f.car, steps: 1 });
    await f.act(driver, { action: "next" });
    const oral = await f.act(kp, { action: "mode", mode: "narrative" });
    assert.equal(oral.current, f.truck);
    assert.equal(oral.units[0].actions, 0);
    const move = f.command({ action: "move", unitId: f.car, steps: 5 });
    await req(f.commands, passenger, move, 403);
    const arrival = await f.send(driver, move);
    assert.equal(arrival.units[0].position, 8);
    assert.equal(arrival.status, "active");
    await f.act(passenger, { action: "propose", kind: "shoot", actor: f.gunner, unitId: f.car });
    const end = await f.act(kp, { action: "end" });
    assert.equal(end.status, "ended");
    assert.deepEqual(end.pending, []);
    await req(f.base + "/dice", driver, { operationId: randomUUID(), count: 1, sides: 100 }, 201);
    const second = await req(f.api + "/start", kp, {
      ...f.setup,
      operationId: randomUUID(),
      mode: "narrative",
    });
    assert.notEqual(second.chase.id, end.id);
    await req(
      f.commands,
      driver,
      { ...move, operationId: randomUUID(), version: second.chase.version },
      409,
    );
    assert.deepEqual(await f.view(), second.chase);
  });

  await t.test("未决射击不阻塞封存，旧命令不能扣款，封存追逐不跟随活卡更新", async () => {
    const f = await room();
    await f.start();
    const shot = await f.act(passenger, {
      action: "propose",
      unitId: f.car,
      actor: f.gunner,
      kind: "shoot",
    });
    assert.equal(shot.pending.length, 1);
    const before = await f.sheet();
    const late = f.command({
      action: "effect",
      actor: f.gunner,
      actorVersion: before.version,
      damage: 1,
      slot: 1,
      shots: 1,
    });
    const closed = await req(f.base + "/end", kp, {});
    assert.equal(closed.status, "completed");
    const archive = await f.view(passenger);
    assert.equal(archive.status, "ended");
    assert.deepEqual(archive.pending, []);
    await req(f.commands, kp, late, 409);
    await req(f.api + "/options", kp, undefined, 409);
    const after = await f.sheet();
    assert.deepEqual(after.resources, before.resources);
    assert.deepEqual(after.ammunition, before.ammunition);
    const next = await room(f.gunnerId);
    await next.start();
    await next.act(kp, {
      action: "effect",
      actor: next.gunner,
      actorVersion: after.version,
      damage: 1,
      slot: 1,
      shots: 1,
    });
    assert.equal((await f.sheet()).resources.hp, before.resources.hp - 1);
    assert.deepEqual(await f.view(passenger), archive);
  });
});
