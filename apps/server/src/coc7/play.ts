import type { FastifyInstance, FastifyRequest } from "fastify";
import { createHash } from "node:crypto";
import type { z } from "zod";
import { ApiError, channelFields, type ModuleDice, type ModuleStorage } from "../sdk/index.js";
import type { Card, Message, Scenario } from "./api.js";
import { requireMessageMap, type Coc7Push } from "./push.js";
import { custom } from "./rolls.js";
import {
  customDiceSchema,
  whisperDiceSchema,
  luckSchema,
  retractSchema,
  messageUpdatesSchema,
} from "./play-schemas.js";
import { percentileResult } from "./rules.js";
import { publicWhisper } from "./whisper.js";
import { flushCardMessages } from "./operations.js";
import { luckExperience } from "./experience.js";
import { reserveOpposedLuck, commitOpposedLuck, releaseOpposedLuck } from "./opposed-luck.js";
export type PlayAccess = {
  loadScenario: (id: string, req: FastifyRequest) => Promise<Scenario>;
  roomAccess: (s: Scenario, r: FastifyRequest) => void;
  /** Lets in whoever may read the records, observing platform GMs included. */
  viewRoom: (s: Scenario, r: FastifyRequest) => Promise<{ secrets: boolean }>;
  /** The scenario chat as someone may read it now. */
  visibleMessages: (
    s: Scenario,
    user: { id: string },
    secrets: boolean,
  ) => Promise<Record<string, unknown>>;
  writable: (r: FastifyRequest) => Promise<Scenario>;
  messageView: (m: Message, s: Scenario) => any;
  insertMessage: (
    s: Scenario,
    r: FastifyRequest,
    k: Message["kind"],
    c: string,
    e?: Partial<Message>,
  ) => Promise<any>;
  dice: ModuleDice;
  push: Coc7Push;
  /** Tells the tables a card plays at that their room view changed. */
  cardChanged: (cardId: string) => Promise<void>;
};
const hash = (body: unknown) => createHash("sha256").update(JSON.stringify(body)).digest("hex");
export async function registerPlay(app: FastifyInstance, storage: ModuleStorage, a: PlayAccess) {
  const cards = storage.collection<Card>("coc7Characters");
  for (const privateChannel of [false, true]) {
    const prefix = "/api/v1/coc7/scenarios/:id" + (privateChannel ? "/whispers/:peerId" : ""),
      messages = storage.collection<any>(privateChannel ? "coc7Whispers" : "coc7Messages");
    const messageView = (m: any, s: Scenario) =>
      privateChannel ? publicWhisper(m) : a.messageView(m, s);
    const peerId = (req: FastifyRequest) => (req.params as any).peerId as string;
    // A changed message is announced to those who may read it: the whisper's two people, or the
    // scenario chat's readers.
    const changed = (m: any) =>
      privateChannel
        ? a.push.changed(m.scenarioId, "whispers", { users: [m.senderId, m.recipientId] })
        : a.push.chat(m.scenarioId, m);
    const room = async (req: FastifyRequest) => {
      const s = await a.loadScenario((req.params as any).id, req);
      a.roomAccess(s, req);
      if (
        privateChannel &&
        (![s.keeperId, ...s.participants.map((p) => p.userId)].includes(peerId(req)) ||
          peerId(req) === req.user.id)
      )
        throw new ApiError(404, "COC_WHISPER_PEER", "请选择本剧本另一名参与者。");
      return s;
    };
    const visible = async (
      s: Scenario,
      req: FastifyRequest,
      secrets = s.keeperId === req.user.id,
    ) =>
      privateChannel
        ? {
            scenarioId: s._id,
            $or: [
              { senderId: req.user.id, recipientId: peerId(req) },
              { senderId: peerId(req), recipientId: req.user.id },
            ],
          }
        : a.visibleMessages(s, req.user, secrets);
    app.post(prefix + "/dice", async (req, reply) => {
      const s = await room(req),
        b: z.infer<typeof customDiceSchema> = (
          privateChannel ? whisperDiceSchema : customDiceSchema
        ).parse(req.body),
        fingerprint = hash({
          body: b,
          scenarioId: s._id,
          userId: req.user.id,
          ...(privateChannel ? { peerId: peerId(req) } : {}),
        });
      const same = async (m: any) => {
        if (m._requestHash !== fingerprint)
          throw new ApiError(409, "COC_OPERATION_CONFLICT", "操作编号已用于其他请求。");
        if (!privateChannel) await requireMessageMap(a.push, s, req.user, m);
        return { data: messageView(m, s) };
      };
      const prior = await messages.findOne({ _id: b.operationId });
      if (prior) {
        // A replay also finishes recording the original roll if that was interrupted.
        await a.dice.settleCommitted(messages, prior._id);
        return same(prior);
      }
      await a.writable(req);
      const said = await a.push.scenes.tag(s._id, req.user, b);
      const rolls = a.dice.batch();
      const { result: roll, records } = custom(
        rolls,
        {
          tableId: s._id,
          actorId: req.user.id,
          visibility: privateChannel ? "private" : "table",
          ...said,
        },
        b.count,
        b.sides,
        b.purpose,
      );
      // The roll is recorded only by the request whose message insert wins the operation id.
      const diceRollIds = records.map((r) => r._id);
      try {
        if (privateChannel) {
          const self = s.participants.find((p) => p.userId === req.user.id),
            peer = s.participants.find((p) => p.userId === peerId(req));
          const profiles = await cards
            .find({
              _id: { $in: [self?.characterId, peer?.characterId].filter(Boolean) as string[] },
            })
            .toArray();
          const currentName = (p: any) =>
            profiles.find((c) => c._id === p?.characterId)?.profile.name ??
            p?.characterName ??
            "守密人";
          const m = {
            _id: b.operationId,
            scenarioId: s._id,
            senderId: req.user.id,
            recipientId: peerId(req),
            author: currentName(self),
            recipientName: currentName(peer),
            authorRole: s.keeperId === req.user.id ? "gm" : "player",
            kind: "roll",
            content: `${roll.expression}：${b.purpose}`,
            roll,
            createdAt: new Date(),
            _requestHash: fingerprint,
            _diceRollIds: diceRollIds,
            _pendingDice: rolls.drafts,
          };
          await messages.insertOne(m);
          changed(m);
          await a.dice.settleCommitted(messages, m._id);
          return reply.code(201).send({ data: messageView(m, s) });
        }
        return reply.code(201).send({
          data: await a.insertMessage(s, req, "roll", `${roll.expression}：${b.purpose}`, {
            _id: b.operationId,
            ...said,
            roll,
            _requestHash: fingerprint,
            _diceRollIds: diceRollIds,
            _pendingDice: rolls.drafts,
          } as any),
        });
      } catch (e: any) {
        if (e.code !== 11000) throw e;
        return same(await messages.findOne({ _id: b.operationId }));
      }
    });
    app.post(prefix + "/messages/updates", async (req) => {
      // Like reading the chat itself, and unlike a whisper, open to observing platform GMs.
      const s = privateChannel
        ? await room(req)
        : await a.loadScenario((req.params as any).id, req);
      const secrets = privateChannel ? undefined : (await a.viewRoom(s, req)).secrets;
      const b = messageUpdatesSchema.parse(req.body);
      const list = await messages
        .find({
          ...(await visible(s, req, secrets)),
          _id: { $in: b.ids },
          updatedAt: { $exists: true },
        })
        .toArray();
      return { data: { items: list.map((m) => messageView(m, s)) } };
    });
    app.post(prefix + "/messages/:messageId/retract", async (req) => {
      const s = await room(req);
      retractSchema.parse(req.body);
      const key = (req.params as any).messageId;
      const m = await messages.findOne({ _id: key, ...(await visible(s, req)) });
      if (!m) throw new ApiError(404, "COC_MESSAGE", "消息不存在。");
      if ((m.userId ?? m.senderId) !== req.user.id && s.keeperId !== req.user.id)
        throw new ApiError(403, "COC_RETRACT", "只能撤回自己的消息。");
      if (m.retractedAt) return { data: messageView(m, s) };
      await a.writable(req);
      if (!["text", "image"].includes(m.kind))
        throw new ApiError(409, "COC_RETRACT_RESULT", "骰子和系统结算不能撤回。");
      const at = new Date();
      const retracted = await messages.findOneAndUpdate(
        { _id: key, retractedAt: { $exists: false } },
        {
          $set: {
            content: "消息已撤回",
            retractedAt: at,
            retractedBy: req.user.id,
            updatedAt: at,
            _retractedOriginal: { content: m.content, ...(m.image ? { image: m.image } : {}) },
          },
          $unset: { image: "" },
        },
        { returnDocument: "after" },
      );
      if (retracted) changed(retracted);
      return { data: messageView(retracted ?? (await messages.findOne({ _id: key }))!, s) };
    });
    // The roll's dice record stays as rolled; the Luck spend is appended to it, once per operation.
    async function recordLuck(m: any, op: any) {
      const rollId = m._diceRollIds?.[0];
      if (
        rollId &&
        !(await a.dice.adjust({
          rollId,
          actorId: op.userId,
          key: "luck:" + op.operationId,
          purpose: `燃运 ${op.amount}`,
          result: { from: m.roll.value, to: op.roll.value },
        }))
      )
        app.log.warn({ messageId: m._id, rollId }, "Luck spend on a roll without a dice record");
    }
    // Durable reservation on the roll + an idempotent atomic character debit. Recovery finishes interrupted commits.
    async function finish(m: any) {
      const op = m._luckPending;
      if (!op) return;
      // The roll's own record comes first (a roll message holds its dice until they are
      // recorded), so the spend can always be appended to it, also when recovering at startup.
      await a.dice.settle(messages, m._id);
      const combats = storage.collection<any>("coc7Combats");
      let combatSlot: string | undefined;
      if (m.roll.combatId) {
        const combat = await combats.findOne({ _id: m.roll.combatId, scenarioId: m.scenarioId });
        combatSlot =
          combat?.pending?.attackMessageId === m._id
            ? "attackRoll"
            : combat?.pending?.defenseMessageId === m._id
              ? "defenseRoll"
              : undefined;
        // Crash after the combat commit but before updating its chat projection: the debit is already durable.
        const charged = await cards.findOne({
          _id: op.characterId,
          [`_appliedCocOps.${op.operationId}`]: op.fingerprint,
        });
        if (!combatSlot && charged) {
          await flushCardMessages(storage, charged, a.push);
          await recordLuck(m, op);
          await messages.updateOne(
            { _id: m._id, "_luckPending.operationId": op.operationId },
            {
              $set: {
                roll: op.roll,
                content: m.content + `（燃运 ${m.roll.value} → ${op.roll.value}）`,
                updatedAt: new Date(),
              },
              $unset: { _luckPending: "" },
            },
          );
          return;
        }
        const already =
          combatSlot && combat.pending[combatSlot]?.luck?.operationId === op.operationId;
        if (!already) {
          const actorKey =
            combatSlot === "attackRoll" ? combat?.pending?.attacker : combat?.pending?.target;
          if (
            !combatSlot ||
            combat?.status !== "active" ||
            combat.pending.phase !== "luck" ||
            // Older combats may already have rolled the shot before confirming cover.
            (combatSlot === "defenseRoll" &&
              combat.pending.defense === "dive" &&
              combat.pending.attackRoll) ||
            combat.pending.confirmed.includes(actorKey)
          ) {
            await messages.updateOne(
              { _id: m._id, "_luckPending.operationId": op.operationId },
              { $unset: { _luckPending: "" } },
            );
            throw new ApiError(409, "COC_LUCK_CLOSED", "战斗检定已经确认或结算，不能燃运。");
          }
          if (combat._luckReservation && combat._luckReservation !== op.operationId)
            throw new ApiError(409, "COC_LUCK_PENDING", "另一次燃运正在处理。");
          const reserved = await combats.updateOne(
            {
              _id: combat._id,
              version: combat.version,
              _mythosBusy: { $exists: false },
              $or: [{ _luckReservation: { $exists: false } }, { _luckReservation: op.operationId }],
            },
            { $set: { _luckReservation: op.operationId } },
          );
          if (!reserved.matchedCount)
            throw new ApiError(409, "COC_COMBAT_STALE", "战斗正在更新，请使用原编号重试。");
        }
      }
      await reserveOpposedLuck(storage, m);
      for (let tries = 0; tries < 12; tries++) {
        const c = await cards.findOne({ _id: op.characterId });
        if (!c) {
          await releaseOpposedLuck(storage, m);
          throw new ApiError(404, "COC_CARD", "调查员不存在。");
        }
        if (c._appliedCocOps?.[op.operationId]) {
          if (c._appliedCocOps[op.operationId] !== op.fingerprint) {
            await releaseOpposedLuck(storage, m);
            throw new ApiError(409, "COC_OPERATION_CONFLICT", "操作编号冲突。");
          }
          await flushCardMessages(storage, c, a.push);
          break;
        }
        // A debit already committed before sealing is replayed above. A late reservation
        // must never start a new debit against the now-independent live sheet.
        if (!c.enrollmentLocks?.some((lock) => lock.scenarioId === m.scenarioId)) {
          await releaseOpposedLuck(storage, m);
          await messages.updateOne(
            { _id: m._id, "_luckPending.operationId": op.operationId },
            { $unset: { _luckPending: "" } },
          );
          throw new ApiError(409, "COC_LUCK_CLOSED", "调查已封存，不能燃运。");
        }
        if (c.resources.luck < op.amount) {
          await releaseOpposedLuck(storage, m);
          await combats.updateOne(
            { _id: m.roll.combatId, _luckReservation: op.operationId },
            { $unset: { _luckReservation: "" } },
          );
          await messages.updateOne(
            { _id: m._id, "_luckPending.operationId": op.operationId },
            { $unset: { _luckPending: "" } },
          );
          throw new ApiError(409, "COC_LUCK_BALANCE", "幸运值不足。");
        }
        const notice = {
          _id: op.operationId,
          scenarioId: m.scenarioId,
          userId: op.userId,
          author: c.profile.name,
          kind: "system" as const,
          content: `${c.profile.name} 燃烧了 ${op.amount} 幸运，将「${m.roll.label}」从 ${m.roll.value} 调整为 ${op.roll.value}；此检定不获得成长标记。`,
          createdAt: op.at,
          ...channelFields(m),
          ...(privateChannel
            ? {
                _delivery: "whisper",
                senderId: op.userId,
                recipientId: m.recipientId,
                recipientName: m.recipientName,
                authorRole: m.authorRole,
              }
            : {}),
        };
        const done = await cards.findOneAndUpdate(
          {
            _id: c._id,
            version: c.version,
            "enrollmentLocks.scenarioId": m.scenarioId,
            "editLocks.phase": { $ne: "starting" },
            [`_appliedCocOps.${op.operationId}`]: { $exists: false },
          },
          {
            $inc: { "resources.luck": -op.amount, version: 1 },
            $set: {
              ...luckExperience(c, m.scenarioId, m._id, privateChannel),
              [`_appliedCocOps.${op.operationId}`]: op.fingerprint,
              updatedAt: new Date(),
            },
            $push: { _pendingMessages: notice as any },
          },
          { returnDocument: "after" },
        );
        if (done) {
          await flushCardMessages(storage, done, a.push);
          break;
        }
        if (tries === 11) throw new ApiError(409, "COC_STALE", "角色正在更新，请用原编号重试。");
      }
      if (combatSlot)
        await combats.updateOne(
          { _id: m.roll.combatId, _luckReservation: op.operationId },
          {
            $set: { ["pending." + combatSlot]: op.roll, updatedAt: new Date() },
            $inc: { version: 1 },
            $unset: { _luckReservation: "" },
          },
        );
      await commitOpposedLuck(storage, m);
      await recordLuck(m, op);
      const spent = await messages.updateOne(
        { _id: m._id, "_luckPending.operationId": op.operationId },
        {
          $set: {
            roll: op.roll,
            content: m.content + `（燃运 ${m.roll.value} → ${op.roll.value}）`,
            updatedAt: new Date(),
          },
          $unset: { _luckPending: "" },
        },
      );
      if (spent.modifiedCount) {
        changed(m);
        if (combatSlot) a.push.changed(m.scenarioId, "combat");
        await a.cardChanged(op.characterId);
      }
    }
    // A spend that cannot be finished now stays journaled on its roll. It is retried in the
    // background, finished by a replay of the same request, or at the next start; it never keeps
    // the module from starting. A balance or closed-combat refusal is a final answer.
    const resumeLuck = (messageId: string) =>
      a.dice.retryCommitted(`finishing the Luck spend on ${messageId}`, async () => {
        const pending = await messages.findOne({ _id: messageId, _luckPending: { $exists: true } });
        if (!pending) return;
        try {
          await finish(pending);
        } catch (e) {
          if (e instanceof ApiError && ["COC_LUCK_BALANCE", "COC_LUCK_CLOSED"].includes(e.code))
            return;
          throw e;
        }
      });
    const finishOrRetry = async (m: any) => {
      try {
        await finish(m);
      } catch (e) {
        // Not a rules answer: the spend may be half done, so keep finishing it in the background.
        if (!(e instanceof ApiError)) void resumeLuck(m._id);
        throw e;
      }
    };
    for await (const m of messages.find(
      { _luckPending: { $exists: true } },
      { projection: { _id: 1 } },
    ))
      await resumeLuck(m._id);
    app.post(prefix + "/rolls/:messageId/luck", async (req) => {
      const s = await room(req),
        b = luckSchema.parse(req.body),
        fingerprint = hash({
          body: b,
          userId: req.user.id,
          scenarioId: s._id,
          messageId: (req.params as any).messageId,
        });
      // Their own roll, also after they left the scene they made it in.
      let m = await messages.findOne({
        _id: (req.params as any).messageId,
        ...(privateChannel
          ? await visible(s, req)
          : { scenarioId: s._id, userId: req.user.id, visibility: { $ne: "keeper" } }),
      });
      if (!m || (m.userId ?? m.senderId) !== req.user.id)
        throw new ApiError(403, "COC_LUCK_OWNER", "只能燃运修改自己投出的本人调查员检定。");
      if (!privateChannel) await requireMessageMap(a.push, s, req.user, m);
      if (
        m.roll?.opposedId &&
        !(await messages.findOne(
          {
            ...(await a.visibleMessages(s, req.user, false)),
            _id: m._id,
          },
          { projection: { _id: 1 } },
        ))
      )
        throw new ApiError(403, "COC_LUCK_OWNER", "当前无法读取这次对抗检定。");
      // Record the original roll before anything is reserved or charged; if that fails, the
      // spend has not started and can simply be retried.
      await a.dice.settle(messages, m._id);
      if (m.roll?.luck) {
        if (m.roll.luck.operationId !== b.operationId || m.roll.luck.amount !== b.amount)
          throw new ApiError(409, "COC_LUCK_USED", "此检定已经燃运。");
        return { data: messageView(m, s) };
      }
      // A spend this request already started (its Luck may be charged) is finished even if the
      // investigation was sealed since; only a new spend needs an open investigation.
      if (m._luckPending) {
        if (m._luckPending.fingerprint !== fingerprint)
          throw new ApiError(409, "COC_LUCK_PENDING", "该检定有待完成的燃运请求。");
        await finishOrRetry(m);
        return { data: messageView((await messages.findOne({ _id: m._id }))!, s) };
      }
      await a.writable(req);
      const r = m.roll,
        c = await cards.findOne({ _id: r?.characterId, ownerId: req.user.id });
      if (
        !c ||
        !s.participants.some((p) => p.userId === req.user.id && p.characterId === c._id) ||
        !["skill", "attribute", "weapon"].includes(r?.kind) ||
        r.pushed ||
        ["pending", "approved", "rolled"].includes(r.pushRequest?.status) ||
        r.malfunction ||
        ["critical", "fumble"].includes(r.level) ||
        r.value - b.amount < 2
      )
        throw new ApiError(
          409,
          "COC_LUCK_RULE",
          "此检定不能燃运；不能改变大成功、大失败、故障、理智、幸运或伤害。",
        );
      const roll = {
        ...r,
        ...percentileResult(r.value - b.amount, r.target, r.difficulty),
        label: r.label,
        luck: { operationId: b.operationId, amount: b.amount, originalValue: r.value },
        growthEligible: false,
      };
      m = await messages.findOneAndUpdate(
        {
          _id: m._id,
          _luckPending: { $exists: false },
          "roll.luck": { $exists: false },
          // A request may have been made and rejected since the read. Do not overwrite its record.
          "roll.pushRequest.status": r.pushRequest?.status ?? { $exists: false },
        },
        {
          $set: {
            _luckPending: {
              operationId: b.operationId,
              fingerprint,
              characterId: c._id,
              amount: b.amount,
              userId: req.user.id,
              at: new Date(),
              roll,
            },
          },
        },
        { returnDocument: "after" },
      );
      if (!m) throw new ApiError(409, "COC_LUCK_PENDING", "检定已更新，请刷新。");
      await finishOrRetry(m);
      return { data: messageView((await messages.findOne({ _id: m._id }))!, s) };
    });
  }
}
