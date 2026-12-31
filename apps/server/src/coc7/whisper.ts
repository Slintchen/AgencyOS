import { cocRequestSchemas } from "./request-schemas.js";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { createHash } from "node:crypto";
import { z } from "zod";
import {
  ApiError,
  pick,
  project,
  type DiceRollDoc,
  type ModuleDice,
  type ModuleStorage,
} from "../sdk/index.js";
import { rollFields, whisperFields } from "./views.js";
import { roomScope } from "./closed-access.js";
import { noPush, type Coc7Push } from "./push.js";
import type { Card, Scenario } from "./api.js";
import { cardRollSchema, rollForCard } from "./card-roll.js";

type Whisper = {
  _id: string;
  scenarioId: string;
  senderId: string;
  recipientId: string;
  author: string;
  recipientName: string;
  authorRole: "gm" | "player";
  kind: "text" | "roll" | "system";
  content: string;
  roll?: any;
  createdAt: Date;
  requestHash: string;
  updatedAt?: Date;
  retractedAt?: Date;
  retractedBy?: string;
  /** Platform dice records behind `roll`. Internal: views drop keys starting with "_". */
  _diceRollIds?: string[];
  /** Those records until they are written to the dice service. Internal. */
  _pendingDice?: DiceRollDoc[];
};
type ReadCursor = { _id: string; at: Date; messageId: string };
export function publicWhisper(m: Whisper) {
  return {
    id: m._id,
    ...pick(m, whisperFields),
    ...(m.roll ? { roll: project(m.roll, rollFields) } : {}),
    userId: m.senderId,
    presentation: "bubble" as const,
    channel: "whisper" as const,
  };
}
export function whisperExportText(m: Whisper) {
  return `[${m.createdAt.toISOString()}] [私聊 ${m.author} → ${m.recipientName}] ${m.content}${m.roll ? "\n" + JSON.stringify(project(m.roll, rollFields)) : ""}`;
}
export function whisperExportFilter(scenarioId: string, userId: string, keeper: boolean) {
  return {
    scenarioId,
    ...(keeper ? {} : { $or: [{ senderId: userId }, { recipientId: userId }] }),
  };
}

export async function registerWhispers(
  app: FastifyInstance,
  storage: ModuleStorage,
  dice: ModuleDice,
  push: Coc7Push = noPush,
) {
  const whispers = storage.collection<Whisper>("coc7Whispers"),
    reads = storage.collection<ReadCursor>("coc7WhisperReads"),
    scenarios = storage.collection<Scenario>("coc7Scenarios"),
    cards = storage.collection<Card>("coc7Characters");
  await whispers.createIndex({
    scenarioId: 1,
    senderId: 1,
    recipientId: 1,
    createdAt: -1,
    _id: -1,
  });
  await dice.recover(whispers);
  const members = (s: Scenario) => [
    { userId: s.keeperId, name: s.keeperName, role: "gm" as const },
    ...s.participants.map((p) => ({
      userId: p.userId,
      name: p.characterName,
      characterName: p.characterName,
      role: "player" as const,
    })),
  ];
  const access = async (req: FastifyRequest) => {
    const p = req.params as { id: string; peerId?: string },
      s = await scenarios.findOne({ _id: p.id, ...roomScope(req.user.id) });
    if (!s) throw new ApiError(404, "COC_SCENARIO", "调查不存在。");
    const list = members(s);
    if (!list.some((m) => m.userId === req.user.id))
      throw new ApiError(403, "COC_WHISPER_ACCESS", "只有本次调查的参与者可以使用私聊。");
    if (s.status === "recruiting") throw new ApiError(409, "COC_NOT_STARTED", "守密人尚未开场。");
    const current =
      s.status === "completed"
        ? []
        : await cards
            .find(
              {
                _id: { $in: s.participants.map((p) => p.characterId) },
                "enrollmentLocks.scenarioId": s._id,
              },
              { projection: { _id: 1, "profile.name": 1 } },
            )
            .toArray();
    for (const person of list)
      if (person.role === "player") {
        const membership = s.participants.find((p) => p.userId === person.userId),
          name = current.find((c) => c._id === membership?.characterId)?.profile.name;
        if (name) {
          person.name = name;
          person.characterName = name;
        }
      }
    const peer = p.peerId
      ? list.find((m) => m.userId === p.peerId && m.userId !== req.user.id)
      : undefined;
    if (p.peerId && !peer)
      throw new ApiError(404, "COC_WHISPER_PEER", "请选择本次调查中另一位调查员或守密人。");
    return { s, list, peer };
  };
  const pair = (sid: string, userId: string, peerId: string) => ({
    scenarioId: sid,
    $or: [
      { senderId: userId, recipientId: peerId },
      { senderId: peerId, recipientId: userId },
    ],
  });
  const readId = (sid: string, userId: string, peerId: string) => [sid, userId, peerId].join(":");
  app.get("/api/v1/coc7/scenarios/:id/whispers/peers", async (req) => {
    const { s, list } = await access(req);
    const cursors = await reads
      .find({
        _id: {
          $in: list
            .filter((p) => p.userId !== req.user.id)
            .map((p) => readId(s._id, req.user.id, p.userId)),
        },
      })
      .toArray();
    return {
      data: await Promise.all(
        list
          .filter((p) => p.userId !== req.user.id)
          .map(async (p) => {
            const cursor = cursors.find((c) => c._id === readId(s._id, req.user.id, p.userId));
            const after = cursor
              ? {
                  $or: [
                    { createdAt: { $gt: cursor.at } },
                    { createdAt: cursor.at, _id: { $gt: cursor.messageId } },
                  ],
                }
              : {};
            return {
              ...p,
              unread: await whispers.countDocuments({
                scenarioId: s._id,
                senderId: p.userId,
                recipientId: req.user.id,
                ...after,
              }),
            };
          }),
      ),
    };
  });
  app.get("/api/v1/coc7/scenarios/:id/whispers/:peerId/messages", async (req) => {
    const { s, peer } = await access(req),
      q = z.object({ before: z.uuid().optional() }).parse(req.query),
      base = pair(s._id, req.user.id, peer!.userId);
    let where: any = base;
    if (q.before) {
      const cursor = await whispers.findOne({ _id: q.before, ...base });
      if (!cursor) throw new ApiError(400, "COC_CURSOR", "私聊记录游标无效。");
      where = {
        $and: [
          base,
          {
            $or: [
              { createdAt: { $lt: cursor.createdAt } },
              { createdAt: cursor.createdAt, _id: { $lt: cursor._id } },
            ],
          },
        ],
      };
    }
    const list = await whispers.find(where).sort({ createdAt: -1, _id: -1 }).limit(101).toArray();
    return {
      data: {
        items: list.slice(0, 100).reverse().map(publicWhisper),
        hasMore: list.length > 100,
      },
    };
  });
  app.post("/api/v1/coc7/scenarios/:id/whispers/:peerId/read", async (req) => {
    const { s, peer } = await access(req),
      b = cocRequestSchemas["POST /coc7/scenarios/{id}/whispers/{peerId}/read"].parse(req.body),
      m = await whispers.findOne({
        _id: b.messageId,
        ...pair(s._id, req.user.id, peer!.userId),
      });
    if (!m) throw new ApiError(404, "COC_WHISPER_MESSAGE", "私聊记录不存在。");
    const _id = readId(s._id, req.user.id, peer!.userId);
    await reads.updateOne(
      { _id },
      { $setOnInsert: { _id, at: new Date(0), messageId: "" } },
      { upsert: true },
    );
    await reads.updateOne(
      {
        _id,
        $or: [{ at: { $lt: m.createdAt } }, { at: m.createdAt, messageId: { $lt: m._id } }],
      },
      { $set: { at: m.createdAt, messageId: m._id } },
    );
    // The reader's other windows update their unread count.
    push.changed(s._id, "whispers", { users: [req.user.id] });
    return { data: { read: true } };
  });
  async function send(req: FastifyRequest, kind: "text" | "roll") {
    const { s, peer, list } = await access(req);
    const b =
      kind === "text"
        ? cocRequestSchemas["POST /coc7/scenarios/{id}/whispers/{peerId}/messages"].parse(req.body)
        : cocRequestSchemas["POST /coc7/scenarios/{id}/whispers/{peerId}/rolls"].parse(req.body);
    const hash = createHash("sha256")
      .update(
        JSON.stringify({
          scenarioId: s._id,
          senderId: req.user.id,
          recipientId: peer!.userId,
          kind,
          ...b,
        }),
      )
      .digest("hex");
    const same = (m: Whisper) => {
      if (m.requestHash !== hash)
        throw new ApiError(409, "COC_OPERATION_CONFLICT", "同一操作编号不能用于不同的私聊消息。");
      return publicWhisper(m);
    };
    const prior = await whispers.findOne({ _id: b.operationId });
    if (prior) {
      await dice.settleCommitted(whispers, prior._id);
      return same(prior);
    }
    if (s.status !== "active")
      throw new ApiError(409, "COC_ROOM_CLOSED", "调查已经结束，私聊记录仅供查看。");
    let roll: any,
      content: string,
      diceRollIds: string[] | undefined,
      drafts: DiceRollDoc[] = [];
    if (kind === "text") content = (b as { content: string }).content;
    else {
      const input = b as z.infer<typeof cardRollSchema>,
        p =
          s.keeperId === req.user.id
            ? s.participants.find((p) => p.characterId === input.characterId)
            : s.participants.find((p) => p.userId === req.user.id);
      if (!p) throw new ApiError(400, "COC_ROLL_CHARACTER", "请选择本剧本的调查员。");
      const c = await cards.findOne({ _id: p.characterId });
      if (!c) throw new ApiError(404, "COC_CARD", "调查员不存在。");
      // Only the two parties read a private thread, so only the roller reads the record.
      const rolls = dice.batch();
      ({ roll, diceRollIds } = rollForCard(c, input, rolls, {
        tableId: s._id,
        actorId: req.user.id,
        visibility: "private",
      }));
      drafts = rolls.drafts;
      content = `${c.profile.name} · ${roll.label}：${input.purpose}`;
    }
    const self = list.find((p) => p.userId === req.user.id)!;
    const m: Whisper = {
      _id: b.operationId,
      scenarioId: s._id,
      senderId: req.user.id,
      recipientId: peer!.userId,
      author: self.name,
      recipientName: peer!.name,
      authorRole: self.role,
      kind,
      content,
      ...(roll ? { roll, _diceRollIds: diceRollIds, _pendingDice: drafts } : {}),
      createdAt: new Date(),
      requestHash: hash,
    };
    try {
      await whispers.insertOne(m);
    } catch (error: any) {
      if (error?.code !== 11000) throw error;
      const winner = await whispers.findOne({ _id: m._id });
      if (!winner) throw error;
      return same(winner);
    }
    push.changed(s._id, "whispers", { users: [m.senderId, m.recipientId] });
    // Recorded only once this request's whisper is the one stored under the operation id.
    if (drafts.length) await dice.settleCommitted(whispers, m._id);
    return publicWhisper(m);
  }
  app.post("/api/v1/coc7/scenarios/:id/whispers/:peerId/messages", async (req, reply) =>
    reply.code(201).send({ data: await send(req, "text") }),
  );
  app.post("/api/v1/coc7/scenarios/:id/whispers/:peerId/rolls", async (req, reply) =>
    reply.code(201).send({ data: await send(req, "roll") }),
  );
}
