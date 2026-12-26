import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { strFromU8, unzipSync } from "fflate";
import { buildApp } from "../src/app.js";
import type { Card, Scenario } from "../src/coc7/api.js";
import type { MythosEntry, MythosSheet } from "../src/coc7/mythos-schema.js";
import { profileSchema } from "../src/coc7/rules.js";
import { frozenMythosSheets } from "../src/coc7/snapshot.js";
import { hashPassword, type UserDoc } from "../src/platform/accounts.js";
import type { DiceRollDoc } from "../src/platform/dice/index.js";

type Who = { token: string; user: { id: string } };
test("CoC7：神话资料的结团封存、归档受众与退改隔离", { timeout: 120000 }, async (t) => {
  const dbName = "triangle_mythos_archive_" + randomUUID().replaceAll("-", "");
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
  const cards = db.collection<Card>("coc7Characters");
  const scenarios = db.collection<Scenario>("coc7Scenarios");
  const req = (method: "POST" | "GET", path: string, who?: Who, payload?: object) =>
    app.inject({
      method,
      url: "/api/v1" + path,
      headers: who ? { authorization: "Bearer " + who.token } : {},
      ...(payload === undefined ? {} : { payload }),
    });
  const data = (r: Awaited<ReturnType<typeof req>>, status = 200) => {
    assert.equal(r.statusCode, status, r.body);
    return r.json().data;
  };
  const post = async (path: string, who: Who, body?: object, status = 200) =>
    data(await req("POST", path, who, body), status);
  const password = "Archive-test-3897!";
  const passwordHash = await hashPassword(password);
  async function account(displayName: string, role: UserDoc["role"]): Promise<Who> {
    const email = randomUUID() + "@archive.test";
    await db.collection<UserDoc>("users").insertOne({
      _id: randomUUID(),
      email,
      displayName,
      role,
      passwordHash,
      createdAt: new Date(),
    });
    return data(await req("POST", "/auth/login", undefined, { email, password }));
  }
  const kp = await account("本桌守密人", "gm"),
    observer = await account("旁观者", "gm"),
    first = await account("甲调查员", "player"),
    second = await account("乙调查员", "player");
  const { id } = await post("/coc7/scenarios", kp, { title: "书塔", capacity: 2 }, 201);
  const path = `/coc7/scenarios/${id}`;
  const get = async (suffix: string, who: Who) => data(await req("GET", path + suffix, who));
  async function enroll(who: Who, name: string) {
    const batch = await post("/coc7/generation-batches", who, undefined, 201);
    const card = await post(
      "/coc7/characters",
      who,
      {
        batchId: batch.id,
        method: "random",
        choice: 0,
        profile: { name, age: 25, occupationId: "occ-2" },
      },
      201,
    );
    await post(path + "/join", who, { characterId: card.id });
    await post(`${path}/reviews/${who.user.id}`, kp, {
      characterId: card.id,
      cardVersion: card.version,
      decision: "approved",
    });
    return card;
  }
  const a = await enroll(first, "抄写员"),
    b = await enroll(second, "巡夜人");
  await post(path + "/start", kp);
  const spell: MythosEntry = {
    id: randomUUID(),
    kind: "spell",
    name: "退散祝词<script>1</script>",
    category: "咒术&仪式",
    time: "3 分钟",
    summary: "<img onerror='1'>",
    mpSpend: 6,
    hpCost: 0,
    powCost: 2,
    sanCost: "1D6",
  };
  const prior: MythosEntry = { id: randomUUID(), kind: "spell", name: "旧日之声" };
  const tome: MythosEntry = {
    id: randomUUID(),
    kind: "tome",
    name: "无名祭祀书",
    cmiInitial: 5,
    cmiFull: 10,
    mythosRating: 15,
  };
  const progress = {
    entryId: spell.id,
    verified: true,
    mastered: true,
    attempts: 1,
    initialReads: 0,
    fullStudies: 0,
  };
  const secret = {
    characterId: a.id,
    entryId: spell.id,
    trueName: "伊波恩之缚",
    hiddenCost: "隐藏扣款",
    backlash: "秘密反噬",
    notes: "秘密备注",
  };
  const other = randomUUID();
  // Animal trainer: EDU × 2 + POW × 2. A sacrifice reduces current POW, not the
  // creation-time budget already spent on these three occupation skills (180 vs 140).
  const occupationSkills = ["right-38", "right-28", "right-35"];
  const profile = profileSchema.parse({
    name: "抄写员",
    age: 25,
    occupationId: "occ-236",
    occupationSkills,
    skills: occupationSkills.map((id) => ({ id, occupation: 60 })),
  });
  await cards.updateOne(
    { _id: a.id },
    {
      $set: {
        profile,
        "stats.EDU": 40,
        "stats.POW": 30,
        _creationPow: 50,
        mythos: [spell, prior],
        _mythosVerified: [prior.id],
        _mythos: { [id]: [progress], [other]: [{ ...progress, attempts: 77 }] },
      },
    },
  );
  await cards.updateOne({ _id: b.id }, { $set: { mythos: [tome] } });
  await scenarios.updateOne({ _id: id }, { $set: { _mythosSecrets: [secret] } });
  const hidden = /伊波恩之缚|隐藏扣款|秘密反噬|秘密备注|_mythos|私密费用骰/;
  const library = /退散祝词|无名祭祀书|旧日之声|秘传与典籍/;
  const zip = async (who: Who) => {
    const r = await req("GET", path + "/archive", who);
    assert.equal(r.statusCode, 200);
    const files = unzipSync(r.rawPayload);
    for (const bytes of Object.values(files)) assert.doesNotMatch(strFromU8(bytes), hidden);
    return strFromU8(files["index.html"]);
  };
  const sheets = async (who: Who): Promise<MythosSheet[]> => (await get("/mythos", who)).cards;
  const checkRoom = async (...readers: Who[]) => {
    for (const who of readers) {
      const room = JSON.stringify(await get("/room", who));
      assert.doesNotMatch(room, library);
      assert.doesNotMatch(room, hidden);
    }
  };

  await t.test("进行中不在通用卡、房间或 ZIP 展示条目；退改保留已知内容及防篡改标志", async () => {
    const source = data(await req("GET", `/coc7/characters/${a.id}`, first));
    assert.equal(source.budget.occupationMax, 180);
    assert.equal(source.budget.occupation, 180);
    assert.ok(!("_creationPow" in source));
    assert.doesNotMatch(JSON.stringify(source), library);
    assert.doesNotMatch(JSON.stringify(source), hidden);
    await checkRoom(kp, first, second, observer);
    assert.doesNotMatch(await zip(kp), library);
    const next = await post("/coc7/scenarios", observer, { title: "第二桌", capacity: 2 }, 201);
    const url = `/coc7/scenarios/${next.id}`;
    await post(url + "/join", first, { characterId: a.id });
    const reviewed = await post(`${url}/reviews/${first.user.id}`, observer, {
      characterId: a.id,
      cardVersion: source.version,
      decision: "changes_requested",
      note: "请改名",
    });
    const revised = await post(url + "/resubmit", first, {
      version: reviewed.version,
      characterId: a.id,
      cardVersion: source.version,
      profile: { ...source.profile, name: "退改副本" },
    });
    const copyId = revised.participants[0].characterId;
    assert.notEqual(copyId, a.id);
    const copy = (await cards.findOne({ _id: copyId }))!;
    assert.equal(copy._creationPow, 50);
    assert.equal(copy.stats.POW, 30);
    assert.equal(
      data(await req("GET", `/coc7/characters/${copyId}`, first)).budget.occupationMax,
      180,
    );
    assert.deepEqual(copy.mythos, [spell, prior]);
    assert.deepEqual(copy._mythosVerified, [spell.id, prior.id]);
    assert.equal(copy._mythos, undefined);
    assert.doesNotMatch(JSON.stringify(copy), /伊波恩之缚|隐藏扣款|秘密反噬|秘密备注/);
    await post(url + "/leave", first, { characterId: copyId, version: revised.version });
    const book = `/coc7/characters/${copyId}/mythos`;
    assert.deepEqual(data(await req("GET", book, first)).progress, []);
    const changed = await req("POST", book, first, {
      operationId: randomUUID(),
      version: copy.version,
      action: "save",
      entryId: spell.id,
      entry: { ...spell, mpSpend: 0 },
    });
    assert.equal(changed.statusCode, 409, changed.body);
    assert.equal(changed.json().error.code, "COC_MYTHOS_CONFLICT");
    assert.deepEqual((await cards.findOne({ _id: copyId }))?.mythos, [spell, prior]);
  });

  await t.test("NPC 施法预约阻止封存，释放后只补投本桌私密费用骰", async () => {
    await scenarios.updateOne(
      { _id: id },
      { $set: { _mythosBusy: randomUUID() }, $inc: { _recoveryEpoch: 1 } },
    );
    const blocked = await req("POST", path + "/end", kp);
    assert.equal(blocked.json().error.code, "COC_END_PENDING", blocked.body);
    assert.equal((await scenarios.findOne({ _id: id }))?.status, "active");
    await scenarios.updateOne({ _id: id }, { $unset: { _mythosBusy: "" } });
    const draft = (tableId: string): DiceRollDoc => ({
      _id: randomUUID(),
      module: "coc7",
      kind: "roll",
      tableId,
      actorId: kp.user.id,
      purpose: "私密费用骰",
      visibility: "private",
      expression: "1",
      total: 1,
      modifier: 1,
      terms: [],
      createdAt: new Date(),
    });
    const here = draft(id),
      there = draft(other);
    const npcs = db.collection<{ _id: string; scenarioId: string; _pendingDice: DiceRollDoc[] }>(
      "coc7Npcs",
    );
    await npcs.insertMany(
      [here, there].map((d) => ({ _id: randomUUID(), scenarioId: d.tableId!, _pendingDice: [d] })),
    );
    await post(path + "/end", kp);
    assert.deepEqual((await npcs.findOne({ scenarioId: id }))?._pendingDice, []);
    assert.deepEqual((await npcs.findOne({ scenarioId: other }))?._pendingDice, [there]);
    const dice = db.collection<DiceRollDoc>("diceRolls");
    assert.equal(await dice.countDocuments({ _id: here._id }), 1);
    assert.equal(await dice.countDocuments({ _id: there._id }), 0);
  });

  await t.test("只冻结本桌进度，活卡改写不影响历史；KP 机密不混入神话快照", async () => {
    const closed = (await scenarios.findOne({ _id: id }))!;
    assert.equal(closed.status, "completed");
    const stored = closed._snapshot!.cards.find((c) => c.id === a.id)!._mythosSnapshot!;
    assert.deepEqual(stored.entries, [spell, prior]);
    assert.deepEqual(stored.progress, [progress]);
    assert.doesNotMatch(JSON.stringify(stored), hidden);
    assert.deepEqual(closed._mythosSecrets, [secret]);
    // A field added by a different writer must not survive the read-side allowlist.
    await scenarios.updateOne(
      { _id: id, "_snapshot.cards.id": a.id },
      { $set: { "_snapshot.cards.$._mythosSnapshot.entries.0.trueName": secret.trueName } },
    );
    await cards.updateOne(
      { _id: a.id },
      {
        $set: { "profile.name": "活卡改名", mythos: [{ ...spell, name: "活卡新咒" }] },
        $unset: { _mythos: "" },
      },
    );
    await checkRoom(kp, first, second);
    const refused = await req("GET", path + "/room", observer);
    assert.equal(refused.statusCode, 403);
    assert.equal(refused.json().error.code, "COC_ROOM");
    assert.deepEqual(await sheets(first), [stored]);
    assert.deepEqual(
      (await sheets(second)).map((c) => c.characterId),
      [b.id],
    );
    assert.equal((await sheets(kp)).length, 2);
    assert.equal((await req("GET", path + "/mythos", observer)).statusCode, 403);
    assert.deepEqual((await get("/mythos/secrets", kp)).secrets, [secret]);
    for (const who of [first, second, observer])
      assert.equal((await req("GET", path + "/mythos/secrets", who)).statusCode, 403);
    stored.characterId = b.id;
    assert.deepEqual(frozenMythosSheets(closed, first.user.id), []);
  });

  await t.test(
    "ZIP 按卡主与实际守密人展示冻结条目，保留零费用、转义 HTML；文本仍只含消息",
    async () => {
      for (const suffix of ["/archive", "/export"]) {
        const refused = await req("GET", path + suffix, observer);
        assert.equal(refused.statusCode, 403, suffix);
        assert.equal(refused.json().error.code, "COC_ROOM");
      }
      for (const who of [kp, first, second]) {
        const body = await zip(who);
        assert.doesNotMatch(body, /活卡|<script>|<img onerror|attempts|mastered|verified/);
        assert.equal(body.includes("退散祝词"), who === kp || who === first);
        assert.equal(body.includes("无名祭祀书"), who === kp || who === second);
        if (who === kp || who === first) {
          assert.match(body, /退散祝词&lt;script&gt;1&lt;\/script&gt;/);
          assert.match(body, /咒术&amp;仪式/);
          assert.match(body, /&lt;img onerror=&#39;1&#39;&gt;/);
          assert.match(body, /HP：0/);
        }
        if (who === kp || who === second) assert.match(body, /神话评级：15/);
        const text = await req("GET", path + "/export", who);
        assert.equal(text.statusCode, 200);
        assert.doesNotMatch(text.body, library);
        assert.doesNotMatch(text.body, hidden);
      }
    },
  );

  await t.test("旧桌无神话快照，不追读活卡或在 ZIP 增加空栏", async () => {
    await scenarios.updateOne(
      { _id: id },
      { $unset: { "_snapshot.cards.$[]._mythosSnapshot": "", _mythosSecrets: "" } },
    );
    for (const who of [first, kp]) {
      assert.deepEqual(await sheets(who), []);
      const body = await zip(who);
      assert.doesNotMatch(body, library);
      assert.doesNotMatch(body, /活卡/);
    }
    assert.deepEqual((await get("/mythos/secrets", kp)).secrets, []);
  });
});
