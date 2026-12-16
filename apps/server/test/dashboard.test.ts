import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { buildApp } from "../src/app.js";
import { type MissionDoc, type ReportDoc } from "../src/ta/domain.js";
import { hashPassword, type UserDoc } from "../src/platform/accounts.js";

test("工作台：身份隔离、精确计数、有限预览与报告状态更新", { timeout: 60000 }, async () => {
  const dbName = `triangle_dashboard_test_${randomUUID().replaceAll("-", "")}`;
  const { app, db } = await buildApp({
    mongoUri: process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017",
    dbName,
    logger: false,
    taOpenHeadquarters: true,
  });
  const request = (method: string, path: string, token?: string, payload?: unknown) =>
    app.inject({
      method: method as any,
      url: "/api/v1" + path,
      headers: token ? { authorization: `Bearer ${token}` } : {},
      ...(payload === undefined ? {} : { payload: payload as any }),
    });
  const data = (r: any, status = 200) => {
    assert.equal(r.statusCode, status, r.body);
    return r.json().data;
  };
  try {
    const password = "dashboard-test-2026";
    const register = async (email: string) =>
      data(
        await request("POST", "/auth/register", undefined, { email, displayName: email, password }),
        201,
      );
    const a = await register("a@dashboard.test"),
      b = await register("b@dashboard.test");
    const gmId = randomUUID();
    await db.collection<UserDoc>("users").insertOne({
      _id: gmId,
      email: "gm@dashboard.test",
      displayName: "总经理",
      role: "gm",
      passwordHash: await hashPassword(password),
      createdAt: new Date(),
    });
    const gm = data(
      await request("POST", "/auth/login", undefined, { email: "gm@dashboard.test", password }),
    );
    assert.equal((await request("GET", "/dashboard")).statusCode, 401);
    let summary = data(await request("GET", "/dashboard", a.token));
    assert.equal(summary.role, "player");
    assert.equal(summary.character.needsSetup, true);
    assert.equal(summary.stats.totalMissions, 0);
    assert.deepEqual(summary.tasks, { reports: [], reviews: [], settlements: [], approvals: [] });
    const mission = (
      code: string,
      status: MissionDoc["status"],
      ids: string[] = [],
      reports: Record<string, ReportDoc> = {},
    ): MissionDoc => ({
      branchId: "hq",
      _id: randomUUID(),
      code,
      name: code,
      type: "retrieval",
      scheduledAt: "2027-01-01T20:00:00+08:00",
      summary: "简报",
      capacity: 4,
      participantIds: ids,
      createdBy: gmId,
      gmNotes: "GM_SECRET_NOTES",
      status,
      roomId: status === "published" ? null : randomUUID(),
      chaos: 999,
      chaosAtEnd: 666,
      reportData: reports,
      reportRevision: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const report = (id: string, status: ReportDoc["reviewStatus"]): ReportDoc => ({
      _id: randomUUID(),
      missionId: randomUUID(),
      playerId: id,
      playerName: id === a.user.id ? "员工 A" : "员工 B",
      outcome: "captured",
      alias: "异常",
      behavior: "隐私正文",
      focus: "隐私",
      domain: "隐私",
      looseEnds: 0,
      objectives: [],
      narrative: id === a.user.id ? "A_REPORT_BODY" : "B_PRIVATE_REPORT",
      reviewStatus: status,
      reviewNote: "请补充异常焦点",
      submittedAt: new Date(),
    });
    const rows: MissionDoc[] = [];
    for (let i = 0; i < 7; i++) rows.push(mission(`ACTIVE-${i}`, "active", [a.user.id]));
    rows.push(mission("OTHER_ONLY_ACTIVE", "active", [b.user.id]));
    for (let i = 0; i < 7; i++) rows.push(mission(`AVAILABLE-${i}`, "published"));
    rows.push({ ...mission("FULL", "published", [b.user.id]), capacity: 1 });
    rows.push(mission("UPCOMING", "published", [a.user.id]));
    const missing = mission("MISSING", "awaiting_reports", [a.user.id], {
      [b.user.id]: report(b.user.id, "submitted"),
    });
    rows.push(
      missing,
      mission("CHANGES", "awaiting_reports", [a.user.id], {
        [a.user.id]: report(a.user.id, "changes_requested"),
      }),
      mission("SUBMITTED", "awaiting_reports", [a.user.id], {
        [a.user.id]: report(a.user.id, "submitted"),
      }),
      mission("APPROVED", "awaiting_reports", [a.user.id], {
        [a.user.id]: report(a.user.id, "approved"),
      }),
    );
    rows.push(
      mission("READY", "awaiting_reports", [a.user.id, b.user.id], {
        [a.user.id]: report(a.user.id, "approved"),
        [b.user.id]: report(b.user.id, "approved"),
      }),
    );
    rows.push(
      mission("PARTIAL", "awaiting_reports", [a.user.id, b.user.id], {
        [a.user.id]: report(a.user.id, "submitted"),
      }),
    );
    rows.push(mission("EMPTY", "awaiting_reports"));
    await db.collection<MissionDoc>("missions").insertMany(rows);
    await db.collection("characters").updateOne(
      { ownerId: a.user.id },
      {
        $set: {
          anomaly: "whisper",
          reality: "struggling",
          competency: "investigator",
          timeBudget: 7,
          timeSpent: 2,
          "qualities.subtlety": { current: 2, max: 4 },
        },
      },
    );
    const now = new Date();
    for (let i = 0; i < 7; i++)
      await db.collection("internalMail").insertOne({
        _id: randomUUID(),
        branchId: "hq",
        operationId: randomUUID(),
        sender: { id: b.user.id, displayName: "员工 B", role: "player" },
        recipientIds: [a.user.id],
        subject: `A_MAIL_${i}`,
        body: "A_MAIL_PRIVATE_BODY",
        readBy: [],
        createdAt: now,
      });
    await db.collection("internalMail").insertMany([
      {
        _id: randomUUID(),
        branchId: "hq",
        operationId: randomUUID(),
        sender: { id: a.user.id, displayName: "员工 A", role: "player" },
        recipientIds: [b.user.id],
        subject: "B_PRIVATE_MAIL",
        body: "保密",
        readBy: [],
        createdAt: now,
      },
      {
        _id: randomUUID(),
        branchId: "hq",
        operationId: randomUUID(),
        sender: { id: a.user.id, displayName: "员工 A", role: "player" },
        recipientIds: [gmId],
        subject: "GM_MAIL",
        body: "保密",
        readBy: [],
        createdAt: now,
      },
    ]);
    const notices = Array.from({ length: 8 }, (_, i) => ({
      _id: randomUUID(),
      branchId: "hq",
      operationId: randomUUID(),
      title: `NOTICE_${i}`,
      content: "PRIVATE_PREVIEW_BODY",
      level: i === 7 ? "normal" : "important",
      priority: i === 7 ? 0 : 1,
      createdAt: new Date(now.getTime() + i),
    }));
    await db.collection("announcements").insertMany(notices);
    for (const notice of notices.slice(0, 2))
      await db.collection("announcementReceipts").insertOne({
        _id: randomUUID(),
        announcementId: notice._id,
        userId: a.user.id,
        acknowledgedAt: now,
      });
    const response = await request("GET", "/dashboard?role=gm", a.token);
    assert.equal(response.headers["cache-control"], "private, no-store");
    summary = data(response);
    assert.equal(summary.role, "player");
    assert.equal(summary.stats.activeMissions, 7);
    assert.equal(summary.missions.active.length, 5);
    assert.equal(summary.stats.upcomingMissions, 1);
    assert.equal(summary.stats.availableMissions, 7);
    assert.equal(summary.missions.available.length, 5);
    assert.equal(summary.stats.pendingReports, 2);
    assert.equal(summary.stats.reportsInReview, 4);
    assert.equal(summary.stats.unreadMail, 7);
    assert.equal(summary.mail.items.length, 5);
    assert.equal(summary.stats.pendingAnnouncements, 5);
    assert.equal(summary.announcements.items.length, 5);
    assert.ok(summary.announcements.items.every((n: any) => n.level === "important"));
    // timeBudget already holds the unspent allocation; timeSpent is lifetime usage and must not be subtracted again.
    assert.equal(summary.character.timeRemaining, 7);
    assert.equal(summary.character.qaCurrent, 2);
    assert.equal(summary.character.qaMax, 4);
    assert.equal(summary.character.anomalyName, "低语者");
    assert.equal(summary.stats.employeeCount, 0);
    assert.equal(summary.stats.pendingReviews, 0);
    assert.deepEqual(summary.tasks.reviews, []);
    assert.deepEqual(
      new Set(summary.tasks.reports.map((r: any) => r.status)),
      new Set(["missing", "changes_requested"]),
    );
    const serialized = JSON.stringify(summary);
    for (const secret of [
      "GM_SECRET_NOTES",
      "OTHER_ONLY_ACTIVE",
      "B_PRIVATE_REPORT",
      "B_PRIVATE_MAIL",
      "PRIVATE_PREVIEW_BODY",
      "passwordHash",
      "chaosAtEnd",
      "reportData",
      "recipientIds",
    ])
      assert.ok(!serialized.includes(secret), secret);
    assert.ok(
      summary.missions.active.every(
        (m: any) => m.joined && !("chaos" in m) && !("participantIds" in m),
      ),
    );
    const management = data(await request("GET", "/dashboard", gm.token));
    assert.equal(management.character, null);
    assert.equal(management.stats.employeeCount, 2);
    assert.equal(management.stats.activeMissions, 8);
    assert.equal(management.stats.totalMissions, rows.length);
    assert.equal(management.stats.pendingReviews, 2);
    assert.equal(management.stats.readySettlements, 2);
    assert.equal(management.stats.pendingReports, 3);
    assert.equal(management.mail.items[0].subject, "GM_MAIL");
    assert.equal(management.mail.unreadCount, 1);
    assert.equal(management.announcements.pendingCount, 0);
    assert.ok(management.tasks.reviews.every((r: any) => r.playerId === a.user.id));
    assert.deepEqual(
      new Set(management.tasks.settlements.map((m: any) => m.code)),
      new Set(["APPROVED", "READY"]),
    );
    const submitted = data(
      await request("PUT", `/missions/${missing._id}/reports/me`, a.token, {
        outcome: "captured",
        alias: "已补齐",
        behavior: "异常行为",
        focus: "焦点",
        domain: "域界",
        reportedChaos: 3,
        looseEnds: 0,
        objectives: [],
        narrative: "报告内容",
      }),
    );
    assert.equal(submitted.reviewStatus, "submitted");
    summary = data(await request("GET", "/dashboard", a.token));
    assert.equal(summary.stats.pendingReports, 1);
    assert.equal(summary.stats.reportsInReview, 5);
    assert.ok(summary.tasks.reports.every((r: any) => r.mission.id !== missing._id));
    // Counts are independent of both the five-item previews and the older 200-item mission list.
    await db
      .collection<MissionDoc>("missions")
      .insertMany(
        Array.from({ length: 201 }, (_, i) => mission(`MORE-${i}`, "active", [a.user.id])),
      );
    summary = data(await request("GET", "/dashboard", a.token));
    assert.equal(summary.stats.activeMissions, 208);
    assert.equal(summary.missions.active.length, 5);
    const other = data(await request("GET", "/dashboard", b.token));
    assert.equal(other.stats.activeMissions, 1);
    assert.equal(other.mail.unreadCount, 1);
    assert.equal(other.announcements.pendingCount, 7);
  } finally {
    assert.equal(db.databaseName, dbName);
    await db.dropDatabase();
    await app.close();
  }
});
