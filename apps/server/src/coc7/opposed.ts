import { createHash, randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { MongoServerError, type Filter } from "mongodb";
import {
  ApiError,
  channelFields,
  type DiceBatch,
  type ModuleDice,
  type ModuleStorage,
} from "../sdk/index.js";
import type { Card, Message, Scenario } from "./api.js";
import { isKeeper } from "./hosts.js";
import {
  active,
  advance,
  concealed,
  opposedView,
  positions,
  privateOnly,
  resolveSide,
  type Opposed,
  type Position,
} from "./opposed-model.js";
import {
  opposedCommandSchema,
  opposedCreateSchema,
  type OpposedCommand,
  type OpposedView,
} from "./opposed-schema.js";
import type { PlayAccess } from "./play.js";
import type { Coc7Push } from "./push.js";
import { custom, percentile } from "./rolls.js";

const collection = (storage: ModuleStorage) => storage.collection<Opposed>("coc7OpposedChecks");
const outcomes = {
  first: "甲方胜",
  second: "乙方胜",
  unchanged: "维持现状",
  setback: "双方受挫",
  custom: "自定义裁定",
};
const stale = () => new ApiError(409, "COC_OPPOSED_STALE", "对抗已更新，请刷新后重试。");
const forbidden = () => new ApiError(403, "COC_OPPOSED_CONTROL", "无权执行本次对抗操作。");
const missing = () => new ApiError(404, "COC_OPPOSED", "未找到本桌可见的对抗。");
const conflict = () => new ApiError(409, "COC_OPERATION_CONFLICT", "操作编号已用于其他请求。");
const fingerprint = (...parts: unknown[]) =>
  createHash("sha256").update(JSON.stringify(parts)).digest("hex");

// Dice and chat are queued by the very same CAS as the receipt. In particular, a client can
// never read a Luck-enabled message before the corresponding ledger roll exists.
async function deliver(storage: ModuleStorage, dice: ModuleDice, push: Coc7Push, o: Opposed) {
  const checks = collection(storage);
  const messages = storage.collection<Message>("coc7Messages");
  if (o._pendingDice?.length) await dice.settle(checks, o._id);
  for (const m of o._pendingMessages ?? []) {
    const sent = await messages.updateOne({ _id: m._id }, { $setOnInsert: m }, { upsert: true });
    if (sent.upsertedCount) push.chat(m.scenarioId, m);
    await checks.updateOne({ _id: o._id }, { $pull: { _pendingMessages: { _id: m._id } } });
  }
}

export async function flushOpposed(
  storage: ModuleStorage,
  dice: ModuleDice,
  push: Coc7Push,
  scenarioId?: string,
) {
  for await (const o of collection(storage).find({
    ...(scenarioId ? { scenarioId } : {}),
    $or: [{ "_pendingMessages.0": { $exists: true } }, { "_pendingDice.0": { $exists: true } }],
  }))
    await deliver(storage, dice, push, o);
}

function message(o: Opposed, s: Scenario, userId: string, content: string): Message {
  return {
    _id: randomUUID(),
    scenarioId: s._id,
    userId,
    kind: "system",
    content,
    author:
      userId === s.keeperId
        ? "守密人"
        : s.participants.find((p) => p.userId === userId)!.characterName,
    authorRole: userId === s.keeperId ? "gm" : "player",
    createdAt: new Date(),
    ...channelFields(o),
  };
}

async function rollSide(
  storage: ModuleStorage,
  batch: DiceBatch,
  o: Opposed,
  s: Scenario,
  userId: string,
  key: Position,
) {
  const p = o[key];
  const owner = p.type === "investigator" && p.ownerId === userId;
  const card =
    owner &&
    (await storage.collection<Card>("coc7Characters").findOne({
      _id: p.characterId,
      ownerId: userId,
      "enrollmentLocks.scenarioId": s._id,
    }));
  if (owner && !card) throw forbidden();
  const purpose = concealed(o) ? "暗骰对抗" : o.title;
  const { result, records } = percentile(
    batch,
    {
      ...channelFields(o),
      tableId: s._id,
      actorId: userId,
      visibility: p.hidden ? "private" : "table",
    },
    p.target,
    p.difficulty,
    p.bonus,
    p.hidden ? "暗骰对抗" : `${p.name} · ${p.label}：${purpose}`,
  );
  p.value = result.value;
  p.level = result.level as OpposedView["first"]["level"];
  p.passed = result.success;
  p.diceId = records[0]._id;
  p.confirmed =
    !card ||
    !card.resources.luck ||
    p.hidden ||
    result.value <= 2 ||
    ["critical", "fumble"].includes(result.level);
  // Hosts/keeper chat includes observing GMs. Only the private ledger + this session may
  // contain a hidden roll, even after the keeper publishes a separate reveal summary.
  if (p.hidden) return;
  const m = message(o, s, userId, `标准对抗 · ${p.name} · ${p.label}：${purpose}`);
  p.messageId = m._id;
  m._diceRollIds = [p.diceId];
  if (p.type === "environment") {
    m.content += `（${result.value}/${p.target}，${result.label}）`;
  } else {
    const ref = p.type === "investigator" ? { characterId: p.characterId } : { npcId: p.npcId };
    Object.assign(m, ref, { kind: "roll", author: p.name });
    m.roll = {
      ...result,
      ...ref,
      kind: p.kind,
      key: p.key,
      label: p.label,
      characterName: p.name,
      purpose,
      opposedId: o._id,
      opposedRound: o.round,
      growthEligible:
        p.type === "investigator" &&
        p.kind === "skill" &&
        result.success &&
        !["left-25", "left-26"].includes(p.key),
    };
  }
  return m;
}

function tieBreak(o: Opposed, batch: DiceBatch, actorId: string) {
  const dice: string[] = [];
  const values = positions.map((key) => {
    const { result, records } = custom(
      batch,
      {
        ...channelFields(o),
        tableId: o.scenarioId,
        actorId,
        visibility: concealed(o) ? "private" : "table",
      },
      1,
      100,
      `标准对抗加赛 · ${key === "first" ? "甲" : "乙"}`,
    );
    dice.push(records[0]._id);
    o[key].tieValue = result.total;
    return result.total;
  });
  const [first, second] = values;
  o.ties.push({ first, second, dice });
  o.round++;
  if (first !== second) {
    o.outcome = first < second ? "first" : "second";
    o.status = "resolved";
  }
}

/** Apply one authorized command to an in-memory candidate. No side effects before the CAS. */
async function command(
  storage: ModuleStorage,
  o: Opposed,
  s: Scenario,
  userId: string,
  b: OpposedCommand,
  batch: DiceBatch,
) {
  const view = opposedView(o, s, userId);
  const keeper = s.keeperId === userId;
  if (!keeper && (!("side" in b) || o[b.side].hidden || o[b.side].ownerId !== userId))
    throw forbidden();
  if (view.version !== b.version) throw stale();
  if (o._luckReservation) throw new ApiError(409, "COC_LUCK_PENDING", "燃运正在处理，请稍后重试。");
  if (o.status === "cancelled" || (!active(o) && b.action !== "reveal" && b.action !== "rule"))
    throw stale();
  if (o.receipts.length >= 512 && !["rule", "reveal", "cancel"].includes(b.action))
    throw new ApiError(409, "COC_OPPOSED_LIMIT", "本次对抗已达操作上限，请手动裁定或取消。");
  const out: Message[] = [];
  let publish = !privateOnly(o);
  const say = (content: string) => out.push(message(o, s, userId, content));
  switch (b.action) {
    case "roll": {
      if (!view[b.side].canRoll) throw stale();
      const m = await rollSide(storage, batch, o, s, userId, b.side);
      if (m) out.push(m);
      else publish = false;
      advance(o);
      break;
    }
    case "confirm":
      if (!view[b.side].canConfirm) throw stale();
      o[b.side].confirmed = true;
      advance(o);
      break;
    case "cancel":
      o.status = "cancelled";
      if (publish) say(`标准对抗「${concealed(o) ? "暗骰对抗" : o.title}」已取消。`);
      break;
    case "rule":
      if (o.manual) throw stale();
      o.status = "resolved";
      o.manual = true;
      o.outcome = b.outcome;
      o.note = b.note ?? "";
      for (const p of positions) if (o[p].value) o[p].confirmed = true;
      if (publish)
        say(
          `标准对抗「${concealed(o) ? "暗骰对抗" : o.title}」裁定：${outcomes[b.outcome]}。${o.note}`,
        );
      break;
    case "tie_break":
      if (o.status !== "tie_pending_kp") throw stale();
      tieBreak(o, batch, userId);
      publish = !concealed(o);
      if (publish)
        say(`标准对抗「${o.title}」加赛：甲方 ${o.first.tieValue}，乙方 ${o.second.tieValue}。`);
      break;
    case "reveal":
      if (!concealed(o) || !o.first.value || !o.second.value) throw stale();
      o.revealed = true;
      publish = true;
      say(
        `标准对抗「${o.title}」公开暗骰：` +
          positions
            .map((k) => {
              const p = o[k];
              return (
                `${p.name} · ${p.label} ${p.value}/${p.target}` +
                (p.tieValue ? `（加赛 ${p.tieValue}）` : "")
              );
            })
            .join("，") +
          "。",
      );
      break;
  }
  if (publish && !concealed(o) && !o.manual && o.outcome)
    say(`标准对抗「${o.title}」建议：${outcomes[o.outcome]}。`);
  return { out, publish };
}

export async function registerOpposed(app: FastifyInstance, storage: ModuleStorage, a: PlayAccess) {
  const checks = collection(storage);
  const path = "/api/v1/coc7/scenarios/:id/opposed";
  const params = (req: FastifyRequest) => req.params as { id: string; opId: string };
  const finish = (o: Opposed) =>
    a.dice.retryCommitted(`delivering opposed check ${o._id}`, () =>
      deliver(storage, a.dice, a.push, o),
    );
  await a.dice.retryCommitted("recovering opposed checks", () =>
    flushOpposed(storage, a.dice, a.push),
  );

  async function filter(s: Scenario, req: FastifyRequest): Promise<Filter<Opposed>> {
    const { secrets } = await a.viewRoom(s, req);
    return {
      ...(await a.visibleMessages(s, req.user, secrets)),
      ...(isKeeper(s, req.user)
        ? {}
        : { $or: [{ "first.hidden": false }, { "second.hidden": false }, { revealed: true }] }),
    };
  }

  app.get(path, async (req) => {
    const s = await a.loadScenario(params(req).id, req);
    const visible = await filter(s, req);
    const recent = { createdAt: -1, _id: -1 } as const;
    // Bound the history on the database side. A secret result still awaiting a public ruling
    // is indistinguishable from an open invitation to observers, so keep it among active rows.
    const open: Filter<Opposed> = {
      status: { $in: ["pending_rolls", "pending_luck", "tie_pending_kp"] },
    };
    const awaiting: Filter<Opposed>[] = [open];
    if (!isKeeper(s, req.user))
      awaiting.push({
        status: "resolved",
        revealed: false,
        manual: { $ne: true },
        $or: [{ "first.hidden": true }, { "second.hidden": true }],
      });
    const projection = {
      receipts: 0,
      ties: 0,
      _pendingDice: 0,
      _pendingMessages: 0,
      _luckReservation: 0,
    };
    const rows = (state: Filter<Opposed>) =>
      checks.find({ $and: [visible, state] }, { projection }).sort(recent);
    // A check can close between the two reads. Prefer the later result, never render it twice.
    const current = await rows({ $or: awaiting }).toArray();
    const closed = await rows({ $nor: awaiting }).limit(30).toArray();
    const byId = new Map([...current, ...closed].map((o) => [o._id, o]));
    const items = [...byId.values()].map((o) => opposedView(o, s, req.user.id));
    return { data: { items } };
  });

  async function replay(s: Scenario, req: FastifyRequest, operationId: string, hash: string) {
    const prior = await checks.findOne({ "receipts.operationId": operationId });
    if (!prior) return;
    if (prior.receipts.find((r) => r.operationId === operationId)?.fingerprint !== hash)
      throw conflict();
    const readable = await checks.findOne({ ...(await filter(s, req)), _id: prior._id });
    if (!readable) throw missing();
    await finish(readable);
    return { data: opposedView(readable, s, req.user.id) };
  }

  app.post(path, async (req, reply) => {
    const s = await a.writable(req);
    const b = opposedCreateSchema.parse(req.body);
    const userId = req.user.id;
    const hash = fingerprint("opposed", s._id, userId, b);
    const previous = await replay(s, req, b.operationId, hash);
    if (previous) return previous;
    const sides = [b.first, b.second];
    if (
      !isKeeper(s, req.user) &&
      (sides.some((p) => p.hidden || p.type !== "investigator") ||
        !sides.some(
          (p) =>
            p.type === "investigator" &&
            s.participants.some(
              (seat) => seat.characterId === p.characterId && seat.userId === userId,
            ),
        ))
    )
      throw forbidden();
    if (
      (b.first.type === "investigator" &&
        b.second.type === "investigator" &&
        b.first.characterId === b.second.characterId) ||
      (b.first.type === "npc" && b.second.type === "npc" && b.first.npcId === b.second.npcId)
    )
      throw new ApiError(409, "COC_OPPOSED_DUPLICATE", "请指定不同的对抗双方。");
    const channel = await a.push.scenes.tag(s._id, req.user, b);
    if (channel.scene?.id !== b.scene || channel.faction !== b.faction) throw forbidden();
    const [first, second] = await Promise.all(sides.map((p) => resolveSide(storage, s, p)));
    if (
      channel.audience &&
      [first, second].some((p) => !p.hidden && p.ownerId && !channel.audience?.includes(p.ownerId))
    )
      throw forbidden();
    const o: Opposed = {
      _id: randomUUID(),
      scenarioId: s._id,
      title: b.title,
      first,
      second,
      ...channel,
      createdAt: new Date(),
      version: 1,
      publicVersion: 1,
      round: 1,
      revealed: false,
      status: "pending_rolls",
      ties: [],
      receipts: [{ operationId: b.operationId, fingerprint: hash }],
    };
    try {
      await checks.insertOne(o);
    } catch (error) {
      if (!(error instanceof MongoServerError) || error.code !== 11000) throw error;
      const prior = await replay(s, req, b.operationId, hash);
      if (!prior) throw error;
      return prior;
    }
    if (!privateOnly(o)) a.push.chat(s._id, o);
    return reply.code(201).send({ data: opposedView(o, s, userId) });
  });

  app.post(path + "/:opId/commands", async (req) => {
    const s = await a.writable(req);
    const { opId } = params(req);
    const b = opposedCommandSchema.parse(req.body);
    const hash = fingerprint("opposed-command", s._id, opId, req.user.id, b);
    for (let attempt = 0; attempt < 3; attempt++) {
      const previous = await replay(s, req, b.operationId, hash);
      if (previous) return previous;
      const o = await checks.findOne({ ...(await filter(s, req)), _id: opId });
      if (!o) throw missing();
      if (o.receipts.some((r) => r.operationId === b.operationId)) continue;
      const batch = a.dice.batch();
      const { out, publish } = await command(storage, o, s, req.user.id, b, batch);
      const { first, second, status, round, revealed, ties } = o;
      let done: Opposed | null;
      try {
        done = await checks.findOneAndUpdate(
          {
            _id: opId,
            scenarioId: s._id,
            version: o.version,
            _luckReservation: { $exists: false },
            "receipts.operationId": { $ne: b.operationId },
          },
          {
            $set: {
              first,
              second,
              status,
              round,
              revealed,
              ties,
              ...(o.outcome ? { outcome: o.outcome } : {}),
              ...(o.manual ? { manual: true, note: o.note } : {}),
            },
            $inc: { version: 1, publicVersion: publish ? 1 : 0 },
            $push: {
              receipts: { operationId: b.operationId, fingerprint: hash },
              _pendingMessages: { $each: out },
              _pendingDice: { $each: batch.drafts },
            },
          },
          { returnDocument: "after" },
        );
      } catch (error) {
        if (!(error instanceof MongoServerError) || error.code !== 11000) throw error;
        continue;
      }
      if (!done) continue;
      await finish(done);
      if (publish && !out.length) a.push.chat(s._id, done);
      return { data: opposedView(done, s, req.user.id) };
    }
    throw stale();
  });
}
