import type { FastifyInstance } from "fastify";
import type { Db, Document } from "mongodb";
import type { CharacterDoc } from "./domain.js";

// Read-only, role-specific projections; full missions, reports, cards and mail never escape.
const previewLimit = 5;
const count = (condition: unknown) => ({ $sum: { $cond: [condition, 1, 0] } });
const and = (...conditions: unknown[]) => ({ $and: conditions });
const eq = (field: string, value: unknown) => ({ $eq: [field, value] });

export async function registerDashboard(
  app: FastifyInstance,
  db: Db,
  catalog: {
    anomalies: { id: string; zh: string }[];
    realities: { id: string; zh: string }[];
    competencies: { id: string; zh: string }[];
  },
) {
  await db.collection("missions").createIndex({ participantIds: 1, status: 1, scheduledAt: 1 });
  app.get("/api/v1/dashboard", async (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const gm = req.user.role === "gm";
    const mine = gm ? true : "$joined";
    const scheduled = { $sort: { scheduledAt: 1, _id: 1 } };
    const preview = {
      $project: {
        _id: 0,
        id: "$_id",
        code: 1,
        name: 1,
        type: 1,
        scheduledAt: 1,
        status: 1,
        capacity: 1,
        participantCount: 1,
        roomId: 1,
        joined: 1,
      },
    };
    const pendingOwn = and(eq("$status", "awaiting_reports"), "$joined", {
      $in: ["$ownStatus", ["missing", "changes_requested"]],
    });
    const available = and(
      eq("$status", "published"),
      { $not: ["$joined"] },
      { $lt: ["$participantCount", "$capacity"] },
    );
    const ready = and(
      eq("$status", "awaiting_reports"),
      { $gt: ["$participantCount", 0] },
      eq("$approvedCount", "$participantCount"),
    );
    const missionFields = {
      id: "$_id",
      code: "$code",
      name: "$name",
      type: "$type",
      scheduledAt: "$scheduledAt",
      status: "$status",
      capacity: "$capacity",
      participantCount: "$participantCount",
      roomId: "$roomId",
      joined: "$joined",
    };
    const missionPipeline: Document[] = [
      ...(!gm
        ? [{ $match: { $or: [{ participantIds: req.user.id }, { status: "published" }] } }]
        : []),
      {
        $set: {
          participantCount: { $size: { $ifNull: ["$participantIds", []] } },
          joined: { $in: [req.user.id, { $ifNull: ["$participantIds", []] }] },
          ownStatus: { $ifNull: [`$reportData.${req.user.id}.reviewStatus`, "missing"] },
          ownReviewNote: { $ifNull: [`$reportData.${req.user.id}.reviewNote`, ""] },
          reports: {
            $filter: {
              input: { $objectToArray: { $ifNull: ["$reportData", {}] } },
              as: "r",
              cond: { $in: ["$$r.k", { $ifNull: ["$participantIds", []] }] },
            },
          },
        },
      },
      {
        $set: {
          approvedCount: {
            $size: {
              $filter: { input: "$reports", as: "r", cond: eq("$$r.v.reviewStatus", "approved") },
            },
          },
          submittedCount: {
            $size: {
              $filter: { input: "$reports", as: "r", cond: eq("$$r.v.reviewStatus", "submitted") },
            },
          },
        },
      },
      {
        $project: {
          code: 1,
          name: 1,
          type: 1,
          scheduledAt: 1,
          status: 1,
          capacity: 1,
          roomId: 1,
          joined: 1,
          ownStatus: 1,
          ownReviewNote: 1,
          completedAt: 1,
          participantCount: 1,
          approvedCount: 1,
          submittedCount: 1,
          reports: {
            $map: {
              input: "$reports",
              as: "r",
              in: {
                k: "$$r.k",
                v: {
                  reviewStatus: "$$r.v.reviewStatus",
                  playerName: "$$r.v.playerName",
                  submittedAt: "$$r.v.submittedAt",
                },
              },
            },
          },
        },
      },
      {
        $facet: {
          stats: [
            {
              $group: {
                _id: null,
                activeMissions: count(and(eq("$status", "active"), mine)),
                upcomingMissions: count(and(eq("$status", "published"), mine)),
                availableMissions: count(gm ? eq("$status", "published") : available),
                pendingReports: gm
                  ? {
                      $sum: {
                        $cond: [
                          eq("$status", "awaiting_reports"),
                          {
                            $subtract: [
                              "$participantCount",
                              { $add: ["$approvedCount", "$submittedCount"] },
                            ],
                          },
                          0,
                        ],
                      },
                    }
                  : count(pendingOwn),
                reportsInReview: gm
                  ? {
                      $sum: {
                        $cond: [
                          eq("$status", "awaiting_reports"),
                          { $add: ["$approvedCount", "$submittedCount"] },
                          0,
                        ],
                      },
                    }
                  : count(
                      and(eq("$status", "awaiting_reports"), "$joined", {
                        $in: ["$ownStatus", ["submitted", "approved"]],
                      }),
                    ),
                totalMissions: count(mine),
                pendingReviews: gm
                  ? { $sum: { $cond: [eq("$status", "awaiting_reports"), "$submittedCount", 0] } }
                  : { $sum: 0 },
                readySettlements: count(gm ? ready : false),
                awaitingReportsMissions: count(and(eq("$status", "awaiting_reports"), mine)),
              },
            },
          ],
          active: [
            { $match: { $expr: and(eq("$status", "active"), mine) } },
            scheduled,
            { $limit: previewLimit },
            preview,
          ],
          upcoming: [
            { $match: { $expr: and(eq("$status", "published"), mine) } },
            scheduled,
            { $limit: previewLimit },
            preview,
          ],
          available: [
            { $match: { $expr: gm ? false : available } },
            scheduled,
            { $limit: previewLimit },
            preview,
          ],
          reports: [
            { $match: { $expr: gm ? false : pendingOwn } },
            { $sort: { completedAt: 1, _id: 1 } },
            { $limit: previewLimit },
            {
              $project: {
                _id: 0,
                mission: missionFields,
                status: "$ownStatus",
                reviewNote: "$ownReviewNote",
              },
            },
          ],
          reviews: [
            { $match: { $expr: gm ? eq("$status", "awaiting_reports") : false } },
            { $unwind: "$reports" },
            { $match: { "reports.v.reviewStatus": "submitted" } },
            { $sort: { "reports.v.submittedAt": 1, _id: 1, "reports.k": 1 } },
            { $limit: previewLimit },
            {
              $project: {
                _id: 0,
                mission: missionFields,
                playerId: "$reports.k",
                playerName: "$reports.v.playerName",
                submittedAt: "$reports.v.submittedAt",
              },
            },
          ],
          settlements: [
            { $match: { $expr: gm ? ready : false } },
            { $sort: { completedAt: 1, _id: 1 } },
            { $limit: previewLimit },
            preview,
          ],
        },
      },
    ];
    const [missionRows, mailRows, announcementRows, employeeCount, card] = await Promise.all([
      db.collection("missions").aggregate(missionPipeline).toArray(),
      db
        .collection("internalMail")
        .aggregate([
          { $match: { recipientIds: req.user.id, readBy: { $ne: req.user.id } } },
          {
            $facet: {
              count: [{ $count: "value" }],
              items: [
                { $sort: { createdAt: -1, _id: -1 } },
                { $limit: previewLimit },
                { $project: { _id: 0, id: "$_id", subject: 1, sender: 1, createdAt: 1 } },
              ],
            },
          },
        ])
        .toArray(),
      db
        .collection("announcements")
        .aggregate([
          ...(gm
            ? []
            : [
                {
                  $lookup: {
                    from: "announcementReceipts",
                    let: { noticeId: "$_id" },
                    pipeline: [
                      {
                        $match: {
                          $expr: and(
                            eq("$announcementId", "$$noticeId"),
                            eq("$userId", req.user.id),
                          ),
                        },
                      },
                      { $limit: 1 },
                    ],
                    as: "receipts",
                  },
                },
              ]),
          { $set: { acknowledged: gm ? true : { $gt: [{ $size: "$receipts" }, 0] } } },
          {
            $facet: {
              count: [{ $match: { level: "important", acknowledged: false } }, { $count: "value" }],
              items: [
                { $sort: { priority: -1, createdAt: -1, _id: -1 } },
                { $limit: previewLimit },
                {
                  $project: {
                    _id: 0,
                    id: "$_id",
                    title: 1,
                    level: 1,
                    createdAt: 1,
                    acknowledged: 1,
                  },
                },
              ],
            },
          },
        ])
        .toArray(),
      gm ? db.collection("users").countDocuments({ role: "player" }) : Promise.resolve(0),
      gm
        ? Promise.resolve(null)
        : db.collection<CharacterDoc>("characters").findOne(
            { ownerId: req.user.id },
            {
              projection: {
                _id: 1,
                name: 1,
                codename: 1,
                agencyTitle: 1,
                agencyStanding: 1,
                anomaly: 1,
                reality: 1,
                competency: 1,
                commendations: 1,
                demerits: 1,
                timeBudget: 1,
                timeSpent: 1,
                qualities: 1,
              },
            },
          ),
    ]);
    const missions = missionRows[0];
    const mail = {
      unreadCount: mailRows[0]?.count[0]?.value ?? 0,
      items: mailRows[0]?.items ?? [],
    };
    const announcements = {
      pendingCount: announcementRows[0]?.count[0]?.value ?? 0,
      items: announcementRows[0]?.items ?? [],
    };
    const stats = {
      activeMissions: 0,
      upcomingMissions: 0,
      availableMissions: 0,
      pendingReports: 0,
      reportsInReview: 0,
      totalMissions: 0,
      pendingReviews: 0,
      readySettlements: 0,
      awaitingReportsMissions: 0,
      ...missions?.stats[0],
      unreadMail: mail.unreadCount,
      pendingAnnouncements: announcements.pendingCount,
      employeeCount,
    };
    delete stats._id;
    const qa = Object.values(card?.qualities ?? {});
    const character = card
      ? {
          id: card._id,
          name: card.name,
          codename: card.codename,
          agencyTitle: card.agencyTitle,
          agencyStanding: card.agencyStanding,
          anomaly: card.anomaly,
          reality: card.reality,
          competency: card.competency,
          commendations: card.commendations,
          demerits: card.demerits,
          anomalyName: catalog.anomalies.find((a) => a.id === card.anomaly)?.zh ?? card.anomaly,
          realityName: catalog.realities.find((a) => a.id === card.reality)?.zh ?? card.reality,
          competencyName:
            catalog.competencies.find((a) => a.id === card.competency)?.zh ?? card.competency,
          timeRemaining: Math.max(0, card.timeBudget ?? 0),
          qaCurrent: qa.reduce((sum, q) => sum + q.current, 0),
          qaMax: qa.reduce((sum, q) => sum + q.max, 0),
          needsSetup:
            !card.anomaly || !card.reality || !card.competency || !qa.some((q) => q.max > 0),
        }
      : null;
    return {
      data: {
        role: req.user.role,
        generatedAt: new Date(),
        stats,
        character,
        mail,
        announcements,
        missions: {
          active: missions?.active ?? [],
          upcoming: missions?.upcoming ?? [],
          available: missions?.available ?? [],
        },
        tasks: {
          reports: missions?.reports ?? [],
          reviews: missions?.reviews ?? [],
          settlements: missions?.settlements ?? [],
        },
      },
    };
  });
}
