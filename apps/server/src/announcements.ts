import type { FastifyInstance } from "fastify";
import type { Db } from "mongodb";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { ApiError } from "./platform/errors.js";
import type { Communications } from "./company-communications.js";
import { isPlatformGm, type AuthUser, type UserDoc } from "./platform/accounts.js";
import type { NotificationOutbox, NotificationOutboxRecord } from "./notification-outbox.js";
import type { Notify } from "./notifications.js";

export const announcementSchema = z
  .object({
    operationId: z.string().uuid(),
    title: z.string().trim().min(1).max(160),
    content: z.string().trim().min(1).max(20000),
    level: z.enum(["important", "normal"]),
  })
  .strict();
type Announcement = NotificationOutboxRecord & {
  branchId: string;
  recipientIds?: string[];
  title: string;
  content: string;
  level: "important" | "normal";
  priority: number;
  author: { id: string; displayName: string };
  createdAt: Date;
  operationId: string;
  requestHash: string;
};
type Receipt = {
  branchId: string;
  _id: string;
  announcementId: string;
  userId: string;
  acknowledgedAt: Date;
};

function ownReceiptLookup(userId: string) {
  return {
    $lookup: {
      from: "announcementReceipts",
      let: { noticeId: "$_id" },
      pipeline: [
        {
          $match: {
            $expr: {
              $and: [{ $eq: ["$announcementId", "$$noticeId"] }, { $eq: ["$userId", userId] }],
            },
          },
        },
        { $limit: 1 },
      ],
      as: "receipts",
    },
  };
}

export function createAnnouncementQueries(db: Db) {
  const notices = db.collection<Announcement>("announcements");
  return {
    async forDashboard(user: AuthUser, limit: number, branchId = "hq", gm = isPlatformGm(user)) {
      const row = await notices
        .aggregate<{
          count: { value: number }[];
          items: (Pick<Announcement, "title" | "level" | "createdAt"> & {
            id: string;
            acknowledged: boolean;
          })[];
        }>([
          { $match: { branchId } },
          ...(gm ? [] : [ownReceiptLookup(user.id)]),
          { $set: { acknowledged: gm ? true : { $gt: [{ $size: "$receipts" }, 0] } } },
          {
            $facet: {
              count: [{ $match: { level: "important", acknowledged: false } }, { $count: "value" }],
              items: [
                { $sort: { priority: -1, createdAt: -1, _id: -1 } },
                { $limit: limit },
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
        .next();
      return { pendingCount: row?.count[0]?.value ?? 0, items: row?.items ?? [] };
    },
  };
}

export async function registerAnnouncements(
  app: FastifyInstance,
  db: Db,
  outbox: NotificationOutbox,
  notify: Notify,
  communications: Communications,
) {
  const notices = db.collection<Announcement>("announcements");
  const receipts = db.collection<Receipt>("announcementReceipts");
  const users = db.collection<UserDoc>("users");
  // Keep the publication cutoff even when delivery runs after new users register.
  const delivery = await outbox.register(notices, async (n) =>
    notify(
      {
        kind: "announcement",
        branchId: n.branchId,
        sourceId: n._id,
        title: n.title,
        actor: n.author,
        level: n.level,
        createdAt: n.createdAt,
      },
      n.recipientIds ??
        (
          await users
            .find({ createdAt: { $lte: n.createdAt } }, { projection: { _id: 1 } })
            .toArray()
        ).map((u) => u._id),
    ),
  );
  await Promise.all([
    notices.createIndex({ branchId: 1, priority: -1, createdAt: -1, _id: -1 }),

    receipts.createIndex({ userId: 1, announcementId: 1 }, { unique: true }),
  ]);
  const view = (n: Announcement) => ({
    id: n._id,
    title: n.title,
    content: n.content,
    level: n.level,
    author: { id: n.author.id, displayName: n.author.displayName },
    createdAt: n.createdAt,
  });
  app.get("/api/v1/announcements", async (req) => {
    const q = z
      .object({
        offset: z.coerce.number().int().min(0).max(1000000).default(0),
        limit: z.coerce.number().int().min(1).max(50).default(20),
      })
      .strict()
      .parse(req.query);
    const [docs, total] = await Promise.all([
      notices
        .find({ branchId: req.office.id })
        .sort({ priority: -1, createdAt: -1, _id: -1 })
        .skip(q.offset)
        .limit(q.limit)
        .toArray(),
      notices.countDocuments({ branchId: req.office.id }),
    ]);
    return { data: { items: docs.map(view), total, offset: q.offset, limit: q.limit } };
  });
  app.get("/api/v1/announcements/pending", async (req) => {
    if (req.office.manager) throw new ApiError(403, "PLAYER_REQUIRED", "仅员工需要确认重要公告。");
    const docs = await notices
      .aggregate<Announcement>([
        { $match: { branchId: req.office.id, level: "important" } },
        { $sort: { createdAt: -1, _id: -1 } },
        ownReceiptLookup(req.user.id),
        { $match: { "receipts.0": { $exists: false } } },
        { $limit: 50 },
        { $project: { receipts: 0 } },
      ])
      .toArray();
    return { data: { items: docs.map(view) } };
  });
  app.post("/api/v1/announcements", async (req, reply) => {
    if (!req.office.manager) throw new ApiError(403, "GM_REQUIRED", "只有总经理可以发布公告。");
    const { operationId, ...body } = announcementSchema.parse(req.body);
    const requestHash = createHash("sha256").update(JSON.stringify(body)).digest("hex");
    const prior = () =>
      notices.findOne({ branchId: req.office.id, "author.id": req.user.id, operationId });
    const retry = async (n: Announcement) => {
      if (n.requestHash !== requestHash)
        throw new ApiError(409, "ANNOUNCEMENT_CONFLICT", "该发布请求已用于其他公告。");
      await delivery.replay(n);
      return { data: view(n) };
    };
    const existing = await prior();
    if (existing) return retry(existing);
    const notice: Announcement = {
      _id: randomUUID(),
      ...body,
      branchId: req.office.id,
      recipientIds: (await communications.contacts(req.office.id)).map((c) => c.id),
      operationId,
      requestHash,
      priority: body.level === "important" ? 1 : 0,
      author: { id: req.user.id, displayName: req.user.displayName },
      createdAt: new Date(),
      _notificationDueAt: new Date(),
    };
    try {
      await notices.insertOne(notice);
    } catch (error) {
      const saved = await prior();
      if (saved) return retry(saved);
      throw error;
    }
    delivery.wake();
    return reply.code(201).send({ data: view(notice) });
  });
  app.post("/api/v1/announcements/:id/acknowledge", async (req) => {
    if (req.office.manager) throw new ApiError(403, "PLAYER_REQUIRED", "仅员工需要确认重要公告。");
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const notice = await notices.findOne({ branchId: req.office.id, _id: id, level: "important" });
    if (!notice) throw new ApiError(404, "ANNOUNCEMENT_NOT_FOUND", "未找到需要确认的重要公告。");
    const receipt: Receipt = {
      _id: randomUUID(),
      branchId: req.office.id,
      announcementId: id,
      userId: req.user.id,
      acknowledgedAt: new Date(),
    };
    await receipts.updateOne(
      { announcementId: id, userId: req.user.id },
      { $setOnInsert: receipt },
      { upsert: true },
    );
    return { data: { acknowledged: true, announcementId: id } };
  });
}
