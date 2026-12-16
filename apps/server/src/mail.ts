import type { FastifyInstance } from "fastify";
import type { Db, Filter } from "mongodb";
import { randomUUID, createHash } from "node:crypto";
import { z } from "zod";
import { ApiError } from "./platform/errors.js";
import type { Communications } from "./company-communications.js";
import type { NotificationOutbox, NotificationOutboxRecord } from "./notification-outbox.js";
import type { Notify } from "./notifications.js";

export const sendMailSchema = z
  .object({
    operationId: z.string().uuid(),
    audience: z.enum(["selected", "all"]).default("selected"),
    recipientIds: z.array(z.string().uuid()).max(50).default([]),
    subject: z.string().trim().min(1).max(160),
    body: z.string().trim().min(1).max(20000),
  })
  .strict();
type Contact = { id: string; displayName: string; role: "player" | "gm" };
type MailDoc = NotificationOutboxRecord & {
  branchId: string;
  sender: Contact;
  recipients: Contact[];
  recipientIds: string[];
  audience: "selected" | "all";
  subject: string;
  body: string;
  createdAt: Date;
  readBy: string[];
  operationId: string;
  requestHash: string;
};

const unreadFor = (userId: string): Filter<MailDoc> => ({
  recipientIds: userId,
  readBy: { $ne: userId },
});

export function createMailQueries(db: Db) {
  const mails = db.collection<MailDoc>("internalMail");
  return {
    async unreadPreview(userId: string, limit: number, branchId = "hq") {
      const row = await mails
        .aggregate<{
          count: { value: number }[];
          items: { id: string; subject: string; sender: Contact; createdAt: Date }[];
        }>([
          { $match: { branchId, ...unreadFor(userId) } },
          {
            $facet: {
              count: [{ $count: "value" }],
              items: [
                { $sort: { createdAt: -1, _id: -1 } },
                { $limit: limit },
                {
                  $project: {
                    _id: 0,
                    id: "$_id",
                    subject: 1,
                    "sender.id": 1,
                    "sender.displayName": 1,
                    "sender.role": 1,
                    createdAt: 1,
                  },
                },
              ],
            },
          },
        ])
        .next();
      return { unreadCount: row?.count[0]?.value ?? 0, items: row?.items ?? [] };
    },
  };
}

export async function registerMail(
  app: FastifyInstance,
  db: Db,
  outbox: NotificationOutbox,
  notify: Notify,
  communications: Communications,
) {
  const mails = db.collection<MailDoc>("internalMail");

  await Promise.all([
    mails.createIndex({ branchId: 1, recipientIds: 1, createdAt: -1, _id: -1 }),
    mails.createIndex({ branchId: 1, "sender.id": 1, createdAt: -1, _id: -1 }),
  ]);
  const delivery = await outbox.register(mails, (mail) =>
    notify(
      {
        kind: "mail",
        branchId: mail.branchId,
        sourceId: mail._id,
        title: mail.subject,
        actor: { id: mail.sender.id, displayName: mail.sender.displayName },
        createdAt: mail.createdAt,
      },
      mail.recipientIds,
    ),
  );
  const contactOf = (c: Contact): Contact => ({
    id: c.id,
    displayName: c.displayName,
    role: c.role,
  });
  function view(mail: MailDoc, userId: string, detail = false) {
    return {
      id: mail._id,
      sender: contactOf(mail.sender),
      recipients: mail.recipients.map(contactOf),
      audience: mail.audience,
      subject: mail.subject,
      createdAt: mail.createdAt,
      isRead: mail.readBy.includes(userId),
      ...(detail ? { body: mail.body } : {}),
    };
  }
  app.get("/api/v1/mail/contacts", async (req) => ({
    data: await communications.contacts(req.office.id),
  }));
  app.get("/api/v1/mail", async (req) => {
    const q = z
      .object({
        box: z.enum(["inbox", "sent"]).default("inbox"),
        offset: z.coerce.number().int().min(0).max(1000000).default(0),
        limit: z.coerce.number().int().min(1).max(50).default(20),
      })
      .strict()
      .parse(req.query);
    const filter: Filter<MailDoc> =
      q.box === "sent" ? { "sender.id": req.user.id } : { recipientIds: req.user.id };
    filter.branchId = req.office.id;
    const [docs, total, unreadCount] = await Promise.all([
      mails.find(filter).sort({ createdAt: -1, _id: -1 }).skip(q.offset).limit(q.limit).toArray(),
      mails.countDocuments(filter),
      mails.countDocuments({ branchId: req.office.id, ...unreadFor(req.user.id) }),
    ]);
    return {
      data: {
        items: docs.map((m) => view(m, req.user.id)),
        total,
        unreadCount,
        offset: q.offset,
        limit: q.limit,
      },
    };
  });
  app.post(
    "/api/v1/mail",
    { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const body = sendMailSchema.parse(req.body);
      if (body.audience === "all" && !req.office.manager)
        throw new ApiError(403, "GM_REQUIRED", "只有总经理可以向全体员工发信。");
      if (body.audience === "all" && body.recipientIds.length)
        throw new ApiError(400, "INVALID_RECIPIENTS", "全员邮件无需指定收件人。");
      const ids = [...new Set(body.recipientIds)].sort();
      if (
        body.audience === "selected" &&
        (!ids.length || (!req.office.manager && ids.length !== 1))
      )
        throw new ApiError(
          400,
          "INVALID_RECIPIENTS",
          "请指定收件人；员工每封邮件只能选择一位收件人。",
        );
      const requestHash = createHash("sha256")
        .update(
          JSON.stringify({ audience: body.audience, ids, subject: body.subject, body: body.body }),
        )
        .digest("hex");
      const prior = () =>
        mails.findOne({
          branchId: req.office.id,
          "sender.id": req.user.id,
          operationId: body.operationId,
        });
      const retry = async (m: MailDoc) => {
        if (m.requestHash !== requestHash)
          throw new ApiError(
            409,
            "MAIL_OPERATION_CONFLICT",
            "发送请求已用于另一封邮件，请重新撰写。",
          );
        await delivery.replay(m);
        return { data: view(m, req.user.id, true) };
      };
      const existing = await prior();
      if (existing) return retry(existing);
      const recipients = await communications.contacts(
        req.office.id,
        body.audience === "all" ? undefined : ids,
        body.audience === "all",
      );
      if (!recipients.length || (body.audience === "selected" && recipients.length !== ids.length))
        throw new ApiError(400, "INVALID_RECIPIENTS", "收件人不存在，或尚无可接收邮件的员工。");
      const mail: MailDoc = {
        _id: randomUUID(),
        branchId: req.office.id,
        sender: {
          id: req.user.id,
          displayName: req.user.displayName,
          role: req.office.manager ? "gm" : "player",
        },
        recipients,
        recipientIds: recipients.map((r) => r.id),
        audience: body.audience,
        subject: body.subject,
        body: body.body,
        createdAt: new Date(),
        readBy: [],
        operationId: body.operationId,
        requestHash,
        _notificationDueAt: new Date(),
      };
      try {
        await mails.insertOne(mail);
      } catch (error) {
        const saved = await prior();
        if (saved) return retry(saved);
        throw error;
      }
      delivery.wake();
      return reply.code(201).send({ data: view(mail, req.user.id, true) });
    },
  );
  app.get("/api/v1/mail/:id", async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const mail = await mails.findOne({
      _id: id,
      branchId: req.office.id,
      $or: [{ "sender.id": req.user.id }, { recipientIds: req.user.id }],
    });
    if (!mail) throw new ApiError(404, "MAIL_NOT_FOUND", "邮件不存在或您没有访问权限。");
    return { data: view(mail, req.user.id, true) };
  });
  app.patch("/api/v1/mail/:id/read", async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const mail = await mails.findOneAndUpdate(
      { branchId: req.office.id, _id: id, recipientIds: req.user.id },
      { $addToSet: { readBy: req.user.id } },
      { returnDocument: "after" },
    );
    if (!mail) throw new ApiError(404, "MAIL_NOT_FOUND", "未找到您收到的邮件。");
    return { data: view(mail, req.user.id, true) };
  });
}
