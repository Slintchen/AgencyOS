import type { FastifyInstance } from "fastify";
import { MongoBulkWriteError, type Db } from "mongodb";
import { companyRoom } from "./company-communications.js";
import type { Server } from "socket.io";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { NotificationOutbox } from "./notification-outbox.js";

// Per-recipient notifications for new mail and announcements. A notification is pushed once over
// Socket.IO while the recipient is online and stays pending until a client reports it shown, so
// clients that were offline can show the backlog in order when they come back.
export const notificationDeliveredSchema = z
  .object({ ids: z.array(z.string().uuid()).min(1).max(50) })
  .strict();
export type NotificationKind = "mail" | "announcement";
type Actor = { id: string; displayName: string };
type NotificationDoc = {
  branchId: string;
  _id: string;
  userId: string;
  kind: NotificationKind;
  sourceId: string;
  title: string;
  actor: Actor;
  level: "important" | "normal" | null;
  createdAt: Date;
  deliveredAt: Date | null;
};
export type NotificationSource = {
  branchId: string;
  kind: NotificationKind;
  sourceId: string;
  title: string;
  actor: Actor;
  level?: "important" | "normal";
  createdAt: Date;
};
/** Creates one notification per recipient (never for the actor). Idempotent per recipient and source. */
export type Notify = (source: NotificationSource, recipientIds: string[]) => Promise<void>;

export const userRoom = (userId: string) => `user:${userId}`;
const DELIVERED_RETENTION_SECONDS = 90 * 24 * 60 * 60;
const view = (n: NotificationDoc) => ({
  id: n._id,
  kind: n.kind,
  sourceId: n.sourceId,
  title: n.title,
  actor: { id: n.actor.id, displayName: n.actor.displayName },
  level: n.level,
  createdAt: n.createdAt,
});

export async function registerNotifications(
  app: FastifyInstance,
  db: Db,
  io: Server,
  outbox: NotificationOutbox,
): Promise<Notify> {
  const notifications = db.collection<NotificationDoc>("notifications");
  await Promise.all([
    notifications.createIndex({ userId: 1, kind: 1, sourceId: 1 }, { unique: true }),
    notifications.createIndex({ userId: 1, deliveredAt: 1, createdAt: 1, _id: 1 }),
    // Shown notifications are only needed for retries and support; pending ones never expire.
    notifications.createIndex(
      { deliveredAt: 1 },
      { expireAfterSeconds: DELIVERED_RETENTION_SECONDS },
    ),
  ]);
  app.get("/api/v1/notifications/pending", async (req) => {
    const q = z
      .object({ limit: z.coerce.number().int().min(1).max(50).default(50) })
      .strict()
      .parse(req.query);
    // Allow a normal send followed immediately by a pending read to see its notification.
    await outbox.waitForCurrentDelivery();
    const filter = { branchId: req.office.id, userId: req.user.id, deliveredAt: null };
    const [docs, total] = await Promise.all([
      notifications.find(filter).sort({ createdAt: 1, _id: 1 }).limit(q.limit).toArray(),
      notifications.countDocuments(filter),
    ]);
    return { data: { items: docs.map(view), total } };
  });
  app.post("/api/v1/notifications/delivered", async (req) => {
    const { ids } = notificationDeliveredSchema.parse(req.body);
    const result = await notifications.updateMany(
      {
        branchId: req.office.id,
        _id: { $in: [...new Set(ids)] },
        userId: req.user.id,
        deliveredAt: null,
      },
      { $set: { deliveredAt: new Date() } },
    );
    return { data: { delivered: result.modifiedCount } };
  });
  return async (source, recipientIds) => {
    const docs: NotificationDoc[] = [...new Set(recipientIds)]
      .filter((id) => id !== source.actor.id)
      .map((userId) => ({
        _id: randomUUID(),
        userId,
        branchId: source.branchId,
        kind: source.kind,
        sourceId: source.sourceId,
        title: source.title,
        actor: source.actor,
        level: source.level ?? null,
        createdAt: source.createdAt,
        deliveredAt: null,
      }));
    if (!docs.length) return;
    let failure: MongoBulkWriteError | undefined;
    const result = await notifications
      .bulkWrite(
        docs.map((doc) => ({
          updateOne: {
            filter: { userId: doc.userId, kind: doc.kind, sourceId: doc.sourceId },
            update: { $setOnInsert: doc },
            upsert: true,
          },
        })),
        { ordered: false },
      )
      .catch((error: unknown) => {
        if (!(error instanceof MongoBulkWriteError)) throw error;
        failure = error;
        return error.result;
      });
    // Push successful inserts even on partial failure. Retrying only pushes new inserts.
    for (const index of Object.keys(result.upsertedIds)) {
      const doc = docs[Number(index)];
      io.to(companyRoom(doc.branchId, doc.userId)).emit("notification:created", view(doc));
    }
    if (failure) throw failure;
  };
}
