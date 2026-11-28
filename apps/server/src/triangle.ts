import type { FastifyInstance, FastifyRequest } from "fastify";
import { GridFSBucket, type Db, type ObjectId } from "mongodb";
import type { Server } from "socket.io";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { finished } from "node:stream/promises";
import { z } from "zod";
import type { createAnnouncementQueries } from "./announcements.js";
import { registerArchives, type ArchiveData } from "./archives.js";
import { createCharacterQueries } from "./character-queries.js";
import { registerDashboard } from "./dashboard.js";
import { registerGrowth, rewardGrowth } from "./growth.js";
import { createInitialAbilities } from "./initial-abilities.js";
import type { createMailQueries } from "./mail.js";
import { createMissionQueries } from "./mission-queries.js";
import { createRuleDocuments } from "./rule-documents.js";
import { triangleRequestSchemas } from "./triangle-request-schemas.js";
import {
  ApiError,
  type AuthUser,
  type UserDoc,
  type MissionDoc,
  type CharacterDoc,
  type MessageDoc,
  type ReportDoc,
  makeCharacter,
  publicUser,
  publicDoc,
  publicCharacter,
  characterPatchSchema,
  qualityIds,
  rollDice,
  standardDice,
  calculateStandard,
  type RollRecord,
  type PendingRollAdjustment,
  detectImage,
} from "./domain.js";
import type { DiceService } from "./platform/dice/index.js";
import { isPlatformGm } from "./platform/accounts.js";
import type { TableAccess, TableProjection, TableService, TableStatus } from "./platform/tables.js";
import type { GrantService } from "./platform/grants.js";

type MediaDoc = {
  _id: string;
  ownerId: string;
  purpose: "portrait" | "chat";
  roomId: string | null;
  fileId: ObjectId;
  mimeType: string;
  size: number;
  createdAt: Date;
};
type TriangleOptions = {
  dice: DiceService;
  tables: TableService;
  grants: GrantService;
  archiveData?: ArchiveData;
  mail: ReturnType<typeof createMailQueries>;
  announcement: ReturnType<typeof createAnnouncementQueries>;
};

export async function registerTriangle(
  app: FastifyInstance,
  db: Db,
  io: Server,
  options: TriangleOptions,
) {
  const initialAbilities = await createInitialAbilities();
  const demoUnlimitedQaEmail = db.databaseName.startsWith("triangle_dice_play_")
    ? process.env.DEMO_UNLIMITED_QA_EMAIL?.trim().toLowerCase()
    : undefined;
  const hasUnlimitedQa = (user: AuthUser) =>
    user.role === "player" && user.email === demoUnlimitedQaEmail;
  const users = db.collection<UserDoc>("users");
  const characters = db.collection<CharacterDoc>("characters");
  const missions = db.collection<MissionDoc>("missions");
  const messages = db.collection<MessageDoc>("messages");
  const media = db.collection<MediaDoc>("media");
  const bucket = new GridFSBucket(db, { bucketName: "images" });
  const ruleDocuments = await createRuleDocuments(db);
  const { tables, grants } = options;
  // Each mission is a platform table with the same id. Its GM (总经理) is its host: whoever
  // started it, or the grantee a "host this table" grant moved it to. Other platform GMs observe.
  const tableStatus: Record<MissionDoc["status"], TableStatus> = {
    published: "recruiting",
    active: "active",
    awaiting_reports: "settling",
    completed: "ended",
  };
  const hostsOf = (m: Pick<MissionDoc, "hostIds" | "createdBy">) => m.hostIds ?? [m.createdBy];
  const projection = (m: MissionDoc): TableProjection => ({
    id: m._id,
    module: "ta",
    kind: "mission",
    title: m.name,
    status: tableStatus[m.status],
    hostIds: hostsOf(m),
    participantIds: m.participantIds,
    playedIds: m.playedBy,
    createdBy: m.createdBy,
    createdAt: m.createdAt,
  });
  // Never hosted by `userId`: the condition joining checks in the write that joins.
  const notHostedBy = (userId: string) => ({
    $nor: [{ hostIds: userId }, { hostIds: { $exists: false }, createdBy: userId }],
  });
  const syncTable = (m: MissionDoc) => tables.sync(projection(m));
  const accessTo = (user: AuthUser, m: MissionDoc) => tables.access(user, projection(m));
  tables.registerModule({
    id: "ta",
    // Missions are started by platform GMs and grant holders only, also under open hosting.
    openHosting: false,
    async load(id) {
      const mission = await missions.findOne({ _id: id });
      return mission ? projection(mission) : null;
    },
    // The host changes only in a write that requires the grantee never to have joined, the
    // condition joining's own write excludes the other way round.
    async transferHost(id, user) {
      const mission =
        (await missions.findOneAndUpdate(
          {
            _id: id,
            status: { $ne: "completed" },
            participantIds: { $ne: user.id },
            playedBy: { $ne: user.id },
          },
          { $set: { hostIds: [user.id], updatedAt: new Date() } },
          { returnDocument: "after" },
        )) ?? (await missions.findOne({ _id: id }));
      if (!mission) return "missing";
      if (!hostsOf(mission).includes(user.id))
        return mission.status === "completed" ? "ended" : "played";
      await syncTable(mission);
      await emitMission(mission);
      return "moved";
    },
  });
  // Standard rolls are rules checks made here on the server; the rules allow no free rolls.
  const dice = options.dice.registerModule({
    id: "ta",
    freeRolls: false,
    async table(tableId, user) {
      const mission = await missions.findOne(
        { _id: tableId },
        { projection: { participantIds: 1, status: 1, hostIds: 1, createdBy: 1 } },
      );
      if (!mission) return null;
      return {
        member: mission.participantIds.includes(user.id),
        host: hostsOf(mission).includes(user.id),
        active: mission.status === "active",
      };
    },
  });
  await Promise.all([
    characters.createIndex({ ownerId: 1 }, { unique: true }),
    missions.createIndex({ code: 1 }, { unique: true }),
    missions.createIndex({ status: 1, scheduledAt: 1 }),
    missions.createIndex({ participantIds: 1, status: 1, scheduledAt: 1 }),
    messages.createIndex({ roomId: 1, createdAt: -1, _id: -1 }),
    media.createIndex({ ownerId: 1 }),
  ]);
  // Rolls whose message was stored but not yet recorded when the server stopped.
  await dice.recover(messages);
  // Table records for every mission, including those from before tables existed.
  for await (const mission of missions.find()) await syncTable(mission);

  // Platform-wide actions: every character card, other players' portraits, the employee count.
  const platformGm = (req: FastifyRequest) => {
    if (!isPlatformGm(req.user)) throw new ApiError(403, "GM_REQUIRED", "此操作需要总经理权限。");
  };
  // Actions inside one mission belong to its host, never to other platform GMs.
  async function hostOf(req: FastifyRequest, mission: MissionDoc) {
    const access = await accessTo(req.user, mission);
    if (!access.host) throw new ApiError(403, "HOST_REQUIRED", "此操作需要本任务的总经理权限。");
    return access;
  }
  const params = (req: FastifyRequest) => req.params as Record<string, string>;
  async function getMission(id: string) {
    const mission = await missions.findOne({ _id: id });
    if (!mission) throw new ApiError(404, "MISSION_NOT_FOUND", "未找到任务。");
    return mission;
  }
  // Reading a mission's records: its host, its agents, and platform GMs as observers. Writing:
  // only its host and agents.
  async function seat(mission: MissionDoc, user: AuthUser, write = false) {
    const access = await accessTo(user, mission);
    if (write ? !(access.host || access.member) : !access.viewer)
      throw new ApiError(403, "ROOM_FORBIDDEN", "只有本次任务的特工和总经理能够进入外勤界面。");
    return access;
  }
  async function room(id: string, user: AuthUser, write = false) {
    const found = await getMission(id);
    if (!found.roomId || found.status === "published")
      throw new ApiError(404, "ROOM_NOT_STARTED", "任务尚未开始，外勤界面尚未创建。");
    const access = await seat(found, user, write);
    return { mission: await recoverRollAdjustment(found), access };
  }
  async function roomAccess(id: string, user: AuthUser) {
    return (await room(id, user)).mission;
  }
  async function ensureCard(user: Pick<AuthUser, "id" | "displayName">) {
    let card = await characters.findOne({ ownerId: user.id });
    if (!card) {
      await characters.updateOne(
        { ownerId: user.id },
        { $setOnInsert: makeCharacter(user.id, user.displayName) },
        { upsert: true },
      );
      card = await characters.findOne({ ownerId: user.id });
    }
    return card!;
  }
  // Hidden fields go to those who may read the mission's secrets: its host, and platform GMs who
  // never played in it. A submitted settlement also shows to every platform GM, who approve it.
  async function missionView(mission: MissionDoc, user?: AuthUser, known?: TableAccess) {
    const access = known ?? (user ? await accessTo(user, mission) : undefined);
    const participants = await users
      .find({ _id: { $in: mission.participantIds } }, { projection: { _id: 1, displayName: 1 } })
      .toArray();
    const {
      gmNotes,
      settlementPlan,
      settlementReview,
      playedBy: _playedBy,
      reportData,
      reportRevision,
      chaos,
      chaosAtEnd,
      pendingRollAdjustment,
      rollAdjustmentRevision,
      ...view
    } = publicDoc(mission);
    const privateFields = access?.secrets
      ? {
          gmNotes,
          chaos,
          chaosAtEnd: chaosAtEnd ?? (mission.status === "awaiting_reports" ? chaos : null),
        }
      : {};
    const reviewFields =
      access?.secrets || (user && isPlatformGm(user))
        ? {
            ...(settlementPlan?.approval && mission.status !== "completed"
              ? {
                  settlementApproval: {
                    ...settlementPlan.approval,
                    plan: {
                      outcome: settlementPlan.outcome,
                      reportQuality: settlementPlan.reportQuality,
                      finalGrade: settlementPlan.finalGrade,
                      looseEnds: settlementPlan.looseEnds,
                      awards: settlementPlan.awards,
                    },
                  },
                }
              : {}),
            ...(settlementReview && !settlementPlan ? { settlementReview } : {}),
          }
        : {};
    return {
      ...view,
      hostIds: hostsOf(mission),
      ...privateFields,
      ...reviewFields,
      participants: participants.map((p) => ({ id: p._id, displayName: p.displayName })),
      ...(mission.status === "completed" && settlementPlan
        ? {
            settlement: {
              outcome: settlementPlan.outcome,
              reportQuality: settlementPlan.reportQuality,
              finalGrade: settlementPlan.finalGrade,
              looseEnds: settlementPlan.looseEnds,
            },
          }
        : {}),
    };
  }
  async function emitMission(mission: MissionDoc) {
    io.emit("mission:updated", await missionView(mission));
  }
  async function chargeRollQa(pending: PendingRollAdjustment) {
    const charged = `roll-qa:${pending.id}:charged`;
    const declined = `roll-qa:${pending.id}:declined`;
    const balance = `qualities.${pending.quality}.current`;
    const canSpend = { $gte: [`$${balance}`, 1] };
    const card =
      (await characters.findOneAndUpdate(
        { ownerId: pending.playerId, qaSpendIds: { $nin: [charged, declined] } },
        [
          {
            $set: {
              [balance]: { $cond: [canSpend, { $subtract: [`$${balance}`, 1] }, `$${balance}`] },
              version: { $cond: [canSpend, { $add: ["$version", 1] }, "$version"] },
              updatedAt: { $cond: [canSpend, "$$NOW", "$updatedAt"] },
              qaSpendIds: {
                $concatArrays: [
                  { $ifNull: ["$qaSpendIds", []] },
                  [{ $cond: [canSpend, charged, declined] }],
                ],
              },
            },
          },
        ],
        { returnDocument: "after" },
      )) ?? (await characters.findOne({ ownerId: pending.playerId }));
    return card?.qaSpendIds.includes(charged) ?? false;
  }
  // The mission journals the intent so each document update can be resumed after interruption.
  async function finishRollAdjustment(missionId: string, pending: PendingRollAdjustment) {
    const claim = { _id: missionId, "pendingRollAdjustment.id": pending.id };
    // The roll's record is written before QA is charged, so the change can be appended to it.
    await dice.settle(messages, pending.rollId);
    if (!pending.unlimitedQa && !(await chargeRollQa(pending))) {
      await missions.updateOne(claim, { $unset: { pendingRollAdjustment: "" } });
      return null;
    }
    const message =
      (await messages.findOneAndUpdate(
        {
          _id: pending.rollId,
          [`roll.adjustments.${pending.roll.adjustments.length - 1}`]: { $exists: false },
        },
        { $set: { roll: pending.roll } },
        { returnDocument: "after" },
      )) ?? (await messages.findOne({ _id: pending.rollId }));
    if (!message) throw new Error("Journaled roll adjustment is missing its roll.");
    // The dice record stays as rolled; the QA spend is appended to it. Replays reuse the key.
    const edit = pending.roll.adjustments.at(-1)!;
    if (
      message.diceRollId &&
      !(await dice.adjust({
        rollId: message.diceRollId,
        actorId: pending.playerId,
        key: pending.id,
        purpose: "QA 改骰为 3",
        faces: [{ term: 0, index: edit.dieIndex, from: edit.from, to: edit.to }],
      }))
    )
      app.log.warn({ messageId: message._id }, "QA change on a roll without a dice record");
    const mission = await missions.findOneAndUpdate(
      claim,
      {
        $inc: { chaos: pending.chaosDelta },
        $unset: { pendingRollAdjustment: "" },
        $set: { updatedAt: new Date() },
      },
      { returnDocument: "after" },
    );
    if (mission) {
      io.to(`room:${missionId}`).emit("message:updated", publicMessage(message));
      await emitMission(mission);
    }
    return message;
  }
  async function recoverRollAdjustment(mission: MissionDoc) {
    if (!mission.pendingRollAdjustment) return mission;
    await finishRollAdjustment(mission._id, mission.pendingRollAdjustment);
    return getMission(mission._id);
  }
  function publicMessage(message: MessageDoc) {
    const { diceRollId: _diceRollId, _pendingDice, ...view } = publicDoc(message);
    return view;
  }
  function messageView(message: MessageDoc, secrets: boolean) {
    const view = publicMessage(message);
    if (!secrets && message.kind === "system" && /^混沌池调整为 \d+。/.test(message.text)) {
      view.text = "总经理调整过混沌池。旧记录未保存变动量。";
    }
    return view;
  }
  async function addMessage(message: MessageDoc) {
    await messages.insertOne(message);
    const result = publicMessage(message);
    io.to(`room:${message.roomId}`).emit("message:created", result);
    return result;
  }
  async function systemMessage(roomId: string, text: string, id: string = randomUUID()) {
    const doc: MessageDoc = {
      _id: id,
      roomId,
      senderId: "agency-system",
      senderName: "AgencyOS",
      kind: "system",
      text,
      createdAt: new Date(),
    };
    const result = await messages.updateOne({ _id: id }, { $setOnInsert: doc }, { upsert: true });
    if (result.upsertedCount) io.to(`room:${roomId}`).emit("message:created", publicMessage(doc));
  }

  app.get("/api/v1/catalog", async () => ({ data: initialAbilities.catalog }));
  const characterQueries = createCharacterQueries(db, initialAbilities.catalog);
  const missionQueries = createMissionQueries(db);
  registerDashboard(app, {
    character: characterQueries,
    mission: missionQueries,
    mail: options.mail,
    announcement: options.announcement,
    employeeCount: (user) =>
      isPlatformGm(user) ? users.countDocuments({ role: "player" }) : Promise.resolve(0),
  });
  const findCard = (user: Pick<AuthUser, "id">) => characters.findOne({ ownerId: user.id });
  await ruleDocuments.registerRoutes(app, ensureCard, findCard);
  await registerArchives(
    app,
    {
      // A platform GM without a card of their own has unlocked nothing as an employee.
      unlockedCodes: async (user) => {
        const card = isPlatformGm(user) ? await findCard(user) : await ensureCard(user);
        return card ? ruleDocuments.getUnlockedCodes(card) : [];
      },
      canReadGmMaterial: (user) => grants.canReadGmMaterial(user, "ta"),
    },
    options.archiveData,
  );
  await registerGrowth(app, db, ensureCard, ruleDocuments.nextCodes);

  // Every player has one card; a platform GM gets theirs the first time they ask for it.
  app.get("/api/v1/characters/me", async (req) => {
    return { data: publicCharacter(await ensureCard(req.user)) };
  });
  async function updateCard(req: FastifyRequest, id: string) {
    const body = characterPatchSchema.parse(req.body);
    const current = await characters.findOne({ _id: id });
    if (!current) throw new ApiError(404, "CHARACTER_NOT_FOUND", "未找到特工档案。");
    const { version, ...updates } = body;
    if (updates.anomaly && !initialAbilities.has(updates.anomaly))
      throw new ApiError(400, "INVALID_ANOMALY", "请选择规则书中的异常共鸣。");
    const changingAnomaly = updates.anomaly !== undefined && updates.anomaly !== current.anomaly;
    if (changingAnomaly && current.abilities.length && updates.abilities === undefined)
      throw new ApiError(
        409,
        "ANOMALY_ABILITIES_REQUIRED",
        "切换已有异常共鸣时，请确认并同时提交替换后的能力列表。",
      );
    const selectedAnomaly = updates.anomaly ?? current.anomaly;
    if (
      selectedAnomaly &&
      (changingAnomaly || !current.abilities.length) &&
      !updates.abilities?.length
    )
      updates.abilities = initialAbilities.make(selectedAnomaly);
    if (!isPlatformGm(req.user)) {
      if (current.ownerId !== req.user.id)
        throw new ApiError(403, "CHARACTER_FORBIDDEN", "不能修改其他特工的档案。");
      const reserved = [
        "commendations",
        "demerits",
        "additionalBurnout",
        "workLife",
        "unlockedCodes",
        "agencyTitle",
        "agencyStanding",
        "mvpCount",
        "probationCount",
      ];
      if (reserved.some((k) => Object.hasOwn(updates, k)))
        throw new ApiError(403, "GM_FIELDS", "嘉奖、处分、成长轨道和职级由总经理核定。");
      if (updates.qualities) {
        const changed = qualityIds.some(
          (q) =>
            updates.qualities![q].max !== current.qualities[q].max ||
            updates.qualities![q].current !== current.qualities[q].current,
        );
        const initial =
          !current.settledMissionIds.length &&
          qualityIds.every((q) => current.qualities[q].max === 0);
        const total = qualityIds.reduce((sum, q) => sum + updates.qualities![q].max, 0);
        if (
          changed &&
          (!initial ||
            total !== 9 ||
            qualityIds.some((q) => updates.qualities![q].current !== updates.qualities![q].max))
        )
          throw new ApiError(
            403,
            "QA_GM_REQUIRED",
            "初始 QA 总计必须为 9；入职后的资源变更由总经理核定。",
          );
      }
    }
    if (isPlatformGm(req.user)) updates.unlockedCodes = ruleDocuments.nextCodes(current, updates);
    if (updates.portraitMediaId) {
      const image = await media.findOne({ _id: updates.portraitMediaId, purpose: "portrait" });
      if (!image || image.ownerId !== current.ownerId)
        throw new ApiError(400, "INVALID_PORTRAIT", "请选择该特工已上传的立绘。");
    }
    const updated = await characters.findOneAndUpdate(
      { _id: id, version },
      { $set: { ...updates, updatedAt: new Date() }, $inc: { version: 1 } },
      { returnDocument: "after" },
    );
    if (!updated)
      throw new ApiError(409, "VERSION_CONFLICT", "档案已被其他操作更新，请刷新后重试。");
    await db.collection("auditLogs").insertOne({
      actorId: req.user.id,
      action: "character.update",
      targetId: id,
      fields: Object.keys(updates),
      createdAt: new Date(),
    });
    return { data: publicCharacter(updated) };
  }
  app.patch("/api/v1/characters/me", async (req) => {
    return updateCard(req, (await ensureCard(req.user))._id);
  });
  app.post("/api/v1/characters/me/qa/spend", async (req) => {
    const body = triangleRequestSchemas["POST /characters/me/qa/spend"].parse(req.body);
    const operationId = body.operationId ?? randomUUID();
    await ensureCard(req.user);
    const card = await characters.findOneAndUpdate(
      {
        ownerId: req.user.id,
        qaSpendIds: { $ne: operationId },
        [`qualities.${body.quality}.current`]: { $gte: body.amount },
      },
      {
        $inc: { [`qualities.${body.quality}.current`]: -body.amount, version: 1 },
        $addToSet: { qaSpendIds: operationId },
        $set: { updatedAt: new Date() },
      },
      { returnDocument: "after" },
    );
    if (!card) {
      const current = await ensureCard(req.user);
      if (current.qaSpendIds.includes(operationId))
        return { data: { operationId, character: publicCharacter(current), alreadyApplied: true } };
      throw new ApiError(409, "INSUFFICIENT_QA", "该素质没有足够的 QA。");
    }
    await db.collection("auditLogs").insertOne({
      actorId: req.user.id,
      action: "qa.spend",
      targetId: card._id,
      operationId,
      quality: body.quality,
      amount: body.amount,
      reason: body.reason,
      createdAt: new Date(),
    });
    return { data: { operationId, character: publicCharacter(card), alreadyApplied: false } };
  });
  app.get("/api/v1/gm/characters", async (req) => {
    platformGm(req);
    return {
      data: (await characters.find().sort({ updatedAt: -1 }).toArray()).map(publicCharacter),
    };
  });
  app.get("/api/v1/gm/characters/:id", async (req) => {
    platformGm(req);
    const card = await characters.findOne({ _id: params(req).id });
    if (!card) throw new ApiError(404, "CHARACTER_NOT_FOUND", "未找到特工档案。");
    return { data: publicCharacter(card) };
  });
  app.patch("/api/v1/gm/characters/:id", async (req) => {
    platformGm(req);
    return updateCard(req, params(req).id);
  });

  app.get("/api/v1/missions", async (req) => {
    const rows = await missions.find().sort({ createdAt: -1 }).limit(200).toArray();
    const access = await tables.accessMany(req.user, rows.map(projection));
    return {
      data: await Promise.all(rows.map((row) => missionView(row, req.user, access.get(row._id)))),
    };
  });
  // Platform GMs start missions; anyone else needs an unused "start one" grant, which this uses.
  app.post("/api/v1/missions", async (req, reply) => {
    const body = triangleRequestSchemas["POST /missions"].parse(req.body);
    const id = randomUUID();
    const now = new Date();
    const mission: MissionDoc = {
      _id: id,
      ...body,
      participantIds: [],
      createdBy: req.user.id,
      hostIds: [req.user.id],
      status: "published",
      roomId: null,
      chaos: 0,
      reportData: {},
      reportRevision: 0,
      createdAt: now,
      updatedAt: now,
    };
    const started = await grants.startTable(
      req.user,
      "ta",
      id,
      () => missions.insertOne(mission),
      async () => (await missions.countDocuments({ _id: id }, { limit: 1 })) > 0,
    );
    if (!started)
      throw new ApiError(403, "GM_REQUIRED", "发布任务需要总经理权限，或平台 GM 授予的发起授权。");
    await syncTable(mission);
    await emitMission(mission);
    return reply.code(201).send({ data: await missionView(mission, req.user) });
  });
  app.get("/api/v1/missions/:id", async (req) => ({
    data: await missionView(await getMission(params(req).id), req.user),
  }));
  app.patch("/api/v1/missions/:id", async (req) => {
    const current = await getMission(params(req).id);
    const access = await hostOf(req, current);
    if (current.status !== "published")
      throw new ApiError(409, "MISSION_LOCKED", "任务开始后不能更改招募信息。");
    const body = triangleRequestSchemas["PATCH /missions/{id}"].parse(req.body);
    if (body.capacity !== undefined && body.capacity < current.participantIds.length)
      throw new ApiError(409, "CAPACITY_TOO_LOW", "人数上限不能小于已领取人数。");
    const updated = await missions.findOneAndUpdate(
      {
        _id: current._id,
        status: "published",
        ...(body.capacity !== undefined
          ? { $expr: { $lte: [{ $size: "$participantIds" }, body.capacity] } }
          : {}),
      },
      { $set: { ...body, updatedAt: new Date() } },
      { returnDocument: "after" },
    );
    if (!updated) throw new ApiError(409, "MISSION_CHANGED", "任务状态或人数已变化，请刷新。");
    await syncTable(updated);
    await emitMission(updated);
    return { data: await missionView(updated, req.user, access) };
  });
  // Any account may play, platform GMs included, except at a mission it hosts.
  app.post("/api/v1/missions/:id/join", async (req) => {
    const target = await getMission(params(req).id);
    if (hostsOf(target).includes(req.user.id))
      throw new ApiError(409, "HOST_CANNOT_JOIN", "总经理主持本任务，不能同时作为特工领取。");
    await ensureCard(req.user);
    // The host is checked again in the write itself, so a grant moving the mission to this user
    // at the same moment cannot also leave them an agent here.
    const updated = await missions.findOneAndUpdate(
      {
        _id: params(req).id,
        status: "published",
        participantIds: { $ne: req.user.id },
        ...notHostedBy(req.user.id),
        $expr: { $lt: [{ $size: "$participantIds" }, "$capacity"] },
      },
      {
        $push: { participantIds: req.user.id },
        $addToSet: { playedBy: req.user.id },
        $set: { updatedAt: new Date() },
      },
      { returnDocument: "after" },
    );
    if (!updated) {
      const current = await getMission(params(req).id);
      if (current.participantIds.includes(req.user.id))
        return { data: await missionView(current, req.user) };
      if (hostsOf(current).includes(req.user.id))
        throw new ApiError(409, "HOST_CANNOT_JOIN", "总经理主持本任务，不能同时作为特工领取。");
      throw new ApiError(409, "MISSION_UNAVAILABLE", "任务已满员或已经开始。");
    }
    await syncTable(updated);
    await emitMission(updated);
    return { data: await missionView(updated, req.user) };
  });
  app.post("/api/v1/missions/:id/leave", async (req) => {
    const updated = await missions.findOneAndUpdate(
      { _id: params(req).id, status: "published" },
      { $pull: { participantIds: req.user.id }, $set: { updatedAt: new Date() } },
      { returnDocument: "after" },
    );
    if (!updated) throw new ApiError(409, "MISSION_LOCKED", "任务开始后不能退出。");
    await syncTable(updated);
    await emitMission(updated);
    return { data: await missionView(updated, req.user) };
  });
  app.post("/api/v1/missions/:id/start", async (req) => {
    const access = await hostOf(req, await getMission(params(req).id));
    let mission = await missions.findOneAndUpdate(
      { _id: params(req).id, status: "published", "participantIds.0": { $exists: true } },
      { $set: { status: "active", roomId: params(req).id, updatedAt: new Date() } },
      { returnDocument: "after" },
    );
    if (!mission) {
      mission = await getMission(params(req).id);
      if (mission.status !== "active")
        throw new ApiError(409, "CANNOT_START", "请至少招募一名特工，且任务必须处于待开始状态。");
    }
    await db
      .collection("rooms")
      .updateOne(
        { _id: mission._id as any },
        { $setOnInsert: { missionId: mission._id, createdAt: new Date() } },
        { upsert: true },
      );
    await systemMessage(
      mission._id,
      "外勤通道已建立。请各位特工确认通讯，并遵守机构规定。",
      `start:${mission._id}`,
    );
    await syncTable(mission);
    await emitMission(mission);
    return { data: await missionView(mission, req.user, access) };
  });
  app.post("/api/v1/missions/:id/complete", async (req) => {
    const current = await getMission(params(req).id);
    const access = await hostOf(req, current);
    await recoverRollAdjustment(current);
    const mission = await missions.findOneAndUpdate(
      { _id: params(req).id, status: "active", pendingRollAdjustment: { $exists: false } },
      [
        {
          $set: {
            status: "awaiting_reports",
            chaosAtEnd: "$chaos",
            completedAt: "$$NOW",
            updatedAt: "$$NOW",
          },
        },
      ],
      { returnDocument: "after" },
    );
    if (!mission)
      throw new ApiError(
        409,
        "CANNOT_COMPLETE",
        "任务未在外勤中，或有改骰正在处理。请刷新后重试。",
      );
    await systemMessage(
      mission._id,
      "任务外勤阶段结束。请每位参与特工提交任务报告，等待总经理审核。",
      `end:${mission._id}`,
    );
    await syncTable(mission);
    await emitMission(mission);
    return { data: await missionView(mission, req.user, access) };
  });
  app.get("/api/v1/missions/:id/reports", async (req) => {
    const mission = await getMission(params(req).id);
    const access = await seat(mission, req.user);
    return {
      data: Object.values(mission.reportData ?? {})
        .filter((r) => access.secrets || r.playerId === req.user.id)
        .map(publicDoc),
    };
  });
  app.put("/api/v1/missions/:id/reports/me", async (req) => {
    const mission = await getMission(params(req).id);
    if (!(await seat(mission, req.user, true)).member)
      throw new ApiError(403, "PLAYER_REQUIRED", "只有本次任务的参与特工可以提交报告。");
    const body = triangleRequestSchemas["PUT /missions/{id}/reports/me"].parse(req.body);
    const report: ReportDoc = {
      _id: mission.reportData?.[req.user.id]?._id ?? randomUUID(),
      missionId: mission._id,
      playerId: req.user.id,
      playerName: req.user.displayName,
      ...body,
      reviewStatus: "submitted",
      reviewNote: "",
      submittedAt: new Date(),
    };
    const saved = await missions.findOneAndUpdate(
      { _id: mission._id, status: "awaiting_reports", settlementPlan: { $exists: false } },
      {
        $set: { [`reportData.${req.user.id}`]: report, updatedAt: new Date() },
        $inc: { reportRevision: 1 },
      },
      { returnDocument: "after" },
    );
    if (!saved) throw new ApiError(409, "REPORT_LOCKED", "当前任务不接受报告修改。");
    return { data: publicDoc(saved.reportData[req.user.id]) };
  });
  app.patch("/api/v1/missions/:id/reports/:playerId/review", async (req) => {
    const { id, playerId } = params(req);
    await hostOf(req, await getMission(id));
    if (!/^[a-f\d-]{36}$/i.test(playerId))
      throw new ApiError(400, "INVALID_PLAYER", "玩家编号不正确。");
    const body = triangleRequestSchemas["PATCH /missions/{id}/reports/{playerId}/review"].parse(
      req.body,
    );
    const observed = await getMission(id);
    const updated = await missions.findOneAndUpdate(
      {
        _id: id,
        status: "awaiting_reports",
        reportRevision: observed.reportRevision,
        settlementPlan: { $exists: false },
        [`reportData.${playerId}`]: { $exists: true },
      },
      {
        $set: {
          [`reportData.${playerId}.reviewStatus`]: body.status,
          [`reportData.${playerId}.reviewNote`]: body.note,
          [`reportData.${playerId}.reviewedAt`]: new Date(),
          updatedAt: new Date(),
        },
        $inc: { reportRevision: 1 },
      },
      { returnDocument: "after" },
    );
    if (!updated) throw new ApiError(409, "REPORT_LOCKED", "报告尚未提交或任务已进入结算。");
    return { data: publicDoc(updated.reportData[playerId]) };
  });
  // A platform GM's settlement applies at once. A temporary GM's settlement changes other
  // players' cards, so it waits (202) until a platform GM approves it.
  app.post("/api/v1/missions/:id/finalize", async (req, reply) => {
    let mission = await getMission(params(req).id);
    const access = await hostOf(req, mission);
    if (mission.status === "completed")
      return { data: await missionView(mission, req.user, access) };
    if (mission.status !== "awaiting_reports")
      throw new ApiError(409, "CANNOT_FINALIZE", "请先结束任务并收齐报告。");
    if (!mission.settlementPlan) {
      const body = triangleRequestSchemas["POST /missions/{id}/finalize"].parse(req.body);
      const submitted = Object.values(mission.reportData ?? {}).filter(
        (r) => r.reviewStatus === "approved",
      );
      if (!mission.participantIds.every((id) => submitted.some((r) => r.playerId === id)))
        throw new ApiError(409, "REPORTS_PENDING", "所有参与特工的报告需先通过审核。");
      if (
        body.additionalAwards.some((a) => !mission.participantIds.includes(a.playerId)) ||
        new Set(body.additionalAwards.map((a) => a.playerId)).size !== body.additionalAwards.length
      )
        throw new ApiError(400, "INVALID_AWARDS", "奖励调整必须对应本次任务的不同参与特工。");
      for (const extra of body.additionalAwards) {
        const user = await users.findOne({ _id: extra.playerId });
        if (!user) throw new ApiError(409, "PARTICIPANT_MISSING", "参与者档案缺失。");
        rewardGrowth(await ensureCard(publicUser(user)), extra.growth, req.user.id, mission._id);
      }
      const reportBonus = { exemplary: 6, complete: 3, incomplete: 0 }[body.reportQuality];
      const plan: NonNullable<MissionDoc["settlementPlan"]> = {
        outcome: body.outcome,
        reportQuality: body.reportQuality,
        finalGrade: body.finalGrade,
        looseEnds: body.looseEnds,
        awards: mission.participantIds.map((playerId) => {
          const extra = body.additionalAwards.find((a) => a.playerId === playerId);
          return {
            playerId,
            commendations:
              (body.outcome === "captured" ? 3 : 0) + reportBonus + (extra?.commendations ?? 0),
            demerits: (body.outcome === "escaped" ? 3 : 0) + (extra?.demerits ?? 0),
            ...(extra?.growth ? { growth: extra.growth } : {}),
          };
        }),
        createdAt: new Date(),
        ...(isPlatformGm(req.user)
          ? {}
          : {
              approval: {
                status: "pending" as const,
                submittedBy: req.user.id,
                submittedAt: new Date(),
              },
            }),
      };
      const locked = await missions.findOneAndUpdate(
        {
          _id: mission._id,
          status: "awaiting_reports",
          reportRevision: mission.reportRevision,
          settlementPlan: { $exists: false },
        },
        { $set: { settlementPlan: plan }, $unset: { settlementReview: "" } },
        { returnDocument: "after" },
      );
      mission = locked ?? (await getMission(mission._id));
      if (!mission.settlementPlan)
        throw new ApiError(409, "REPORTS_CHANGED", "报告在结算确认期间发生变化，请重新审核。");
      if (locked) await emitMission(locked);
    }
    if (mission.settlementPlan!.approval?.status === "pending")
      return reply.code(202).send({ data: await missionView(mission, req.user, access) });
    const final = await applySettlement(
      mission,
      mission.settlementPlan!.approval?.approvedBy ?? req.user.id,
    );
    return { data: await missionView(final, req.user, access) };
  });
  app.post("/api/v1/missions/:id/settlement/approve", async (req) => {
    platformGm(req);
    let mission = await getMission(params(req).id);
    if (mission.status === "completed") return { data: await missionView(mission, req.user) };
    const notPending = () =>
      new ApiError(409, "SETTLEMENT_NOT_PENDING", "这个任务没有等待确认的结算。");
    if (mission.status !== "awaiting_reports" || !mission.settlementPlan?.approval)
      throw notPending();
    if (mission.settlementPlan.approval.status === "pending") {
      const approved = await missions.findOneAndUpdate(
        { _id: mission._id, "settlementPlan.approval.status": "pending" },
        {
          $set: {
            "settlementPlan.approval.status": "approved",
            "settlementPlan.approval.approvedBy": req.user.id,
            "settlementPlan.approval.approvedAt": new Date(),
            updatedAt: new Date(),
          },
        },
        { returnDocument: "after" },
      );
      mission = approved ?? (await getMission(mission._id));
      if (mission.status === "completed") return { data: await missionView(mission, req.user) };
      if (mission.settlementPlan?.approval?.status !== "approved") throw notPending();
      if (approved)
        await db.collection("auditLogs").insertOne({
          actorId: req.user.id,
          action: "settlement.approve",
          targetId: mission._id,
          submittedBy: mission.settlementPlan.approval.submittedBy,
          createdAt: new Date(),
        });
    }
    const final = await applySettlement(mission, mission.settlementPlan!.approval!.approvedBy!);
    return { data: await missionView(final, req.user) };
  });
  app.post("/api/v1/missions/:id/settlement/reject", async (req) => {
    platformGm(req);
    const body = triangleRequestSchemas["POST /missions/{id}/settlement/reject"].parse(req.body);
    const updated = await missions.findOneAndUpdate(
      {
        _id: params(req).id,
        status: "awaiting_reports",
        "settlementPlan.approval.status": "pending",
      },
      {
        $unset: { settlementPlan: "" },
        $set: {
          settlementReview: {
            status: "rejected",
            note: body.note,
            reviewedBy: req.user.id,
            reviewedAt: new Date(),
          },
          updatedAt: new Date(),
        },
      },
      { returnDocument: "after" },
    );
    if (!updated) {
      await getMission(params(req).id);
      throw new ApiError(409, "SETTLEMENT_NOT_PENDING", "这个任务没有等待确认的结算。");
    }
    await db.collection("auditLogs").insertOne({
      actorId: req.user.id,
      action: "settlement.reject",
      targetId: updated._id,
      createdAt: new Date(),
    });
    await emitMission(updated);
    return { data: await missionView(updated, req.user) };
  });
  // Pays a locked plan. Each character update is atomic and keyed by mission, so retrying after
  // a crash resumes without paying twice. `actorId` is recorded as the one who awarded growth.
  async function applySettlement(mission: MissionDoc, actorId: string) {
    for (const award of mission.settlementPlan!.awards) {
      const user = await users.findOne({ _id: award.playerId });
      if (!user) throw new ApiError(409, "PARTICIPANT_MISSING", "参与者档案缺失，请联系管理员。");
      await ensureCard(publicUser(user));
      for (let attempt = 0; ; attempt++) {
        const card = (await characters.findOne({ ownerId: award.playerId }))!;
        if (card.settledMissionIds.includes(mission._id)) break;
        const next = rewardGrowth(card, award.growth, actorId, mission._id);
        const saved = await characters.updateOne(
          { _id: card._id, version: card.version, settledMissionIds: { $ne: mission._id } },
          {
            $set: {
              workLife: next.workLife,
              growthEvents: next.growthEvents,
              unlockedCodes: ruleDocuments.nextCodes(card, { workLife: next.workLife }),
              commendations: card.commendations + award.commendations,
              demerits: card.demerits + award.demerits,
              updatedAt: new Date(),
              ...Object.fromEntries(
                qualityIds.map((q) => [`qualities.${q}.current`, card.qualities[q].max]),
              ),
            },
            $addToSet: { settledMissionIds: mission._id },
            $inc: { version: 1 },
          },
        );
        if (saved.modifiedCount) break;
        if (attempt >= 9)
          throw new ApiError(409, "VERSION_CONFLICT", "档案同时发生变动，请重试结算。");
      }
    }
    const final = await missions.findOneAndUpdate(
      { _id: mission._id },
      {
        $set: {
          status: "completed",
          finalizedAt: new Date(),
          finalGrade: mission.settlementPlan!.finalGrade,
          chaosAtEnd: mission.chaosAtEnd ?? mission.chaos,
          chaos: 0,
          updatedAt: new Date(),
        },
      },
      { returnDocument: "after" },
    );
    await systemMessage(
      mission._id,
      "任务报告已归档，嘉奖与处分已记入个人档案。感谢您稳定现实。",
      `settled:${mission._id}`,
    );
    await syncTable(final!);
    await emitMission(final!);
    return final!;
  }

  app.get("/api/v1/rooms/:id", async (req) => {
    const { mission, access } = await room(params(req).id, req.user);
    const view = await missionView(mission, req.user, access);
    const rollCount = await messages.countDocuments({ roomId: mission._id, kind: "roll" });
    const card = access.member && mission.status === "active" ? await ensureCard(req.user) : null;
    const qaRemaining = card
      ? Object.fromEntries(qualityIds.map((id) => [id, card.qualities[id].current]))
      : undefined;
    const unlimitedQa = card && hasUnlimitedQa(req.user) ? true : undefined;
    return {
      data: {
        id: mission._id,
        mission: view,
        participants: view.participants,
        rollCount,
        qaRemaining,
        unlimitedQa,
      },
    };
  });
  app.patch("/api/v1/rooms/:id/chaos", async (req) => {
    const { mission: current, access } = await room(params(req).id, req.user);
    if (!access.host) throw new ApiError(403, "HOST_REQUIRED", "此操作需要本任务的总经理权限。");
    const body = triangleRequestSchemas["PATCH /rooms/{id}/chaos"].parse(req.body);
    const before = await missions.findOneAndUpdate(
      { _id: current._id, status: "active", pendingRollAdjustment: { $exists: false } },
      { $set: { chaos: body.value, updatedAt: new Date() } },
      { returnDocument: "before" },
    );
    if (!before)
      throw new ApiError(409, "CHAOS_LOCKED", "外勤已结束，或有改骰正在处理。请刷新后重试。");
    const delta = body.value - before.chaos;
    await systemMessage(
      current._id,
      `混沌变动 ${delta >= 0 ? "+" : ""}${delta}。原因：${body.reason}`,
    );
    const mission = await getMission(current._id);
    await emitMission(mission);
    return { data: await missionView(mission, req.user, access) };
  });
  app.get("/api/v1/rooms/:id/messages", async (req) => {
    const { access } = await room(params(req).id, req.user);
    const query = z
      .object({
        before: z.string().max(300).optional(),
        limit: z.coerce.number().int().min(1).max(100).default(50),
      })
      .parse(req.query);
    const filter: any = { roomId: params(req).id };
    if (query.before) {
      try {
        const cursor = z
          .object({ at: z.string().datetime(), id: z.string().max(100) })
          .parse(JSON.parse(Buffer.from(query.before, "base64url").toString("utf8")));
        filter.$or = [
          { createdAt: { $lt: new Date(cursor.at) } },
          { createdAt: new Date(cursor.at), _id: { $lt: cursor.id } },
        ];
      } catch {
        throw new ApiError(400, "INVALID_CURSOR", "消息游标不正确。");
      }
    }
    const docs = await messages
      .find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .limit(query.limit + 1)
      .toArray();
    const hasMore = docs.length > query.limit;
    const items = docs.slice(0, query.limit);
    const oldest = items.at(-1);
    return {
      data: {
        items: items.reverse().map((message) => messageView(message, access.secrets)),
        cursor:
          hasMore && oldest
            ? Buffer.from(
                JSON.stringify({ at: oldest.createdAt.toISOString(), id: oldest._id }),
              ).toString("base64url")
            : null,
      },
    };
  });
  app.post("/api/v1/rooms/:id/messages", async (req, reply) => {
    const { mission } = await room(params(req).id, req.user, true);
    if (mission.status !== "active")
      throw new ApiError(409, "ROOM_READ_ONLY", "外勤阶段已结束，聊天记录已归档。");
    const body = triangleRequestSchemas["POST /rooms/{id}/messages"].parse(req.body);
    if (body.kind === "image") {
      const image = await media.findOne({
        _id: body.mediaId,
        ownerId: req.user.id,
        purpose: "chat",
        roomId: mission._id,
      });
      if (!image) throw new ApiError(400, "INVALID_MEDIA", "图片不存在或不属于此任务。");
    }
    return reply.code(201).send({
      data: await addMessage({
        _id: randomUUID(),
        roomId: mission._id,
        senderId: req.user.id,
        senderName: req.user.displayName,
        ...body,
        createdAt: new Date(),
      }),
    });
  });
  app.post("/api/v1/rooms/:id/rolls", async (req, reply) => {
    const { mission, access } = await room(params(req).id, req.user, true);
    if (mission.status !== "active") throw new ApiError(409, "ROOM_READ_ONLY", "外勤阶段已结束。");
    const body = triangleRequestSchemas["POST /rooms/{id}/rolls"].parse(req.body);
    // Agents roll with their own card; the mission's GM rolls without one.
    const card = access.member ? await ensureCard(req.user) : null;
    let quality = body.purpose === "direct_conflict" ? undefined : body.quality;
    let ability: CharacterDoc["abilities"][number] | undefined;
    if (body.purpose === "ability") {
      if (!card)
        throw new ApiError(403, "PLAYER_REQUIRED", "异常能力掷骰需要使用员工自己的角色卡。");
      const matching = card.abilities.filter((a) => a.id === body.abilityId);
      if (matching.length !== 1)
        throw new ApiError(
          400,
          "ABILITY_NOT_FOUND",
          "该能力不在您当前的角色卡中，或能力编号重复。请刷新能力列表。",
        );
      ability = matching[0];
      if (!ability.name?.trim() || !qualityIds.includes(ability.quality))
        throw new ApiError(
          409,
          "ABILITY_NOT_READY",
          "该能力尚未填写名称或有效素质，请先完善角色卡。",
        );
      quality = ability.quality;
      if (body.quality && body.quality !== quality)
        throw new ApiError(
          409,
          "ABILITY_QUALITY_CHANGED",
          "该能力的相关素质已变化，请刷新能力列表。",
        );
    }
    const emptyQuality =
      quality && card && !hasUnlimitedQa(req.user) && card.qualities[quality].current === 0;
    const burnout =
      body.purpose === "direct_conflict"
        ? 0
        : body.additionalBurnout + (card?.additionalBurnout ?? 0) + (emptyQuality ? 1 : 0);
    // The roll is recorded with the message that carries it, so a roll that never reaches the
    // room leaves no record.
    const rolls = dice.batch();
    const record = rolls.roll({
      tableId: mission._id,
      actorId: req.user.id,
      expression: standardDice,
      purpose: body.label || body.purpose,
      visibility: "table",
    });
    const roll: RollRecord = {
      ...rollDice(record.terms[0].faces, body.purpose, quality, body.label, burnout),
      ...(ability
        ? {
            abilityId: ability.id,
            abilityName: ability.name,
            abilityExtraCondition: ability.extraCondition ?? "",
            abilityExtraEffect: ability.extraEffect ?? "",
            ...(ability.sourceReference ? { abilitySourceReference: ability.sourceReference } : {}),
          }
        : {}),
    };
    const active = await missions.findOneAndUpdate(
      { _id: mission._id, status: "active" },
      { $inc: { chaos: roll.chaos }, $set: { updatedAt: new Date() } },
      { returnDocument: "after" },
    );
    if (!active) throw new ApiError(409, "ROOM_READ_ONLY", "任务刚刚结束，请刷新。");
    const messageId = randomUUID();
    const result = await addMessage({
      _id: messageId,
      roomId: mission._id,
      senderId: req.user.id,
      senderName: req.user.displayName,
      kind: "roll",
      text: body.label,
      roll,
      diceRollId: record._id,
      _pendingDice: rolls.drafts,
      createdAt: new Date(),
    });
    await dice.settleCommitted(messages, messageId);
    await emitMission(active);
    return reply.code(201).send({ data: result });
  });
  app.post("/api/v1/rooms/:id/rolls/:rollId/adjust", async (req) => {
    const { id, rollId } = z
      .object({ id: z.string().uuid(), rollId: z.string().uuid() })
      .parse(req.params);
    const { dieIndex } = triangleRequestSchemas["POST /rooms/{id}/rolls/{rollId}/adjust"].parse(
      req.body,
    );
    const { mission, access } = await room(id, req.user, true);
    if (!access.member)
      throw new ApiError(403, "PLAYER_REQUIRED", "只有本次任务的特工可以用 QA 改骰。");
    if (mission.status !== "active")
      throw new ApiError(409, "ROOM_READ_ONLY", "外勤已结束，骰面已归档。");
    const message = await messages.findOne({ _id: rollId, roomId: id, kind: "roll" });
    if (!message?.roll) throw new ApiError(404, "ROLL_NOT_FOUND", "未找到这条掷骰记录。");
    if (message.senderId !== req.user.id)
      throw new ApiError(403, "ROLL_FORBIDDEN", "只能调整自己掷出的骰子。");
    const roll = message.roll;
    if (!roll.quality || roll.purpose === "direct_conflict")
      throw new ApiError(409, "ROLL_NOT_ADJUSTABLE", "此次掷骰不使用素质保证改骰。");
    if (roll.adjustments?.some((edit) => edit.dieIndex === dieIndex))
      return { data: publicMessage(message) };
    const from = roll.dice[dieIndex];
    if (from === 3) throw new ApiError(409, "DIE_ALREADY_THREE", "这枚骰子已经是 3。");
    const card = await ensureCard(req.user);
    const unlimitedQa = hasUnlimitedQa(req.user);
    if (!unlimitedQa && card.qualities[roll.quality].current < 1)
      throw new ApiError(409, "INSUFFICIENT_QA", "该素质没有足够的 QA。");
    const adjustedDice = (roll.adjustedDice ?? roll.dice).slice();
    adjustedDice[dieIndex] = 3;
    const result = calculateStandard(
      adjustedDice,
      roll.burnout,
      roll.purpose,
      roll.dice.filter((face) => face === 3).length,
    );
    const chaosDelta = result.chaos - roll.chaos;
    const pending: PendingRollAdjustment = {
      id: randomUUID(),
      rollId,
      playerId: req.user.id,
      quality: roll.quality,
      chaosDelta,
      unlimitedQa,
      roll: {
        ...roll,
        ...result,
        adjustedDice,
        resolution: "qa_adjusted",
        adjustments: [
          ...(roll.adjustments ?? []),
          { dieIndex, from, to: 3, chaosDelta, at: new Date() },
        ],
      },
    };
    const claim = await missions.updateOne(
      {
        _id: id,
        status: "active",
        rollAdjustmentRevision: mission.rollAdjustmentRevision ?? { $exists: false },
        pendingRollAdjustment: { $exists: false },
        chaos: { $gte: Math.max(0, -chaosDelta) },
      },
      { $set: { pendingRollAdjustment: pending }, $inc: { rollAdjustmentRevision: 1 } },
    );
    if (!claim.modifiedCount)
      throw new ApiError(
        409,
        "ROLL_CHANGED",
        "外勤状态或混沌池已变化。请刷新后重试，若混沌已支出，请由总经理裁定。",
      );
    const updated = await finishRollAdjustment(id, pending);
    if (!updated) throw new ApiError(409, "INSUFFICIENT_QA", "该素质没有足够的 QA。");
    return { data: publicMessage(updated) };
  });
  app.get("/api/v1/rooms/:id/export", async (req, reply) => {
    const { mission, access } = await room(params(req).id, req.user);
    const { format } = z
      .object({ format: z.enum(["json", "txt"]).default("txt") })
      .parse(req.query);
    const cursor = messages.find({ roomId: mission._id }).sort({ createdAt: 1, _id: 1 });
    reply.header(
      "Content-Disposition",
      `attachment; filename="triangle-${mission.code.replace(/[^A-Za-z0-9_-]/g, "_")}.${format}"`,
    );
    reply.header("Cache-Control", "no-store");
    reply.type(format === "json" ? "application/json; charset=utf-8" : "text/plain; charset=utf-8");
    async function* output() {
      if (format === "json")
        yield (
          '{"mission":' +
          JSON.stringify({ id: mission._id, code: mission.code, name: mission.name }) +
          ',"messages":['
        );
      else yield `三角机构外勤记录\n任务：${mission.code} / ${mission.name}\n\n`;
      let first = true;
      for await (const message of cursor) {
        if (format === "json") {
          yield (first ? "" : ",") + JSON.stringify(messageView(message, access.secrets));
          first = false;
          continue;
        }
        let detail = messageView(message, access.secrets).text;
        if (message.kind === "image") detail = `[图片 media:${message.mediaId}] ${message.text}`;
        if (message.roll) {
          const roll = message.roll;
          const edits = roll.adjustments
            ?.map((edit) => `第${edit.dieIndex + 1}骰 ${edit.from}→3（混沌 ${edit.chaosDelta}）`)
            .join("、");
          const context = [
            roll.abilityName ? `能力：${roll.abilityName}` : "",
            roll.quality
              ? `素质：${initialAbilities.catalog.qualities.find((q: any) => q.id === roll.quality)?.zh ?? roll.quality}`
              : "",
            roll.label ? `行动：${roll.label}` : "",
          ]
            .filter(Boolean)
            .join(" | ");
          detail = `[掷骰] ${context ? context + " | " : ""}${roll.dice.join(", ")}${edits ? ` | QA改骰：${edits}` : ""} | 有效3：${roll.effectiveThrees} | 混沌：${roll.chaos} | ${roll.triscendence ? "三重升华" : roll.success ? "成功" : "失败"}`;
          if (roll.purpose === "ability")
            detail += ` | 额外3：${Math.max(0, roll.effectiveThrees - 1)} | 额外效果条件：${roll.abilityExtraCondition || "未记录"} | 额外效果：${roll.abilityExtraEffect || "未记录，请查阅能力档案"}`;
        }
        yield `[${message.createdAt.toISOString()}] ${message.senderName}: ${detail}\n`;
      }
      if (format === "json") yield "]}";
    }
    return reply.send(Readable.from(output()));
  });

  app.post("/api/v1/media", async (req, reply) => {
    const query = z
      .object({
        purpose: z.enum(["portrait", "chat"]).default("portrait"),
        roomId: z.string().uuid().optional(),
        ownerId: z.string().uuid().optional(),
      })
      .strict()
      .parse(req.query);
    let ownerId = req.user.id;
    if (query.ownerId && query.ownerId !== req.user.id) {
      platformGm(req);
      const owner = await users.findOne({ _id: query.ownerId });
      if (!owner) throw new ApiError(404, "PLAYER_NOT_FOUND", "未找到特工。");
      ownerId = owner._id;
    }
    if (query.purpose === "chat") {
      if (!query.roomId) throw new ApiError(400, "ROOM_REQUIRED", "图片需要关联外勤界面。");
      const { mission } = await room(query.roomId, req.user, true);
      if (mission.status !== "active") throw new ApiError(409, "ROOM_READ_ONLY", "外勤已结束。");
    }
    const part = await req.file();
    if (!part) throw new ApiError(400, "IMAGE_REQUIRED", "请选择图片文件。");
    const buffer = await part.toBuffer();
    if (part.file.truncated) throw new ApiError(413, "IMAGE_TOO_LARGE", "图片最大 8MB。");
    const mimeType = detectImage(buffer);
    if (!mimeType)
      throw new ApiError(400, "UNSUPPORTED_IMAGE", "只支持 PNG、JPEG、WebP 和 GIF 图片。");
    const id = randomUUID();
    const upload = bucket.openUploadStream(id, {
      metadata: { ownerId, purpose: query.purpose },
      contentType: mimeType,
    });
    upload.end(buffer);
    await finished(upload);
    try {
      await media.insertOne({
        _id: id,
        ownerId,
        purpose: query.purpose,
        roomId: query.roomId ?? null,
        fileId: upload.id,
        mimeType,
        size: buffer.length,
        createdAt: new Date(),
      });
    } catch (error) {
      await bucket.delete(upload.id);
      throw error;
    }
    return reply
      .code(201)
      .send({ data: { id, mimeType, size: buffer.length, url: `/api/v1/media/${id}` } });
  });
  app.get("/api/v1/media/:id", async (req, reply) => {
    const image = await media.findOne({ _id: params(req).id });
    if (!image) throw new ApiError(404, "MEDIA_NOT_FOUND", "未找到图片。");
    if (!isPlatformGm(req.user) && image.ownerId !== req.user.id) {
      if (image.purpose !== "chat" || !image.roomId)
        throw new ApiError(403, "MEDIA_FORBIDDEN", "无权读取此立绘。");
      await roomAccess(image.roomId, req.user);
    }
    reply
      .type(image.mimeType)
      .header("Content-Length", image.size)
      .header("X-Content-Type-Options", "nosniff")
      .header("Cache-Control", "private, no-store")
      .header("Vary", "Authorization");
    return reply.send(bucket.openDownloadStream(image.fileId));
  });

  // A session created during a rules outage still gets its one card when TA recovers.
  const missingCards = users.aggregate<Pick<UserDoc, "_id" | "displayName">>([
    { $match: { role: "player" } },
    {
      $lookup: {
        from: characters.collectionName,
        localField: "_id",
        foreignField: "ownerId",
        pipeline: [{ $project: { _id: 1 } }, { $limit: 1 }],
        as: "cards",
      },
    },
    { $match: { "cards.0": { $exists: false } } },
    { $project: { _id: 1, displayName: 1 } },
  ]);
  for await (const user of missingCards)
    await ensureCard({ id: user._id, displayName: user.displayName });

  return {
    ensureCard,
    roomAccess,
    characterQueries,
    missionQueries,
    catalog: initialAbilities.catalog,
  };
}
