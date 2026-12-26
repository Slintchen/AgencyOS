import { createHash, randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { MongoServerError } from "mongodb";
import { ApiError, channelFields, type ModuleDice, type ModuleStorage } from "../sdk/index.js";
import type { Card, Message, Scenario } from "./api.js";
import { isKeeper } from "./hosts.js";
import type { PlayAccess } from "./play.js";
import type { Coc7Push } from "./push.js";
import {
  forbidden,
  requireFailedCheck,
  transition,
  type PushRequest,
  type SourceCheck,
} from "./push-roll-rules.js";
import { pushRollSchema } from "./push-schema.js";
import { percentile } from "./rolls.js";
import { fullSkills, statKeys } from "./rules.js";
import { publicWhisper } from "./whisper.js";

type Whisper = Parameters<typeof publicWhisper>[0];
type Post = Message | Whisper;
type Child = Post & { _pushFingerprint: string };
type Receipt = { operationId: string; fingerprint: string; childId?: string };
type Stored = Post & {
  _luckPending?: unknown;
  _pushPending?: Child;
  _pushReceipts?: Receipt[];
  _pushFingerprint?: string;
};

function conflict(): never {
  throw new ApiError(409, "COC_OPERATION_CONFLICT", "操作编号已用于其他请求。");
}

function notify(push: Coc7Push, m: Post) {
  if ("senderId" in m)
    push.changed(m.scenarioId, "whispers", { users: [m.senderId, m.recipientId] });
  else push.chat(m.scenarioId, m);
}

function thread(storage: ModuleStorage, dice: ModuleDice, push: Coc7Push, whisper: boolean) {
  const messages = storage.collection<Stored>(whisper ? "coc7Whispers" : "coc7Messages");
  // The parent CAS already committed the exact child, including dice drafts and audience. Never
  // regenerate a child during recovery, or settle a different message sharing its id.
  async function deliver(m: Stored) {
    const child = m._pushPending;
    if (!child) return;
    const where = { _id: child._id, _pushFingerprint: child._pushFingerprint };
    try {
      await messages.insertOne(child);
      notify(push, child);
    } catch (error) {
      if (!(error instanceof MongoServerError) || error.code !== 11000) throw error;
      if (!(await messages.findOne(where))) conflict();
    }
    await dice.settleCommitted(messages, child._id);
    await messages.updateOne(
      { _id: m._id, "_pushPending._id": child._id },
      { $unset: { _pushPending: "" } },
    );
  }
  return { messages, deliver };
}

/** Finish committed checks before sealing. Startup also retries delivery without blocking play. */
export async function flushPushRolls(
  storage: ModuleStorage,
  dice: ModuleDice,
  push: Coc7Push,
  scenarioId?: string,
) {
  for (const whisper of [false, true]) {
    const { messages, deliver } = thread(storage, dice, push, whisper);
    for await (const m of messages.find({
      _pushPending: { $exists: true },
      ...(scenarioId && { scenarioId }),
    })) {
      if (scenarioId) await deliver(m);
      else await dice.retryCommitted(`delivering pushed check ${m._id}`, () => deliver(m));
    }
  }
}

// Keep the original check's target, difficulty, skill and audience. A later sheet change is not
// an opportunity to improve the odds, nor should it disclose a new sheet value to old readers.
function draftChild(
  m: Post,
  r: SourceCheck,
  state: PushRequest,
  s: Scenario,
  actorId: string,
  fingerprint: string,
  dice: ModuleDice,
): Child {
  const privateRoll = "senderId" in m;
  const keeper = actorId === s.keeperId;
  const channel = privateRoll ? {} : channelFields(m);
  const batch = dice.batch();
  const { characterId, characterName, kind, key, label, purpose } = r;
  const content = `${characterName} · ${label}（孤注一掷${keeper ? "，守密人代掷" : ""}）：${purpose}`;
  const { result, records } = percentile(
    batch,
    { ...channel, tableId: s._id, actorId, visibility: privateRoll ? "private" : "table" },
    r.target,
    r.difficulty,
    state.bonus ?? r.bonus,
    content,
  );
  const base = {
    _id: randomUUID(),
    scenarioId: s._id,
    kind: "roll" as const,
    author: keeper ? s.keeperName : m.author,
    authorRole: keeper ? ("gm" as const) : ("player" as const),
    createdAt: new Date(),
    content,
    roll: {
      ...result,
      characterId,
      characterName,
      kind,
      key,
      label,
      purpose,
      pushed: true,
      pushOf: m._id,
      rolledByKeeper: keeper,
      ...(state.consequence && { consequence: state.consequence }),
      growthEligible: result.success && kind === "skill" && !["left-25", "left-26"].includes(key),
    },
    _pushFingerprint: fingerprint,
    _diceRollIds: records.map((record) => record._id),
    _pendingDice: batch.drafts,
  };
  return privateRoll
    ? {
        ...base,
        senderId: actorId,
        recipientId: keeper ? m.senderId : m.recipientId,
        recipientName: keeper ? m.author : m.recipientName,
        requestHash: fingerprint,
      }
    : { ...base, ...channel, userId: actorId, characterId, presentation: "bubble" };
}

export async function registerPushRoll(
  app: FastifyInstance,
  storage: ModuleStorage,
  a: PlayAccess,
) {
  const cards = storage.collection<Card>("coc7Characters");
  // Bind a command across both collections, even for different source rolls. This index contains
  // no message data and grants no access. Only the source message is proof of a committed action.
  const operations = storage.collection<{ _id: string; fingerprint: string }>("coc7PushOperations");
  await flushPushRolls(storage, a.dice, a.push);
  for (const whisper of [false, true]) {
    const prefix = "/api/v1/coc7/scenarios/:id" + (whisper ? "/whispers/:peerId" : "");
    const { messages, deliver } = thread(storage, a.dice, a.push, whisper);
    app.post(prefix + "/rolls/:messageId/push", async (req) => {
      const s = await a.writable(req);
      const { messageId, peerId } = req.params as { messageId: string; peerId?: string };
      const cmd = pushRollSchema.parse(req.body);
      const { operationId, action } = cmd;
      const keeper = isKeeper(s, req.user);
      if ((action === "approve" || action === "reject") && !keeper)
        throw new ApiError(403, "COC_KEEPER", "仅本桌守密人可以裁定孤注申请。");
      const scope = whisper
        ? {
            scenarioId: s._id,
            $or: [
              { senderId: req.user.id, recipientId: peerId },
              { senderId: peerId, recipientId: req.user.id },
            ],
          }
        : await a.visibleMessages(s, req.user, keeper);
      const where = {
        ...scope,
        _id: messageId,
        kind: "roll" as const,
        retractedAt: { $exists: false },
        ...(whisper
          ? {}
          : { $or: [{ visibility: "table" as const }, { visibility: { $exists: false } }] }),
      };
      const m = await messages.findOne(where);
      if (!m) throw new ApiError(404, "COC_MESSAGE", "未找到可用的掷骰记录。");
      const ownerId = "senderId" in m ? m.senderId : m.userId;
      const r: SourceCheck | undefined = m.roll;
      if (
        m.authorRole === "gm" ||
        ("senderId" in m && m.recipientId !== s.keeperId) ||
        r?.combatId !== undefined ||
        r?.attackId !== undefined ||
        r?.opposedId !== undefined ||
        r?.pushed
      )
        forbidden();
      if ((action === "request" || action === "roll") && (keeper || ownerId !== req.user.id))
        throw new ApiError(403, "COC_PUSH_OWNER", "仅投出这次检定的调查员本人可以操作。");
      if (!s.participants.some((p) => p.userId === ownerId && p.characterId === r?.characterId))
        forbidden();
      const fingerprint = createHash("sha256")
        .update(
          JSON.stringify([
            s._id,
            messageId,
            req.user.id,
            peerId,
            "senderId" in m ? [m.senderId, m.recipientId] : channelFields(m),
            cmd,
          ]),
        )
        .digest("hex");
      const view = (post: Post) => ({
        data: "senderId" in post ? publicWhisper(post) : a.messageView(post, s),
      });
      const replay = async (source: Stored) => {
        const receipt = source._pushReceipts?.find((entry) => entry.operationId === operationId);
        if (!receipt) forbidden();
        if (receipt.fingerprint !== fingerprint) conflict();
        if (!receipt.childId) return view(source);
        if (source._pushPending) {
          await a.dice.retryCommitted(`delivering pushed check ${messageId}`, () =>
            deliver(source),
          );
          return view(source._pushPending);
        }
        const child = await messages.findOne({
          _id: receipt.childId,
          scenarioId: s._id,
          _pushFingerprint: fingerprint,
        });
        if (!child) conflict();
        return view(child);
      };
      if (m._pushReceipts?.some((entry) => entry.operationId === operationId)) return replay(m);
      requireFailedCheck(r);
      if (
        m._luckPending ||
        m._pushPending ||
        ("userId" in m && (m.npcId || (m.characterId && m.characterId !== r.characterId)))
      )
        forbidden();
      const state = transition(r, cmd);
      if ("userId" in m && (m.scene !== undefined || m.faction !== undefined)) {
        if (
          !m.audience?.includes(ownerId) ||
          (m.scene !== undefined && !m.scene?.id) ||
          (m.faction !== undefined && !m.faction)
        )
          forbidden();
        // Rejecting an unplayed request must work even after the channel closes. No new roll is
        // sent. Otherwise require a live channel, but never expand to its new arrivals.
        if (action !== "reject") {
          const current = await a.push.scenes.tag(s._id, req.user, {
            scene: m.scene?.id,
            faction: m.faction,
          });
          if (current.mapInstanceId !== m.mapInstanceId || !current.audience?.includes(ownerId))
            forbidden();
        }
      }
      const card = await cards.findOne({
        _id: r.characterId,
        ownerId,
        "enrollmentLocks.scenarioId": s._id,
        "editLocks.phase": { $ne: "starting" },
      });
      if (
        !card ||
        (r.kind === "skill"
          ? !fullSkills(card.profile, card.stats, card.growth).some((skill) => skill.id === r.key)
          : !statKeys.some((key) => key === r.key))
      )
        forbidden();
      try {
        await operations.updateOne(
          { _id: operationId, fingerprint },
          { $setOnInsert: { fingerprint } },
          { upsert: true },
        );
      } catch (error) {
        if (!(error instanceof MongoServerError) || error.code !== 11000) throw error;
        if (!(await operations.findOne({ _id: operationId, fingerprint }))) conflict();
      }
      const child =
        state.status === "rolled"
          ? draftChild(m, r, state, s, req.user.id, fingerprint, a.dice)
          : undefined;
      const receipt: Receipt = { operationId, fingerprint };
      if (child) state.childId = receipt.childId = child._id;
      const saved = await messages.findOneAndUpdate(
        {
          ...where,
          _luckPending: { $exists: false },
          "roll.luck": { $exists: false },
          "roll.pushRequest.status": r.pushRequest?.status ?? { $exists: false },
          "_pushReceipts.operationId": { $ne: operationId },
        },
        {
          $set: {
            "roll.pushRequest": state,
            updatedAt: new Date(),
            ...(child && { _pushPending: child }),
          },
          $push: { _pushReceipts: receipt },
        },
        { returnDocument: "after" },
      );
      if (saved) notify(a.push, saved);
      const winner = saved ?? (await messages.findOne(where));
      if (!winner) forbidden();
      return replay(winner);
    });
  }
}
