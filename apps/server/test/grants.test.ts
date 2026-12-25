import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { buildApp } from "../src/app.js";
import type { ArchiveData, ArchiveRecord } from "../src/ta/archives.js";
import { hashPassword, type UserDoc } from "../src/platform/accounts.js";
import { statKeys } from "../src/coc7/rules.js";

const password = "Host-grant-test-5813!";
const record = (
  id: string,
  title: string,
  visibility: ArchiveRecord["visibility"],
  code: string | null = null,
): ArchiveRecord => ({
  id,
  title,
  markdown: `# ${title}\n\n${title}正文。`,
  visibility,
  source: "yuque",
  code,
  category: code ? "playwall" : visibility === "gm" ? "gm" : "rules",
  categoryLabel: "测试分类",
  path: ["三角机构"],
  headings: ["正文"],
  recommendedAfterFirstMission: false,
  sourceInfo: {
    title: "固定测试译本",
    url: "https://www.yuque.com/example/" + id,
    capturedAt: new Date().toISOString(),
    sha256: createHash("sha256").update(title).digest("hex"),
    sourceId: id,
  },
});
const archiveData: ArchiveData = {
  records: [
    record("YQ.101", "公开规则", "public"),
    record("YQ.102", "总经理手册", "gm"),
    record("YQ.103", "受限文档 H4", "playwall", "H4"),
  ],
  source: { title: "固定测试译本", url: "https://www.yuque.com/example", capturedAt: "2026" },
};

async function setup(name: string, extra: { openHosting?: boolean } = {}) {
  const options = {
    mongoUri: process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017",
    dbName: `triangle_${name}_test_` + randomUUID().replaceAll("-", ""),
    logger: false,
    taOpenHeadquarters: true,
    archiveData,
    openHosting: extra.openHosting ?? false,
  };
  // `ctx` is replaced in place by `restart`, so earlier references keep working.
  const ctx = await buildApp(options);
  const restart = async () => {
    await ctx.app.close();
    Object.assign(ctx, await buildApp(options));
  };
  const request = (method: string, path: string, token?: string, payload?: unknown) =>
    ctx.app.inject({
      method: method as any,
      url: "/api/v1" + path,
      headers: token ? { authorization: "Bearer " + token } : {},
      ...(payload === undefined ? {} : { payload: payload as any }),
    });
  const data = (r: any, status = 200) => {
    assert.equal(r.statusCode, status, r.body);
    return r.json().data;
  };
  const code = (r: any, status: number, errorCode?: string) => {
    assert.equal(r.statusCode, status, r.body);
    if (errorCode) assert.equal(r.json().error.code, errorCode, r.body);
  };
  // Each registration comes from its own address, so the per-address limit of ten a minute
  // does not cut a long test short.
  let registrations = 0;
  const register = async (displayName: string) =>
    data(
      await ctx.app.inject({
        method: "POST",
        url: "/api/v1/auth/register",
        remoteAddress: `10.0.${Math.floor(++registrations / 200)}.${registrations % 200}`,
        payload: { email: randomUUID() + "@grants.test", displayName, password },
      }),
      201,
    ) as { token: string; user: { id: string; displayName: string } };
  const platformGm = async (displayName: string) => {
    const email = randomUUID() + "@grants.test";
    await ctx.db.collection<UserDoc>("users").insertOne({
      _id: randomUUID(),
      email,
      displayName,
      role: "gm",
      passwordHash: await hashPassword(password),
      createdAt: new Date(),
    });
    return data(await request("POST", "/auth/login", undefined, { email, password })) as {
      token: string;
      user: { id: string; displayName: string };
    };
  };
  const me = async (token: string) => data(await request("GET", "/auth/me", token));
  return { ctx, restart, request, data, code, register, platformGm, me };
}

const missionInput = (code: string) => ({
  code,
  name: "临时主持任务 " + code,
  type: "retrieval",
  scheduledAt: "2027-01-01T20:00:00+08:00",
  summary: "简报",
  capacity: 4,
  gmNotes: "任务真相：异常藏在钟楼。",
});
const report = {
  outcome: "captured",
  alias: "钟楼回声",
  behavior: "行为",
  focus: "焦点",
  domain: "领域",
  reportedChaos: 0,
  looseEnds: 0,
};

test(
  "主持授权：被授权玩家主持三角机构任务，结算经平台 GM 确认才生效，其他桌与全局接口拒绝",
  { timeout: 120000 },
  async () => {
    const { ctx, request, data, code, register, platformGm, me } = await setup("grants_ta");
    try {
      const gm = await platformGm("平台总经理");
      const gm2 = await platformGm("另一位平台 GM");
      const host = await register("临时总经理");
      const a = await register("特工甲");
      const b = await register("特工乙");
      const outsider = await register("局外人");

      // Public registration brings no hosting rights of any kind.
      assert.deepEqual(await me(host.token), {
        ...host.user,
        email: (await me(host.token)).email,
        signature: "",
        grants: [],
        canLaunch: [],
      });
      code(
        await request("POST", "/missions", host.token, missionInput("NOPE")),
        403,
        "GM_REQUIRED",
      );
      code(await request("POST", "/grants", host.token, { userId: a.user.id, module: "ta" }), 403);
      code(await request("GET", "/grants", host.token), 403);
      assert.deepEqual((await me(gm.token)).canLaunch, ["ta", "coc7"]);
      const archiveTitles = async (token: string) =>
        (data(await request("GET", "/archives", token)).items as any[]).map((d) => d.title);
      assert.deepEqual(await archiveTitles(host.token), ["公开规则"]);

      // A grant to start one mission. Replaying the same operation returns the same grant.
      const operationId = randomUUID();
      const grantBody = {
        userId: host.user.id,
        module: "ta",
        expiresAt: new Date(Date.now() + 3600000).toISOString(),
        operationId,
      };
      const grant = data(await request("POST", "/grants", gm.token, grantBody), 201);
      assert.equal(grant.state, "available");
      assert.equal(grant.tableId, null);
      assert.equal(data(await request("POST", "/grants", gm.token, grantBody)).id, grant.id);
      code(
        await request("POST", "/grants", gm.token, { ...grantBody, module: "coc7" }),
        409,
        "GRANT_CONFLICT",
      );
      let mine = await me(host.token);
      assert.deepEqual(mine.canLaunch, ["ta"]);
      assert.deepEqual(
        mine.grants.map((g: any) => [g.id, g.state]),
        [[grant.id, "available"]],
      );
      // While the grant is in effect the holder reads GM-only material, not locked Playwall.
      assert.deepEqual(await archiveTitles(host.token), ["公开规则", "总经理手册"]);
      assert.deepEqual(await archiveTitles(outsider.token), ["公开规则"]);

      const mission = data(
        await request("POST", "/missions", host.token, missionInput("GRANT-1")),
        201,
      );
      const path = "/missions/" + mission.id;
      assert.deepEqual(mission.hostIds, [host.user.id]);
      assert.equal(mission.gmNotes, "任务真相：异常藏在钟楼。");
      // The grant is used once: it is now active for that mission and cannot start another.
      mine = await me(host.token);
      assert.deepEqual(mine.canLaunch, []);
      assert.deepEqual(
        mine.grants.map((g: any) => [g.state, g.usedTableId]),
        [["active", mission.id]],
      );
      code(
        await request("POST", "/missions", host.token, missionInput("GRANT-2")),
        403,
        "GM_REQUIRED",
      );
      code(await request("DELETE", "/grants/" + grant.id, gm.token), 409, "GRANT_IN_USE");

      // The mission belongs to its host. A platform GM who never played here sees everything
      // but takes no GM actions; a platform GM who plays here sees only what players see.
      assert.equal(data(await request("GET", path, gm.token)).gmNotes, mission.gmNotes);
      code(await request("PATCH", path, gm.token, { capacity: 3 }), 403, "HOST_REQUIRED");
      data(await request("PATCH", path, host.token, { name: "钟楼回声" }));
      for (const player of [a, b, gm2]) data(await request("POST", path + "/join", player.token));
      code(await request("POST", path + "/join", host.token), 409, "HOST_CANNOT_JOIN");
      assert.equal("gmNotes" in data(await request("GET", path, gm2.token)), false);
      assert.equal(data(await request("GET", "/characters/me", gm2.token)).ownerId, gm2.user.id);
      code(await request("POST", path + "/start", gm.token), 403, "HOST_REQUIRED");
      data(await request("POST", path + "/start", host.token));
      data(
        await request("PATCH", "/rooms/" + mission.id + "/chaos", host.token, {
          value: 4,
          reason: "钟声",
        }),
      );
      code(
        await request("PATCH", "/rooms/" + mission.id + "/chaos", gm.token, {
          value: 9,
          reason: "越权",
        }),
        403,
        "HOST_REQUIRED",
      );
      assert.equal(data(await request("GET", "/rooms/" + mission.id, host.token)).mission.chaos, 4);
      assert.equal(data(await request("GET", "/rooms/" + mission.id, gm.token)).mission.chaos, 4);
      assert.equal(
        "chaos" in data(await request("GET", "/rooms/" + mission.id, a.token)).mission,
        false,
      );
      assert.equal(
        "chaos" in data(await request("GET", "/rooms/" + mission.id, gm2.token)).mission,
        false,
      );
      code(await request("GET", "/rooms/" + mission.id, outsider.token), 403, "ROOM_FORBIDDEN");
      code(
        await request("POST", "/rooms/" + mission.id + "/messages", gm.token, {
          kind: "text",
          text: "旁观者不能发言",
        }),
        403,
        "ROOM_FORBIDDEN",
      );
      data(
        await request("POST", "/rooms/" + mission.id + "/messages", host.token, {
          kind: "text",
          text: "总经理：钟声响起。",
        }),
        201,
      );
      data(
        await request("POST", "/rooms/" + mission.id + "/rolls", a.token, {
          purpose: "ask_the_agency",
          quality: "empathy",
          label: "安抚目击者",
          additionalBurnout: 0,
        }),
        201,
      );
      data(await request("POST", path + "/complete", host.token));
      for (const player of [a, b, gm2])
        data(await request("PUT", path + "/reports/me", player.token, report));
      code(await request("PUT", path + "/reports/me", host.token, report), 403, "PLAYER_REQUIRED");
      assert.equal(data(await request("GET", path + "/reports", gm.token)).length, 3);
      assert.equal(data(await request("GET", path + "/reports", gm2.token)).length, 1);
      for (const player of [a, b, gm2])
        data(
          await request("PATCH", `${path}/reports/${player.user.id}/review`, host.token, {
            status: "approved",
          }),
        );

      // The temporary GM's settlement waits for a platform GM; no card changes until then.
      const cardOf = (id: string) => ctx.db.collection<any>("characters").findOne({ ownerId: id });
      const before = await cardOf(a.user.id);
      const settle = {
        outcome: "captured",
        reportQuality: "complete",
        additionalAwards: [{ playerId: a.user.id, commendations: 50, demerits: 0 }],
      };
      code(await request("POST", path + "/finalize", gm.token, settle), 403, "HOST_REQUIRED");
      let pending = await request("POST", path + "/finalize", host.token, settle);
      assert.equal(pending.statusCode, 202, pending.body);
      assert.equal(pending.json().data.status, "awaiting_reports");
      assert.equal(pending.json().data.settlementApproval.status, "pending");
      assert.equal(pending.json().data.settlementApproval.submittedBy, host.user.id);
      assert.equal((await request("POST", path + "/finalize", host.token, settle)).statusCode, 202);
      let after = await cardOf(a.user.id);
      assert.equal(after.commendations, before.commendations);
      assert.deepEqual(after.settledMissionIds, []);
      assert.equal("settlementApproval" in data(await request("GET", path, a.token)), false);
      const board = data(await request("GET", "/dashboard", gm.token));
      assert.equal(board.stats.pendingApprovals, 1);
      assert.deepEqual(
        board.tasks.approvals.map((m: any) => m.id),
        [mission.id],
      );
      code(await request("POST", path + "/settlement/approve", host.token), 403, "GM_REQUIRED");

      // Sent back with a reason, then resubmitted without the bonus and approved.
      const rejected = data(
        await request("POST", path + "/settlement/reject", gm.token, { note: "额外嘉奖过高" }),
      );
      assert.equal(rejected.settlementReview.note, "额外嘉奖过高");
      assert.equal(rejected.settlementApproval, undefined);
      code(
        await request("POST", path + "/settlement/approve", gm.token),
        409,
        "SETTLEMENT_NOT_PENDING",
      );
      pending = await request("POST", path + "/finalize", host.token, {
        ...settle,
        additionalAwards: [],
      });
      assert.equal(pending.statusCode, 202, pending.body);
      assert.equal(pending.json().data.settlementReview, undefined);
      assert.equal((await cardOf(a.user.id)).commendations, before.commendations);
      const done = data(await request("POST", path + "/settlement/approve", gm.token));
      assert.equal(done.status, "completed");
      assert.equal(done.settlement.outcome, "captured");
      after = await cardOf(a.user.id);
      assert.equal(after.commendations, before.commendations + 6);
      assert.deepEqual(after.settledMissionIds, [mission.id]);
      assert.equal((await cardOf(gm2.user.id)).commendations, 6);
      data(await request("POST", path + "/settlement/approve", gm.token));
      assert.equal((await cardOf(a.user.id)).commendations, before.commendations + 6);

      // The mission has ended, so the grant has too.
      mine = await me(host.token);
      assert.deepEqual(mine.grants, []);
      assert.deepEqual(
        data(await request("GET", "/grants?userId=" + host.user.id, gm.token)).map(
          (g: any) => g.state,
        ),
        ["ended"],
      );
      assert.deepEqual(await archiveTitles(host.token), ["公开规则"]);
      // The grant follows the mission itself, not the platform record: a record left behind
      // (a failed sync, or an older view written last) does not bring the grant back.
      const record = ctx.tables.collection;
      await record.updateOne({ _id: mission.id }, { $set: { status: "active" } });
      assert.deepEqual((await me(host.token)).grants, []);
      assert.deepEqual(await archiveTitles(host.token), ["公开规则"]);
      // And the record never moves back: an older view synced late leaves it ended.
      await record.updateOne({ _id: mission.id }, { $set: { status: "ended" } });
      const stale = (await record.findOne({ _id: mission.id }))!;
      await ctx.tables.sync({
        id: mission.id,
        module: "ta",
        kind: "mission",
        title: stale.title,
        status: "active",
        hostIds: stale.hostIds,
        participantIds: stale.participantIds,
        createdBy: stale.createdBy,
        createdAt: stale.createdAt,
      });
      assert.equal((await record.findOne({ _id: mission.id }))!.status, "ended");

      // Another mission and the platform-wide GM routes stay closed to the temporary GM.
      const other = data(await request("POST", "/missions", gm.token, missionInput("GM-OWN")), 201);
      assert.equal(
        "gmNotes" in data(await request("GET", "/missions/" + other.id, host.token)),
        false,
      );
      code(
        await request("PATCH", "/missions/" + other.id, host.token, { capacity: 2 }),
        403,
        "HOST_REQUIRED",
      );
      code(await request("POST", "/missions/" + other.id + "/start", host.token), 403);
      code(await request("GET", "/gm/characters", host.token), 403, "GM_REQUIRED");
      code(await request("GET", "/gm/characters/" + after._id, host.token), 403, "GM_REQUIRED");
      code(
        await request("POST", "/announcements", host.token, {
          title: "越权公告",
          content: "正文",
          level: "normal",
          operationId: randomUUID(),
        }),
        403,
        "GM_REQUIRED",
      );
      code(await request("DELETE", "/grants/" + grant.id, host.token), 403);

      // "Host this table": the mission moves to the grantee, who keeps it until it ends.
      data(await request("POST", "/missions/" + other.id + "/join", outsider.token));
      code(
        await request("POST", "/grants", gm.token, {
          userId: outsider.user.id,
          module: "ta",
          tableId: other.id,
        }),
        409,
        "GRANT_TABLE_PLAYER",
      );
      code(
        await request("POST", "/grants", gm.token, {
          userId: b.user.id,
          module: "ta",
          tableId: other.id,
          expiresAt: new Date(Date.now() + 60000).toISOString(),
        }),
        400,
        "GRANT_EXPIRY",
      );
      const handOver = data(
        await request("POST", "/grants", gm.token, {
          userId: b.user.id,
          module: "ta",
          tableId: other.id,
        }),
        201,
      );
      assert.equal(handOver.state, "active");
      assert.deepEqual(data(await request("GET", "/missions/" + other.id, b.token)).hostIds, [
        b.user.id,
      ]);
      code(
        await request("POST", "/missions/" + other.id + "/start", gm.token),
        403,
        "HOST_REQUIRED",
      );
      data(await request("POST", "/missions/" + other.id + "/start", b.token));
      code(await request("DELETE", "/grants/" + handOver.id, gm.token), 409, "GRANT_IN_USE");
      code(
        await request("POST", "/grants", gm.token, {
          userId: host.user.id,
          module: "ta",
          tableId: other.id,
        }),
        409,
        "GRANT_TABLE_HOSTED",
      );
      code(
        await request("POST", "/grants", gm.token, {
          userId: outsider.user.id,
          module: "ta",
          tableId: mission.id,
        }),
        409,
        "GRANT_TABLE_ENDED",
      );
      code(
        await request("POST", "/grants", gm.token, { userId: gm2.user.id, module: "ta" }),
        409,
        "GRANT_NOT_NEEDED",
      );
      code(
        await request("POST", "/grants", gm.token, { userId: b.user.id, module: "dnd" }),
        400,
        "GRANT_MODULE",
      );
    } finally {
      await ctx.db.dropDatabase();
      await ctx.app.close();
    }
  },
);

test("主持授权：撤销与到期立即生效，“发起一张”只能用一次", { timeout: 60000 }, async () => {
  const { ctx, request, data, code, register, platformGm, me } = await setup("grants_life");
  try {
    const gm = await platformGm("平台 GM");
    const player = await register("候选主持人");
    const first = data(
      await request("POST", "/grants", gm.token, { userId: player.user.id, module: "coc7" }),
      201,
    );
    assert.deepEqual((await me(player.token)).canLaunch, ["coc7"]);
    const revoked = data(await request("DELETE", "/grants/" + first.id, gm.token));
    assert.equal(revoked.state, "revoked");
    assert.deepEqual(await me(player.token), {
      ...(await me(player.token)),
      grants: [],
      canLaunch: [],
    });
    code(
      await request("POST", "/coc7/scenarios", player.token, {
        title: "撤销后",
        capacity: 1,
        pointBuy: false,
      }),
      403,
      "COC_KEEPER",
    );
    assert.equal(data(await request("DELETE", "/grants/" + first.id, gm.token)).state, "revoked");

    const timed = data(
      await request("POST", "/grants", gm.token, {
        userId: player.user.id,
        module: "ta",
        expiresAt: new Date(Date.now() + 3600000).toISOString(),
      }),
      201,
    );
    assert.deepEqual((await me(player.token)).canLaunch, ["ta"]);
    code(
      await request("POST", "/grants", gm.token, {
        userId: player.user.id,
        module: "ta",
        expiresAt: new Date(Date.now() - 1000).toISOString(),
      }),
      400,
      "GRANT_EXPIRY",
    );
    // Expiry is read at every check: once the time passes, the grant does nothing.
    await ctx.db
      .collection("hostGrants")
      .updateOne({ _id: timed.id }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    assert.deepEqual((await me(player.token)).canLaunch, []);
    code(
      await request("POST", "/missions", player.token, missionInput("LATE")),
      403,
      "GM_REQUIRED",
    );
    assert.deepEqual(
      data(await request("GET", "/grants?state=expired", gm.token)).map((g: any) => g.id),
      [timed.id],
    );

    // Two grants start two tables; each is used once.
    const grants = [];
    for (let i = 0; i < 2; i++)
      grants.push(
        data(
          await request("POST", "/grants", gm.token, { userId: player.user.id, module: "ta" }),
          201,
        ),
      );
    const missions = await Promise.all(
      ["ONCE-1", "ONCE-2", "ONCE-3"].map((c) =>
        request("POST", "/missions", player.token, missionInput(c)),
      ),
    );
    assert.deepEqual(missions.map((r) => r.statusCode).sort(), [201, 201, 403]);
    assert.deepEqual(
      data(await request("GET", "/grants?userId=" + player.user.id, gm.token))
        .filter((g: any) => g.state === "active")
        .map((g: any) => g.usedTableId)
        .sort(),
      missions
        .filter((r) => r.statusCode === 201)
        .map((r) => r.json().data.id)
        .sort(),
    );
    // A mission that cannot be written (duplicate code) gives its grant back.
    const spare = data(
      await request("POST", "/grants", gm.token, { userId: player.user.id, module: "ta" }),
      201,
    );
    const taken = missions.find((r) => r.statusCode === 201)!.json().data.code;
    code(await request("POST", "/missions", player.token, missionInput(taken)), 409, "DUPLICATE");
    assert.equal(
      data(await request("GET", "/grants?state=available", gm.token)).find(
        (g: any) => g.id === spare.id,
      )?.state,
      "available",
    );
  } finally {
    await ctx.db.dropDatabase();
    await ctx.app.close();
  }
});

test(
  "主持授权：被授权玩家主持 CoC7 剧本，只在本剧本是守密人，平台 GM 旁观或作为调查员参加",
  { timeout: 120000 },
  async () => {
    const { ctx, request, data, code, register, platformGm, me } = await setup("grants_coc");
    try {
      const gm = await platformGm("平台守密人");
      const gm2 = await platformGm("当玩家的平台 GM");
      const keeper = await register("临时守密人");
      const player = await register("调查员玩家");
      const successor = await register("接手的守密人");
      const investigator = async (who: { token: string; user: { displayName: string } }) => {
        const batch = data(await request("POST", "/coc7/generation-batches", who.token), 201);
        return data(
          await request("POST", "/coc7/characters", who.token, {
            batchId: batch.id,
            method: "point_buy",
            stats: Object.fromEntries(statKeys.map((k) => [k, 50])),
            profile: { name: "调查员" + who.user.displayName, age: 25, occupationId: "occ-2" },
          }),
          201,
        );
      };
      const scenarioInput = {
        title: "雾港疑案",
        capacity: 3,
        pointBuy: true,
        pointCap: 400,
        keeperNotes: "真相：灯塔看守是深潜者。",
      };
      code(
        await request("POST", "/coc7/scenarios", keeper.token, scenarioInput),
        403,
        "COC_KEEPER",
      );
      code(await request("GET", "/coc7/music/account", keeper.token), 403, "COC_KEEPER");
      data(
        await request("POST", "/grants", gm.token, { userId: keeper.user.id, module: "coc7" }),
        201,
      );
      assert.equal((await request("GET", "/coc7/music/account", keeper.token)).statusCode, 200);
      const s = data(await request("POST", "/coc7/scenarios", keeper.token, scenarioInput), 201);
      const path = "/coc7/scenarios/" + s.id;
      assert.equal(s.keeperId, keeper.user.id);
      assert.equal(s.keeperNotes, scenarioInput.keeperNotes);
      code(
        await request("POST", "/coc7/scenarios", keeper.token, scenarioInput),
        403,
        "COC_KEEPER",
      );

      const card = await investigator(player);
      const gmCard = await investigator(gm2);
      const elsewhere = await investigator(successor);
      data(await request("POST", path + "/join", player.token, { characterId: card.id }));
      code(await request("POST", path + "/join", keeper.token, { characterId: card.id }), 403);
      // The keeper reads the cards enrolled in their scenario, and no others.
      const enrolled = data(await request("GET", "/coc7/characters/" + card.id, keeper.token));
      code(await request("GET", "/coc7/characters/" + elsewhere.id, keeper.token), 404, "COC_CARD");
      data(
        await request("POST", `${path}/reviews/${player.user.id}`, keeper.token, {
          characterId: card.id,
          cardVersion: enrolled.version,
          decision: "approved",
        }),
      );
      code(await request("POST", path + "/start", gm.token), 403, "COC_KEEPER");
      data(await request("POST", path + "/start", keeper.token));
      const narration = data(
        await request("POST", path + "/messages", keeper.token, { content: "雾气漫过码头。" }),
        201,
      );
      assert.equal(narration.authorRole, "gm");
      assert.equal(narration.presentation, "narration");
      data(
        await request("POST", path + "/rolls", player.token, {
          kind: "luck",
          purpose: "在雾里找到路",
        }),
        201,
      );
      const npc = data(
        await request("POST", path + "/npcs", keeper.token, { name: "灯塔看守" }),
        201,
      );
      assert.equal(npc.keeperId, keeper.user.id);
      // Keeper changes to an investigator take effect at once (CoC7 asks for no confirmation).
      const skill = enrolled.skills.find((k: any) => !["left-25", "left-26"].includes(k.id));
      const grown = data(
        await request("POST", "/coc7/characters/" + card.id + "/growth", keeper.token, {
          version: enrolled.version,
          reason: "调查结束成长",
          scenarioId: s.id,
          skillId: skill.id,
          mode: "direct",
          amount: 5,
        }),
      );
      assert.equal(grown.skills.find((k: any) => k.id === skill.id).value, skill.value + 5);
      data(
        await request("PATCH", "/coc7/characters/" + card.id + "/resources", keeper.token, {
          version: grown.version,
          reason: "目睹深潜者",
          scenarioId: s.id,
          hp: grown.resources.hp,
          mp: grown.resources.mp,
          san: grown.resources.san - 3,
          luck: grown.resources.luck,
        }),
      );
      code(
        await request("PATCH", "/coc7/characters/" + elsewhere.id + "/resources", keeper.token, {
          version: elsewhere.version,
          reason: "越权",
          hp: 1,
          mp: 1,
          san: 1,
          luck: 1,
        }),
        403,
        "COC_KEEPER",
      );

      // A platform GM who never played here observes with the keeper's view, read-only.
      assert.equal(
        data(await request("GET", path, gm.token)).keeperNotes,
        scenarioInput.keeperNotes,
      );
      assert.equal(data(await request("GET", path + "/room", gm.token)).characters.length, 1);
      assert.equal(data(await request("GET", path + "/npcs", gm.token)).length, 1);
      assert.ok(
        data(await request("GET", path + "/messages", gm.token)).items.some(
          (m: any) => m.id === narration.id,
        ),
      );
      code(
        await request("POST", path + "/messages", gm.token, { content: "旁观" }),
        403,
        "COC_ROOM",
      );
      code(
        await request("POST", path + "/npcs", gm.token, { name: "旁观 NPC" }),
        403,
        "COC_KEEPER",
      );
      assert.equal("keeperNotes" in data(await request("GET", path, player.token)), false);
      code(await request("GET", path + "/npcs", player.token), 403, "COC_KEEPER");

      // The temporary keeper is only keeper here: another scenario is closed to them.
      const own = data(
        await request("POST", "/coc7/scenarios", gm.token, {
          ...scenarioInput,
          title: "GM 的剧本",
        }),
        201,
      );
      assert.equal(
        "keeperNotes" in data(await request("GET", "/coc7/scenarios/" + own.id, keeper.token)),
        false,
      );
      // Reading a card enrolled in one's scenario is not owning it: nobody enrols someone
      // else's investigator, and only its owner and platform GMs change its portrait.
      code(
        await request("POST", "/coc7/scenarios/" + own.id + "/join", keeper.token, {
          characterId: card.id,
        }),
        404,
        "COC_CARD",
      );
      code(
        await request("POST", "/coc7/scenarios/" + own.id + "/join", gm2.token, {
          characterId: card.id,
        }),
        404,
        "COC_CARD",
      );
      const portrait = "/coc7/characters/" + card.id + "/portrait";
      code(await request("GET", portrait, keeper.token), 404, "COC_PORTRAIT_NOT_FOUND");
      code(await request("POST", portrait, keeper.token), 404, "COC_CARD");
      code(await request("DELETE", portrait, keeper.token), 404, "COC_CARD");
      data(await request("DELETE", portrait, gm.token));
      code(
        await request("PATCH", "/coc7/scenarios/" + own.id, keeper.token, {
          ...scenarioInput,
          version: own.version,
        }),
        403,
        "COC_KEEPER",
      );
      code(
        await request("GET", "/coc7/scenarios/" + own.id + "/npcs", keeper.token),
        403,
        "COC_KEEPER",
      );
      code(await request("POST", "/coc7/scenarios/" + own.id + "/start", keeper.token), 403);
      // Observing a room does not grant access to these private tools.
      for (const suffix of [
        "/sanity",
        "/experience",
        "/intermission",
        "/mythos",
        "/mythos/secrets",
        "/chase",
        "/chase/options",
      ]) {
        code(await request("GET", path + suffix, gm.token), 403);
        data(await request("GET", path + suffix, keeper.token));
      }
      // A revision at another table copies permanent gains, not the first table's journals.
      const original = "/coc7/characters/" + card.id;
      const current = async () => data(await request("GET", original, player.token));
      data(
        await request("POST", `${path}/characters/${card.id}/madness`, keeper.token, {
          version: (await current()).version,
          operationId: randomUUID(),
          mode: "temporary_latent",
          totalHours: 4,
          conditions: ["雾港特有的恐惧"],
          audience: "keeper",
        }),
      );
      data(
        await request("PATCH", original + "/experience-marks", keeper.token, {
          scenarioId: s.id,
          version: (await current()).version,
          operationId: randomUUID(),
          skillId: skill.id,
          action: "add",
        }),
      );
      const source = await current();
      const nextTable = "/coc7/scenarios/" + own.id;
      data(await request("POST", nextTable + "/join", player.token, { characterId: card.id }));
      const reviewed = data(
        await request("POST", `${nextTable}/reviews/${player.user.id}`, gm.token, {
          characterId: card.id,
          cardVersion: source.version,
          decision: "changes_requested",
          note: "换个名字",
        }),
      );
      const revised = data(
        await request("POST", nextTable + "/resubmit", player.token, {
          version: reviewed.version,
          characterId: card.id,
          cardVersion: source.version,
          profile: { ...source.profile, name: "另一桌的调查员" },
        }),
      );
      const copyId = revised.participants.find(
        (p: { userId: string }) => p.userId === player.user.id,
      ).characterId;
      assert.notEqual(copyId, card.id);
      const sheets = ctx.db.collection<any>("coc7Characters");
      const copy = await sheets.findOne({ _id: copyId });
      const prior = await sheets.findOne({ _id: card.id });
      assert.deepEqual(copy.growth, prior.growth);
      assert.deepEqual(copy.resources, prior.resources);
      assert.deepEqual(prior._sanity[s.id].conditions, ["雾港特有的恐惧"]);
      assert.ok(prior._experience[s.id].sources.length);
      for (const key of ["_sanity", "_experience", "_dayReceipts", "_appliedCocOps"]) {
        assert.ok(!(key in copy), key);
        assert.ok(!(key in source), key);
      }
      data(
        await request("POST", nextTable + "/leave", player.token, {
          version: revised.version,
          characterId: copyId,
        }),
      );
      // A platform GM plays at another GM's scenario like any investigator.
      data(
        await request("POST", "/coc7/scenarios/" + own.id + "/join", gm2.token, {
          characterId: gmCard.id,
        }),
      );
      assert.equal(
        "keeperNotes" in data(await request("GET", "/coc7/scenarios/" + own.id, gm2.token)),
        false,
      );
      code(
        await request("POST", "/coc7/scenarios/" + own.id + "/start", gm2.token),
        403,
        "COC_KEEPER",
      );
      code(
        await request("POST", "/coc7/scenarios/" + own.id + "/join", gm.token, {
          characterId: gmCard.id,
        }),
        403,
        "COC_PLAYER",
      );

      data(await request("POST", path + "/end", keeper.token));
      assert.deepEqual((await me(keeper.token)).grants, []);
      code(await request("GET", "/coc7/music/account", keeper.token), 403, "COC_KEEPER");
      code(
        await request("POST", "/coc7/characters/" + card.id + "/growth", keeper.token, {
          version: (await ctx.db.collection<any>("coc7Characters").findOne({ _id: card.id }))
            .version,
          reason: "结束后",
          scenarioId: s.id,
          skillId: skill.id,
          mode: "direct",
          amount: 1,
        }),
        403,
        "COC_KEEPER",
      );

      // "Host this table": the GM's scenario, its NPCs and its notes move to the successor.
      data(
        await request("POST", "/coc7/scenarios/" + own.id + "/npcs", gm.token, {
          name: "预备 NPC",
        }),
        201,
      );
      data(
        await request("POST", "/grants", gm.token, {
          userId: successor.user.id,
          module: "coc7",
          tableId: own.id,
        }),
        201,
      );
      const moved = data(await request("GET", "/coc7/scenarios/" + own.id, successor.token));
      assert.equal(moved.keeperId, successor.user.id);
      assert.equal(moved.keeperName, successor.user.displayName);
      assert.equal(moved.keeperNotes, scenarioInput.keeperNotes);
      assert.equal(
        data(await request("GET", "/coc7/scenarios/" + own.id + "/npcs", successor.token)).length,
        1,
      );
      code(
        await request("POST", "/coc7/scenarios/" + own.id + "/start", gm.token),
        403,
        "COC_KEEPER",
      );
      const review = data(await request("GET", "/coc7/characters/" + gmCard.id, successor.token));
      data(
        await request("POST", `/coc7/scenarios/${own.id}/reviews/${gm2.user.id}`, successor.token, {
          characterId: gmCard.id,
          cardVersion: review.version,
          decision: "approved",
        }),
      );
      data(await request("POST", "/coc7/scenarios/" + own.id + "/start", successor.token));
    } finally {
      await ctx.db.dropDatabase();
      await ctx.app.close();
    }
  },
);

test(
  "多 GM 模式：开启后人人可在 CoC7 开剧本并只管理自己的剧本，可设房间密码；三角机构不开放",
  { timeout: 120000 },
  async () => {
    const { ctx, request, data, code, register, platformGm, me } = await setup("open_hosting", {
      openHosting: true,
    });
    try {
      const gm = await platformGm("平台 GM");
      const alice = await register("开团的玩家");
      const bob = await register("报名的玩家");
      const carol = await register("另一位开团玩家");
      // The module decides: CoC7 supports open hosting, Triangle Agency does not.
      assert.deepEqual((await me(alice.token)).canLaunch, ["coc7"]);
      assert.deepEqual((await me(alice.token)).grants, []);
      code(
        await request("POST", "/missions", alice.token, missionInput("OPEN")),
        403,
        "GM_REQUIRED",
      );
      const base = { capacity: 2, pointBuy: true, pointCap: 400, keeperNotes: "幕后黑手是房东。" };
      const secret = data(
        await request("POST", "/coc7/scenarios", alice.token, {
          ...base,
          title: "私人剧本",
          password: "雾港1923",
        }),
        201,
      );
      assert.equal(secret.private, true);
      assert.equal(secret.keeperId, alice.user.id);
      assert.equal(JSON.stringify(secret).includes("passwordHash"), false);
      const open = data(
        await request("POST", "/coc7/scenarios", carol.token, { ...base, title: "公开剧本" }),
        201,
      );
      assert.equal(open.private, false);
      // Everyone sees both in the list; only each keeper sees their own notes.
      const listed = data(await request("GET", "/coc7/scenarios", bob.token));
      assert.deepEqual(listed.map((s: any) => [s.title, s.private, "keeperNotes" in s]).sort(), [
        ["公开剧本", false, false],
        ["私人剧本", true, false],
      ]);
      assert.equal(JSON.stringify(listed).includes("passwordHash"), false);
      // A user keeps only the scenarios they started.
      code(
        await request("PATCH", "/coc7/scenarios/" + open.id, alice.token, {
          ...base,
          title: "改别人的剧本",
          version: open.version,
        }),
        403,
        "COC_KEEPER",
      );
      code(await request("GET", "/coc7/scenarios/" + open.id + "/npcs", alice.token), 403);
      const batch = data(await request("POST", "/coc7/generation-batches", bob.token), 201);
      const card = data(
        await request("POST", "/coc7/characters", bob.token, {
          batchId: batch.id,
          method: "point_buy",
          stats: Object.fromEntries(statKeys.map((k) => [k, 50])),
          profile: { name: "报名者", age: 30, occupationId: "occ-2" },
        }),
        201,
      );
      const joinPath = "/coc7/scenarios/" + secret.id + "/join";
      code(
        await request("POST", joinPath, bob.token, { characterId: card.id }),
        403,
        "COC_ROOM_PASSWORD",
      );
      code(
        await request("POST", joinPath, bob.token, { characterId: card.id, password: "wrong" }),
        403,
        "COC_ROOM_PASSWORD",
      );
      data(
        await request("POST", joinPath, bob.token, { characterId: card.id, password: "雾港1923" }),
      );
      // The keeper may make the room public again; the password is no longer asked for.
      const current = data(await request("GET", "/coc7/scenarios/" + secret.id, alice.token));
      const opened = data(
        await request("PATCH", "/coc7/scenarios/" + secret.id, alice.token, {
          ...base,
          title: "私人剧本",
          version: current.version,
          password: null,
        }),
      );
      assert.equal(opened.private, false);
      // The platform GM observes, and a player-keeper is no platform GM.
      assert.equal(
        data(await request("GET", "/coc7/scenarios/" + secret.id, gm.token)).keeperNotes,
        base.keeperNotes,
      );
      code(await request("GET", "/gm/characters", alice.token), 403, "GM_REQUIRED");
      code(await request("GET", "/grants", alice.token), 403);
      data(
        await request(
          "POST",
          "/coc7/scenarios/" + secret.id + "/reviews/" + bob.user.id,
          alice.token,
          {
            characterId: card.id,
            cardVersion: card.version,
            decision: "approved",
          },
        ),
      );
      data(await request("POST", "/coc7/scenarios/" + secret.id + "/start", alice.token));
    } finally {
      await ctx.db.dropDatabase();
      await ctx.app.close();
    }
  },
);

test(
  "主持授权：建桌结果不明时授权保持占用，确认未建成才退回；中断的交接在重启后补齐",
  { timeout: 120000 },
  async () => {
    const { ctx, restart, request, data, register, platformGm, me } =
      await setup("grants_recovery");
    try {
      const gm = await platformGm("平台 GM");
      const player = await register("候选主持人");
      const grantFor = async () =>
        data(
          await request("POST", "/grants", gm.token, { userId: player.user.id, module: "ta" }),
          201,
        );
      const account = await me(player.token);
      const grantDoc = (id: string) => ctx.db.collection<any>("hostGrants").findOne({ _id: id });

      // The write failed without the database saying so (a dropped connection): the grant
      // stays taken and pending, never handed back while the table might exist.
      const unclear = await grantFor();
      const lost = randomUUID();
      await assert.rejects(
        ctx.grants.startTable(
          account,
          "ta",
          lost,
          async () => {
            throw new Error("connection reset");
          },
          async () => false,
        ),
        /connection reset/,
      );
      assert.deepEqual(
        [(await grantDoc(unclear.id)).usedTableId, (await grantDoc(unclear.id)).pending],
        [lost, true],
      );
      assert.deepEqual((await me(player.token)).canLaunch, []);
      // Not even able to check whether the table exists: still pending.
      const unknown = await grantFor();
      const unchecked = randomUUID();
      await assert.rejects(
        ctx.grants.startTable(
          account,
          "ta",
          unchecked,
          async () => {
            throw new Error("timeout");
          },
          async () => {
            throw new Error("still offline");
          },
        ),
        /timeout/,
      );
      assert.equal((await grantDoc(unknown.id)).pending, true);
      // The write reported an error but the table is there: it counts as written.
      const missionDoc = (id: string, c: string) => ({
        ...missionInput(c),
        _id: id,
        participantIds: [],
        createdBy: player.user.id,
        hostIds: [player.user.id],
        status: "published",
        roomId: null,
        chaos: 0,
        reportData: {},
        reportRevision: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      const late = await grantFor();
      const landed = randomUUID();
      assert.equal(
        await ctx.grants.startTable(
          account,
          "ta",
          landed,
          async () => {
            await ctx.db.collection<any>("missions").insertOne(missionDoc(landed, "LANDED"));
            throw new Error("socket closed after the insert");
          },
          async () => (await ctx.db.collection("missions").countDocuments({ _id: landed })) > 0,
        ),
        true,
      );
      assert.deepEqual(
        [(await grantDoc(late.id)).usedTableId, (await grantDoc(late.id)).pending],
        [landed, undefined],
      );

      // Not finding the table, however long after, proves nothing about a write that went
      // missing: a restart never hands an unclear grant back, it stays used and pending.
      await ctx.db
        .collection("hostGrants")
        .updateOne({ _id: unclear.id }, { $set: { usedAt: new Date(Date.now() - 86400000) } });
      await restart();
      assert.deepEqual(
        [(await grantDoc(unclear.id)).usedTableId, (await grantDoc(unclear.id)).pending],
        [lost, true],
      );
      assert.deepEqual((await me(player.token)).canLaunch, []);
      const pendingView = data(
        await request("GET", "/grants?userId=" + player.user.id, gm.token),
      ).find((g: any) => g.id === unclear.id);
      // Used, but without a table it gives no rights: only the grant whose table exists is in
      // effect for the holder.
      assert.equal(pendingView.state, "pending");
      const inEffect = async (token: string) =>
        ((await me(token)).grants as any[]).map((g) => g.id).sort();
      assert.deepEqual(await inEffect(player.token), [late.id]);
      // The write lands late: the table exists, so the grant is in effect for it at once, and
      // the next start confirms it.
      await ctx.db.collection<any>("missions").insertOne(missionDoc(lost, "LATE-LANDING"));
      assert.deepEqual(await inEffect(player.token), [late.id, unclear.id].sort());
      await restart();
      assert.deepEqual(
        [(await grantDoc(unclear.id)).usedTableId, (await grantDoc(unclear.id)).pending],
        [lost, undefined],
      );
      assert.deepEqual((await me(player.token)).canLaunch, []);

      // A holder whose only grant went to an unclear write: no GM material, no launch, until
      // the table turns up.
      const reader = await register("只有待确认授权的人");
      const readerGrant = data(
        await request("POST", "/grants", gm.token, { userId: reader.user.id, module: "ta" }),
        201,
      );
      const readerTable = randomUUID();
      await assert.rejects(
        ctx.grants.startTable(
          await me(reader.token),
          "ta",
          readerTable,
          async () => {
            throw new Error("connection reset");
          },
          async () => false,
        ),
      );
      const titles = async (token: string) =>
        (data(await request("GET", "/archives", token)).items as any[]).map((d) => d.title);
      assert.deepEqual(await titles(reader.token), ["公开规则"]);
      assert.deepEqual((await me(reader.token)).grants, []);
      assert.deepEqual((await me(reader.token)).canLaunch, []);
      await ctx.db.collection<any>("missions").insertOne({
        ...missionDoc(readerTable, "READER"),
        createdBy: reader.user.id,
        hostIds: [reader.user.id],
      });
      assert.deepEqual(await titles(reader.token), ["公开规则", "总经理手册"]);
      assert.deepEqual(await inEffect(reader.token), [readerGrant.id]);

      // A CoC7 hand-over cut short after the scenario moved but before its NPCs did. The
      // table record already names the new keeper; startup still finishes the move.
      const successor = await register("接手的守密人");
      const s = data(
        await request("POST", "/coc7/scenarios", gm.token, {
          title: "未完成的交接",
          capacity: 2,
          pointBuy: false,
        }),
        201,
      );
      const npc = data(
        await request("POST", "/coc7/scenarios/" + s.id + "/npcs", gm.token, { name: "旧档案" }),
        201,
      );
      const grantId = randomUUID();
      await ctx.db.collection<any>("hostGrants").insertOne({
        _id: grantId,
        userId: successor.user.id,
        module: "coc7",
        tableId: s.id,
        grantedBy: gm.user.id,
        createdAt: new Date(),
        usedTableId: s.id,
        usedAt: new Date(),
        requestHash: "{}",
      });
      await ctx.db
        .collection<any>("coc7Scenarios")
        .updateOne(
          { _id: s.id },
          { $set: { keeperId: successor.user.id, keeperName: successor.user.displayName } },
        );
      await restart();
      assert.ok((await grantDoc(grantId)).movedAt);
      assert.equal(
        (await ctx.db.collection<any>("coc7Npcs").findOne({ _id: npc.id })).keeperId,
        successor.user.id,
      );
      assert.deepEqual((await ctx.tables.collection.findOne({ _id: s.id }))!.hostIds, [
        successor.user.id,
      ]);
      const edited = data(
        await request("PATCH", `/coc7/scenarios/${s.id}/npcs/${npc.id}`, successor.token, {
          ...npc,
          name: "新档案",
        }),
      );
      assert.equal(edited.name, "新档案");
    } finally {
      await ctx.db.dropDatabase();
      await ctx.app.close();
    }
  },
);

test(
  "主持授权：同一人不会同时是一张桌的主持人和玩家，报名与交接并发时也一样",
  { timeout: 120000 },
  async () => {
    const { ctx, request, data, code, register, platformGm } = await setup("grants_race");
    try {
      const gm = await platformGm("平台 GM");
      const mission = async (c: string) =>
        data(await request("POST", "/missions", gm.token, missionInput(c)), 201);
      const ta = ctx.tables.module("ta")!;

      // The move itself refuses someone who plays or played here, even when the grant's own
      // earlier check read a table without them.
      const agent = await register("已报名的特工");
      const joined = await mission("RACE-JOINED");
      data(await request("POST", "/missions/" + joined.id + "/join", agent.token));
      assert.equal(await ta.transferHost(joined.id, agent.user), "played");
      const quitter = await register("退出过的特工");
      const left = await mission("RACE-LEFT");
      data(await request("POST", "/missions/" + left.id + "/join", quitter.token));
      data(await request("POST", "/missions/" + left.id + "/leave", quitter.token));
      assert.equal(await ta.transferHost(left.id, quitter.user), "played");
      const refresh = ctx.tables.refresh;
      ctx.tables.refresh = async (module, id) => {
        const record = await refresh(module, id);
        return record && { ...record, participantIds: [], participantHistory: [] };
      };
      try {
        code(
          await request("POST", "/grants", gm.token, {
            userId: agent.user.id,
            module: "ta",
            tableId: joined.id,
          }),
          409,
          "GRANT_TABLE_PLAYER",
        );
      } finally {
        ctx.tables.refresh = refresh;
      }
      const voided = await ctx.db
        .collection<any>("hostGrants")
        .findOne({ userId: agent.user.id, tableId: joined.id });
      assert.equal(voided.voidReason, "played");
      assert.equal(voided.usedTableId, undefined);
      assert.deepEqual(data(await request("GET", "/missions/" + joined.id, gm.token)).hostIds, [
        gm.user.id,
      ]);

      // Joining and being handed the table at the same moment: at most one of them wins, and
      // nobody ends up in both seats.
      for (let i = 0; i < 6; i++) {
        const target = await mission("RACE-" + i);
        const racer = await register("并发特工" + i);
        const [join, grant] = await Promise.all([
          request("POST", "/missions/" + target.id + "/join", racer.token),
          request("POST", "/grants", gm.token, {
            userId: racer.user.id,
            module: "ta",
            tableId: target.id,
          }),
        ]);
        assert.ok(
          !(join.statusCode === 200 && grant.statusCode === 201),
          `join ${join.body} grant ${grant.body}`,
        );
        const after = data(await request("GET", "/missions/" + target.id, gm.token));
        assert.ok(
          !(after.hostIds.includes(racer.user.id) && after.participantIds.includes(racer.user.id)),
          JSON.stringify(after),
        );
        if (grant.statusCode === 201) assert.deepEqual(after.hostIds, [racer.user.id]);
        else code(grant, 409, "GRANT_TABLE_PLAYER");
        if (join.statusCode !== 200) code(join, 409, "HOST_CANNOT_JOIN");
      }

      // Having played is read from the module as well: a platform GM who joined and left keeps
      // the player's view even when the platform record has lost that history.
      const visitor = await platformGm("参加过的平台 GM");
      const observer = await platformGm("从未参加的平台 GM");
      const visited = await mission("RACE-VISITED");
      data(await request("POST", "/missions/" + visited.id + "/join", visitor.token));
      data(await request("POST", "/missions/" + visited.id + "/leave", visitor.token));
      const forget = (id: string) =>
        ctx.tables.collection.updateOne(
          { _id: id },
          { $set: { participantHistory: [], participantIds: [] } },
        );
      await forget(visited.id);
      assert.equal(
        "gmNotes" in data(await request("GET", "/missions/" + visited.id, visitor.token)),
        false,
      );
      assert.equal(
        data(await request("GET", "/missions/" + visited.id, observer.token)).gmNotes,
        missionInput("x").gmNotes,
      );
      const visitedScenario = data(
        await request("POST", "/coc7/scenarios", gm.token, {
          title: "到访过的剧本",
          capacity: 2,
          pointBuy: true,
          pointCap: 400,
          keeperNotes: "真相",
        }),
        201,
      );
      const visitorBatch = data(
        await request("POST", "/coc7/generation-batches", visitor.token),
        201,
      );
      const visitorCard = data(
        await request("POST", "/coc7/characters", visitor.token, {
          batchId: visitorBatch.id,
          method: "point_buy",
          stats: Object.fromEntries(statKeys.map((k) => [k, 50])),
          profile: { name: "到访者", age: 40, occupationId: "occ-2" },
        }),
        201,
      );
      const scenarioPath = "/coc7/scenarios/" + visitedScenario.id;
      data(
        await request("POST", scenarioPath + "/join", visitor.token, {
          characterId: visitorCard.id,
        }),
      );
      data(await request("POST", scenarioPath + "/leave", visitor.token));
      await forget(visitedScenario.id);
      assert.equal("keeperNotes" in data(await request("GET", scenarioPath, visitor.token)), false);
      assert.equal(data(await request("GET", scenarioPath, observer.token)).keeperNotes, "真相");

      // The same holds for CoC7 scenarios.
      const coc = ctx.tables.module("coc7")!;
      for (let i = 0; i < 4; i++) {
        const s = data(
          await request("POST", "/coc7/scenarios", gm.token, {
            title: "并发剧本" + i,
            capacity: 3,
            pointBuy: true,
            pointCap: 400,
          }),
          201,
        );
        const racer = await register("并发调查员" + i);
        const batch = data(await request("POST", "/coc7/generation-batches", racer.token), 201);
        const card = data(
          await request("POST", "/coc7/characters", racer.token, {
            batchId: batch.id,
            method: "point_buy",
            stats: Object.fromEntries(statKeys.map((k) => [k, 50])),
            profile: { name: "并发" + i, age: 25, occupationId: "occ-2" },
          }),
          201,
        );
        const [join, grant] = await Promise.all([
          request("POST", "/coc7/scenarios/" + s.id + "/join", racer.token, {
            characterId: card.id,
          }),
          request("POST", "/grants", gm.token, {
            userId: racer.user.id,
            module: "coc7",
            tableId: s.id,
          }),
        ]);
        assert.ok(!(join.statusCode === 200 && grant.statusCode === 201));
        const after = data(await request("GET", "/coc7/scenarios/" + s.id, gm.token));
        assert.ok(
          !(
            after.keeperId === racer.user.id &&
            after.participants.some((p: any) => p.userId === racer.user.id)
          ),
          JSON.stringify(after),
        );
        if (join.statusCode === 200)
          assert.equal(await coc.transferHost(s.id, racer.user), "played");
      }
    } finally {
      await ctx.db.dropDatabase();
      await ctx.app.close();
    }
  },
);
