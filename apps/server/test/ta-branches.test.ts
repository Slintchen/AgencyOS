import { io } from "socket.io-client";
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { MongoClient } from "mongodb";
import { buildApp } from "../src/app.js";
import { hashPassword } from "../src/platform/accounts.js";
import { makeCharacter } from "../src/ta/domain.js";

test("TA: upgrade headquarters, invite into two companies, separate campaigns and settle one card", async (t) => {
  const mongoUri = process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017";
  const dbName = "triangle_branch_" + randomUUID().replaceAll("-", "");
  const client = await MongoClient.connect(mongoUri);
  const db = client.db(dbName);
  let ctx: Awaited<ReturnType<typeof buildApp>> | undefined;
  t.after(async () => {
    await ctx?.app.close();
    assert.match(dbName, /^triangle_branch_[0-9a-f]{32}$/);
    await db.dropDatabase();
    await client.close();
  });
  const password = "branch-example-password";
  const hash = await hashPassword(password);
  const legacy = randomUUID();
  const card = makeCharacter(legacy, "旧员工");
  card.commendations = 12;
  await db.collection("users").insertMany(
    ["player", "gm"].map((role, i) => ({
      _id: (i ? randomUUID() : legacy) as any,
      email: role + "@branch.test",
      displayName: role,
      role,
      passwordHash: hash,
      createdAt: new Date(),
    })),
  );
  await db.collection("characters").createIndex({ ownerId: 1 }, { unique: true });
  await db.collection("characters").insertOne({ ...card, _id: card._id as any });
  await db.collection("missions").createIndex({ code: 1 }, { unique: true });
  const launch = {
    code: "BR-01",
    type: "retrieval",
    name: "旧外勤",
    summary: "旧记录",
    scheduledAt: new Date().toISOString(),
    capacity: 2,
    gmNotes: "主持秘密",
  };
  const oldId = randomUUID();
  await db.collection("missions").insertOne({
    ...launch,
    _id: oldId as any,
    createdBy: legacy,
    createdAt: new Date(),
    updatedAt: new Date(),
    participantIds: [],
    status: "published",
    roomId: null,
    chaos: 0,
    reportData: {},
    reportRevision: 0,
  });
  await db.collection("media").insertOne({ ownerId: legacy, purpose: "portrait" });
  const start = async () => {
    ctx = await buildApp({ mongoUri, dbName, logger: false });
    assert.equal(
      (await ctx.app.inject({ url: "/api/v1/health" })).headers["x-agency-ta-ready"],
      "true",
    );
  };
  await start();
  async function req(
    method: string,
    url: string,
    token = "",
    branch = "",
    payload?: object,
    status = 200,
  ) {
    const res = await ctx!.app.inject({
      url: "/api/v1" + url,
      method: method as "GET",
      headers: {
        ...(token ? { authorization: "Bearer " + token } : {}),
        ...(branch ? { "x-ta-branch": branch } : {}),
      },
      ...(payload ? { payload } : {}),
    });
    assert.equal(res.statusCode, status, `${method} ${url}: ${res.body.slice(0, 400)}`);
    return res.json().data;
  }
  const login = async (role: string) =>
    (await req("POST", "/auth/login", "", "", { email: role + "@branch.test", password })).token;
  const agent = await login("player"),
    gm = await login("gm");
  const owner = (
    await req(
      "POST",
      "/auth/register",
      "",
      "",
      { email: "owner@branch.test", password, displayName: "分公司管理者" },
      201,
    )
  ).token;
  const list = "/ta/branches";
  const cardPath = "/ta/characters/me";
  const missions = "/ta/missions";
  assert.equal((await req("GET", cardPath, agent)).id, card._id);
  assert.equal((await req("GET", missions, agent))[0].id, oldId);
  assert.equal((await db.collection("media").findOne({ ownerId: legacy }))?.branchId, "hq");
  assert.deepEqual(await req("GET", list, owner), []);
  await req("GET", missions, owner, "", undefined, 404);
  await req("GET", "/offline/snapshot?module=ta", owner, "", undefined, 404);
  const a = await req("POST", list, owner, "", { name: "甲分公司" }, 201);
  const b = await req("POST", list, owner, "", { name: "乙分公司" }, 201);
  await req("GET", list + "/" + a.id, gm, "", undefined, 404);
  await req("GET", missions, agent, a.id, undefined, 404);
  const join = async (id: string, invite: string) => {
    const company = await req("POST", list + "/join", agent, "", { invite });
    assert.equal(company.id, id);
    assert.equal(company.invite, null);
    assert.equal(company.manager, false);
  };
  // The branch can already carry the opening scene before there is a single employee or mission.
  const publication = {
    operationId: randomUUID(),
    title: "入职须知",
    level: "important",
    content: "第一天",
  };
  const opening = await req("POST", "/announcements", owner, a.id, publication, 201);
  await join(a.id, a.invite);
  await join(b.id, b.invite);
  assert.equal((await req("GET", "/announcements/pending", agent, a.id)).items[0].id, opening.id);
  assert.equal((await req("GET", "/announcements", agent, b.id)).total, 0);
  assert.equal((await req("GET", "/notifications/pending", agent, a.id)).total, 0);
  await req("POST", `/announcements/${opening.id}/acknowledge`, agent, b.id, {}, 404);
  await req("POST", "/announcements", agent, a.id, publication, 403);
  const address = await ctx!.app.listen({ host: "127.0.0.1", port: 0 });
  async function watch(branchId: string) {
    const received: string[] = [];
    const socket = io(address, {
      auth: { token: agent, taBranchId: branchId },
      transports: ["websocket"],
      reconnection: false,
      forceNew: true,
      autoConnect: false,
    });
    t.after(() => {
      socket.disconnect();
    });
    socket.on("notification:created", (note) => received.push(note.sourceId));
    await new Promise<void>((resolve, reject) => {
      socket.once("connect", resolve);
      socket.once("connect_error", reject);
      socket.connect();
    });
    return { socket, received };
  }
  const [firstWindow, secondWindow] = await Promise.all([watch(a.id), watch(b.id)]);
  const next = await req(
    "POST",
    "/announcements",
    owner,
    b.id,
    { ...publication, title: "乙的开场" },
    201,
  );
  await req("POST", `/announcements/${opening.id}/acknowledge`, agent, a.id, {});
  assert.equal((await req("GET", "/announcements/pending", agent, b.id)).items[0].id, next.id);
  const directory = await req("GET", "/mail/contacts", agent, a.id);
  assert.equal(directory.length, 2);
  assert.equal(directory.find((u: any) => u.id !== legacy).role, "gm");
  const letter = {
    operationId: randomUUID(),
    subject: "第一封信",
    body: "只在甲公司",
    audience: "all",
  };
  await req("POST", "/mail", agent, a.id, letter, 403);
  const mail = await req("POST", "/mail", owner, a.id, letter, 201);
  assert.deepEqual(
    mail.recipients.map((u: any) => u.id),
    [legacy],
  );
  assert.equal((await req("POST", "/mail", owner, a.id, letter)).id, mail.id);
  await req("GET", `/mail/${mail.id}`, agent, b.id, undefined, 404);
  await req("PATCH", `/mail/${mail.id}/read`, agent, b.id, {}, 404);
  assert.equal((await req("GET", "/mail?box=sent", owner, b.id)).total, 0);
  assert.equal((await req("GET", "/ta/dashboard", agent, a.id)).stats.unreadMail, 1);
  assert.equal((await req("GET", "/ta/dashboard", agent, b.id)).stats.unreadMail, 0);
  assert.equal((await req("GET", "/ta/dashboard", agent, b.id)).stats.pendingAnnouncements, 1);
  assert.equal((await req("GET", "/ta/dashboard", agent, a.id)).stats.pendingAnnouncements, 0);
  const pending = await req("GET", "/notifications/pending", agent, a.id);
  assert.deepEqual(
    pending.items.map((n: any) => n.sourceId),
    [mail.id],
  );
  assert.equal(
    (await req("POST", "/notifications/delivered", agent, b.id, { ids: [pending.items[0].id] }))
      .delivered,
    0,
  );
  assert.equal(
    (await req("GET", "/notifications/pending", agent, b.id)).items[0].sourceId,
    next.id,
  );
  await req(
    "POST",
    "/mail",
    owner,
    a.id,
    {
      ...letter,
      operationId: randomUUID(),
      audience: "selected",
      recipientIds: [(await req("GET", "/auth/me", gm)).id],
    },
    400,
  );
  await req("POST", list + "/join", gm, "", { invite: a.invite });
  await req("POST", "/announcements", gm, a.id, publication, 403);
  assert.equal((await req("GET", "/mail", gm, a.id)).total, 0);
  assert.equal(
    (await req("GET", "/mail/contacts", agent, a.id)).filter((x: any) => x.role === "gm").length,
    1,
  );
  assert.equal((await req("GET", "/announcements/pending", gm, a.id)).items[0].id, opening.id);
  await join(a.id, a.invite);
  const edit = {
    version: 0,
    name: "甲分公司",
    site: {
      headline: "封面",
      intro: "欢迎",
      description: "独立文案",
      about: "公司简介",
      accent: "#886644",
      cover: null,
    },
  };
  await req("PUT", list + "/" + a.id, agent, "", edit, 403);
  await req("PUT", list + "/" + a.id, owner, "", edit);
  await req("PUT", list + "/" + a.id, owner, "", edit, 409);
  assert.deepEqual((await req("GET", list + "/" + a.id, agent)).site, edit.site);
  assert.equal((await req("GET", list + "/" + b.id, agent)).site, null);
  assert.equal((await req("GET", "/auth/me", owner)).role, "player");
  assert.equal((await req("GET", "/ta/dashboard", owner, a.id)).role, "gm");
  const ca = await req("GET", cardPath, agent, a.id);
  const cb = await req("GET", cardPath, agent, b.id);
  assert.notEqual(ca.id, cb.id);
  assert.equal((await req("GET", "/ta/gm/characters", owner, a.id)).length, 2);
  await req("GET", "/ta/gm/characters/" + ca.id, owner, b.id, undefined, 404);
  await req("POST", missions, agent, a.id, launch, 403);
  const m = await req("POST", missions, owner, a.id, { ...launch, name: "甲外勤" }, 201);
  await req("POST", missions, owner, b.id, { ...launch, name: "乙外勤" }, 201);
  assert.equal((await req("GET", missions, agent, b.id))[0].name, "乙外勤");
  const path = missions + "/" + m.id;
  await req("GET", path, agent, b.id, undefined, 404);
  await req("GET", path, gm, "", undefined, 404);
  assert.equal((await req("GET", path, agent, a.id)).gmNotes, undefined);
  await req("POST", path + "/join", agent, a.id);
  await req("POST", path + "/start", owner, a.id);
  await req("GET", "/ta/rooms/" + m.id, agent, b.id, undefined, 404);
  await req("GET", "/tables/" + m.id + "/board", gm, "", undefined, 403);
  await req("POST", path + "/complete", owner, a.id);
  await req("PUT", path + "/reports/me", agent, a.id, {
    outcome: "captured",
    alias: "甲",
    behavior: "记录",
    focus: "焦点",
    domain: "域界",
    reportedChaos: 0,
    looseEnds: 0,
  });
  await req("PATCH", path + "/reports/" + legacy + "/review", owner, a.id, { status: "approved" });
  await req("POST", path + "/finalize", owner, a.id, {
    outcome: "captured",
    reportQuality: "complete",
    additionalAwards: [],
  });
  // Both sockets belong to the same employee. Only the selected company may push its title.
  assert.deepEqual(firstWindow.received, [mail.id]);
  assert.deepEqual(secondWindow.received, [next.id]);
  firstWindow.socket.disconnect();
  secondWindow.socket.disconnect();
  await ctx!.app.close();
  await start();
  assert.equal((await req("GET", cardPath, agent, a.id)).commendations, 6);
  assert.equal((await req("GET", cardPath, agent, b.id)).commendations, 0);
  assert.equal((await req("GET", cardPath, agent)).commendations, 12);
  assert.equal((await req("GET", list, owner)).length, 2);
  await req("PUT", "/admin/hosting/ta", gm, "", { policy: "gm" });
  await req("POST", list, owner, "", { name: "受限公司" }, 403);
  assert.equal((await req("GET", list + "/" + a.id, owner)).manager, true);
  const hq = await req("GET", list + "/hq", gm);
  await req("POST", list + "/join", owner, "", { invite: hq.invite });
  assert.equal((await req("GET", missions, owner)).length, 1);
});
