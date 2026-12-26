import { createHash } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { MongoServerError } from "mongodb";
import type { z } from "zod";
import { ApiError, type ChannelFields, type ModuleStorage } from "../sdk/index.js";
import type { Message } from "./api.js";
import { isKeeper } from "./hosts.js";
import type { PlayAccess } from "./play.js";
import { opposedLinkSchema } from "./play-schemas.js";
import { requireMessageMap } from "./push.js";

type Link = z.infer<typeof opposedLinkSchema>;
const outcomes: Record<Link["outcome"], string> = {
  first: "甲方胜",
  second: "乙方胜",
  unchanged: "维持现状",
  setback: "双方受挫",
  custom: "自定义裁定",
};

// A platform free roll also has terms; a single face and a total alone don't rule out
// keep/drop, negative dice or constants (including constants that cancel one another).
function opposedValue({ roll }: Message): number | undefined {
  if (!roll || roll.combatId !== undefined || roll.attackId !== undefined) return;
  if (roll.kind === "skill" || roll.kind === "attribute") return roll.value;
  if (
    roll.kind !== "custom" ||
    roll.count !== 1 ||
    roll.sides !== 100 ||
    !/^1?d100$/i.test(roll.expression) ||
    !Array.isArray(roll.results) ||
    roll.results.length !== 1 ||
    roll.results[0] !== roll.total ||
    (roll.modifier !== undefined && roll.modifier !== 0)
  )
    return;
  if (roll.terms !== undefined || roll.diceRollId !== undefined) {
    if (!Array.isArray(roll.terms) || roll.terms.length !== 1) return;
    const [term] = roll.terms;
    if (
      term?.sign !== 1 ||
      term.count !== 1 ||
      term.sides !== 100 ||
      term.keep != null ||
      term.faces?.length !== 1 ||
      term.faces[0] !== roll.total ||
      term.kept?.length !== 1 ||
      term.kept[0] !== true
    )
      return;
  }
  return roll.total;
}

// A damaged channel tag is not a whole-table message: readerFilter requires both keys absent.
function sameChannel(a: ChannelFields, b: ChannelFields) {
  if (a.mapInstanceId !== b.mapInstanceId) return false;
  if (a.scene !== undefined || b.scene !== undefined)
    return (
      !!a.scene?.id &&
      a.scene.id === b.scene?.id &&
      a.faction === undefined &&
      b.faction === undefined
    );
  return a.faction === b.faction && (a.faction === undefined || !!a.faction);
}

export function registerOpposedLinks(app: FastifyInstance, storage: ModuleStorage, a: PlayAccess) {
  const messages = storage.collection<Message & { _luckPending?: unknown }>("coc7Messages");
  app.post("/api/v1/coc7/scenarios/:id/opposed-links", async (req, reply) => {
    const s = await a.writable(req);
    if (!isKeeper(s, req.user))
      throw new ApiError(403, "COC_KEEPER", "仅本桌守密人可以发布对抗裁定。");
    const body = opposedLinkSchema.parse(req.body);
    const { operationId, first, second, outcome, note } = body;
    const fingerprint = createHash("sha256")
      .update(JSON.stringify(["opposed-link", s._id, req.user.id, body]))
      .digest("hex");
    const replay = async (m: Message) => {
      if (m._requestHash !== fingerprint)
        throw new ApiError(409, "COC_OPERATION_CONFLICT", "操作编号已用于其他请求。");
      await requireMessageMap(a.push, s, req.user, m);
      return { data: a.messageView(m, s) };
    };
    const prior = await messages.findOne({ _id: operationId });
    if (prior) return replay(prior);
    if (first.messageId === second.messageId)
      throw new ApiError(409, "COC_OPPOSED_DUPLICATE", "请选择两条不同的掷骰记录。");

    const rolls = await messages
      .find({
        ...(await a.visibleMessages(s, req.user, true)),
        _id: { $in: [first.messageId, second.messageId] },
        kind: "roll",
        retractedAt: { $exists: false },
        $or: [{ visibility: "table" }, { visibility: { $exists: false } }],
      })
      .toArray();
    const source = ({ messageId, value }: Link["first"]) => {
      const m = rolls.find((r) => r._id === messageId);
      if (!m) throw new ApiError(404, "COC_MESSAGE", "未找到本桌公开掷骰记录。");
      const actual = opposedValue(m);
      if (actual === undefined)
        throw new ApiError(409, "COC_OPPOSED_ROLL", "请选择非战斗技能、属性检定或单枚 D100。");
      if (actual !== value || m._luckPending)
        throw new ApiError(409, "COC_OPPOSED_STALE", "骰点已变化或正在燃运，请刷新后重新裁定。");
      return m;
    };
    const left = source(first),
      right = source(second);
    if (!sameChannel(left, right))
      throw new ApiError(409, "COC_OPPOSED_CHANNEL", "请在同一频道选择两条掷骰记录。");
    const channel = await a.push.scenes.tag(s._id, req.user, {
      scene: left.scene?.id,
      faction: left.faction,
    });
    // A new arrival must not learn either earlier roll, even in the same scene or faction.
    // Never fall back to the whole table if the channel is no longer available.
    if (
      !sameChannel(left, channel) ||
      channel.audience?.some((id) => !left.audience?.includes(id) || !right.audience?.includes(id))
    )
      throw new ApiError(409, "COC_OPPOSED_AUDIENCE", "频道成员已变化，不能向新成员公开原骰。");

    const describe = (m: Message, value: number) => `${a.messageView(m, s).author}（${value}）`;
    const content = `对抗裁定：甲方 ${describe(left, first.value)} vs 乙方 ${describe(right, second.value)}｜${outcomes[outcome]}。${note ? `备注：${note}` : ""}`;
    const extra = {
      ...channel,
      _id: operationId,
      _requestHash: fingerprint,
      _opposedLink: { first, second, outcome },
    };
    try {
      const data = await a.insertMessage(s, req, "system", content, extra);
      return reply.code(201).send({ data });
    } catch (error) {
      if (!(error instanceof MongoServerError) || error.code !== 11000) throw error;
      const winner = await messages.findOne({ _id: operationId });
      if (!winner) throw error;
      return replay(winner);
    }
  });
}
