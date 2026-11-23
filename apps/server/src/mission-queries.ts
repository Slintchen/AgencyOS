import type { Db, Document, Filter } from "mongodb";
import type { AuthUser, MissionDoc, ReportDoc } from "./domain.js";

const count = (condition: unknown) => ({ $sum: { $cond: [condition, 1, 0] } });
const and = (...conditions: unknown[]) => ({ $and: conditions });
const eq = (field: string, value: unknown) => ({ $eq: [field, value] });
const visibleToPlayer = (userId: string): Filter<MissionDoc> => ({
  $or: [{ status: "published" }, { participantIds: userId }],
});

const emptyStats = {
  activeMissions: 0,
  upcomingMissions: 0,
  availableMissions: 0,
  pendingReports: 0,
  reportsInReview: 0,
  totalMissions: 0,
  pendingReviews: 0,
  readySettlements: 0,
  awaitingReportsMissions: 0,
};

type MissionPreview = Pick<
  MissionDoc,
  "code" | "name" | "type" | "scheduledAt" | "status" | "capacity" | "roomId"
> & {
  id: string;
  participantCount: number;
  joined: boolean;
};
type MissionOverview = {
  stats: (typeof emptyStats & { _id: null })[];
  active: MissionPreview[];
  upcoming: MissionPreview[];
  available: MissionPreview[];
  reports: {
    mission: MissionPreview;
    status: ReportDoc["reviewStatus"] | "missing";
    reviewNote: string;
  }[];
  reviews: { mission: MissionPreview; playerId: string; playerName: string; submittedAt: Date }[];
  settlements: MissionPreview[];
};

export function createMissionQueries(db: Db) {
  const missions = db.collection<MissionDoc>("missions");

  return {
    async forDashboard(user: AuthUser, previewLimit: number) {
      const gm = user.role === "gm";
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
        ...(gm ? [] : [{ $match: visibleToPlayer(user.id) }]),
        {
          $set: {
            participantCount: { $size: { $ifNull: ["$participantIds", []] } },
            joined: { $in: [user.id, { $ifNull: ["$participantIds", []] }] },
            ownStatus: { $ifNull: [`$reportData.${user.id}.reviewStatus`, "missing"] },
            ownReviewNote: { $ifNull: [`$reportData.${user.id}.reviewNote`, ""] },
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
                $filter: {
                  input: "$reports",
                  as: "r",
                  cond: eq("$$r.v.reviewStatus", "submitted"),
                },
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
      const result = await missions.aggregate<MissionOverview>(missionPipeline).next();
      const { _id, ...counts } = result?.stats[0] ?? { _id: null };
      return {
        stats: { ...emptyStats, ...counts },
        missions: {
          active: result?.active ?? [],
          upcoming: result?.upcoming ?? [],
          available: result?.available ?? [],
        },
        tasks: {
          reports: result?.reports ?? [],
          reviews: result?.reviews ?? [],
          settlements: result?.settlements ?? [],
        },
      };
    },

    async offlineBriefs(user: AuthUser) {
      const rows = await missions
        .find(user.role === "gm" ? {} : visibleToPlayer(user.id), {
          projection: {
            _id: 1,
            code: 1,
            name: 1,
            type: 1,
            summary: 1,
            scheduledAt: 1,
            capacity: 1,
            status: 1,
            roomId: 1,
            participantIds: 1,
          },
        })
        .sort({ createdAt: -1 })
        .limit(200)
        .toArray();
      return rows.map((m) => ({
        id: m._id,
        code: m.code,
        name: m.name,
        type: m.type,
        summary: m.summary,
        scheduledAt: m.scheduledAt,
        capacity: m.capacity,
        status: m.status,
        roomId: m.roomId,
        participantCount: m.participantIds.length,
        joined: m.participantIds.includes(user.id),
      }));
    },
  };
}
