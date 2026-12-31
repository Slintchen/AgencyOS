import { createHash } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { ApiError, type DiceBatch, type ModuleStorage } from "../sdk/index.js";
import type { Card, Message, Scenario } from "./api.js";
import { rollForCard } from "./card-roll.js";
import { flushCardMessages } from "./operations.js";
import type { PlayAccess } from "./play.js";
import { dieByDie, percentile, type CocRollContext } from "./rolls.js";
import { announcement, channel, invalid, source, type Context } from "./sanity-messages.js";
import { applyLoss, decide, lossValue, newDay, summary, type SanityState } from "./sanity-rules.js";
import {
  sanityRequests,
  type MadnessCommand,
  type PromptCommand,
  type SanityResult,
  type SanityView,
  type SettleCommand,
} from "./sanity-schema.js";

export { newDay, sanitySnapshot, type SanityState } from "./sanity-rules.js";

type Receipt = {
  fingerprint: string;
  result: SanityResult | { messageIds: string[] };
  reason?: string;
  text?: string;
  sourceKey?: string;
};
type Sheet = Card & {
  _sanityReceipts?: Record<string, Receipt>;
  _sanitySettled?: Record<string, string>;
};
type Draft = {
  state: SanityState;
  san: number;
  result: Omit<SanityResult, "card">;
  message?: Message;
};
type Turn = Context & { card: Sheet; state: SanityState; batch: DiceBatch; dice: CocRollContext };

function forbidden(): never {
  throw new ApiError(403, "COC_SANITY_FORBIDDEN", "仅限本桌守密人或获准的调查员本人。");
}
function conflict(): never {
  throw new ApiError(409, "COC_OPERATION_CONFLICT", "操作编号已用于其他请求。");
}
function stale(): never {
  throw new ApiError(409, "COC_SANITY_CONFLICT", "调查员或游戏日已变化，请刷新后重新核对。");
}
function seatFor(s: Scenario, cid: string) {
  return s.participants.find((p) => p.characterId === cid) ?? forbidden();
}
function view(card: Card, state: SanityState, keeper: boolean): SanityView {
  return {
    characterId: card._id,
    version: card.version,
    san: card.resources.san,
    ...summary(state),
    ...(keeper && { sourceLosses: state.sourceLosses }),
  };
}

async function settle(turn: Turn, b: SettleCommand, peerId?: string): Promise<Draft> {
  if (
    (b.sourceCap !== undefined && !b.sourceKey) ||
    (b.sourceKey && (b.sourceKey in Object.prototype || b.sourceKey.includes("\0")))
  )
    invalid("请输入有效的恐怖源代号。");
  const { card, batch, dice, state } = turn;
  const { tag, check } = await source(turn, b, peerId);
  const context: CocRollContext = peerId ? dice : { ...dice, ...tag, visibility: "table" };
  const before = card.resources.san;
  const { value, target, success, level } =
    check ?? percentile(batch, context, before, "regular", 0, "理智检定（守密人代掷）").result;
  const rawLoss = lossValue(
    success ? b.successLoss : b.failureLoss,
    level === "fumble",
    (count, sides) =>
      batch
        .roll({ ...context, expression: `${count}d${sides}`, purpose: "理智损失" })
        .terms[0].faces.reduce((sum, n) => sum + n, 0),
  );
  const change = applyLoss(state, before, rawLoss, b);
  const text = `${card.profile.name} · 理智 ${value} / ${target}（${level === "fumble" ? "大失败" : success ? "成功" : "失败"}），损失 ${change.result.actualLoss} SAN。`;
  return {
    ...change,
    result: { ...change.result, value, target, success },
    message: announcement(turn, text, peerId ? "whisper" : tag),
  };
}

function reality(turn: Turn): Draft {
  const { card, batch, dice, state } = turn;
  const { roll, diceRollIds } = rollForCard(
    card,
    { kind: "sanity", key: "", difficulty: "regular", bonus: 0, purpose: "现实认知检定" },
    batch,
    dice,
  );
  const { value, target, success } = roll;
  const message = announcement(
    turn,
    `${card.profile.name} · 现实认知检定：${success ? "建议看穿幻觉" : "建议损失 1 SAN，待守密人确认"}。`,
    "whisper",
    roll,
  );
  message._diceRollIds = diceRollIds;
  return { state, san: card.resources.san, result: { value, target, success }, message };
}

async function madness(turn: Turn, b: MadnessCommand): Promise<Draft> {
  const { card, state, dice, batch } = turn;
  const san = card.resources.san;
  if (b.checkInt && b.drawSymptom) invalid("请分别进行智力检定和症状抽取。");
  if (b.checkInt) {
    const { value, target, success } = percentile(
      batch,
      dice,
      card.stats.INT,
      "regular",
      0,
      "智力检定·核对临时疯狂",
    ).result;
    return {
      san,
      state,
      result: { value, target, success, hint: success ? "temporary" : "suppressed" },
    };
  }
  const d10 = dieByDie(batch, dice, "疯狂发作参考");
  if (b.drawSymptom) return { san, state, result: { value: d10(10) } };
  const next = decide(state, b, () => d10(10));
  const message =
    b.text && b.audience && b.audience !== "keeper"
      ? announcement(
          turn,
          `${card.profile.name} · ${b.text}`,
          b.audience === "whisper" ? "whisper" : await channel(turn, b),
        )
      : undefined;
  return { san, state: next, result: {}, message };
}

async function prompts(ctx: Context, b: PromptCommand) {
  if (new Set(b.characterIds).size !== b.characterIds.length) invalid("请勿重复选择调查员。");
  const seats = b.characterIds.map((id) => seatFor(ctx.s, id));
  const text = b.text || "请进行理智检定。";
  if (b.audience === "whisper")
    return seats.map((seat) => announcement({ ...ctx, seat }, text, "whisper"));
  const tag = await channel(ctx, b);
  if (tag.audience && seats.some((seat) => !tag.audience?.includes(seat.userId)))
    invalid("请选择该频道内的调查员。");
  return [announcement(ctx, `${seats.map((p) => p.characterName).join("、")} · ${text}`, tag)];
}

export async function registerSanity(app: FastifyInstance, storage: ModuleStorage, a: PlayAccess) {
  const cards = storage.collection<Sheet>("coc7Characters");
  const operations = storage.collection<{ _id: string; fingerprint: string }>(
    "coc7SanityOperations",
  );
  const prefix = "/api/v1/coc7/scenarios/:id";
  app.get(prefix + "/sanity", async (req) => {
    const s = await a.loadScenario((req.params as { id: string }).id, req);
    a.roomAccess(s, req);
    const keeper = s.keeperId === req.user.id;
    const seats = s.participants.filter((p) => keeper || p.userId === req.user.id);
    const gameDay = s._gameDay ?? 1;
    const list: SanityView[] = [];
    if (s.status === "completed") {
      for (const p of seats) {
        const frozen = s._snapshot?.cards.find(
          (c) => c.id === p.characterId && c.ownerId === p.userId,
        );
        if (frozen?._sanitySnapshot)
          list.push({
            characterId: p.characterId,
            version: frozen.version,
            san: frozen.resources.san,
            ...summary(frozen._sanitySnapshot),
          });
      }
    } else {
      const active = await cards
        .find(
          { _id: { $in: seats.map((p) => p.characterId) } },
          { projection: { ownerId: 1, resources: 1, version: 1, [`_sanity.${s._id}`]: 1 } },
        )
        .toArray();
      for (const p of seats) {
        const card = active.find((c) => c._id === p.characterId && c.ownerId === p.userId);
        if (card)
          list.push(
            view(
              card,
              card._sanity?.[s._id] ?? newDay(undefined, gameDay, card.resources.san),
              keeper,
            ),
          );
      }
    }
    return { data: { gameDay, cards: list } };
  });

  async function run(
    req: FastifyRequest,
    action: "settle" | "madness" | "reality" | "prompts",
    cid: string,
    b: {
      operationId: string;
      version?: number;
      reason?: string;
      text?: string;
      sourceKey?: string;
      rollMessageId?: string;
    },
    prepare: (turn: Turn) => Promise<Draft | Message[]> | Draft,
  ) {
    const s = await a.writable(req);
    const keeper = s.keeperId === req.user.id;
    const seat = seatFor(s, cid);
    const { peerId } = req.params as { peerId?: string };
    if (
      (!keeper && (action !== "reality" || seat.userId !== req.user.id)) ||
      (peerId !== undefined && peerId !== seat.userId)
    )
      forbidden();
    const { operationId } = b;
    const fingerprint = createHash("sha256")
      .update(JSON.stringify([s._id, req.user.id, action, cid, peerId, b]))
      .digest("hex");
    const key = b.rollMessageId && `${peerId ? "whisper" : "table"}_${b.rollMessageId}`;
    const flush = async (card: Sheet) => {
      await flushCardMessages(storage, card, a.push);
      await a.dice.settleCommitted(cards, cid);
    };
    const replay = async (card: Sheet) => {
      const receipt = card._sanityReceipts?.[operationId];
      if (receipt) {
        if (receipt.fingerprint !== fingerprint) conflict();
        await flush(card);
        return { data: receipt.result };
      }
      if (key && card._sanitySettled?.[key])
        throw new ApiError(409, "COC_SANITY_SETTLED", "这次理智检定已确认损失，请勿重复结算。");
    };
    const where = {
      _id: cid,
      ownerId: seat.userId,
      enrollmentLocks: { $elemMatch: { scenarioId: s._id, phase: "enrolled" as const } },
    };
    const card = await cards.findOne(where);
    if (!card) stale();
    const previous = await replay(card);
    if (previous) return previous;
    if (s._dayTransition)
      throw new ApiError(409, "COC_SANITY_CONFLICT", "游戏日切换尚未完成，请守密人续办后重试。");
    const day = s._gameDay ?? 1;
    const state = card._sanity?.[s._id] ?? newDay(undefined, day, card.resources.san);
    if (state.gameDay !== day || (b.version !== undefined && card.version !== b.version)) stale();
    const batch = a.dice.batch();
    const dice: CocRollContext = { actorId: req.user.id, tableId: s._id, visibility: "private" };
    const draft = await prepare({ a, s, req, seat, storage, card, state, batch, dice });
    // The index prevents cross-card and cross-channel reuse. Only the card CAS below proves commitment.
    const binding = await operations.findOneAndUpdate(
      { _id: operationId },
      { $setOnInsert: { fingerprint } },
      { upsert: true, returnDocument: "after" },
    );
    if (binding?.fingerprint !== fingerprint) conflict();
    const messages = Array.isArray(draft) ? draft : draft.message ? [draft.message] : [];
    const result: Receipt["result"] = Array.isArray(draft)
      ? { messageIds: messages.map((m) => m._id) }
      : {
          card: { ...view(card, draft.state, keeper), version: card.version + 1, san: draft.san },
          ...draft.result,
          ...(draft.message && { messageId: draft.message._id }),
        };
    const receipt: Receipt = {
      fingerprint,
      result,
      ...(b.reason && { reason: b.reason }),
      ...(b.text && { text: b.text }),
      ...(b.sourceKey && { sourceKey: b.sourceKey }),
    };
    const updated = await cards.findOneAndUpdate(
      {
        ...where,
        version: card.version,
        "editLocks.phase": { $ne: "starting" },
        [`_sanityReceipts.${operationId}`]: { $exists: false },
        ...(key && { [`_sanitySettled.${key}`]: { $exists: false } }),
      },
      {
        $set: {
          [`_sanityReceipts.${operationId}`]: receipt,
          ...(key && { [`_sanitySettled.${key}`]: operationId }),
          ...(!Array.isArray(draft) && {
            [`_sanity.${s._id}`]: draft.state,
            "resources.san": draft.san,
            updatedAt: new Date(),
          }),
        },
        ...(!Array.isArray(draft) && { $inc: { version: 1 } }),
        $push: { _pendingMessages: { $each: messages }, _pendingDice: { $each: batch.drafts } },
      },
      { returnDocument: "after" },
    );
    if (!updated) {
      const latest = await cards.findOne(where);
      if (latest) return (await replay(latest)) ?? stale();
      stale();
    }
    await flush(updated);
    if (!Array.isArray(draft)) a.push.changed(s._id, "room", { users: [s.keeperId, seat.userId] });
    return { data: result };
  }
  app.post(prefix + "/sanity/prompts", async (req) => {
    const b = sanityRequests["POST /coc7/scenarios/{id}/sanity/prompts"].parse(req.body);
    return run(req, "prompts", b.characterIds[0], b, (turn) => prompts(turn, b));
  });
  app.post(prefix + "/sanity/settle", async (req) => {
    const b = sanityRequests["POST /coc7/scenarios/{id}/sanity/settle"].parse(req.body);
    return run(req, "settle", b.characterId, b, (turn) => settle(turn, b));
  });
  app.post(prefix + "/whispers/:peerId/sanity/settle", async (req) => {
    const b = sanityRequests["POST /coc7/scenarios/{id}/whispers/{peerId}/sanity/settle"].parse(
      req.body,
    );
    return run(req, "settle", b.characterId, b, (turn) =>
      settle(turn, b, (req.params as { peerId: string }).peerId),
    );
  });
  app.post(prefix + "/characters/:cid/madness", async (req) => {
    const b = sanityRequests["POST /coc7/scenarios/{id}/characters/{cid}/madness"].parse(req.body);
    return run(req, "madness", (req.params as { cid: string }).cid, b, (turn) => madness(turn, b));
  });
  app.post(prefix + "/characters/:cid/reality-check", async (req) => {
    const b = sanityRequests["POST /coc7/scenarios/{id}/characters/{cid}/reality-check"].parse(
      req.body,
    );
    return run(req, "reality", (req.params as { cid: string }).cid, b, reality);
  });
}
