import type { FastifyInstance, FastifyRequest } from "fastify";
import type { z } from "zod";
import { project, shapeOf, type ModuleStorage } from "../sdk/index.js";
import type { Scenario } from "./api.js";
import { roomScope } from "./closed-access.js";
import { editEntries, editLibrary } from "./mythos-entries.js";
import { npcCast } from "./mythos-npc.js";
import {
  forbidden,
  invalid,
  missing,
  mythosStore,
  stale,
  type CardResult,
} from "./mythos-operations.js";
import { mythosSheet, settleMythos } from "./mythos-rules.js";
import {
  mythosRequests,
  mythosResponses,
  mythosSecret,
  type CastCommand,
  type EntryCommand,
  type LibraryCommand,
  type MythosSecret,
  type StudyCommand,
} from "./mythos-schema.js";
import type { PlayAccess } from "./play.js";
import { frozenMythosSheets } from "./snapshot.js";

const id = (req: FastifyRequest) => (req.params as { id: string }).id;
const secretFields = shapeOf(mythosSecret);
const sheetFields = shapeOf(mythosResponses["GET /coc7/characters/{id}/mythos"].shape.data);
const resultFields = shapeOf(mythosResponses["POST /coc7/scenarios/{id}/mythos/cast"].shape.data);
const cleanSecret = (value: MythosSecret) => project(value, secretFields) as MythosSecret;
function parse<T>(schema: z.ZodType<T>, req: FastifyRequest) {
  const parsed = schema.safeParse(req.body);
  return parsed.success ? parsed.data : invalid("请核对条目、代价及操作参数。");
}
function seat(s: Scenario, characterId: string) {
  return s.participants.find((p) => p.characterId === characterId) ?? forbidden();
}
function enrolled(s: Scenario, characterId: string) {
  return {
    _id: characterId,
    ownerId: seat(s, characterId).userId,
    enrollmentLocks: { $elemMatch: { scenarioId: s._id, phase: "enrolled" as const } },
  };
}

export async function registerMythos(app: FastifyInstance, storage: ModuleStorage, a: PlayAccess) {
  const store = mythosStore(storage);
  const { cards, tables } = store;
  await store.recover();
  // Character dice are also recovered by registerProgress. NPC casts are the first dice
  // committed directly on an NPC rather than on one of its chat messages.
  await a.dice.recover(store.npcs);
  const library = "/api/v1/coc7/characters/:id/mythos";
  const room = "/api/v1/coc7/scenarios/:id/mythos";

  async function table(req: FastifyRequest, keeperOnly: boolean, write = false) {
    const s = (await tables.findOne({ _id: id(req), ...roomScope(req.user.id) })) ?? missing();
    if (
      s.keeperId !== req.user.id &&
      (keeperOnly || !s.participants.some((p) => p.userId === req.user.id))
    )
      forbidden();
    if (s.status === "recruiting" || (write && s.status !== "active"))
      stale("只有进行中的调查可以修改秘传与典籍。");
    return s;
  }
  async function owned(req: FastifyRequest) {
    const c = (await cards.findOne({ _id: id(req) })) ?? missing();
    if (c.ownerId !== req.user.id) forbidden();
    return c;
  }
  app.get(library, async (req) => ({ data: mythosSheet(await owned(req)) }));
  app.get(room, async (req) => {
    const s = await table(req, false);
    if (s.status === "completed") return { data: { cards: frozenMythosSheets(s, req.user.id) } };
    const seats = s.participants.filter(
      (p) => s.keeperId === req.user.id || p.userId === req.user.id,
    );
    const list = await cards
      .find(
        {
          _id: { $in: seats.map((p) => p.characterId) },
          enrollmentLocks: { $elemMatch: { scenarioId: s._id, phase: "enrolled" } },
        },
        { projection: { _mythosReceipts: 0, resourceHistory: 0 } },
      )
      .toArray();
    return {
      data: {
        cards: seats.flatMap((p) => {
          const c = list.find((x) => x._id === p.characterId && x.ownerId === p.userId);
          return c ? [mythosSheet(c, s._id)] : [];
        }),
      },
    };
  });
  app.get(room + "/secrets", async (req) => {
    const s = await table(req, true);
    // The table owns these notes. A sealed table never follows an investigator's current card.
    return { data: { secrets: (s._mythosSecrets ?? []).map(cleanSecret) } };
  });
  app.post(room + "/secrets", async (req) => {
    const s = await table(req, true, true);
    const b = parse(mythosRequests["POST /coc7/scenarios/{id}/mythos/secrets"], req);
    const op = store.operation(s._id, req.user.id, "secrets", b);
    const where = { _id: s._id, keeperId: req.user.id, status: "active" as const };
    return op.run(async () => {
      const result = cleanSecret(b);
      const target = enrolled(s, b.characterId);
      // Private notes have their own optimistic cursor. Never rewrite a sibling's notes or
      // touch the investigators' version, ordinary table metadata or notification streams.
      for (let attempt = 0; attempt < 8; attempt++) {
        const current = (await tables.findOne(where)) ?? stale();
        const prior = op.replay(current);
        if (prior) return { data: cleanSecret(prior) };
        if (
          !(await cards.findOne({ ...target, "mythos.id": b.entryId }, { projection: { _id: 1 } }))
        )
          missing();
        await op.bind();
        const others = (current._mythosSecrets ?? []).filter(
          (item) => item.characterId !== b.characterId || item.entryId !== b.entryId,
        );
        const saved = await tables.updateOne(
          {
            ...where,
            [op.key]: { $exists: false },
            _mythosSecrets: current._mythosSecrets ?? { $exists: false },
          },
          {
            $set: {
              _mythosSecrets: [...others, result],
              [op.key]: { fingerprint: op.fingerprint, result },
            },
          },
        );
        if (saved.matchedCount) return { data: result };
      }
      stale();
    });
  });

  async function change(
    req: FastifyRequest,
    b: LibraryCommand | EntryCommand | CastCommand | StudyCommand,
  ) {
    const actor = req.user.id;
    const s = "characterId" in b ? await table(req, false, true) : undefined;
    const cid = "characterId" in b ? b.characterId : id(req);
    const action = "action" in b ? b.action : "stage" in b ? "study" : "cast";
    const owner = s ? seat(s, cid).userId : actor;
    if (
      s &&
      (action === "request"
        ? owner !== actor
        : actor !== s.keeperId && !(action === "cancel" && owner === actor))
    )
      forbidden();
    const where = s ? enrolled(s, cid) : { _id: cid, ownerId: actor };
    const op = store.operation(s?._id ?? cid, actor, action, b);
    const deliver = async (result: CardResult) => {
      if (result.result) await a.dice.settleCommitted(cards, cid);
      return { data: s ? project(result, resultFields) : project(result.card, sheetFields) };
    };
    return op.run(async () => {
      const current = s ? ((await cards.findOne(where)) ?? stale()) : await owned(req);
      const prior = op.replay(current);
      if (prior) return deliver(prior);
      if (current.version !== b.version) stale();
      const batch = a.dice.batch();
      const { set, ...result }: { set: Record<string, unknown> } & CardResult = !(
        "characterId" in b
      )
        ? editLibrary(current, b)
        : "action" in b
          ? editEntries(current, s!._id, b)
          : settleMythos(current, s!, b, batch, actor);
      await op.bind();
      const write = () =>
        cards.updateOne(
          {
            ...where,
            version: b.version,
            [op.key]: { $exists: false },
            ...(s
              ? { "editLocks.phase": { $ne: "starting" } }
              : {
                  "editLocks.0": { $exists: false },
                  "enrollmentLocks.0": { $exists: false },
                }),
          },
          {
            $set: {
              ...set,
              updatedAt: new Date(),
              [op.key]: { fingerprint: op.fingerprint, result },
            },
            $inc: { version: 1 },
            ...(batch.drafts.length && { $push: { _pendingDice: { $each: batch.drafts } } }),
          },
        );
      const saved =
        s && result.result?.hpPaid
          ? await store.withTable(s, () => store.withHealth(s, "investigator", cid, write))
          : await write();
      if (!saved.matchedCount) return deliver(op.replay(await cards.findOne(where)) ?? stale());
      if (s) {
        const audience = { users: [s.keeperId, owner] };
        a.push.changed(s._id, "room", audience);
        if (s._combat && result.result?.hpPaid) a.push.changed(s._id, "combat", audience);
      }
      return deliver(result);
    });
  }
  app.post(library, async (req) =>
    change(req, parse(mythosRequests["POST /coc7/characters/{id}/mythos"], req)),
  );
  app.post(room + "/entries", async (req) =>
    change(req, parse(mythosRequests["POST /coc7/scenarios/{id}/mythos/entries"], req)),
  );
  app.post(room + "/cast", async (req) =>
    change(req, parse(mythosRequests["POST /coc7/scenarios/{id}/mythos/cast"], req)),
  );
  app.post(room + "/study", async (req) =>
    change(req, parse(mythosRequests["POST /coc7/scenarios/{id}/mythos/study"], req)),
  );
  app.post(room + "/npc-cast", async (req) => {
    const s = await table(req, true, true);
    return npcCast(
      store,
      a,
      s,
      parse(mythosRequests["POST /coc7/scenarios/{id}/mythos/npc-cast"], req),
    );
  });
}
