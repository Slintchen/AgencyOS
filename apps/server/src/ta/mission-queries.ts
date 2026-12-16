import { manages, branchOf } from "./branches.js";
import type { Document, Filter } from "mongodb";
import { type AuthUser, type ModuleStorage } from "../sdk/index.js";
import type { MissionDoc, ReportDoc } from "./domain.js";

const count = (condition: unknown) => ({ $sum: { $cond: [condition, 1, 0] } });
const and = (...conditions: unknown[]) => ({ $and: conditions });
const eq = (field: string, value: unknown) => ({ $eq: [field, value] });
const visibleToPlayer = (userId: string): Filter<MissionDoc> => ({
  $or: [
    { status: "published" },
    { participantIds: userId },
    { hostIds: userId },
    { hostIds: { $exists: false }, createdBy: userId },
  ],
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
  pendingApprovals: 0,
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
  approvals: MissionPreview[];
};

export function createMissionQueries(storage: ModuleStorage) {
  const missions = storage.collection<MissionDoc>("missions");

  return {
    // Host work (reviews, settlements) counts only missions the user hosts; a platform GM also
    // sees every settlement waiting for a platform GM's approval. Everyone, GMs included, sees
    // the missions they play in and the ones they could join.
    async forDashboard(user: AuthUser, previewLimit: number) {
      const platformGm = manages(user);
      const gm = "$hosting";
      const mine = { $or: ["$joined", "$hosting"] };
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
        { $not: ["$hosting"] },
        { $lt: ["$participantCount", "$capacity"] },
      );
      const awaitingApproval = and(
        platformGm,
        eq("$status", "awaiting_reports"),
        eq("$approvalStatus", "pending"),
      );
      // Submitted plans waiting for a platform GM are no longer the host's to settle.
      const ready = and(
        eq("$status", "awaiting_reports"),
        { $gt: ["$participantCount", 0] },
        eq("$approvedCount", "$participantCount"),
        eq("$approvalStatus", null),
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
        { $match: { branchId: branchOf(user) } },
        ...(platformGm ? [] : [{ $match: visibleToPlayer(user.id) }]),
        {
          $set: {
            participantCount: { $size: { $ifNull: ["$participantIds", []] } },
            joined: { $in: [user.id, { $ifNull: ["$participantIds", []] }] },
            hosting: { $in: [user.id, { $ifNull: ["$hostIds", ["$createdBy"]] }] },
            approvalStatus: { $ifNull: ["$settlementPlan.approval.status", null] },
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
            hosting: 1,
            approvalStatus: 1,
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
                  availableMissions: count(available),
                  pendingReports: {
                    $sum: {
                      $cond: [
                        gm,
                        {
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
                        { $cond: [pendingOwn, 1, 0] },
                      ],
                    },
                  },
                  reportsInReview: {
                    $sum: {
                      $cond: [
                        gm,
                        {
                          $cond: [
                            eq("$status", "awaiting_reports"),
                            { $add: ["$approvedCount", "$submittedCount"] },
                            0,
                          ],
                        },
                        {
                          $cond: [
                            and(eq("$status", "awaiting_reports"), "$joined", {
                              $in: ["$ownStatus", ["submitted", "approved"]],
                            }),
                            1,
                            0,
                          ],
                        },
                      ],
                    },
                  },
                  totalMissions: count(mine),
                  pendingReviews: {
                    $sum: {
                      $cond: [and(gm, eq("$status", "awaiting_reports")), "$submittedCount", 0],
                    },
                  },
                  readySettlements: count(and(gm, ready)),
                  awaitingReportsMissions: count(and(eq("$status", "awaiting_reports"), mine)),
                  pendingApprovals: count(awaitingApproval),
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
              { $match: { $expr: available } },
              scheduled,
              { $limit: previewLimit },
              preview,
            ],
            reports: [
              { $match: { $expr: pendingOwn } },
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
              { $match: { $expr: and(gm, eq("$status", "awaiting_reports")) } },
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
              { $match: { $expr: and(gm, ready) } },
              { $sort: { completedAt: 1, _id: 1 } },
              { $limit: previewLimit },
              preview,
            ],
            approvals: [
              { $match: { $expr: awaitingApproval } },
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
          approvals: result?.approvals ?? [],
        },
      };
    },

    async offlineBriefs(user: AuthUser) {
      const rows = await missions
        .find(
          { branchId: branchOf(user), ...(manages(user) ? {} : visibleToPlayer(user.id)) },
          {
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
          },
        )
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
