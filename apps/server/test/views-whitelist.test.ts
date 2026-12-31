import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";
import { buildApp } from "../src/app.js";
import diceChat from "../../../examples/modules/dice-chat/index.js";
import { hashPassword } from "../src/platform/accounts.js";
import { qualityIds } from "../src/ta/domain.js";
import { data, fakeUrl, startCandidate } from "./fixtures/music-candidate.js";
import { command } from "./fixtures/music-client.js";
import ExcelJS from "exceljs";

/** A CoC7 sheet in the layout the importer reads, without APP, occupation and Luck. */
async function sheetWithGaps() {
  const w = new ExcelJS.Workbook(),
    s = w.addWorksheet("人物卡");
  for (const [cell, value] of Object.entries({
    B3: "姓名",
    I3: "力量\nSTR",
    L3: "敏捷\nDEX",
    C3: "艾达·怀特",
    C5: "星空侦探",
    C6: 25,
    F6: "女",
    F4: "1920年代",
    C7: "阿卡姆",
    C8: "波士顿",
    J3: 50,
    J5: 60,
    J7: 60,
    M3: 50,
    M7: 70,
    P3: 60,
    P5: 70,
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
  }))
    s.getCell(cell).value = value as any;
  return Buffer.from(await w.xlsx.writeBuffer());
}

// Views are field whitelists (R3): a field added to a stored document reaches no client until a
// view lists it. After full flows in both modules and the platform, every stored document (and
// every nested part a view projects) gains a field no view lists; then every GET route the
// served contract publishes is read, by every kind of reader, and the field must never appear.
const mongoUri = process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017/triangle_agency";
const TOKEN = "zzLeakCanary";

/** A blank 96×160 RGBA PNG: a token sheet of 32 px frames. */
function sheetPng() {
  const chunk = (type: string, body: Buffer) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(body.length, 0);
    head.write(type, 4, "latin1");
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])) >>> 0, 0);
    return Buffer.concat([head, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(96, 0);
  ihdr.writeUInt32BE(160, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  const raw = Buffer.alloc(160 * (1 + 96 * 4));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// Only the first resource in this fixture is a map. Do not add a setup to the private NPC.
const studioPaths = [
  "chapters.$[]",
  "library.$[]",
  "library.0.setup",
  "library.0.setup.scenes.$[]",
  "library.0.setup.scenes.$[].pawns.$[]",
  "library.0.setup.slots.$[]",
  "library.0.setup.events.$[]",
  "library.0.setup.events.$[].audience",
  "library.0.setup.events.$[].triggers.$[]",
  "library.0.setup.events.$[].steps.$[]",
  "library.0.setup.events.0.steps.0.action",
  "library.0.setup.variables.$[]",
];
/** Nested parts of stored documents that views project; `$[]` marks every item of a list. */
const nested: Record<string, string[]> = {
  taBranches: ["site"],
  characters: [
    "qualities.empathy",
    "abilities.$[]",
    "growthEvents.$[]",
    "peekReads.$[]",
    "workLife",
  ],
  missions: [
    "settlementPlan",
    "settlementPlan.approval",
    "settlementPlan.awards.$[]",
    "settlementReview",
  ],
  messages: ["roll", "roll.adjustments.$[]"],
  coc7Characters: [
    "profile",
    "profile.skills.$[]",
    "stats",
    "resources",
    "resourceHistory.$[]",
    "portrait",
    "mythos.$[]",
  ],
  coc7Scenarios: [
    "participants.$[]",
    "participants.$[].review",
    "_studio",
    "_studioOps.$[]",
    "_studioNpcs.$[]",
    "_studioClues.$[]",
    "_studioClues.$[].recipients.$[]",
    "_mythosSecrets.$[]",
    "_chase",
    "_chase.units.$[]",
    "_chase.units.$[].driver",
    "_chase.nodes.$[]",
  ],
  coc7Messages: ["roll"],
  coc7OpposedChecks: ["first", "second"],
  coc7Whispers: [],
  coc7Npcs: ["skills.$[]", "weapons.$[]"],
  coc7ImportPreviews: ["profile", "profile.skills.$[]", "stats", "missing.$[]"],
  coc7Combats: ["actors.$[]", "actors.$[].weapons.$[]"],
  internalMail: ["sender", "recipients.$[]"],
  announcements: ["author"],
  notifications: ["actor"],
  diceRolls: ["terms.$[]", "faces.$[]"],
  "dice-chatSheets": ["values", "values.items.$[]", "values.luck", "computed"],
  "dice-chatSheetSnapshots": ["values", "values.items.$[]", "computed"],
  "dice-chatTemplates": ["widgets.$[]"],
  "dice-chatTableTemplates": ["widgets.$[]"],
  "dice-chatCustomSheets": ["values", "values.hp", "values.bag.$[]"],
  characterPacks: ["info"],
  diceBridgeJobs: ["message"],
  tableBoardObjects: ["data"],
  scenarioDrafts: studioPaths,
  scenarioReleases: studioPaths,
  genericTables: ["scenario"],
  tableTacticalMaps: ["events.definitions.$[]", "events.runs.$[]", "events.runs.$[].stepStatus"],
};
/** GET routes that hand out no JSON view of stored documents, and why. */
const exempt: Record<string, string> = {
  "/character-packs/{id}": "validated ZIP bytes, not a JSON view",
  "/coc7/characters/{id}/portrait": "image bytes",
  "/coc7/scenarios/{id}/images/{messageId}": "image bytes",
  "/ta/media/{id}": "image bytes",
  "/themes/{id}/files/{name}": "a theme's file, read from its folder",
  "/coc7/scenarios/{id}/music/tracks/{trackId}/source": "asks the external music provider",
};

// Default instances deliberately omit the candidate routes, so exercise their GETs separately.
test("music candidate: GET whitelists exclude private table, account and listener fields", async (t) => {
  const { actor, db, investigation, mock } = await startCandidate(t);
  const host = await actor("keeper");
  const player = await actor("listener");
  const id = await investigation(host.id, [player.id]);
  const controls = host.at(id),
    reader = player.at(id);
  mock.connected.set(host.id, TOKEN);
  mock.permitted.set(player.id, TOKEN);
  data(await controls.command(command(0, "add", { input: "123", title: "fixture" })));
  data(await controls.consent(command(1, "bind", { provider: "fixture" })));
  data(await controls.command(command(2, "play")));
  const records = (name: string) => db.collection<{ _id: string } & Record<string, unknown>>(name);
  await records("coc7MusicAccounts").insertOne({
    _id: host.id,
    revision: TOKEN,
    nickname: TOKEN,
    encrypted: { data: TOKEN },
  });
  await records("coc7Music").updateOne(
    { _id: id },
    {
      $set: { [TOKEN]: TOKEN, [`tracks.0.${TOKEN}`]: TOKEN, [`binding.${TOKEN}`]: TOKEN },
    },
  );
  const current = data(await reader.read());
  const old = `/coc7/scenarios/${id}/music`;
  const legacy = data(await player.request("GET", old));
  const source = data(await reader.source(current.currentId));
  assert.equal(legacy.sourceRevision, current.sourceRevision);
  assert.equal(source.sourceRevision, current.sourceRevision);
  assert.equal(source.url, fakeUrl);
  const views = [
    current,
    legacy,
    data(await controls.queue()),
    data(await controls.binding()),
    data(await host.accounts()),
    data(await player.accounts()),
  ];
  assert.ok(!JSON.stringify([...views, source]).includes(TOKEN));
  assert.doesNotMatch(
    JSON.stringify(views),
    /audio\.invalid|_ops|hostTerm|moduleRevision|accountRevision/,
  );
  data(await controls.consent(command(3, "unbind")));
  const revoked = data(await reader.read(3));
  assert.notEqual(revoked.sourceRevision, current.sourceRevision);
  assert.equal(data(await host.request("GET", old)).sourceRevision, revoked.sourceRevision);
});

test(
  "对外视图是字段白名单：存储里新增的字段不会出现在任何读取接口",
  { timeout: 180000 },
  async (t) => {
    const dbName = "triangle_views_" + randomUUID().replaceAll("-", "");
    // With a module on the platform's generic table flow installed, for its table views.
    const { app, db } = await buildApp({
      mongoUri,
      dbName,
      logger: false,
      taOpenHeadquarters: true,
      installed: [diceChat],
    });
    t.after(async () => {
      try {
        assert.match(db.databaseName, /^triangle_views_[a-f0-9]{32}$/);
        await db.dropDatabase();
      } finally {
        await app.close();
      }
    });
    const req = (method: string, path: string, token?: string, payload?: unknown) =>
      app.inject({
        method: method as "GET",
        url: "/api/v1" + path,
        headers: token ? { authorization: "Bearer " + token } : {},
        ...(payload === undefined ? {} : { payload: payload as object }),
      });
    const data = (r: Awaited<ReturnType<typeof req>>, status = 200) => {
      assert.equal(r.statusCode, status, r.body);
      return r.json().data;
    };

    // Accounts: a platform GM (TA GM, CoC7 keeper) and two players.
    const password = "views-whitelist-password";
    await db.collection("users").insertOne({
      _id: randomUUID() as any,
      email: "gm@views.test",
      displayName: "白名单总经理",
      role: "gm",
      passwordHash: await hashPassword(password),
      createdAt: new Date(),
    });
    const gm = data(
      await req("POST", "/auth/login", undefined, { email: "gm@views.test", password }),
    );
    const [a, b] = await Promise.all(
      ["a", "b"].map(async (n) =>
        data(
          await req("POST", "/auth/register", undefined, {
            email: n + "@views.test",
            displayName: "特工" + n,
            password,
          }),
          201,
        ),
      ),
    );

    data(
      await req("PUT", "/ta/branches/hq", gm.token, {
        name: "总公司",
        version: 0,
        site: {
          headline: "总部",
          intro: "欢迎",
          description: "首页",
          about: "介绍",
          accent: "#aa1122",
          cover: null,
        },
      }),
    );
    // Triangle Agency: cards, one mission settled with reports, one under way with a room.
    const qualities = Object.fromEntries(
      qualityIds.map((id) => {
        const value = ["empathy", "presence", "attentiveness"].includes(id) ? 3 : 0;
        return [id, { current: value, max: value }];
      }),
    );
    for (const agent of [a, b]) {
      const card = data(await req("GET", "/ta/characters/me", agent.token));
      data(
        await req("PATCH", "/ta/characters/me", agent.token, {
          version: card.version,
          anomaly: "whisper",
          reality: "caretaker",
          competency: "pr",
          qualities,
        }),
      );
    }
    // Growth on the work-life track and a penalised peek leave their records on the card.
    const before = data(await req("GET", "/ta/characters/me", a.token));
    data(
      await req("POST", `/ta/gm/characters/${before.id}/work-life/time`, gm.token, {
        version: before.version,
        availableTime: 1,
        operationId: randomUUID(),
      }),
    );
    data(
      await req("POST", "/ta/characters/me/work-life/mark", a.token, {
        track: "anomaly",
        position: 1,
        version: before.version + 1,
        operationId: randomUUID(),
      }),
    );
    data(
      await req("POST", "/ta/documents/D4/peek", a.token, {
        operationId: randomUUID(),
        expectedCount: 0,
      }),
    );
    const mission = async (code: string) =>
      data(
        await req("POST", "/ta/missions", gm.token, {
          code,
          name: "白名单任务 " + code,
          type: "retrieval",
          scheduledAt: new Date().toISOString(),
          summary: "视图白名单验证",
          capacity: 2,
          gmNotes: "总经理备注",
        }),
        201,
      );
    const settled = await mission("VIEWS-001"),
      running = await mission("VIEWS-002");
    for (const m of [settled, running]) {
      for (const agent of [a, b]) data(await req("POST", `/ta/missions/${m.id}/join`, agent.token));
      data(await req("POST", `/ta/missions/${m.id}/start`, gm.token));
      data(
        await req("POST", `/ta/rooms/${m.id}/messages`, a.token, { kind: "text", text: "收到" }),
        201,
      );
      const card = data(await req("GET", "/ta/characters/me", a.token));
      const ability = card.abilities.find((x: { quality: string }) => x.quality === "empathy");
      const roll = data(
        await req("POST", `/ta/rooms/${m.id}/rolls`, a.token, {
          purpose: "ability",
          abilityId: ability.id,
          label: "白名单检定",
        }),
        201,
      );
      const die = roll.roll.dice.findIndex((face: number) => face !== 3);
      if (die >= 0)
        data(
          await req("POST", `/ta/rooms/${m.id}/rolls/${roll.id}/adjust`, a.token, {
            dieIndex: die,
          }),
        );
      data(await req("PATCH", `/ta/rooms/${m.id}/chaos`, gm.token, { value: 4, reason: "验证" }));
    }
    data(await req("POST", `/ta/missions/${settled.id}/complete`, gm.token));
    for (const agent of [a, b])
      data(
        await req("PUT", `/ta/missions/${settled.id}/reports/me`, agent.token, {
          outcome: "captured",
          alias: "白名单",
          behavior: "行为",
          focus: "焦点",
          domain: "域界",
          reportedChaos: 4,
          looseEnds: 0,
          objectives: [],
          narrative: "记录",
        }),
      );
    for (const agent of [a, b])
      data(
        await req("PATCH", `/ta/missions/${settled.id}/reports/${agent.user.id}/review`, gm.token, {
          status: "approved",
        }),
      );
    data(
      await req("POST", `/ta/missions/${settled.id}/finalize`, gm.token, {
        outcome: "captured",
        reportQuality: "complete",
        finalGrade: "A",
        additionalAwards: [],
      }),
    );
    // A settlement a temporary GM submitted, and one a platform GM sent back, as stored.
    const missions = db.collection<any>("missions");
    const paid = await missions.findOne({ _id: settled.id });
    const pending = {
      ...paid,
      _id: randomUUID(),
      code: "VIEWS-003",
      status: "awaiting_reports",
      settlementPlan: {
        ...paid.settlementPlan,
        approval: { status: "pending", submittedBy: a.user.id, submittedAt: new Date() },
      },
    };
    await missions.insertOne(pending);
    await missions.updateOne(
      { _id: running.id },
      {
        $set: {
          settlementReview: {
            status: "rejected",
            note: "退回",
            reviewedBy: gm.user.id,
            reviewedAt: new Date(),
          },
        },
      },
    );
    const boundary = "views-boundary";
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j8B8AAAAASUVORK5CYII=",
      "base64",
    );
    const multipart = (field = "file") =>
      Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="${field}"; filename="x.png"\r\nContent-Type: image/png\r\n\r\n`,
        ),
        png,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]);
    const upload = (url: string, token: string) =>
      app.inject({
        method: "POST",
        url: "/api/v1" + url,
        headers: {
          authorization: "Bearer " + token,
          "content-type": `multipart/form-data; boundary=${boundary}`,
        },
        payload: multipart(),
      });
    const media = data(await upload(`/ta/media?purpose=chat&roomId=${running.id}`, a.token), 201);
    data(
      await req("POST", `/ta/rooms/${running.id}/messages`, a.token, {
        kind: "image",
        mediaId: media.id,
        text: "",
      }),
      201,
    );

    // CoC7: an investigator in a running scenario with chat, rolls, an NPC, a whisper, combat.
    const batch = data(await req("POST", "/coc7/generation-batches", a.token), 201);
    const card = data(
      await req("POST", "/coc7/characters", a.token, {
        batchId: batch.id,
        choice: 0,
        method: "random",
        profile: { name: "白名单调查员", age: 27, occupationId: "occ-2" },
      }),
      201,
    );
    data(await upload(`/coc7/characters/${card.id}/portrait`, a.token), 201);
    const cocDraft = data(
      await req("POST", "/scenario-studio", gm.token, {
        module: "coc7",
        title: "调查手册",
        library: [
          { id: "npc.staff", kind: "人物", name: "管家", detail: "幕后身份" },
          { id: "$letter", kind: "线索", name: "密函", detail: "仅交给收信人" },
        ],
        chapters: [
          {
            id: randomUUID(),
            title: "庄园",
            text: "进入庄园。",
            hostNotes: "私稿",
            resources: ["npc.staff", "$letter"],
          },
        ],
      }),
      201,
    );
    const cocRelease = data(
      await req("POST", `/scenario-studio/${cocDraft.id}/releases`, gm.token, {
        revision: cocDraft.revision,
      }),
    );
    const scenario = data(
      await req("POST", "/coc7/scenarios", gm.token, {
        title: "白名单剧本",
        scenarioReleaseId: cocRelease.id,
        operationId: randomUUID(),
        summary: "",
        keeperNotes: "守密人真相",
        era: "1920s",
        scheduledAt: "",
        capacity: 2,
        pointBuy: false,
        pointCap: null,
        recommendation: "",
      }),
      201,
    );
    const sp = `/coc7/scenarios/${scenario.id}`;
    data(await req("POST", sp + "/join", a.token, { characterId: card.id }));
    data(
      await req("POST", `${sp}/reviews/${a.user.id}`, gm.token, {
        decision: "approved",
        characterId: card.id,
        cardVersion: (await req("GET", "/coc7/characters/" + card.id, a.token)).json().data.version,
        note: "",
      }),
    );
    data(await req("POST", sp + "/start", gm.token));
    data(
      await req("POST", sp + "/chase/start", gm.token, {
        operationId: randomUUID(),
        mode: "guided",
        finish: 6,
        nodes: [{ at: 4, kind: "hazard", label: "急弯" }],
        units: [
          {
            id: randomUUID(),
            side: "escape",
            label: "先行",
            kind: "foot",
            driver: `investigator:${card.id}`,
            passengers: [],
            position: 1,
            mov: 8,
            dex: 50,
            skill: "con",
          },
        ],
      }),
    );
    const entryId = randomUUID();
    data(
      await req("POST", sp + "/mythos/entries", gm.token, {
        operationId: randomUUID(),
        action: "grant",
        characterId: card.id,
        entryId,
        version: data(await req("GET", `/coc7/characters/${card.id}`, a.token)).version,
        entry: { id: entryId, kind: "spell", name: "公开俗名" },
      }),
    );
    data(
      await req("POST", sp + "/mythos/secrets", gm.token, {
        operationId: randomUUID(),
        characterId: card.id,
        entryId,
        trueName: "仅限本桌守密人",
      }),
    );
    data(
      await req("POST", sp + "/opposed", gm.token, {
        operationId: randomUUID(),
        title: "推门",
        first: { type: "investigator", characterId: card.id, kind: "attribute", key: "STR" },
        second: { type: "environment", name: "门闩", target: 55 },
      }),
      201,
    );
    data(await req("POST", sp + "/messages", a.token, { content: "出发" }), 201);
    data(await upload(sp + "/images", a.token), 201);
    data(
      await req("POST", sp + "/rolls", a.token, { kind: "attribute", key: "STR", purpose: "推门" }),
      201,
    );
    const free = data(
      await req("POST", "/dice/rolls", a.token, {
        tableId: scenario.id,
        expression: "1d100",
        purpose: "侦查",
        visibility: "table",
      }),
      201,
    );
    const npc = data(
      await req("POST", sp + "/npcs", gm.token, {
        name: "管家",
        stats: { STR: 50, CON: 60, SIZ: 60, DEX: 30 },
        hp: 12,
        hpMax: 12,
        damageBonus: "0",
        skills: [{ name: "闪避", value: 30 }],
        weapons: [{ name: "棍棒", skill: "斗殴", value: 40, damage: "1D6" }],
      }),
      201,
    );
    const handbook = sp + "/studio/resources";
    const suggestions = sp + "/studio/suggestions";
    const version = data(await req("GET", `/tables/${scenario.id}/scenario`, gm.token)).version;
    data(
      await req("POST", sp + "/studio/npcs", gm.token, {
        version,
        operationId: randomUUID(),
        confirm: true,
        mode: "link",
        resourceId: "npc.staff",
        npcId: npc.id,
      }),
    );
    const { clueId } = data(
      await req("POST", sp + "/studio/clues", gm.token, {
        version,
        operationId: randomUUID(),
        confirm: true,
        resourceId: "$letter",
        audience: "private",
        recipientIds: [a.user.id],
      }),
    );
    data(
      await req("POST", `${sp}/npcs/${npc.id}/rolls`, gm.token, {
        kind: "attribute",
        key: "STR",
        purpose: "暗骰",
      }),
      201,
    );
    data(
      await req("POST", `${sp}/whispers/${gm.user.id}/messages`, a.token, {
        operationId: randomUUID(),
        content: "私下说",
      }),
      201,
    );
    const latest = data(await req("GET", "/coc7/characters/" + card.id, a.token));
    data(
      await req("PATCH", `/coc7/characters/${card.id}/resources`, gm.token, {
        version: latest.version,
        reason: "受伤",
        scenarioId: scenario.id,
        hp: Math.max(0, latest.resources.hp - 1),
        mp: latest.resources.mp,
        san: latest.resources.san,
        luck: latest.resources.luck,
      }),
    );
    const combat = data(
      await req("POST", sp + "/combat/start", gm.token, {
        operationId: randomUUID(),
        mode: "manual",
        members: [
          { kind: "investigator", id: card.id, side: "A" },
          { kind: "npc", id: npc.id, side: "B" },
        ],
      }),
    ).combat;

    // An import preview with values the sheet lacks.
    const xlsx = await sheetWithGaps();
    const preview = data(
      await app.inject({
        method: "POST",
        url: "/api/v1/coc7/imports?allowMissing=true",
        headers: {
          authorization: "Bearer " + a.token,
          "content-type": `multipart/form-data; boundary=${boundary}`,
        },
        payload: Buffer.concat([
          Buffer.from(
            `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="sheet.xlsx"\r\nContent-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet\r\n\r\n`,
          ),
          xlsx,
          Buffer.from(`\r\n--${boundary}--\r\n`),
        ]),
      }),
      201,
    );
    assert.ok(preview.missing.length > 0);

    // Platform: mail, an announcement, a grant.
    const mail = data(
      await req("POST", "/mail", gm.token, {
        operationId: randomUUID(),
        recipientIds: [a.user.id],
        subject: "白名单",
        body: "正文",
      }),
      201,
    );
    data(
      await req("POST", "/announcements", gm.token, {
        operationId: randomUUID(),
        title: "公告",
        content: "内容",
        level: "important",
      }),
      201,
    );
    data(await req("POST", "/grants", gm.token, { userId: b.user.id, module: "coc7" }), 201);

    // A public map description is not permission to read its template or the other resources.
    const mapCells = Array(25).fill(0);
    const hall = {
      id: "hall",
      name: "Hall",
      width: 5,
      height: 5,
      ground: mapCells,
      rugs: mapCells,
      objects: mapCells,
      props: mapCells,
      blocked: mapCells,
    };
    const publicMap = { id: "plan", kind: "地图", name: "大厅", detail: "走廊尽头" };
    const setup = {
      scenes: [
        {
          ...hall,
          pawns: [{ id: "guard", name: "看守", portrait: 0, x: 2, y: 2, hidden: true }],
        },
      ],
      slots: [{ id: "hero", name: "访客", scene: "hall", x: 1, y: 1 }],
      events: [
        {
          id: "backstage",
          title: "幕后",
          audience: { kind: "host" },
          triggers: [{ id: "manual", type: "manual" }],
          steps: [
            { id: "turn", kind: "tactical_action", action: { op: "face", id: "guard", facing: 2 } },
            { id: "note", kind: "presentation", text: "未公开的台词" },
          ],
        },
      ],
      variables: [{ id: "alert", name: "警戒", scope: "global", type: "int", initialValue: 0 }],
      utcOffsetMinutes: 480,
    };
    const draft = data(
      await req("POST", "/scenario-studio", gm.token, {
        module: "dice-chat",
        title: "白名单剧本",
        library: [
          { ...publicMap, setup, requires: ["tables.tactical-setup-v1"] },
          { id: "keeper", kind: "人物", name: "内应", detail: "未公开的身份" },
        ],
        chapters: [
          {
            id: randomUUID(),
            title: "第一章",
            text: "开场",
            hostNotes: "秘密",
            resources: [publicMap.id, "keeper"],
            publicResources: [publicMap.id],
          },
        ],
      }),
      201,
    );
    const release = data(
      await req("POST", `/scenario-studio/${draft.id}/releases`, gm.token, {
        revision: draft.revision,
      }),
    );
    const generic = data(
      await req("POST", "/tables", gm.token, {
        module: "dice-chat",
        title: "通用桌",
        scenarioReleaseId: release.id,
        password: "pw-1234",
      }),
      201,
    );
    const gt = "/tables/" + generic.id;
    const tacticalUrl = gt + "/tactical";
    const tactical = data(await req("GET", tacticalUrl, gm.token));
    data(
      await req("POST", tacticalUrl, gm.token, {
        version: tactical.version,
        action: { op: "settings", settings: { ...tactical.settings, enabled: true } },
      }),
    );
    const configuredTactical = data(await req("GET", tacticalUrl, gm.token));
    data(
      await req("POST", tacticalUrl, gm.token, {
        version: configuredTactical.version,
        action: { op: "publish", scenes: [hall] },
      }),
    );
    data(
      await req("PUT", gt + "/tactical-events", gm.token, {
        revision: 0,
        events: [
          {
            id: "public-event",
            title: "公开演出",
            audience: { kind: "table" },
            triggers: [{ id: "manual", type: "manual" }],
            steps: [{ id: "intro", kind: "presentation", text: "灯光亮起。" }],
          },
          {
            id: "untriggered-secret",
            title: "未触发的秘密事件",
            secretNotes: "主持人的内部备注",
            audience: { kind: "host" },
            triggers: [{ id: "manual", type: "manual" }],
            steps: [{ id: "secret", kind: "presentation", text: "只给主持人。" }],
          },
        ],
      }),
    );
    const variables = data(
      await req("PUT", gt + "/tactical-variables", gm.token, {
        revision: 1,
        utcOffsetMinutes: 480,
        variables: [
          { id: "clueCount", name: "线索数", scope: "global", type: "int", initialValue: 0 },
          {
            id: "doorOpen",
            name: "门开着",
            scope: "scene",
            scene: "hall",
            type: "boolean",
            initialValue: false,
          },
        ],
      }),
    );
    assert.equal(variables.globalValues.clueCount, 0);
    assert.equal(variables.utcOffsetMinutes, 480);
    assert.equal((await req("GET", gt + "/tactical-variables", a.token)).statusCode, 403);
    await db.collection("characterPacks").insertOne({
      _id: "sample-pack" as any,
      info: {
        id: "sample-pack",
        name: "白名单素材包",
        author: "示例",
        format: "AgencyOS",
        art: "pixel",
        license: "",
        redistributable: false,
        size: 1,
        sha256: "0".repeat(64),
      },
    });
    // A player's token catalog: one generated look, one uploaded sheet.
    const pawn = data(
      await req("POST", "/tokens", a.token, {
        kind: "generated",
        name: "白名单棋子",
        sprite: "mini1:0:1:0:0:1:1:8:3",
      }),
      201,
    );
    const sheetToken = data(
      await req("POST", "/tokens", a.token, {
        kind: "uploaded",
        name: "白名单上传",
        sprite: "data:image/png;base64," + sheetPng().toString("base64"),
      }),
      201,
    );
    // A rulebook of the table, written by its host.
    const rulebook = data(
      await req("POST", gt + "/rulebooks/markdown", gm.token, {
        title: "白名单规则书",
        markdown: "# 规则\n\n先掷骰。",
      }),
      201,
    );
    // A clue card and a stroke on the table's board.
    data(
      await req("POST", gt + "/board/ops", gm.token, {
        ops: [
          {
            op: "put",
            object: {
              id: randomUUID(),
              kind: "card",
              x: 0,
              y: 0,
              w: 200,
              h: 120,
              title: "白名单线索",
              body: "",
              color: "#fef3c7",
            },
          },
          {
            op: "put",
            object: {
              id: randomUUID(),
              kind: "stroke",
              x: 0,
              y: 0,
              points: [0, 0, 0.5, 10, 10, 0.5],
              pressure: false,
              color: "#1f2937",
              width: 2,
            },
          },
        ],
      }),
    );
    // A sheet of the sample module, brought to the table, with a row and a host's note.
    const sheet = data(
      await req("POST", "/sheets", a.token, {
        module: "dice-chat",
        kind: "character",
        name: "通用卡",
        values: { items: [{ name: "绳子", count: 1 }] },
      }),
      201,
    );
    data(await req("POST", gt + "/join", a.token, { password: "pw-1234", sheetId: sheet.id }));
    data(
      await req("PATCH", "/sheets/" + sheet.id, gm.token, { values: { hostNote: "主持人备注" } }),
    );
    data(await req("POST", gt + "/start", gm.token));
    const eventState = data(await req("GET", gt + "/tactical-events", gm.token));
    assert.equal(eventState.revision, 2);
    assert.equal(eventState.variables.globalValues.clueCount, 0);
    data(
      await req("POST", `${gt}/tactical-events/public-event/trigger`, gm.token, {
        revision: eventState.revision,
        triggerId: "manual",
      }),
    );
    const playerEvents = data(await req("GET", gt + "/tactical-events", a.token));
    assert.equal(playerEvents.runs[0].title, "公开演出");
    assert(!JSON.stringify(playerEvents).includes("未触发的秘密事件"));
    assert(!JSON.stringify(playerEvents).includes("主持人的内部备注"));
    assert.equal(
      (
        await req("POST", `${gt}/tactical-events/public-event/trigger`, gm.token, {
          revision: eventState.revision,
          triggerId: "manual",
        })
      ).statusCode,
      200,
    );
    data(await req("POST", gt + "/messages", a.token, { text: "通用桌发言" }), 201);
    // A table that ended with that sheet and a host's NPC at it: what it kept is read back.
    const npcSheet = data(
      await req("POST", "/sheets", gm.token, {
        module: "dice-chat",
        kind: "character",
        name: "主持人的 NPC",
        values: { items: [{ name: "灯", count: 1 }] },
      }),
      201,
    );
    const finished = data(
      await req("POST", "/tables", gm.token, { module: "dice-chat", title: "结束的桌" }),
      201,
    );
    const ft = "/tables/" + finished.id;
    data(await req("POST", ft + "/join", a.token, { sheetId: sheet.id }));
    data(await req("POST", ft + "/sheets", gm.token, { sheetId: npcSheet.id }));
    data(await req("POST", ft + "/end", gm.token));
    for (const [who, visibility] of [
      [a, "table"],
      [a, "hosts"],
      [gm, "private"],
    ] as const)
      data(
        await req("POST", "/dice/rolls", who.token, {
          expression: "2d6",
          tableId: generic.id,
          visibility,
        }),
        201,
      );

    // Dice-chat custom troupe: reusable template, table template, settings, and custom sheet.
    const troupeWidgets = [
      {
        id: "w_str",
        key: "str",
        kind: "number",
        label: "力量",
        span: 4,
        see: "all",
        edit: "owner",
      },
      {
        id: "w_hp",
        key: "hp",
        kind: "resource",
        label: "生命",
        span: 4,
        see: "all",
        edit: "both",
        defaultValue: { current: 10, max: 12 },
      },
      {
        id: "w_bag",
        key: "bag",
        kind: "list",
        label: "背包",
        span: 12,
        see: "all",
        edit: "owner",
        columns: ["item"],
      },
      {
        id: "w_sec",
        key: "gmSecret",
        kind: "text",
        label: "主持秘密",
        span: 12,
        see: "hosts",
        edit: "host",
      },
    ];
    const savedTpl = data(
      await req("POST", "/dice-chat/templates", gm.token, {
        name: "白名单样板",
        description: "视图白名单",
        sheetStyle: "paper",
        widgets: troupeWidgets,
      }),
      201,
    );
    data(
      await req("PUT", `/dice-chat/tables/${generic.id}/template`, gm.token, {
        name: "白名单桌内样板",
        description: "桌内卡面",
        sheetStyle: "cards",
        sourceTemplateId: savedTpl.id,
        widgets: troupeWidgets,
      }),
    );
    data(
      await req("PUT", `/dice-chat/tables/${generic.id}/settings`, gm.token, {
        defaultDie: 20,
      }),
    );
    data(
      await req("PUT", `/dice-chat/tables/${generic.id}/custom-sheets/${a.user.id}`, a.token, {
        characterName: "白名单冒险者",
        values: {
          str: 65,
          hp: { current: 10, max: 12 },
          bag: [{ item: "火把" }],
        },
      }),
    );

    // An admin may see the SMTP configuration but never its stored secret.
    await db.collection<any>("platformSettings").insertOne({
      _id: "smtp",
      host: "smtp.example.org",
      port: 465,
      secure: true,
      enabled: false,
      from: "team@example.org",
      username: "team",
      secret: TOKEN,
    });
    const bridgeToken = "a".repeat(43);
    const bot = data(
      await req("POST", "/dice-bridge/bots", gm.token, {
        scope: "global",
        package: {
          format: "agencyos.dice-connection/v1",
          name: "Views",
          bridgeId: randomUUID(),
          bridgeToken,
        },
      }),
      201,
    );
    data(await req("PUT", `/dice-bridge/tables/${generic.id}/bot`, gm.token, { botId: bot.id }));
    data(await req("POST", gt + "/messages", a.token, { text: "/r d6 public bridge test" }), 201);
    data(
      await app.inject({
        url: `/api/v1/dice-bridge/bridges/${bot.id}/inbox`,
        headers: { "x-dice-bridge-token": bridgeToken, "x-dice-bridge-sheets": "1" },
      }),
    );
    // Exercise populated social profiles and a real relationship, not just an empty inbox.
    const { code } = data(await req("GET", "/social", b.token));
    data(await req("POST", "/friends", a.token, { action: "request", code }));
    data(await req("POST", "/friends", b.token, { action: "accept", userId: a.user.id }));
    // Every stored document, and the nested parts views project, gain a field no view lists.
    const collections = (await db.listCollections({}, { nameOnly: true }).toArray()).map(
      (c) => c.name,
    );
    for (const name of collections) {
      const collection = db.collection(name);
      await collection.updateMany({}, { $set: { [TOKEN]: TOKEN } });
      for (const path of nested[name] ?? [])
        await collection.updateMany(
          { [path.replaceAll(".$[]", "")]: { $type: "object" } },
          { $set: { [`${path}.${TOKEN}`]: TOKEN } },
        );
    }
    for (const [name, paths] of Object.entries(nested))
      for (const path of paths)
        assert.ok(
          await db
            .collection(name)
            .countDocuments({ [`${path.replaceAll(".$[]", "")}.${TOKEN}`]: TOKEN }, { limit: 1 }),
          `the flow left nothing at ${name}.${path} to check`,
        );

    // Even with unknown fields present, hosts still get the usable template and members only
    // the explicit public description. Dropping the whole library is not a passing projection.
    const author = data(await req("GET", `/scenario-studio/${draft.id}`, gm.token));
    const progress = data(await req("GET", `${gt}/scenario`, gm.token));
    for (const manuscript of [author.draft, progress.release]) {
      assert.deepEqual(manuscript.library[0].setup, setup);
      assert.equal(manuscript.library[1].detail, "未公开的身份");
    }
    const participant = data(await req("GET", `${gt}/scenario`, a.token));
    assert.deepEqual(participant, {
      version: 0,
      chapter: { id: draft.chapters[0].id, title: "第一章", text: "开场", resources: [publicMap] },
    });
    const keeperView = data(await req("GET", handbook, gm.token));
    const clue = {
      id: clueId,
      name: "密函",
      detail: "仅交给收信人",
      audience: "private",
      createdAt: keeperView.clues[0].createdAt,
    };
    assert.deepEqual(keeperView, {
      clues: [{ ...clue, resourceId: "$letter", recipientIds: [a.user.id] }],
      npcs: [{ resourceId: "npc.staff", npcId: npc.id }],
    });
    assert.deepEqual(data(await req("GET", handbook, a.token)), { clues: [clue] });
    assert.equal((await req("GET", handbook, b.token)).statusCode, 403);
    for (const reader of [gm, a])
      assert.deepEqual(data(await req("GET", suggestions, reader.token)), {
        suggestions: [],
        invitations: [],
      });
    assert.equal((await req("GET", suggestions, b.token)).statusCode, 403);

    // Read everything, as every kind of reader.
    const archive = data(await req("GET", "/ta/archives", gm.token)).items[0];
    const readers = [gm, a, b];
    const seen = new Set<string>();
    const inbox = data(
      await app.inject({
        url: `/api/v1/dice-bridge/bridges/${bot.id}/inbox`,
        headers: { "x-dice-bridge-token": bridgeToken, "x-dice-bridge-sheets": "1" },
      }),
    );
    assert.ok(inbox.message && !JSON.stringify(inbox).includes(TOKEN));
    const storedBot = await db.collection("diceBridgeBots").findOne({ _id: bot.id });
    assert.ok(storedBot?.tokenHash);
    for (const result of [
      inbox,
      data(await req("GET", "/dice-bridge/bots", gm.token)),
      data(await req("GET", `/dice-bridge/tables/${generic.id}/bot`, a.token)),
    ]) {
      const content = JSON.stringify(result);
      for (const forbidden of ["tokenHash", storedBot.tokenHash, bridgeToken, TOKEN])
        assert.ok(!content.includes(forbidden));
    }
    const connector = await req("GET", "/dice-bridge/connector", gm.token);
    assert.equal(connector.statusCode, 200);
    assert.match(String(connector.headers["content-type"]), /^text\/javascript/);
    assert.ok(
      !connector.body.includes(storedBot.tokenHash) &&
        !connector.body.includes(bridgeToken) &&
        !connector.body.includes(TOKEN),
    );
    seen.add("/dice-bridge/connector");
    seen.add("/dice-bridge/bridges/{bridgeId}/inbox");
    assert.equal(
      (await req("PUT", "/admin/cloud-storage", a.token, { enabled: true })).statusCode,
      403,
    );
    const payload = JSON.stringify({
      id: "story",
      title: "港湾",
      outline: "",
      appendix: "",
      library: [],
      chapters: [
        {
          id: "one",
          title: "醒来",
          resources: [],
          blocks: [{ id: "start", kind: "公开描述", text: "潮声" }],
        },
      ],
    });
    assert.equal((await req("POST", "/bookshelf", a.token, { payload })).statusCode, 403);
    data(await req("PUT", "/admin/cloud-storage", gm.token, { enabled: true }));
    assert.equal(data(await req("GET", "/bookshelf", a.token)).limitBytes, 50 * 1024 * 1024);
    const book = data(await req("POST", "/bookshelf", a.token, { payload }));
    const path = `/bookshelf/${book.id}`;
    assert.equal((await req("GET", path, b.token)).statusCode, 404);
    data(
      await req("PUT", path + "/sharing", a.token, {
        shared: true,
        completed: true,
        consent: true,
        author: "GM",
        summary: "故事",
        license: "CC0",
      }),
    );
    await db
      .collection<{ _id: string }>("scenarioShelves")
      .updateOne({ _id: a.user.id }, { $set: { "books.0.unlisted": TOKEN } });
    assert.equal(data(await req("GET", path, b.token)).payload, payload);
    const visits: [string, string][] = [
      ["/bookshelf", "/bookshelf"],
      ["/scenario-store", "/scenario-store"],
      [path, "/bookshelf/{id}"],
      [path + "/cover", "/bookshelf/{id}/cover"],
      ["/cloud/map", "/cloud/{kind}"],
      ["/dice-bridge/bots", "/dice-bridge/bots"],
      [`/dice-bridge/tables/${generic.id}/bot`, "/dice-bridge/tables/{tableId}/bot"],
      [`/dice-bridge/tables/${generic.id}/sheet`, "/dice-bridge/tables/{tableId}/sheet"],
      ["/ta/branches", "/ta/branches"],
      ["/ta/branches/hq", "/ta/branches/{id}"],
      ["/protocol", "/protocol"],
      ["/modules", "/modules"],
      ["/tables", "/tables"],
      ["/tables?module=dice-chat&status=active", "/tables"],
      [gt, "/tables/{id}"],
      ["/scenario-studio", "/scenario-studio"],
      ["/scenario-studio/releases?module=dice-chat", "/scenario-studio/releases"],
      [`/scenario-studio/${draft.id}`, "/scenario-studio/{id}"],
      [`${gt}/scenario`, "/tables/{id}/scenario"],
      [gt + "/messages", "/tables/{id}/messages"],
      [gt + "/rolls", "/tables/{id}/rolls"],
      [gt + "/sheets", "/tables/{id}/sheets"],
      [gt + "/rulebooks", "/tables/{id}/rulebooks"],
      ["/tokens", "/tokens"],
      ["/character-packs", "/character-packs"],
      [sheetToken.imageUrl.slice("/api/v1".length), "/tokens/{tokenId}/image"],
      [gt + "/board", "/tables/{id}/board"],
      [tacticalUrl, "/tables/{id}/tactical"],
      [gt + "/tactical-events", "/tables/{id}/tactical-events"],
      [gt + "/tactical-variables", "/tables/{id}/tactical-variables"],
      [`${gt}/channels`, "/tables/{id}/channels"],
      [`/tables/${scenario.id}/tactical`, "/tables/{id}/tactical"],
      [`/tables/${scenario.id}/chapter-maps`, "/tables/{id}/chapter-maps"],
      [gt + "/board?since=0", "/tables/{id}/board"],
      [`${gt}/rulebooks/${rulebook.id}/content`, "/tables/{id}/rulebooks/{rulebookId}/content"],
      [ft, "/tables/{id}"],
      [ft + "/sheets", "/tables/{id}/sheets"],
      [`/sheets/${npcSheet.id}`, "/sheets/{id}"],
      ["/sheets", "/sheets"],
      ["/sheets?module=dice-chat", "/sheets"],
      [`/sheets/${sheet.id}`, "/sheets/{id}"],
      ["/dice-chat/overview", "/dice-chat/overview"],
      ["/dice-chat/my-sheets", "/dice-chat/my-sheets"],
      ["/dice-chat/templates", "/dice-chat/templates"],
      [`/dice-chat/tables/${generic.id}/template`, "/dice-chat/tables/{tableId}/template"],
      [`/dice-chat/tables/${generic.id}/settings`, "/dice-chat/tables/{tableId}/settings"],
      [
        `/dice-chat/tables/${generic.id}/custom-sheets`,
        "/dice-chat/tables/{tableId}/custom-sheets",
      ],
      ["/health", "/health"],
      ["/openapi.json", "/openapi.json"],
      ["/auth/me", "/auth/me"],
      ["/auth/registration-policy", "/auth/registration-policy"],
      ["/admin/registration-stats", "/admin/registration-stats"],
      ["/admin/settings", "/admin/settings"],
      ["/admin/users", "/admin/users"],
      ["/auth/quotes", "/auth/quotes"],
      ["/auth/quotes/random", "/auth/quotes/random"],
      ["/themes", "/themes"],
      ["/announcements", "/announcements"],
      ["/announcements/pending", "/announcements/pending"],
      ["/grants", "/grants"],
      ["/mail/contacts", "/mail/contacts"],
      ["/mail", "/mail"],
      ["/mail?box=sent", "/mail"],
      [`/mail/${mail.id}`, "/mail/{id}"],
      ["/notifications/pending", "/notifications/pending"],
      [`/dice/rolls/${free.id}`, "/dice/rolls/{id}"],
      ["/offline/snapshot?module=ta", "/offline/snapshot"],
      ["/offline/snapshot?module=coc7", "/offline/snapshot"],
      ["/ta/catalog", "/ta/catalog"],
      ["/ta/characters/me", "/ta/characters/me"],
      ["/ta/gm/characters", "/ta/gm/characters"],
      ["/ta/dashboard", "/ta/dashboard"],
      ["/ta/documents", "/ta/documents"],
      ["/ta/documents/A1", "/ta/documents/{code}"],
      ["/social", "/social"],
      ["/ta/archives", "/ta/archives"],
      ["/ta/archives/search?q=任务", "/ta/archives/search"],
      [`/ta/archives/${archive.id}`, "/ta/archives/{id}"],
      ["/ta/missions", "/ta/missions"],
      [`/ta/missions/${pending._id}`, "/ta/missions/{id}"],
      ...[settled, running].flatMap((m): [string, string][] => [
        [`/ta/missions/${m.id}`, "/ta/missions/{id}"],
        [`/ta/missions/${m.id}/reports`, "/ta/missions/{id}/reports"],
        [`/ta/rooms/${m.id}`, "/ta/rooms/{id}"],
        [`/ta/rooms/${m.id}/messages`, "/ta/rooms/{id}/messages"],
        [`/ta/rooms/${m.id}/export`, "/ta/rooms/{id}/export"],
        [`/ta/rooms/${m.id}/export?format=json`, "/ta/rooms/{id}/export"],
      ]),
      ["/coc7/catalog", "/coc7/catalog"],
      ["/coc7/statistics", "/coc7/statistics"],
      ["/coc7/characters", "/coc7/characters"],
      ["/coc7/characters/page", "/coc7/characters/page"],
      [`/coc7/characters/${card.id}`, "/coc7/characters/{id}"],
      [`/coc7/characters/${card.id}/mythos`, "/coc7/characters/{id}/mythos"],
      [sp + "/mythos", "/coc7/scenarios/{id}/mythos"],
      [sp + "/mythos/secrets", "/coc7/scenarios/{id}/mythos/secrets"],
      [handbook, "/coc7/scenarios/{id}/studio/resources"],
      [suggestions, "/coc7/scenarios/{id}/studio/suggestions"],
      [sp + "/chase", "/coc7/scenarios/{id}/chase"],
      [sp + "/chase/options", "/coc7/scenarios/{id}/chase/options"],
      ["/coc7/music/account", "/coc7/music/account"],
      ["/coc7/scenarios", "/coc7/scenarios"],
      ["/coc7/scenarios/page", "/coc7/scenarios/page"],
      [sp, "/coc7/scenarios/{id}"],
      [sp + "/room", "/coc7/scenarios/{id}/room"],
      [sp + "/messages", "/coc7/scenarios/{id}/messages"],
      [sp + "/opposed", "/coc7/scenarios/{id}/opposed"],
      [sp + "/sanity", "/coc7/scenarios/{id}/sanity"],
      [sp + "/experience", "/coc7/scenarios/{id}/experience"],
      [sp + "/intermission", "/coc7/scenarios/{id}/intermission"],
      [sp + "/whispers/peers", "/coc7/scenarios/{id}/whispers/peers"],
      [sp + "/music", "/coc7/scenarios/{id}/music"],
      [sp + "/npcs", "/coc7/scenarios/{id}/npcs"],
      [sp + "/combat", "/coc7/scenarios/{id}/combat"],
      [sp + "/combat/options", "/coc7/scenarios/{id}/combat/options"],
      [sp + "/export", "/coc7/scenarios/{id}/export"],
      [sp + "/archive", "/coc7/scenarios/{id}/archive"],
    ];
    for (const reader of readers) {
      const cardId = (await req("GET", "/ta/characters/me", reader.token)).json().data?.id;
      for (const [url, template] of [
        ...visits,
        ...(cardId
          ? ([
              [`/ta/gm/characters/${cardId}`, "/ta/gm/characters/{id}"],
              [`/ta/gm/characters/${cardId}/documents`, "/ta/gm/characters/{id}/documents"],
            ] as [string, string][])
          : []),
        ...(reader !== gm
          ? ([
              [
                `${sp}/whispers/${gm.user.id}/messages`,
                "/coc7/scenarios/{id}/whispers/{peerId}/messages",
              ],
            ] as [string, string][])
          : ([
              [
                `${sp}/whispers/${a.user.id}/messages`,
                "/coc7/scenarios/{id}/whispers/{peerId}/messages",
              ],
            ] as [string, string][])),
      ]) {
        const response = await req("GET", url, reader.token);
        if (url === "/social" && reader === a) {
          assert.deepEqual(data(response).friends, [
            { id: b.user.id, displayName: b.user.displayName },
          ]);
        }
        assert.ok(response.statusCode < 500, `${url}: ${response.statusCode} ${response.body}`);
        assert.ok(
          !response.body.includes(TOKEN),
          `${url} as ${reader.user.displayName}: ${response.body}`,
        );
        if (response.statusCode === 200) seen.add(template);
      }
    }
    // Writes answer with views of the same documents.
    const own = data(await req("GET", "/ta/characters/me", a.token));
    for (const r of [
      await req("PATCH", "/ta/characters/me", a.token, { version: own.version, notes: "改" }),
      await req("PATCH", "/ta/gm/characters/" + own.id, gm.token, { version: own.version + 1 }),
      await req("POST", sp + "/messages", gm.token, { content: "继续" }),
      await req("POST", gt + "/messages", a.token, { text: "又一句" }),
      await req("PATCH", "/sheets/" + sheet.id, a.token, { values: { might: 4 } }),
      await req("PATCH", "/sheets/" + sheet.id, gm.token, {
        values: { luck: { current: 2, max: 3 } },
      }),
      await req("POST", `/sheets/${sheet.id}/actions/roll`, a.token, { tableId: generic.id }),
      await req("PATCH", `/dice-chat/templates/${savedTpl.id}`, gm.token, { name: "白名单样板改" }),
      await req("PUT", `/dice-chat/tables/${generic.id}/settings`, gm.token, { defaultDie: 100 }),
      await req("PUT", `/dice-chat/tables/${generic.id}/custom-sheets/${a.user.id}`, a.token, {
        values: { str: 70 },
      }),
      await req("POST", gt + "/join", a.token, {}),
      await req("PATCH", "/tokens/" + pawn.id, a.token, { name: "白名单棋子改" }),
      await req("POST", gt + "/end", gm.token),
      await req("PATCH", "/coc7/imports/" + preview.id, a.token, { values: { APP: 55 } }),
      await req("POST", sp + "/combat/commands", gm.token, {
        operationId: randomUUID(),
        combatId: combat.combatId,
        version: combat.version,
        action: "next",
      }),
    ]) {
      assert.ok(r.statusCode < 300, r.body);
      assert.ok(!r.body.includes(TOKEN), r.body);
    }

    // Every GET route the contract publishes was read with success, or has a reason not to be.
    const contract = (await req("GET", "/openapi.json")).json();
    const missing = Object.entries(contract.paths as Record<string, Record<string, any>>)
      .filter(([path, ops]) => ops.get && !ops.get.deprecated && !seen.has(path) && !exempt[path])
      .map(([path]) => path);
    assert.deepEqual(missing, []);
  },
);
