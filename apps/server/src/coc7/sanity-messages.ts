import { randomUUID } from "node:crypto";
import type { FastifyRequest } from "fastify";
import { ApiError, type ChannelFields, type ModuleStorage } from "../sdk/index.js";
import type { Message, Scenario } from "./api.js";
import type { PlayAccess } from "./play.js";
import { percentileResult } from "./rules.js";
import type { SettleCommand } from "./sanity-schema.js";
import type { publicWhisper } from "./whisper.js";

type Whisper = Parameters<typeof publicWhisper>[0];
export type Seat = Scenario["participants"][number];
export type Context = {
  storage: ModuleStorage;
  a: PlayAccess;
  s: Scenario;
  req: FastifyRequest;
  seat: Seat;
};

export function invalid(message: string): never {
  throw new ApiError(400, "COC_SANITY_INPUT", message);
}

export async function channel(
  { a, s, req, seat }: Context,
  choice: { scene?: string; faction?: string },
  original?: Message,
) {
  if (
    original &&
    ((original.scene !== undefined && !original.scene?.id) ||
      (original.faction !== undefined && !original.faction) ||
      (original.scene && original.faction) ||
      (choice.scene !== undefined && choice.scene !== original.scene?.id) ||
      (choice.faction !== undefined && choice.faction !== original.faction))
  )
    invalid("请选择原检定所在的频道。");
  const requested = original ? { scene: original.scene?.id, faction: original.faction } : choice;
  const tag = await a.push.scenes.tag(s._id, req.user, requested);
  if (
    tag.scene?.id !== requested.scene ||
    tag.faction !== requested.faction ||
    (original && tag.mapInstanceId !== original.mapInstanceId) ||
    ((tag.scene || tag.faction) && !tag.audience?.includes(seat.userId)) ||
    (original && tag.audience?.some((id) => !original.audience?.includes(id)))
  )
    throw new ApiError(
      409,
      "COC_SANITY_CONFLICT",
      "频道已变更，不能扩大原骰受众。请核对调查员和频道。",
    );
  return tag;
}

/** The list of linkable rolls and both settlement paths use the same endpoints and checks. */
export function sanityRollFilters(s: Scenario, seat: Seat, peerId = seat.userId) {
  const filter = {
    scenarioId: s._id,
    kind: "roll" as const,
    retractedAt: { $exists: false },
  };
  return {
    whisper: {
      ...filter,
      $or: [
        { senderId: peerId, recipientId: s.keeperId },
        { senderId: s.keeperId, recipientId: peerId },
      ],
    },
    table: {
      ...filter,
      userId: { $in: [s.keeperId, seat.userId] },
      npcId: { $exists: false },
      $or: [{ visibility: "table" as const }, { visibility: { $exists: false } }],
    },
  };
}

export function sanityRollCheck(message: Pick<Message, "roll" | "characterId">, seat: Seat) {
  const { roll } = message;
  if (
    roll?.kind !== "sanity" ||
    roll.characterId !== seat.characterId ||
    ("characterId" in message && message.characterId !== seat.characterId) ||
    roll.difficulty !== "regular" ||
    roll.bonus !== 0 ||
    roll.pushed ||
    roll.pushOf ||
    roll.pushRequest ||
    roll.luck ||
    roll.combatId ||
    roll.attackId ||
    roll.opposedId ||
    !Number.isInteger(roll.value) ||
    roll.value < 1 ||
    roll.value > 100 ||
    !Number.isInteger(roll.target) ||
    roll.target < 0 ||
    roll.target > 99
  )
    return;
  return percentileResult(roll.value, roll.target);
}

/** The collection, both endpoints and the seated character are part of the identity of a roll. */
export async function source(ctx: Context, b: SettleCommand, peerId?: string) {
  const { storage, s, seat } = ctx;
  const filter = sanityRollFilters(s, seat, peerId);
  const message = !b.rollMessageId
    ? null
    : peerId
      ? await storage.collection<Whisper>("coc7Whispers").findOne({
          ...filter.whisper,
          _id: b.rollMessageId,
        })
      : await storage.collection<Message>("coc7Messages").findOne({
          ...filter.table,
          _id: b.rollMessageId,
        });
  if (b.rollMessageId && !message)
    throw new ApiError(404, "COC_SANITY_NOT_FOUND", "没有可用的本桌理智检定。");
  const check = message ? sanityRollCheck(message, seat) : undefined;
  if (message && !check) invalid("只能选择该调查员的普通理智检定。");
  const tag = peerId
    ? {}
    : await channel(ctx, b, message && "userId" in message ? message : undefined);
  return { tag, check };
}

/** The card outbox uses _delivery to distinguish a whisper; no table placeholder is posted. */
export function announcement(
  { s, req, seat }: Pick<Context, "s" | "seat"> & { req: { user: { id: string } } },
  content: string,
  tag: ChannelFields | "whisper",
  roll?: Message["roll"],
): Message {
  const keeper = req.user.id === s.keeperId;
  const post: Message = {
    _id: randomUUID(),
    scenarioId: s._id,
    userId: req.user.id,
    author: keeper ? "守密人" : seat.characterName,
    authorRole: keeper ? "gm" : "player",
    kind: roll ? "roll" : "system",
    content,
    createdAt: new Date(),
    ...(roll && { roll }),
  };
  if (tag !== "whisper") return { ...post, ...tag };
  const whisper = {
    ...post,
    _delivery: "whisper",
    senderId: req.user.id,
    recipientId: keeper ? seat.userId : s.keeperId,
    recipientName: keeper ? seat.characterName : "守密人",
    requestHash: post._id,
  };
  return whisper;
}
