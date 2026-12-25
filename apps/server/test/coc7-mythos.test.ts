import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { buildApp } from "../src/app.js";
import type { Card } from "../src/coc7/api.js";
import type { MythosEntry, MythosSheet } from "../src/coc7/mythos-schema.js";
import { hashPassword, type UserDoc } from "../src/platform/accounts.js";
import type { DiceRollDoc } from "../src/platform/dice/service.js";

type Who = { token: string; user: { id: string } };
const spell: MythosEntry = {
  id: randomUUID(),
  kind: "spell",
  name: "退散祝词",
  mpSpend: 6,
  sanCost: "1D6",
};
const tome: MythosEntry = {
  id: randomUUID(),
  kind: "tome",
  name: "无名祭祀书",
  sanCost: "1D8",
  cmiInitial: 5,
  cmiFull: 10,
  mythosRating: 15,
};
const free = { mpSpend: 0, hpCost: 0, powCost: 0, sanCost: "0" };
const balances = ({ mp, hp, san, pow }: MythosSheet) => [mp, hp, san, pow];
function progress(card: MythosSheet, entry = spell) {
  const row = card.progress.find((p) => p.entryId === entry.id);
  assert.ok(row, `本桌缺少${entry.name}进度`);
  return row;
}

test("CoC7：法术与典籍的私密进度、费用和日账", { timeout: 120000 }, async (t) => {
  const dbName = "triangle_mythos_" + randomUUID().replaceAll("-", "");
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
  async function req(path: string, who?: Who, payload?: object, expected = 200) {
    const r = await app.inject({
      url: "/api/v1" + path,
      method: payload ? "POST" : "GET",
      headers: who ? { authorization: `Bearer ${who.token}` } : {},
      ...(payload && { payload }),
    });
    assert.equal(r.statusCode, expected, `${path} ${r.body}`);
    return expected >= 400 ? r.json().error : r.json().data;
  }
  const password = "Mythos-test-5273!";
  const passwordHash = await hashPassword(password);
  async function account(displayName: string, role: UserDoc["role"]): Promise<Who> {
    const email = randomUUID() + "@mythos.test";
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
  const kp = await account("甲桌KP", "gm"),
    player = await account("玩家", "player"),
    other = await account("同桌玩家", "player"),
    observer = await account("乙桌KP", "gm");
  async function investigator(who = player): Promise<string> {
    const batch = await req("/coc7/generation-batches", who, {}, 201);
    const card = await req(
      "/coc7/characters",
      who,
      {
        batchId: batch.id,
        method: "random",
        choice: 0,
        profile: { name: "调查员", age: 25, occupationId: "occ-2" },
      },
      201,
    );
    // S08 的固定起点，避免依赖随机车卡的资源上限。
    await db.collection<Card>("coc7Characters").updateOne(
      { _id: card.id },
      {
        $set: {
          "stats.POW": 50,
          "stats.CON": 50,
          "stats.SIZ": 50,
          "resources.hp": 9,
          "resources.mp": 3,
          "resources.san": 62,
        },
      },
    );
    return card.id;
  }
  async function open(characterId: string, keeper = kp, second?: string) {
    const { id } = await req("/coc7/scenarios", keeper, { title: "秘传与典籍", capacity: 2 }, 201);
    const base = `/coc7/scenarios/${id}`,
      api = base + "/mythos";
    async function join(who: Who, cid: string) {
      const { version } = await req("/coc7/characters/" + cid, who);
      await req(base + "/join", who, { characterId: cid });
      await req(`${base}/reviews/${who.user.id}`, keeper, {
        characterId: cid,
        cardVersion: version,
        decision: "approved",
      });
    }
    await join(player, characterId);
    if (second) await join(other, second);
    await req(base + "/start", keeper, {});
    const mine = async (): Promise<MythosSheet> => {
      const { cards } = await req(api, player);
      assert.equal(cards.length, 1);
      assert.equal(cards[0].characterId, characterId);
      return cards[0];
    };
    const cmd = async (entry = spell) => ({
      operationId: randomUUID(),
      characterId,
      entryId: entry.id,
      version: (await mine()).version,
    });
    const grant = async (entry = spell) =>
      req(api + "/entries", keeper, { ...(await cmd(entry)), action: "grant", entry });
    const sanity = async () => (await req(base + "/sanity", player)).cards[0];
    // 私密费用骰没有公开列表，取 ID 后通过真实读骰接口核对权限及骰面。
    const dice = () =>
      db
        .collection<DiceRollDoc>("diceRolls")
        .find({ tableId: id })
        .sort({ _id: 1 })
        .project<{ _id: string }>({ _id: 1 })
        .toArray();
    return { id, base, api, mine, cmd, grant, sanity, dice };
  }

  await t.test("S08：透支须确认，首次成功与初读只付费一次，已掌握不再检定", async () => {
    const cid = await investigator();
    const { api, base, mine, cmd, grant, sanity, dice } = await open(cid);
    await grant();
    await req(api + "/entries", player, { ...(await cmd()), action: "request" });
    const before = await mine();
    assert.deepEqual(balances(before), [3, 9, 62, 50]);
    assert.equal(progress(before).requested, "cast");
    const cast = { ...(await cmd()), ...free, mpSpend: 6, sanCost: "1D6", decision: "success" };
    await req(api + "/cast", player, cast, 403);
    assert.equal((await req(api + "/cast", kp, cast, 400)).code, "COC_MYTHOS_INPUT");
    assert.deepEqual(await mine(), before);
    assert.deepEqual(await dice(), []);
    const confirmed = { ...cast, operationId: randomUUID(), confirmOverflow: true };
    const [first, duplicate] = await Promise.all([
      req(api + "/cast", kp, confirmed),
      req(api + "/cast", kp, confirmed),
    ]);
    assert.deepEqual(duplicate, first);
    const loss = first.result.sanLoss;
    assert.ok(loss >= 1 && loss <= 6);
    assert.deepEqual([first.result.mpPaid, first.result.hpPaid], [3, 3]);
    assert.deepEqual(balances(first.card), [0, 6, 62 - loss, 50]);
    assert.deepEqual(await mine(), first.card);
    assert.equal(progress(first.card).mastered, true);
    assert.equal(progress(first.card).requested, undefined);
    assert.equal(progress(first.card).attempts, 1);
    assert.equal((await sanity()).dayLoss, loss);
    assert.equal((await dice()).length, 1);
    await req(api + "/cast", kp, { ...confirmed, hpCost: 1 }, 409);
    const again = await req(api + "/cast", kp, { ...(await cmd()), ...free });
    assert.equal(again.result.roll, undefined);
    assert.equal(again.result.effective, true);
    assert.equal((await dice()).length, 1);
    await grant(tome);
    const read = { ...(await cmd(tome)), stage: "initial_read", gain: 5, sanCost: "1D8" };
    await req(api + "/study", player, read, 403);
    const study = await req(api + "/study", kp, read);
    assert.deepEqual(await req(api + "/study", kp, read), study);
    const cost = study.result.sanLoss;
    assert.ok(cost >= 1 && cost <= 8);
    assert.equal((await dice()).length, 2);
    assert.deepEqual(
      [study.card.mythos, study.card.sanMax, study.card.san],
      [5, 94, 62 - loss - cost],
    );
    assert.equal(study.result.capLoss, 0);
    assert.equal(progress(study.card, tome).initialReads, 1);
    assert.equal((await sanity()).dayLoss, loss + cost);
    const card = await req("/coc7/characters/" + cid, player);
    assert.equal(card.skills.find((s: { id: string }) => s.id === "left-26").value, 5);
    assert.equal(card.derived.sanMax, 94);
    assert.equal((await req(base + "/messages", player)).items.length, 1);
  });

  await t.test("卡主局外自填、编辑和移除；旧 ID 不可复用，入桌后须由 KP 核验", async () => {
    const cid = await investigator();
    const library = `/coc7/characters/${cid}/mythos`;
    const initial = await req(library, player);
    assert.deepEqual(initial.entries, []);
    const save = {
      operationId: randomUUID(),
      action: "save",
      version: initial.version,
      entryId: spell.id,
      entry: spell,
    };
    await req(library, kp, undefined, 403);
    await req(library, other, save, 403);
    await req(library, player, { ...save, entry: { ...spell, trueName: "不允许的暗注" } }, 400);
    await req(library, player, { ...save, entry: { ...spell, verified: true } }, 400);
    const added = await req(library, player, save);
    assert.deepEqual(await req(library, player, save), added);
    assert.deepEqual(added.entries, [spell]);
    assert.deepEqual(added.progress, []);
    const edited = await req(library, player, {
      ...save,
      operationId: randomUUID(),
      version: added.version,
      entry: { ...spell, summary: "仅知俗名" },
    });
    assert.equal(edited.entries[0].summary, "仅知俗名");
    const note = { ...tome, id: randomUUID() };
    const addNote = {
      ...save,
      operationId: randomUUID(),
      version: edited.version,
      entryId: note.id,
      entry: note,
    };
    const temporary = await req(library, player, addNote);
    const removed = await req(library, player, {
      action: "remove",
      operationId: randomUUID(),
      version: temporary.version,
      entryId: note.id,
    });
    assert.deepEqual(removed.entries, edited.entries);
    await req(
      library,
      player,
      { ...addNote, operationId: randomUUID(), version: removed.version },
      409,
    );
    const { api, mine, cmd, grant } = await open(cid);
    assert.deepEqual((await mine()).progress, []);
    await req(
      library,
      player,
      { ...save, operationId: randomUUID(), version: removed.version },
      409,
    );
    await req(api + "/cast", kp, { ...(await cmd()), ...free }, 409);
    await grant();
    const verified = await mine();
    assert.equal(progress(verified).verified, true);
    assert.deepEqual(verified.entries, [spell]);
    await req(api + "/entries", kp, { ...(await cmd()), action: "grant", entry: spell }, 409);
    assert.deepEqual(await mine(), verified);
  });

  await t.test("同卡两桌仅共享已知条目：真名、隐藏费用、反噬与申请仅留本桌", async () => {
    const cid = await investigator(),
      second = await investigator(other);
    const a = await open(cid, kp, second),
      b = await open(cid, observer);
    const grant = { ...(await a.cmd()), action: "grant", entry: spell };
    await req(a.api + "/entries", player, grant, 403);
    await req(a.api + "/entries", kp, grant);
    assert.equal((await req(a.api, kp)).cards.length, 2);
    assert.deepEqual(
      (await req(a.api, other)).cards.map((c: MythosSheet) => c.characterId),
      [second],
    );
    await req(a.api, observer, undefined, 403);
    const secret = {
      characterId: cid,
      entryId: spell.id,
      trueName: "伊波恩之缚",
      hiddenCost: "永失记忆",
      backlash: "梦魇降临",
      notes: "仅甲桌知晓",
    };
    const secrets = a.api + "/secrets";
    const command = { ...secret, operationId: randomUUID() };
    const before = await a.mine();
    assert.deepEqual(await req(secrets, kp, command), secret);
    assert.deepEqual(await req(secrets, kp, command), secret);
    assert.deepEqual(await req(secrets, kp), { secrets: [secret] });
    assert.deepEqual(await a.mine(), before);
    for (const who of [player, other, observer]) {
      await req(secrets, who, undefined, 403);
      await req(secrets, who, command, 403);
    }
    const request = { ...(await a.cmd()), action: "request" };
    await req(a.api + "/entries", player, request);
    await req(a.api + "/entries", other, request, 403);
    assert.equal(progress(await a.mine()).requested, "cast");
    assert.deepEqual((await b.mine()).entries, [spell]);
    assert.deepEqual((await b.mine()).progress, []);
    assert.deepEqual(await req(b.api + "/secrets", observer), { secrets: [] });
    const library = `/coc7/characters/${cid}`;
    assert.deepEqual((await req(library + "/mythos", player)).progress, []);
    const plain = await req(library, player);
    assert.doesNotMatch(JSON.stringify(plain), /退散祝词|_mythos/);
    for (const body of [
      plain,
      await req(library + "/mythos", player),
      await a.mine(),
      await req(a.api, kp),
      await req(a.api, other),
      await req(a.base + "/room", kp),
      await req(a.base + "/room", player),
      await req(b.api, observer),
      await req(b.base + "/room", observer),
    ]) {
      assert.doesNotMatch(JSON.stringify(body), /伊波恩之缚|永失记忆|梦魇降临|仅甲桌知晓|_mythos/);
    }
    const elsewhere = b.api + "/entries";
    await req(
      elsewhere,
      observer,
      { ...(await b.cmd()), action: "grant", entry: { ...spell, mpSpend: 0 } },
      409,
    );
    const reused = await req(elsewhere, observer, grant, 409);
    assert.equal(reused.code, "COC_OPERATION_CONFLICT");
    await b.grant();
    await req(b.api + "/cast", observer, { ...(await b.cmd()), ...free, decision: "success" });
    assert.equal(progress(await b.mine()).mastered, true);
    assert.equal(progress(await a.mine()).mastered, false);
    assert.equal(progress(await a.mine()).requested, "cast");
    for (const table of [a, b])
      assert.equal((await req(table.base + "/messages", player)).items.length, 1);
  });

  await t.test("申请与撤销不收款、不锁自由骰，卡主与 KP 均可撤销", async () => {
    const { id, api, mine, cmd, grant } = await open(await investigator());
    await grant();
    const entries = api + "/entries";
    for (const who of [player, kp]) {
      const request = { ...(await cmd()), action: "request" };
      const requested = await req(entries, player, request);
      assert.deepEqual(await req(entries, player, request), requested);
      assert.equal(progress(await mine()).requested, "cast");
      const roll = await req(
        "/dice/rolls",
        player,
        { tableId: id, expression: "1d100", purpose: "口述施法", visibility: "table" },
        201,
      );
      assert.equal((await req("/dice/rolls/" + roll.id, kp)).total, roll.total);
      const cancel = { ...(await cmd()), action: "cancel" };
      const stopped = await req(entries, who, cancel);
      assert.deepEqual(await req(entries, who, cancel), stopped);
      const current = await mine();
      assert.equal(progress(current).requested, undefined);
      assert.equal(progress(current).attempts, 0);
      assert.deepEqual(balances(current), [3, 9, 62, 50]);
    }
  });

  await t.test("失败施法与孤注分别付费；孤注再败仍生效且后果严重，不记掌握", async () => {
    const { api, mine, cmd, grant, sanity, dice } = await open(await investigator());
    await grant();
    const path = api + "/cast";
    const price = { ...free, mpSpend: 3, hpCost: 1, sanCost: "1D6", decision: "failure" };
    await req(path, kp, { ...(await cmd()), ...price, push: true }, 409);
    const first = { ...(await cmd()), ...price };
    const failure = await req(path, kp, first);
    const cost = failure.result.sanLoss;
    assert.ok(cost >= 1 && cost <= 6);
    assert.deepEqual(balances(failure.card), [0, 8, 62 - cost, 50]);
    assert.deepEqual(
      [failure.result.passed, failure.result.effective, failure.result.severe],
      [false, false, false],
    );
    assert.equal(progress(failure.card).attempts, 1);
    assert.equal(progress(failure.card).mastered, false);
    const requested = await req(api + "/entries", player, {
      ...(await cmd()),
      action: "request",
      push: true,
    });
    assert.equal(progress(requested.card).requested, "push");
    await req(path, kp, { ...(await cmd()), ...price, push: true }, 400);
    assert.deepEqual(await mine(), requested.card);
    assert.equal((await dice()).length, 1);
    const push = { ...(await cmd()), ...price, push: true, confirmOverflow: true };
    const pushed = await req(path, kp, push);
    const total = cost + pushed.result.sanLoss;
    assert.deepEqual(
      [pushed.result.action, pushed.result.passed, pushed.result.effective, pushed.result.severe],
      ["push", false, true, true],
    );
    assert.deepEqual([pushed.result.mpPaid, pushed.result.hpPaid], [0, 4]);
    assert.deepEqual(balances(pushed.card), [0, 4, 62 - total, 50]);
    const state = progress(pushed.card);
    assert.deepEqual([state.attempts, state.mastered, state.requested], [2, false, undefined]);
    assert.deepEqual(state.last, pushed.result);
    assert.deepEqual(await req(path, kp, push), pushed);
    assert.deepEqual(await req(path, kp, first), failure);
    await req(path, kp, { ...push, ...(await cmd()) }, 409);
    assert.deepEqual(await mine(), pushed.card);
    assert.equal((await sanity()).dayLoss, total);
    assert.equal((await dice()).length, 2);
  });

  await t.test("默认首次困难 POW 与费用骰并发重试只产生一组私骰，换身份不能读回执", async () => {
    const { api, mine, cmd, grant, dice } = await open(await investigator());
    await grant();
    const action = { ...(await cmd()), ...free, mpSpend: 1, sanCost: "1D6" };
    const cast = () => req(api + "/cast", kp, action);
    const [first, second] = await Promise.all([cast(), cast()]);
    assert.deepEqual(second, first);
    const { roll, passed, sanLoss } = first.result;
    assert.ok(roll >= 1 && roll <= 100);
    assert.equal(passed, roll <= 25);
    assert.equal(progress(first.card).mastered, passed);
    assert.deepEqual(balances(await mine()), [2, 9, 62 - sanLoss, 50]);
    const recorded = await dice();
    assert.equal(recorded.length, 2);
    const faces = [];
    for (const { _id } of recorded) {
      const path = `/dice/rolls/${_id}`;
      const face = await req(path, kp);
      assert.equal(face.visibility, "private");
      faces.push(face);
      await req(path, player, undefined, 404);
      await req(path, observer, undefined, 404);
    }
    assert.deepEqual(
      faces.filter((d) => /^1d6$/i.test(d.expression)).map((d) => d.total),
      [sanLoss],
    );
    assert.deepEqual(await cast(), first);
    await req(api + "/cast", player, action, 403);
    await req(api + "/cast", observer, action, 403);
    await req(api + "/cast", kp, { ...action, operationId: randomUUID() }, 409);
    assert.deepEqual(await dice(), recorded);
    assert.deepEqual(await mine(), first.card);
  });

  await t.test("费用边界：永久献祭须确认且留 1 POW，HP 归零另确认，超余额不可强扣", async () => {
    const cid = await investigator();
    const { api, mine, cmd, grant, dice } = await open(cid);
    await grant();
    const path = api + "/cast";
    const before = await mine();
    for (const overrides of [
      { powCost: 1 },
      { powCost: 50, confirmPow: true },
      { mpSpend: 10, hpCost: 2, confirmOverflow: true },
      { hpCost: 10, confirmZero: true },
    ]) {
      const error = await req(
        path,
        kp,
        { ...(await cmd()), ...free, sanCost: "1D6", ...overrides },
        400,
      );
      assert.equal(error.code, "COC_MYTHOS_INPUT");
    }
    assert.deepEqual(await mine(), before);
    assert.deepEqual(await dice(), []);
    const paid = await req(path, kp, {
      ...(await cmd()),
      ...free,
      powCost: 49,
      confirmPow: true,
      decision: "success",
    });
    assert.equal(paid.result.powPaid, 49);
    assert.deepEqual(balances(paid.card), [0, 9, 62, 1]);
    assert.equal((await req("/coc7/characters/" + cid, player)).derived.mpMax, 0);
    await req(path, kp, { ...(await cmd()), ...free, push: true }, 409);
    const zero = await req(path, kp, { ...(await cmd()), ...free, hpCost: 9, confirmZero: true });
    assert.equal(zero.result.hpPaid, 9);
    assert.equal((await mine()).hp, 0);
  });

  await t.test("初读与通读分记；SAN 实损计入本桌日账，上限钳制不计，神话不能超过 99", async () => {
    const cid = await investigator();
    const { api, mine, cmd, grant, sanity, dice } = await open(cid);
    const b = await open(cid, observer);
    await grant(tome);
    const study = async (stage: string, gain: number, sanCost: string, status = 200) =>
      req(api + "/study", kp, { ...(await cmd(tome)), stage, gain, sanCost }, status);
    await study("initial_read", 5, "2");
    const full = await study("full_study", 40, "3");
    assert.deepEqual([full.card.mythos, full.card.sanMax, full.card.san], [45, 54, 54]);
    assert.deepEqual([full.result.sanLoss, full.result.capLoss, full.result.dayLoss], [3, 3, 5]);
    const ledger = await sanity();
    assert.deepEqual([ledger.dayStartSan, ledger.dayLoss, ledger.mode], [62, 5, "lucid"]);
    assert.equal((await b.sanity()).dayLoss, 0);
    assert.deepEqual((await b.mine()).progress, []);
    await study("full_study", 55, "1D8", 400);
    assert.deepEqual(await mine(), full.card);
    assert.deepEqual(await dice(), []);
    const repeated = await study("full_study", 1, "0");
    const row = progress(repeated.card, tome);
    assert.deepEqual([row.initialReads, row.fullStudies, repeated.card.mythos], [1, 2, 46]);
    assert.equal((await sanity()).dayLoss, 5);
  });

  await t.test("NPC 临时施法免首次 POW；仅 KP 操作，透支确认后并发重试只付一次", async () => {
    const { base, api, dice } = await open(await investigator());
    const npcs = base + "/npcs",
      path = api + "/npc-cast";
    const incomplete = await req(npcs, kp, { name: "无资源档案" }, 201);
    const npc = await req(npcs, kp, { name: "无名访客", hp: 10, hpMax: 10, mp: 2, san: 40 }, 201);
    const cast = {
      operationId: randomUUID(),
      npcId: npc.id,
      version: npc.version,
      mpSpend: 5,
      hpCost: 1,
      sanCost: "1D6",
    };
    await req(path, player, cast, 403);
    await req(path, observer, cast, 403);
    await req(path, kp, { ...cast, operationId: randomUUID(), npcId: incomplete.id }, 400);
    await req(path, kp, cast, 400);
    assert.deepEqual(await dice(), []);
    const confirmed = { ...cast, operationId: randomUUID(), confirmOverflow: true };
    const [one, two] = await Promise.all([req(path, kp, confirmed), req(path, kp, confirmed)]);
    assert.deepEqual(one, two);
    assert.deepEqual([one.hp, one.mp, one.version, one.effective], [6, 0, npc.version + 1, true]);
    assert.ok(one.sanLoss >= 1 && one.sanLoss <= 6);
    assert.equal(one.san, 40 - one.sanLoss);
    await req(path, kp, { ...confirmed, operationId: randomUUID() }, 409);
    const current = (await req(npcs, kp)).find((n: { id: string }) => n.id === npc.id);
    assert.deepEqual(
      [current.hp, current.mp, current.san, current.version],
      [6, 0, one.san, one.version],
    );
    const records = await dice();
    assert.equal(records.length, 1);
    const roll = `/dice/rolls/${records[0]._id}`;
    const fee = await req(roll, kp);
    assert.deepEqual([fee.visibility, fee.total], ["private", one.sanLoss]);
    await req(roll, observer, undefined, 404);
    await req(roll, player, undefined, 404);
  });

  await t.test("战斗中调查员与 NPC 施法同步 HP；并发裁定或扣款被拒时不残留费用", async () => {
    const cid = await investigator();
    const { base, api, mine, cmd, grant } = await open(cid);
    const npc = await req(
      base + "/npcs",
      kp,
      { name: "看守", hp: 10, hpMax: 10, mp: 2, san: 40, stats: { DEX: 40, CON: 50 } },
      201,
    );
    const path = base + "/combat";
    const target = `investigator:${cid}`;
    const view = async () => (await req(path, kp)).combat;
    const hp = async (key: string) =>
      (await view()).actors.find((actor: { key: string }) => actor.key === key).hp;
    await grant();
    await req(path + "/start", kp, {
      operationId: randomUUID(),
      mode: "narrative",
      members: [
        { kind: "investigator", id: cid, side: "A" },
        { kind: "npc", id: npc.id, side: "B" },
      ],
    });
    await req(api + "/cast", kp, { ...(await cmd()), ...free, hpCost: 2, decision: "success" });
    assert.equal(await hp(target), 7);
    assert.equal((await mine()).hp, 7);
    await req(api + "/npc-cast", kp, {
      operationId: randomUUID(),
      npcId: npc.id,
      version: npc.version,
      mpSpend: 0,
      hpCost: 3,
      sanCost: "0",
    });
    assert.equal(await hp(`npc:${npc.id}`), 7);
    const { combatId, version } = await view();
    const cast = { ...(await cmd()), ...free, hpCost: 1, sanCost: "2" };
    const ruling = {
      operationId: randomUUID(),
      combatId,
      version,
      action: "adjust",
      changes: { hp: 4 },
      target,
      reason: "受击",
    };
    const post = (url: string, payload: object) =>
      app.inject({
        url: "/api/v1" + url,
        method: "POST",
        headers: { authorization: `Bearer ${kp.token}` },
        payload,
      });
    const [payment, adjustment] = await Promise.all([
      post(api + "/cast", cast),
      post(path + "/commands", ruling),
    ]);
    assert.ok([200, 409].includes(payment.statusCode), payment.body);
    assert.ok([200, 409].includes(adjustment.statusCode), adjustment.body);
    assert.ok(payment.statusCode === 200 || adjustment.statusCode === 200);
    const current = await mine();
    const charged = payment.statusCode === 200;
    assert.equal(current.san, charged ? 60 : 62);
    assert.equal(progress(current).attempts, charged ? 2 : 1);
    // KP 指定的是绝对值；若两次请求均成功，施法先提交，随后才允许按新值裁定。
    assert.equal(current.hp, adjustment.statusCode === 200 ? 4 : 6);
    assert.equal(await hp(target), current.hp);
    if (charged) assert.deepEqual(await req(api + "/cast", kp, cast), payment.json().data);
    assert.deepEqual(await mine(), current);
  });
});
