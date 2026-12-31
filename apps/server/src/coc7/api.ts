import { cocRequestSchemas, leaveSchema } from "./request-schemas.js";
import type { FastifyRequest } from "fastify";
import { Binary, MongoServerError, type Document } from "mongodb";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import {
  ApiError,
  detectImage,
  hashPassword,
  channelBody,
  channelFilter,
  channelQuery,
  channelView,
  fields,
  hasChannel,
  isPlatformGm,
  pick,
  project,
  channelFields,
  readerFilter,
  seesChannel,
  shapeOf,
  verifyPassword,
  type DiceRollDoc,
  type ModuleDice,
  type ChannelFields,
  type TableAccess,
  type TableProjection,
  type ScenarioProgress,
  type ModuleContext,
} from "../sdk/index.js";
import { isKeeper } from "./hosts.js";
import { bridgeCommand, createCoc7BridgeChat } from "./dice-bridge.js";
import { diceSheet } from "./dice-sheet.js";
import { cocStudio, hasStudioChapter } from "./studio.js";
import type {
  StudioBinding,
  StudioClue,
  StudioPending,
  StudioReceipt,
} from "./studio-action-types.js";
import { flushStudio, registerStudioActions } from "./studio-actions.js";
import { studioBusy } from "./studio-outbox.js";
import { studioRecap, studioRecapText } from "./studio-recap.js";
import { registerSuggestions, finishSuggestion } from "./suggestions.js";
import type { SuggestionJournal, SuggestionReservation } from "./suggestion-journal.js";
import { scenarioListProjection } from "./paging.js";
import {
  canApply,
  canSeeScenario,
  listedScenarios,
  roomScope,
  visibleScenarios,
} from "./closed-access.js";
import { createScenarioLauncher } from "./scenario-launch.js";
import {
  statsSchema,
  profileSchema,
  attributeTotal,
  generationRule,
  cocCatalog,
  derived,
  fullSkills,
  validateAllocation,
  validateSpecialtyChange,
  type Stats,
  type Profile,
} from "./rules.js";
import { registerCombat } from "./combat.js";
import { createScenarioCombat, type ScenarioCombat } from "./scenario-combat.js";
import { registerPlay } from "./play.js";
import { registerOpposedLinks } from "./opposed-links.js";
import { registerOpposed } from "./opposed.js";
import { registerPushRoll } from "./push-roll.js";
import { registerSanity } from "./sanity.js";
import { registerExperience } from "./experience.js";
import { registerIntermission } from "./intermission.js";
import { registerMythos } from "./mythos.js";
import { registerChase } from "./chase.js";
import { readInvestigator } from "./import.js";
import {
  applyValues,
  importAudit,
  requireSheetValues,
  resolvePreview,
  type ManualValues,
  type SheetRead,
} from "./import-fill.js";
import { registerNpcs } from "./npc-api.js";
import { equippedWeapons, wealthView } from "./sheet.js";
import { visibleCardViews } from "./character-view.js";
import type { createCoc7Queries } from "./queries.js";
import { registerProgress } from "./progress.js";
import { registerRecovery, type Recovery } from "./recovery.js";
import { registerBackpack } from "./backpack.js";
import { applyOccupationDefaults } from "./occupation.js";
import {
  createResubmissions,
  revisedProfile,
  type CopyReceipt,
  type Resubmission,
} from "./resubmit.js";
import { rollForCard } from "./card-roll.js";
import { registerWhispers, whisperExportFilter, whisperExportText } from "./whisper.js";
import { registerCocMusic } from "./music.js";
import { registerPortraits } from "./portrait.js";
import { attributeSet, freeRollMessage, luck } from "./rolls.js";
import {
  importFieldFields,
  messageFields,
  participantFields,
  rollFields,
  scenarioFields,
  skillCheckFields,
} from "./views.js";
import { createCoc7Push } from "./push.js";
import { personalStatistics } from "./statistics.js";
import { investigationArchive } from "./archive.js";
import { snapshotCards, finishSnapshot } from "./snapshot.js";

export type Card = {
  _id: string;
  ownerId: string;
  ownerName: string;
  profile: Profile;
  stats: Stats;
  /** A permanent sacrifice affects current checks, not points spent at creation. */
  _creationPow?: number;
  initialLuck: number;
  generationRule?: string;
  method: "random" | "point_buy";
  provenance: "server_random" | "manual" | "xlsx_self_declared";
  sourceHash?: string;
  /** Imported cards: values not taken from the sheet and the import-time skill checks. */
  importAudit?: ReturnType<typeof importAudit>;
  growth?: Record<string, number>;
  editLocks?: {
    scenarioId: string;
    operationId: string;
    phase: "starting" | "active";
  }[];
  enrollmentLocks?: {
    scenarioId: string;
    operationId: string;
    phase: "joining" | "enrolled";
  }[];
  _appliedCocOps?: Record<string, string>;
  _pendingMessages?: Message[];
  /** Table-local records, never copied into public card views or resubmissions. */
  _sanity?: Record<string, import("./sanity.js").SanityState>;
  _dayReceipts?: Record<string, { day: number; dayStartSan: number; dayLoss: number }>;
  _experience?: Record<string, import("./experience.js").ExperienceState>;
  mythos?: import("./mythos-schema.js").MythosEntry[];
  _mythos?: Record<string, import("./mythos-schema.js").MythosProgress[]>;
  _mythosVerified?: string[];
  masteredSkills?: string[];
  /** Set by the portrait routes; see portrait.ts. */
  portrait?: { id: string; mimeType: string; size: number; updatedAt: Date };
  combatStatus?: { condition: string; major: boolean };
  resources: { hp: number; mp: number; san: number; luck: number };
  resourceHistory?: {
    at: Date;
    actorId: string;
    actorName: string;
    reason: string;
    before: Card["resources"];
    after: Card["resources"];
  }[];
  version: number;
  createdAt: Date;
  updatedAt: Date;
};
export type Scenario = {
  _id: string;
  /** The keeper: its creator, or the grantee a "host this table" grant moved it to. */
  keeperId: string;
  /** Private music authorization term. Absent until the first hand-over. */
  musicHostTerm?: number;
  /** Who started the scenario. Older scenarios have none; their keeper started them. */
  createdBy?: string;
  /** Private, immutable binding with an independent per-investigation cursor. */
  _studio?: ScenarioProgress;
  /** Private handbook journal. Never part of a platform cursor or ordinary room view. */
  _studioOps?: StudioReceipt[];
  _studioNpcs?: StudioBinding[];
  _studioClues?: StudioClue[];
  _studioPending?: StudioPending;
  _studioEpoch?: number;
  _studioMapUntil?: Date;
  _suggestions?: Record<string, SuggestionJournal>;
  _suggestionBusy?: SuggestionReservation;
  _suggestionEpoch?: number;
  /** Omitted on legacy public investigations. Invitation sources are never returned. */
  visibility?: "public" | "unlisted";
  _invites?: { id: string; target: string; from: string; generation: string; expiresAt: Date }[];
  _roomCode?: { digest: string; expiresAt: Date };
  /** A public scenario's optional join password (scrypt). Never returned. */
  passwordHash?: string;
  /** Everyone who has joined, including those who left. Internal. */
  playedBy?: string[];
  _resubmission?: Resubmission;
  /** Committed copy enrollments outlive departure. Never expose the source or operation. */
  _copyJoins?: Record<string, CopyReceipt>;
  keeperName: string;
  title: string;
  summary: string;
  keeperNotes: string;
  era: string;
  scheduledAt: string;
  startMode?: "scheduled" | "when_full" | "unscheduled" | "legacy";
  scheduledFor?: string | null;
  startOperationId?: string;
  _combat?: ScenarioCombat;
  _combatEpoch?: number;
  _chase?: import("./chase-schema.js").ChaseView;
  _chaseOps?: Record<string, string>;
  _chaseEffect?: import("./chase.js").PendingChaseEffect;
  _pendingDice?: DiceRollDoc[];
  _snapshot?: import("./snapshot.js").ScenarioSnapshot;
  _mythosSecrets?: import("./mythos-schema.js").MythosSecret[];
  _mythosBusy?: string;
  _gameDay?: number;
  _dayTransition?: { operationId: string; day: number };
  _recovery?: Recovery;
  _recoveryEpoch?: number;
  /**
   * Free rolls admitted while the investigation was open, kept here until their chat message and
   * dice record are written. Sealing waits until this is empty. Internal.
   */
  _freeRolls?: { roll: DiceRollDoc; message: Message | null }[];
  capacity: number;
  pointBuy: boolean;
  pointCap: number | null;
  recommendation: string;
  status: "recruiting" | "active" | "completed";
  participants: {
    userId: string;
    displayName: string;
    characterId: string;
    characterName: string;
    copied?: true;
    _frozenCardVersion?: number;
    review?: {
      status: "approved" | "changes_requested";
      cardVersion: number;
      note: string;
      reviewedBy: string;
      reviewedAt: Date;
    };
  }[];
  version: number;
  createdAt: Date;
  updatedAt: Date;
};
export type CardUse = "read" | "change" | "edit" | "play";
export type Message = {
  _id: string;
  scenarioId: string;
  userId: string;
  author: string;
  kind: "text" | "roll" | "image" | "system";
  content: string;
  authorRole?: "gm" | "player";
  presentation?: "bubble" | "narration";
  roll?: any;
  visibility?: "keeper" | "table";
  /** Only player-entered chat can be delivered to a bridge, never generated text or rolls. */
  _bridgeCommand?: true;
  _bridgeConsumers?: string[];
  /** Bot DMs are not ordinary whispers. Not even observers or the keeper may read another's. */
  _botPrivateTo?: string;
  image?: { data: Buffer; mime: string };
  retractedAt?: Date;
  retractedBy?: string;
  /** Set when a message changes after it was posted (retracted, luck spent on its roll). */
  updatedAt?: Date;
  npcId?: string;
  characterId?: string;
  createdAt: Date;
  /** Binds a client-supplied message id to the original roll request. Internal. */
  _requestHash?: string;
  /** Platform dice records behind `roll`. Internal: views drop keys starting with "_". */
  _diceRollIds?: string[];
  /** Those records until they are written to the dice service. Internal. */
  _pendingDice?: DiceRollDoc[];
} & ChannelFields;

const id = (req: FastifyRequest) => (req.params as { id: string }).id;
function fail(code: string, message: string, status = 409): never {
  throw new ApiError(status, code, message);
}
type ImportDoc = SheetRead & {
  _id: string;
  ownerId: string;
  characterId: string;
  manual?: ManualValues;
  expiresAt: Date;
};
/**
 * Preview as returned to clients: manual values applied and skill checks re-run. The rules
 * spread the stored preview's parts into their result, so each part is projected as the
 * ImportPreview contract describes it.
 */
const previewView = (p: ImportDoc) => {
  const r = resolvePreview(p);
  return {
    id: p._id,
    template: p.template,
    sourceHash: p.sourceHash,
    profile: project(r.profile, previewProfile),
    stats: project(r.stats, previewStats),
    luck: r.luck,
    resources: project(r.resources, previewResources),
    warnings: project(r.warnings, true),
    missing: project(r.missing, importFieldFields),
    skillChecks: project(r.skillChecks, skillCheckFields),
    expiresAt: p.expiresAt,
  };
};
const previewProfile = shapeOf(profileSchema),
  previewStats = shapeOf(statsSchema),
  previewResources = fields("hp", "mp", "san", "luck");
export function eligibility(
  s: Pick<Scenario, "pointBuy" | "pointCap">,
  c: Pick<Card, "method" | "stats">,
) {
  if (c.method === "point_buy" && !s.pointBuy) return "本剧本只接受随机属性卡。";
  if (c.method === "point_buy" && attributeTotal(c.stats) > (s.pointCap ?? 0))
    return `购点属性合计超过剧本上限 ${s.pointCap}。`;
  return null;
}

/**
 * What CoC7 takes from the platform: routes, its collections, dice, tables, grants,
 * optional Studio bindings and realtime push to its scenarios' table channels.
 */
export type Coc7Context = Pick<
  ModuleContext,
  | "app"
  | "storage"
  | "dice"
  | "diceBridge"
  | "tables"
  | "grants"
  | "legacyMusic"
  | "realtime"
  | "autoCombat"
  | "tactical"
  | "studio"
>;

export async function registerCoc7(
  ctx: Coc7Context,
  queries: ReturnType<typeof createCoc7Queries>,
) {
  const { app, storage, dice: diceService, tables, grants } = ctx;
  const push = createCoc7Push(ctx.realtime, ctx.tactical);
  ctx.diceBridge?.registerChat?.(createCoc7BridgeChat(storage, push));
  ctx.diceBridge?.registerSheet?.((tableId, userId) => diceSheet(storage, tableId, userId));
  app.addHook("onSend", async (req, reply, payload) => {
    if (req.url.startsWith("/api/v1/coc7/") && !req.url.includes("/images/")) {
      reply.header("Cache-Control", "private, no-store");
    }
    return payload;
  });
  const cards = storage.collection<Card>("coc7Characters"),
    scenarios = storage.collection<Scenario>("coc7Scenarios"),
    messages = storage.collection<Message>("coc7Messages");
  const cardView = async (c: Card, userId: string) =>
    (await visibleCardViews(scenarios, [c], userId))[0];
  const batches = storage.collection<Document & { _id: string }>("coc7GenerationBatches"),
    imports = storage.collection<Document & { _id: string }>("coc7ImportPreviews");
  const scenarioCombat = createScenarioCombat(storage);
  // Each scenario is a platform table with the same id, hosted by its keeper.
  const projection = (s: Scenario): TableProjection => ({
    id: s._id,
    module: "coc7",
    kind: "scenario",
    title: s.title ?? "",
    status: s.status === "completed" ? "ended" : s.status,
    ...((s.status === "completed" || s.visibility === "unlisted") && { privateSeats: true }),
    ...(s.visibility === "unlisted" && { unlisted: true }),
    hostIds: [s.keeperId],
    musicHostTerm: s.musicHostTerm ?? 0,
    participantIds: (s.participants ?? []).map((p) => p.userId),
    version: s.version,
    playedIds: s.playedBy,
    createdBy: s.createdBy ?? s.keeperId,
    createdAt: s.createdAt ?? new Date(),
  });
  const syncTable = async (s: Scenario, announce = false) => {
    const table = await tables.sync(projection(s));
    // A late write or an old projection must not advertise a table closed on either side.
    if (announce)
      push.listed(s._id, s.status === "completed" ? s.status : table.status, s.visibility);
  };
  /** Platform GMs may observe only while the table is open. */
  const seat = (s: Scenario, req: FastifyRequest) => tables.access(req.user, projection(s));
  // Whether the mode of open hosting applies is declared in the manifest (module.ts).
  tables.registerModule({
    ...(ctx.studio && { studio: cocStudio(scenarios, storage, push) }),
    async load(tableId) {
      const s = await scenarios.findOne({ _id: tableId }, { projection: scenarioListProjection });
      return s ? projection(s) : null;
    },
    // The scenario, its NPCs and a combat under way follow the new keeper. The keeper changes
    // only in a write requiring the grantee never to have joined, the condition joining's own
    // write excludes the other way round. Run again after an interruption, it skips what moved
    // and moves the rest, so "moved" means every part follows the new keeper.
    async transferHost(tableId, user) {
      let s = await scenarios.findOne({ _id: tableId });
      if (!s || s.visibility === "unlisted") return "missing";
      const previousKeeper = s.keeperId;
      for (let attempt = 0; s.keeperId !== user.id; attempt++) {
        if (s.status === "completed") return "ended";
        if (s.participants.some((p) => p.userId === user.id) || s.playedBy?.includes(user.id))
          return "played";
        // Never mistake a competing outbox reservation for a played seat: that
        // would permanently void the grant. Move only after delivery to the old KP.
        if (s.keeperId !== previousKeeper || attempt >= 5) throw studioBusy();
        if (s._studioPending) await flushStudio(storage, tableId, push);
        s =
          (await scenarios.findOneAndUpdate(
            {
              _id: tableId,
              keeperId: s.keeperId,
              status: { $ne: "completed" },
              visibility: { $ne: "unlisted" },
              _studioPending: { $exists: false },
              _suggestionBusy: { $exists: false },
              $expr: { $lte: [{ $ifNull: ["$_studioMapUntil", new Date(0)] }, "$$NOW"] },
              "participants.userId": { $ne: user.id },
              playedBy: { $ne: user.id },
            },
            {
              $set: { keeperId: user.id, keeperName: user.displayName, updatedAt: new Date() },
              $unset: { _invites: "", _roomCode: "" },
              $inc: { version: 1, musicHostTerm: 1 },
            },
            { returnDocument: "after" },
          )) ?? (await scenarios.findOne({ _id: tableId }));
        if (!s) return "missing";
      }
      await storage
        .collection("coc7Npcs")
        .updateMany(
          { scenarioId: tableId, keeperId: { $ne: user.id } },
          { $set: { keeperId: user.id } },
        );
      await storage
        .collection("coc7Combats")
        .updateMany(
          { scenarioId: tableId, status: "active", keeperId: { $ne: user.id } },
          { $set: { keeperId: user.id } },
        );
      await syncTable(s, true);
      return "moved";
    },
  });
  // Rules checks are rolled here on the server. Players may also make free rolls during an
  // investigation; public ones appear in the scenario chat like the module's own custom dice.
  // A free roll is admitted onto the scenario document under the same condition sealing uses
  // (status active), so none is written after the investigation is sealed.
  const finishFreeRolls = async (scenarioId: string) => {
    const s = await scenarios.findOne({ _id: scenarioId }, { projection: { _freeRolls: 1 } });
    for (const entry of s?._freeRolls ?? []) {
      if (entry.message) {
        const { _id, ...message } = entry.message;
        const written = await messages.updateOne(
          { _id },
          { $setOnInsert: message },
          { upsert: true },
        );
        if (written.upsertedCount) push.chat(scenarioId, message);
      }
      await dice.record([entry.roll]);
      await scenarios.updateOne({ _id: scenarioId }, {
        $pull: { _freeRolls: { "roll._id": entry.roll._id } },
      } as any);
    }
  };
  const dice: ModuleDice = diceService.registerModule({
    async table(tableId, user) {
      const s = await scenarios.findOne(
        { _id: tableId, ...visibleScenarios(user.id) },
        { projection: { keeperId: 1, participants: 1, status: 1 } },
      );
      if (!s) return null;
      return {
        member: (s.participants ?? []).some((p) => p.userId === user.id),
        host: s.keeperId === user.id,
        active: s.status === "active",
      };
    },
    async admitFreeRoll(record, req) {
      const s = record.tableId ? await scenarios.findOne({ _id: record.tableId }) : null;
      if (!s) return false;
      const message =
        record.visibility === "table"
          ? await draftMessage(
              s,
              req,
              "roll",
              `${record.expression}：${record.purpose || "自由掷骰"}`,
              {
                roll: freeRollMessage(record),
                _diceRollIds: [record._id],
                ...channelFields(record),
              },
            )
          : null;
      const admitted = await scenarios.updateOne({ _id: s._id, status: "active" }, {
        $push: { _freeRolls: { roll: record, message } },
      } as any);
      if (!admitted.matchedCount) return false;
      // From here the roll is final: GET /dice/rolls reads it from the journal until recorded.
      // The roll is admitted; writing its message and record is retried rather than failed.
      await dice.retryCommitted(`finishing free rolls of ${s._id}`, () => finishFreeRolls(s._id));
      return true;
    },
    async admittedRoll(rollId) {
      const s = await scenarios.findOne(
        { "_freeRolls.roll._id": rollId },
        { projection: { _freeRolls: 1 } },
      );
      return s?._freeRolls?.find((entry) => entry.roll._id === rollId)?.roll ?? null;
    },
  });
  await Promise.all([
    // History cursors use the same tie-breaker as the descending indexes, including for
    // investigations created in one batch. Both arms of the personal feed are indexed.
    cards.createIndex({ createdAt: -1, _id: -1 }),
    cards.createIndex({ ownerId: 1, createdAt: -1, _id: -1 }),
    scenarios.createIndex({ createdAt: -1, _id: -1 }),
    scenarios.createIndex({ status: 1, createdAt: -1, _id: -1 }),
    scenarios.createIndex({ keeperId: 1, createdAt: -1, _id: -1 }),
    scenarios.createIndex({ "participants.userId": 1, createdAt: -1, _id: -1 }),
    scenarios.createIndex({ "_freeRolls.roll._id": 1 }, { sparse: true }),
    messages.createIndex({ scenarioId: 1, createdAt: -1, _id: -1 }),
    messages.createIndex(
      { scenarioId: 1, createdAt: 1, _id: 1 },
      { partialFilterExpression: { _bridgeCommand: true } },
    ),
    storage
      .collection("coc7OpposedChecks")
      .createIndex({ scenarioId: 1, status: 1, createdAt: -1, _id: -1 }),
    storage
      .collection("coc7OpposedChecks")
      .createIndex({ "receipts.operationId": 1 }, { unique: true }),
    storage.collection("coc7Whispers").createIndex({ scenarioId: 1, createdAt: -1, _id: -1 }),
    batches.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    imports.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
  ]);
  // Finish rolls that were admitted or stored but not yet recorded when the server stopped.
  for await (const s of scenarios.find(
    { "_freeRolls.0": { $exists: true } },
    { projection: { _id: 1 } },
  ))
    await dice.retryCommitted(`finishing free rolls of ${s._id}`, () => finishFreeRolls(s._id));
  for await (const s of scenarios.find(
    { status: "active", _studioPending: { $exists: true } },
    { projection: { _id: 1 } },
  ))
    await dice.retryCommitted(`finishing studio actions of ${s._id}`, () =>
      flushStudio(storage, s._id, push),
    );
  await dice.recover(messages);
  await dice.recover(batches);
  for await (const card of cards.find({ "editLocks.0": { $exists: true } }))
    for (const lock of card.editLocks ?? []) {
      const s = await scenarios.findOne({ _id: lock.scenarioId });
      if (s?.status === "active" && s.startOperationId === lock.operationId) {
        await cards.updateOne(
          { _id: card._id },
          { $set: { "editLocks.$[lock].phase": "active" } },
          { arrayFilters: [{ "lock.operationId": lock.operationId }] },
        );
      } else
        await cards.updateOne(
          { _id: card._id },
          { $pull: { editLocks: { operationId: lock.operationId } } },
        );
    }
  // Table records for every scenario, including those from before tables existed.
  for await (const s of scenarios.find({}, { projection: scenarioListProjection }))
    await syncTable(s);
  const resubmissions = createResubmissions(cards, scenarios, eligibility, dice, storage);
  await resubmissions.recover();
  // Repair interrupted joins and project existing scenario membership onto card edit locks.
  for await (const card of cards.find({
    "enrollmentLocks.0": { $exists: true },
  })) {
    for (const lock of card.enrollmentLocks ?? []) {
      const s = await scenarios.findOne({
        _id: lock.scenarioId,
        status: { $in: ["recruiting", "active"] },
        "participants.characterId": card._id,
      });
      if (s)
        await cards.updateOne(
          { _id: card._id },
          { $set: { "enrollmentLocks.$[lock].phase": "enrolled" } },
          { arrayFilters: [{ "lock.operationId": lock.operationId }] },
        );
      else
        await cards.updateOne(
          { _id: card._id },
          { $pull: { enrollmentLocks: { operationId: lock.operationId } } },
        );
    }
  }
  for await (const s of scenarios.find({
    status: { $in: ["recruiting", "active"] },
  }))
    for (const p of s.participants) {
      await cards.updateOne(
        { _id: p.characterId, "enrollmentLocks.scenarioId": { $ne: s._id } },
        {
          $push: {
            enrollmentLocks: {
              scenarioId: s._id,
              operationId: randomUUID(),
              phase: "enrolled",
            },
          },
        },
      );
    }
  const scheduleFields = (b: {
    startMode?: Scenario["startMode"];
    scheduledFor?: string | null;
    scheduledAt: string;
  }) => {
    const mode =
      b.startMode ?? (b.scheduledFor ? "scheduled" : b.scheduledAt ? "legacy" : "unscheduled");
    return {
      startMode: mode,
      scheduledFor: mode === "scheduled" ? b.scheduledFor : null,
      scheduledAt:
        mode === "when_full"
          ? "人满就开（KP 手动开场）"
          : mode === "scheduled"
            ? new Intl.DateTimeFormat("zh-CN", {
                timeZone: "Asia/Singapore",
                dateStyle: "medium",
                timeStyle: "short",
              }).format(new Date(b.scheduledFor!))
            : mode === "legacy"
              ? b.scheduledAt
              : "",
    };
  };
  /**
   * What the caller does with a card decides who may:
   * - `read`: its owner, platform GMs, and the keeper of a recruiting or active scenario it is
   *   enrolled in (to review and run it);
   * - `change`: its owner and platform GMs, also while it is enrolled (the portrait);
   * - `edit`: the same, but the owner only while it is not enrolled (the sheet);
   * - `play`: its owner only (enrolling it in a scenario).
   * Anyone else is told the card does not exist.
   */
  const loadCard = async (cid: string, req: FastifyRequest, use: CardUse = "edit") => {
    const c = await cards.findOne({ _id: cid });
    const owner = !!c && c.ownerId === req.user.id;
    const allowed =
      !!c &&
      (use === "play"
        ? owner
        : owner ||
          isPlatformGm(req.user) ||
          (use === "read" &&
            (await scenarios.countDocuments(
              {
                keeperId: req.user.id,
                status: { $in: ["recruiting", "active"] },
                "participants.characterId": cid,
              },
              { limit: 1 },
            )) > 0));
    if (!c || !allowed) return fail("COC_CARD", "调查员档案不存在。", 404);
    if (
      use === "edit" &&
      !isPlatformGm(req.user) &&
      (await scenarios.countDocuments(
        {
          status: { $in: ["recruiting", "active"] },
          "participants.characterId": cid,
        },
        { limit: 1 },
      ))
    )
      fail(
        "COC_CARD_LOCKED",
        "该调查员已报名剧本，至调查结束前无法在局外修改资料。请在调查中操作背包，或由守密人修改。",
      );
    return c;
  };
  /**
   * Tells the scenarios a card plays in that their views changed: the room, and the scenario
   * itself, whose review status and canStart follow the card's version (so the list and the
   * scenario page hear it too). It runs after the card was saved and never fails that write:
   * if the announcement cannot be made, it is logged and clients catch up on their next poll.
   */
  const cardChanged = async (cardId: string) => {
    try {
      for await (const s of scenarios.find(
        { "participants.characterId": cardId, status: { $in: ["recruiting", "active"] } },
        { projection: { _id: 1, status: 1, visibility: 1 } },
      )) {
        push.changed(s._id, "room");
        push.listed(s._id, s.status, s.visibility);
      }
    } catch (err) {
      app.log.warn({ err, cardId }, "Could not announce a card change to its scenarios");
    }
  };
  // Admission permits only the first enrollment, never a detail or room read. Keep the
  // version read before authorization: rotating a code or revoking an invite changes it.
  const enrollmentScenario = async (req: FastifyRequest, admission?: string) => {
    const s = await scenarios.findOne({ _id: id(req) });
    if (
      !s ||
      !(await canApply(
        s,
        req.user.id,
        async (sid) => !!(await tables.admission?.(req.user.id, sid, admission)),
      ))
    )
      return fail("COC_SCENARIO", "剧本不存在。", 404);
    if (s._resubmission) await resubmissions.finish(s);
    return s;
  };
  // Listing and enrollment routes hide closed ids. Room routes enforce seat access separately.
  const loadScenario = async (sid: string, req: FastifyRequest, scope = visibleScenarios) => {
    const s = await scenarios.findOne({ _id: sid, ...scope(req.user.id) });
    if (!s) return fail("COC_SCENARIO", "剧本不存在。", 404);
    if (s._resubmission) await resubmissions.finish(s);
    return s;
  };
  const loadRoom = (sid: string, req: FastifyRequest) => loadScenario(sid, req, roomScope);
  const ownedScenario = (s: Scenario, req: FastifyRequest) => {
    if (!isKeeper(s, req.user)) fail("COC_KEEPER", "仅本剧本的守密人可以执行此操作。", 403);
  };
  // Taking part: the keeper and the investigators. Everything that writes goes through this.
  const roomAccess = (s: Scenario, req: FastifyRequest) => {
    if (!isKeeper(s, req.user) && !s.participants.some((p) => p.userId === req.user.id))
      fail("COC_ROOM", "仅本剧本参与者可以进入房间。", 403);
    if (s.status === "recruiting") fail("COC_NOT_STARTED", "守密人尚未开场。");
  };
  // Reading the records: privateSeats removes the observer exception on unlisted and sealed tables.
  const viewRoom = async (s: Scenario, req: FastifyRequest) => {
    const access = await seat(s, req);
    if (!access.viewer) fail("COC_ROOM", "仅本剧本参与者可以进入房间。", 403);
    if (s.status === "recruiting") fail("COC_NOT_STARTED", "守密人尚未开场。");
    return access;
  };
  const scenarioView = async (
    s: Scenario,
    req: FastifyRequest,
    known?: TableAccess,
    knownCards?: Pick<Card, "_id" | "profile" | "version">[],
  ) => {
    // A launch receipt can outlive a keeper transfer and must not grant access on replay.
    if (!canSeeScenario(s, req.user.id)) fail("COC_SCENARIO", "剧本不存在。", 404);
    const secrets = (known ?? (await seat(s, req))).secrets;
    // Even a legacy completed table has no claim on a current sheet or its name.
    const completed = s.status === "completed";
    const current = completed
      ? []
      : (knownCards ??
        (await cards
          .find(
            { _id: { $in: s.participants.map((p) => p.characterId) } },
            { projection: { _id: 1, version: 1, "profile.name": 1 } },
          )
          .toArray()));
    const participants = (s.participants ?? []).map((p) => {
      const c = current.find((c) => c._id === p.characterId);
      const status =
        p.review && (s.status !== "recruiting" || p.review.cardVersion === c?.version)
          ? p.review.status
          : "pending";
      return {
        ...pick(p, participantFields),
        characterName: c?.profile.name ?? p.characterName,
        currentCardVersion: completed && s._snapshot ? p._frozenCardVersion : c?.version,
        review: {
          status,
          ...(p.review
            ? {
                reviewedAt: p.review.reviewedAt,
                cardVersion: p.review.cardVersion,
                ...(secrets || p.userId === req.user.id ? { note: p.review.note } : {}),
              }
            : {}),
        },
      };
    });
    return {
      id: s._id,
      ...pick(s, scenarioFields),
      participants,
      ...(hasStudioChapter(s, req.user.id) && { hasScenario: true }),
      ...(completed ? { snapshotStatus: s._snapshot ? "frozen" : "unavailable" } : {}),
      private: !!s.passwordHash,
      canStart:
        s.status === "recruiting" &&
        participants.length > 0 &&
        participants.every((p) => p.review.status === "approved"),
      ...(secrets ? { keeperNotes: s.keeperNotes } : {}),
    };
  };
  const messageView = (m: Message, s: Scenario) => {
    const historicalName =
      m.kind !== "system" && !m.characterId && !m.npcId && m.userId !== s.keeperId
        ? (m.roll?.characterName ??
          s.participants.find((p) => p.userId === m.userId)?.characterName)
        : undefined;
    return {
      id: m._id,
      ...pick(m, messageFields),
      ...(m._botPrivateTo && { botPrivate: true }),
      ...(m.roll ? { roll: project(m.roll, rollFields) } : {}),
      author: historicalName ?? m.author,
      authorRole: m.authorRole ?? (m.userId === s.keeperId ? "gm" : "player"),
      presentation: m.presentation ?? (m.userId === s.keeperId ? "narration" : "bubble"),
      ...channelView(m),
      ...(m.image ? { imageUrl: `/coc7/scenarios/${m.scenarioId}/images/${m._id}` } : {}),
    };
  };
  const channelReader = (s: Scenario, user: { id: string }, secrets: boolean) =>
    push.scenes.reader(s._id, { id: user.id, secrets, ended: s.status === "completed" });
  /** The scenario chat as `user` may read it now: no keeper messages, and only their scenes'. */
  const visibleMessages = async (s: Scenario, user: { id: string }, secrets: boolean) => ({
    scenarioId: s._id,
    ...(secrets ? {} : { visibility: { $ne: "keeper" as const } }),
    $and: [
      readerFilter(await channelReader(s, user, secrets)),
      { $or: [{ _botPrivateTo: { $exists: false } }, { _botPrivateTo: user.id }] },
    ],
  });
  const draftMessage = async (
    s: Scenario,
    req: FastifyRequest,
    kind: Message["kind"],
    content: string,
    extra: Partial<Message> = {},
  ): Promise<Message> => ({
    _id: randomUUID(),
    scenarioId: s._id,
    userId: req.user.id,
    author:
      req.user.id === s.keeperId
        ? "守密人"
        : ((
            await cards.findOne({
              _id: s.participants.find((p) => p.userId === req.user.id)?.characterId,
            })
          )?.profile.name ?? req.user.displayName),
    ...(req.user.id !== s.keeperId
      ? { characterId: s.participants.find((p) => p.userId === req.user.id)?.characterId }
      : {}),
    kind,
    content,
    authorRole: isKeeper(s, req.user) ? "gm" : "player",
    presentation: req.user.id === s.keeperId ? "narration" : "bubble",
    createdAt: new Date(),
    ...extra,
  });
  // A message carrying `_pendingDice` records its rolls once it is stored; if the insert loses a
  // race on its operation id, its rolls are never recorded. Once stored, the message is the
  // answer: a recording failure is retried in the background, never reported as a failed roll.
  const insertMessage = async (
    s: Scenario,
    req: FastifyRequest,
    kind: Message["kind"],
    content: string,
    extra: Partial<Message> = {},
  ) => {
    const m = await draftMessage(s, req, kind, content, extra);
    await messages.insertOne(m);
    push.chat(s._id, m);
    if (m._pendingDice?.length) await dice.settleCommitted(messages, m._id);
    return messageView(m, s);
  };
  const participantRoom = async (req: FastifyRequest) => {
    const s = await loadRoom(id(req), req);
    roomAccess(s, req);
    return s;
  };
  const requireActive = (s: Scenario) => {
    if (s.status !== "active") fail("COC_ROOM_CLOSED", "剧本已结束，记录为只读。");
  };
  const writable = async (req: FastifyRequest) => {
    const s = await participantRoom(req);
    requireActive(s);
    return s;
  };
  const speech = async (
    s: Scenario,
    req: FastifyRequest,
    npcId?: string,
  ): Promise<Partial<Message>> => {
    if (!npcId) return {};
    ownedScenario(s, req);
    const npc = await storage
      .collection<any>("coc7Npcs")
      .findOne({ _id: npcId, scenarioId: s._id, keeperId: req.user.id });
    if (!npc) fail("COC_NPC", "NPC 不属于本剧本。", 404);
    return { author: npc.name, npcId: npc._id, presentation: "bubble" };
  };
  app.get("/api/v1/coc7/catalog", async () => ({ data: cocCatalog }));
  app.post("/api/v1/coc7/sheet-preview", async (req) => {
    const b = cocRequestSchemas["POST /coc7/sheet-preview"].parse(req.body);
    const c = b.cardId ? await loadCard(b.cardId, req, "read") : null;
    if (c) validateSpecialtyChange(c, b.profile);
    const stats = c?.stats ?? (b.stats as Stats);
    const skills = fullSkills(b.profile, stats, c?.growth);
    const d = derived(stats, b.profile.age);
    return {
      data: {
        assets: wealthView(
          skills.find((s) => s.id === "left-25")?.value ?? 0,
          b.profile.era,
          b.profile.wealth,
        ),
        weapons: equippedWeapons(b.profile.backpack, skills, d.damageBonus),
      },
    };
  });
  app.get("/api/v1/coc7/characters", async (req) => ({
    data: await queries.cardsForViewer(req.user),
  }));
  app.get("/api/v1/coc7/characters/:id", async (req) => ({
    data: await cardView(await loadCard(id(req), req, "read"), req.user.id),
  }));
  app.post(
    "/api/v1/coc7/generation-batches",
    { config: { rateLimit: { max: 15, timeWindow: "1 minute" } } },
    async (req, reply) => {
      // Attribute sets are rolled before the investigator joins any scenario.
      const rolls = dice.batch(),
        context = { tableId: null, actorId: req.user.id, visibility: "private" as const };
      const b = {
        _id: randomUUID(),
        ownerId: req.user.id,
        sets: Array.from({ length: 5 }, () => attributeSet(rolls, context)),
        generationRule,
        luck: luck(rolls, context),
        characterId: randomUUID(),
        expiresAt: new Date(Date.now() + 7 * 86400000),
        createdAt: new Date(),
      };
      await batches.insertOne({ ...b, _pendingDice: rolls.drafts });
      await dice.settleCommitted(batches, b._id);
      return reply.code(201).send({
        data: {
          id: b._id,
          generationRule,
          sets: b.sets.map((stats) => ({
            stats,
            total: attributeTotal(stats),
          })),
          luck: b.luck,
          expiresAt: b.expiresAt,
        },
      });
    },
  );
  app.post("/api/v1/coc7/characters", async (req, reply) => {
    const b = cocRequestSchemas["POST /coc7/characters"].parse(req.body);
    const batch = await batches.findOne({
      _id: b.batchId,
      ownerId: req.user.id,
      expiresAt: { $gt: new Date() },
    });
    if (!batch) fail("COC_BATCH", "生成记录已过期，请重新生成五组属性。");
    const existing = await cards.findOne({ _id: batch.characterId });
    if (existing) return { data: await cardView(existing, req.user.id) };
    if (batch.generationRule !== generationRule)
      fail("COC_BATCH_OUTDATED", "生成规则已更新，请重新生成五组属性。已有角色卡不会被改写。");
    const stats: Stats =
      b.method === "random"
        ? batch.sets[b.choice]
        : (b.stats ?? fail("COC_STATS", "请填写购点属性。", 400));
    b.profile = applyOccupationDefaults(b.profile);
    validateAllocation(b.profile, stats);
    const d = derived(stats, b.profile.age);
    const now = new Date();
    const card: Card = {
      _id: batch.characterId,
      ownerId: req.user.id,
      ownerName: req.user.displayName,
      profile: b.profile,
      stats,
      initialLuck: batch.luck,
      generationRule: b.method === "random" ? generationRule : "manual-point-buy-v2",
      method: b.method,
      provenance: b.method === "random" ? "server_random" : "manual",
      resources: { hp: d.hpMax, mp: d.mpMax, san: stats.POW, luck: batch.luck },
      version: 0,
      createdAt: now,
      updatedAt: now,
    };
    await cards.updateOne({ _id: card._id }, { $setOnInsert: card }, { upsert: true });
    return reply
      .code(201)
      .send({ data: await cardView((await cards.findOne({ _id: card._id }))!, req.user.id) });
  });
  app.post(
    "/api/v1/coc7/imports",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const part = await req.file({
        limits: { fileSize: 4 * 1024 * 1024, files: 1 },
      });
      if (!part || !part.filename.toLowerCase().endsWith(".xlsx"))
        fail("COC_XLSX", "请选择 .xlsx 人物卡文件。", 400);
      const buffer = await part.toBuffer();
      // 413, the status these uploads have always answered when too large.
      if (part.file.truncated) fail("COC_XLSX_TOO_LARGE", "人物卡文件不能超过 4 MB。", 413);
      // Clients that can show manual-fill fields opt in; others keep the reject-on-blank behaviour.
      const allowMissing = String((req.query as Record<string, unknown>)?.allowMissing) === "true";
      const read = await readInvestigator(buffer);
      const preview: ImportDoc = {
        _id: randomUUID(),
        ownerId: req.user.id,
        characterId: randomUUID(),
        ...(allowMissing ? read : requireSheetValues(read)),
        manual: {},
        expiresAt: new Date(Date.now() + 3600000),
      };
      await imports.insertOne(preview);
      return reply.code(201).send({ data: previewView(preview) });
    },
  );
  const ownPreview = async (req: FastifyRequest) => {
    const preview = (await imports.findOne({
      _id: id(req),
      ownerId: req.user.id,
      expiresAt: { $gt: new Date() },
    })) as ImportDoc | null;
    if (!preview) fail("COC_IMPORT_EXPIRED", "导入预览已过期，请重新上传。");
    return preview;
  };
  app.patch("/api/v1/coc7/imports/:id", async (req) => {
    const b = cocRequestSchemas["PATCH /coc7/imports/{id}"].parse(req.body);
    const preview = await ownPreview(req);
    const manual = applyValues(preview, b.values);
    await imports.updateOne({ _id: preview._id }, { $set: { manual } });
    return { data: previewView({ ...preview, manual }) };
  });
  app.post("/api/v1/coc7/imports/:id/confirm", async (req, reply) => {
    const b = cocRequestSchemas["POST /coc7/imports/{id}/confirm"].parse(req.body);
    const preview = await ownPreview(req);
    const existing = await cards.findOne({ _id: preview.characterId });
    if (existing) return { data: await cardView(existing, req.user.id) };
    const manual = b.values ? applyValues(preview, b.values) : preview.manual;
    const resolved = resolvePreview({ ...preview, manual });
    if (resolved.remaining.length)
      fail(
        "COC_IMPORT_MISSING",
        `请先补填表格缺少的数值：${resolved.remaining.map((f) => f.label).join("、")}。`,
        400,
      );
    const profile = profileSchema.parse({ ...resolved.profile, name: b.name }),
      stats = resolved.stats;
    validateAllocation(profile, stats, true);
    const skills = fullSkills(profile, stats);
    const d = derived(stats, profile.age, skills.find((s: any) => s.id === "left-26")?.value ?? 0);
    const r = resolved.resources;
    if (r.hp > d.hpMax || r.mp > d.mpMax || r.san > d.sanMax)
      fail(
        "COC_IMPORT_RESOURCES",
        `当前 HP、MP 或理智超过属性对应的上限（HP ≤ ${d.hpMax}、MP ≤ ${d.mpMax}、理智 ≤ ${d.sanMax}），请更正表格或补填的数值。`,
        400,
      );
    const now = new Date();
    const c: Card = {
      _id: preview.characterId,
      ownerId: req.user.id,
      ownerName: req.user.displayName,
      profile,
      stats,
      initialLuck: resolved.luck,
      resources: r,
      method: b.method,
      provenance: "xlsx_self_declared",
      sourceHash: preview.sourceHash,
      importAudit: importAudit(preview.template, resolved, now),
      version: 0,
      createdAt: now,
      updatedAt: now,
    };
    await cards.updateOne({ _id: c._id }, { $setOnInsert: c }, { upsert: true });
    return reply
      .code(201)
      .send({ data: await cardView((await cards.findOne({ _id: c._id }))!, req.user.id) });
  });
  app.patch("/api/v1/coc7/characters/:id", async (req) => {
    const c = await loadCard(id(req), req);
    const b = cocRequestSchemas["PATCH /coc7/characters/{id}"].parse(req.body);
    if (b.version !== c.version) fail("COC_STALE", "档案已被更新，请刷新后重试。");
    b.profile = revisedProfile(c, b.profile);
    const updated = await cards.findOneAndUpdate(
      {
        _id: c._id,
        version: b.version,
        ...(isPlatformGm(req.user)
          ? { "editLocks.phase": { $ne: "starting" } }
          : {
              "editLocks.0": { $exists: false },
              "enrollmentLocks.0": { $exists: false },
            }),
      },
      {
        $set: { profile: b.profile, updatedAt: new Date() },
        $inc: { version: 1 },
      },
      { returnDocument: "after" },
    );
    if (!updated) fail("COC_STALE", "档案已被更新，请刷新后重试。");
    await cardChanged(updated._id);
    return { data: await cardView(updated, req.user.id) };
  });
  await registerPortraits(app, storage, { cards, loadCard, cardView, cardChanged });
  await registerProgress(app, storage, cardView, dice, push, cardChanged);
  await registerBackpack(app, storage, cardView, push, cardChanged);
  app.get("/api/v1/coc7/characters/page", async (req) => {
    const token = req.headers["x-table-admission"];
    const admitted = async (sid: string) =>
      typeof token === "string" &&
      token.length <= 256 &&
      !!(await tables.admission?.(req.user.id, sid, token));
    return { data: await queries.cardPage(req.user, req.query, admitted) };
  });
  app.get("/api/v1/coc7/scenarios/page", async (req) => {
    const { items: list, nextCursor } = await queries.scenarioPage(req.user, req.query);
    const [access, current] = await Promise.all([
      tables.accessMany(req.user, list.map(projection)),
      queries.currentCardNames(list),
    ]);
    const items = await Promise.all(
      list.map((s) => scenarioView(s, req, access.get(s._id), current)),
    );
    return { data: { items, nextCursor } };
  });
  app.get("/api/v1/coc7/scenarios", async (req) => {
    const list = await scenarios
      .find(listedScenarios(req.user.id), { projection: scenarioListProjection })
      .sort({ createdAt: -1 })
      .limit(300)
      .toArray();
    const access = await tables.accessMany(req.user, list.map(projection));
    return { data: await Promise.all(list.map((s) => scenarioView(s, req, access.get(s._id)))) };
  });
  app.get("/api/v1/coc7/statistics", async (req) => ({
    data: await personalStatistics(cards, scenarios, req.user.id),
  }));
  const launch = createScenarioLauncher(ctx, scenarios);
  app.post("/api/v1/coc7/scenarios", async (req, reply) => {
    const input = cocRequestSchemas["POST /coc7/scenarios"].parse(req.body);
    const { scenario: s, created } = await launch(req.user, input, scheduleFields(input));
    // Also repair a projection interrupted after the authoritative insert.
    await syncTable(s, created);
    return reply.code(created ? 201 : 200).send({ data: await scenarioView(s, req) });
  });
  app.get("/api/v1/coc7/scenarios/:id", async (req) => ({
    data: await scenarioView(await loadScenario(id(req), req), req),
  }));
  app.patch("/api/v1/coc7/scenarios/:id", async (req, reply) => {
    const s = await loadScenario(id(req), req);
    ownedScenario(s, req);
    // Only parsed recruitment fields are writable. v1 clients may send arbitrary launch extras.
    const b = cocRequestSchemas["PATCH /coc7/scenarios/{id}"].parse(req.body);
    if (s.status !== "recruiting") fail("COC_STARTED", "开场后不能修改剧本规则。");
    if (s.participants.length > b.capacity) fail("COC_CAPACITY", "人数上限不能低于当前报名人数。");
    for (const p of s.participants) {
      const c = await cards.findOne({ _id: p.characterId });
      if (!c || eligibility(b, c))
        fail("COC_EXISTING_CARD", "新规则与已报名调查员不兼容，请先处理报名。");
    }
    // Visibility is fixed at launch. Null only clears a public table's password.
    const { version, password, ...fields } = b;
    if (s.visibility === "unlisted" && password)
      fail("COC_ROOM_PASSWORD", "非公开调查不能设置房间密码。", 400);
    const updated = await scenarios.findOneAndUpdate(
      { _id: s._id, version, status: "recruiting" },
      {
        $set: {
          ...fields,
          ...scheduleFields(fields),
          pointCap: b.pointBuy ? b.pointCap : null,
          ...(password ? { passwordHash: await hashPassword(password) } : {}),
          updatedAt: new Date(),
        },
        ...(password === null ? { $unset: { passwordHash: "" } } : {}),
        $inc: { version: 1 },
      },
      { returnDocument: "after" },
    );
    if (!updated) fail("COC_STALE", "剧本已被更新，请刷新。");
    await syncTable(updated, true);
    const data = await scenarioView(updated, req);
    if (Object.hasOwn(req.body as object, "scenarioReleaseId")) {
      reply.header("Agency-Ignored-Fields", "scenarioReleaseId");
      const exposed = reply.getHeader("Access-Control-Expose-Headers");
      if (exposed)
        reply.header("Access-Control-Expose-Headers", `${exposed}, Agency-Ignored-Fields`);
    }
    return { data };
  });
  app.post("/api/v1/coc7/scenarios/:id/resubmit", async (req) => {
    const b = cocRequestSchemas["POST /coc7/scenarios/{id}/resubmit"].parse(req.body);
    const updated = await resubmissions.resubmit(await loadScenario(id(req), req), req.user.id, b);
    await syncTable(updated, true);
    return { data: await scenarioView(updated, req) };
  });
  // Anyone may play, platform GMs included, except at a scenario they keep.
  app.post("/api/v1/coc7/scenarios/:id/join", async (req) => {
    const b = cocRequestSchemas["POST /coc7/scenarios/{id}/join"].parse(req.body);
    const s = await enrollmentScenario(req, b.admission);
    if (isKeeper(s, req.user)) fail("COC_PLAYER", "守密人通过开场进入房间，无需报名。", 403);
    if (s.passwordHash && !(await verifyPassword(b.password ?? "", s.passwordHash)))
      fail("COC_ROOM_PASSWORD", "这场调查需要密码，请输入正确的房间密码。", 403);
    if (b.copy) {
      const updated = await resubmissions.joinCopy(s, req.user, b);
      await syncTable(updated, true);
      return { data: await scenarioView(updated, req) };
    }
    if (
      s.visibility === "unlisted" &&
      s.participants.some((p) => p.userId === req.user.id && p.characterId === b.characterId)
    ) {
      await syncTable(s);
      return { data: await scenarioView(s, req) };
    }
    if (s.status !== "recruiting") fail("COC_STARTED", "该剧本已停止招募。");
    const c = await loadCard(b.characterId, req, "play");
    const problem = eligibility(s, c);
    if (problem) fail("COC_CARD_INELIGIBLE", problem);
    const operationId = randomUUID();
    let joined = false;
    try {
      const reserved = await cards.updateOne(
        {
          _id: c._id,
          version: c.version,
          "editLocks.phase": { $ne: "starting" },
        },
        {
          $push: {
            enrollmentLocks: {
              scenarioId: s._id,
              operationId,
              phase: "joining",
            },
          },
        },
      );
      if (!reserved.matchedCount) fail("COC_STALE", "报名期间角色卡已变化，请刷新后重试。");
      const updated = await scenarios.findOneAndUpdate(
        {
          _id: s._id,
          status: "recruiting",
          version: s.version,
          _suggestionBusy: { $exists: false },
          // Checked again in this write: a grant moving the scenario to this user at the same
          // moment cannot also leave them an investigator here.
          keeperId: { $ne: req.user.id },
          "participants.userId": { $ne: req.user.id },
          $expr: { $lt: [{ $size: "$participants" }, "$capacity"] },
        },
        {
          $push: {
            participants: {
              userId: req.user.id,
              displayName: req.user.displayName,
              characterId: c._id,
              characterName: c.profile.name,
            },
          },
          $addToSet: { playedBy: req.user.id },
          $pull: { _invites: { target: req.user.id } },
          $inc: { version: 1 },
          $set: { updatedAt: new Date() },
        },
        { returnDocument: "after" },
      );
      if (!updated)
        fail("COC_JOIN_CONFLICT", "报名未完成：可能已经报名、名额已满或剧本信息已变化，请刷新。");
      joined = true;
      await cards.updateOne(
        { _id: c._id },
        { $set: { "enrollmentLocks.$[lock].phase": "enrolled" } },
        { arrayFilters: [{ "lock.operationId": operationId }] },
      );
      await syncTable(updated, true);
      return { data: await scenarioView(updated, req) };
    } finally {
      if (!joined)
        await cards.updateOne({ _id: c._id }, { $pull: { enrollmentLocks: { operationId } } });
    }
  });
  app.post("/api/v1/coc7/scenarios/:id/leave", async (req) => {
    const s = await loadScenario(id(req), req);
    if (s.status !== "recruiting") fail("COC_STARTED", "开场后不能自行离场。");
    const b = leaveSchema.parse(req.body ?? {});
    return removeEnrollment(s, req, { ...b, userId: req.user.id });
  });
  app.post("/api/v1/coc7/scenarios/:id/dismiss", async (req) => {
    const s = await loadScenario(id(req), req);
    ownedScenario(s, req);
    if (s.status !== "recruiting") fail("COC_STARTED", "仅招募期间可以清退报名。");
    const b = cocRequestSchemas["POST /coc7/scenarios/{id}/dismiss"].parse(req.body);
    return removeEnrollment(s, req, b);
  });
  async function removeEnrollment(
    s: Scenario,
    req: FastifyRequest,
    { userId, characterId, version }: { userId: string; characterId?: string; version?: number },
  ) {
    const p = s.participants.find((p) => p.userId === userId);
    if (
      !p ||
      s._resubmission ||
      (version !== undefined && version !== s.version) ||
      (characterId !== undefined && characterId !== p.characterId)
    )
      fail("COC_STALE", "报名或剧本已变化，请刷新名单后重试。");
    const target = { userId, characterId: p.characterId };
    // Self-withdrawal loses detail access immediately. Build the receipt from the
    // version the player could still read, never from a fresh post-departure lookup.
    const leaving =
      s.visibility === "unlisted" && userId === req.user.id
        ? await scenarioView(s, req)
        : undefined;
    // Snapshot lock ids before freeing the seat. The same player can rejoin with the
    // same card immediately after the scenario write, before the old locks are removed.
    const card = await cards.findOne(
      { _id: p.characterId },
      { projection: { enrollmentLocks: 1 } },
    );
    const lockIds = (card?.enrollmentLocks ?? [])
      .filter((lock) => lock.scenarioId === s._id)
      .map((lock) => lock.operationId);
    const updated = await scenarios.findOneAndUpdate(
      {
        _id: s._id,
        keeperId: s.keeperId,
        status: "recruiting",
        version: s.version,
        _resubmission: { $exists: false },
        _suggestionBusy: { $exists: false },
        participants: { $elemMatch: target },
      },
      {
        $pull: { participants: target },
        ...(userId !== req.user.id && { $unset: { _roomCode: "" as const } }),
        $inc: { version: 1 },
        $set: { updatedAt: new Date() },
      },
      { returnDocument: "after" },
    );
    if (!updated) fail("COC_STALE", "报名或剧本已变化，请刷新名单后重试。");
    if (lockIds.length)
      await cards.updateOne(
        { _id: p.characterId },
        { $pull: { enrollmentLocks: { scenarioId: s._id, operationId: { $in: lockIds } } } },
      );
    await syncTable(updated, true);
    if (leaving)
      return {
        data: {
          ...leaving,
          participants: leaving.participants.filter((entry) => entry.userId !== userId),
          version: updated.version,
          updatedAt: updated.updatedAt,
          canStart: false,
        },
      };
    return { data: await scenarioView(updated, req) };
  }
  app.post("/api/v1/coc7/scenarios/:id/reviews/:userId", async (req) => {
    const s = await loadScenario(id(req), req);
    ownedScenario(s, req);
    if (s.status !== "recruiting") fail("COC_REVIEW_CLOSED", "仅招募期间可以审核角色卡。");
    const b = cocRequestSchemas["POST /coc7/scenarios/{id}/reviews/{userId}"].parse(req.body);
    if (b.decision === "changes_requested" && !b.note)
      fail("COC_REVIEW_NOTE", "请填写需要修改的内容。", 400);
    const userId = (req.params as any).userId,
      p = s.participants.find((p) => p.userId === userId && p.characterId === b.characterId);
    if (!p) fail("COC_REVIEW_MEMBER", "该玩家或角色卡已退出本剧本。", 404);
    const c = await cards.findOne({ _id: b.characterId, ownerId: userId });
    if (!c || c.version !== b.cardVersion)
      fail("COC_REVIEW_STALE", "角色卡已更新，请先重新打开当前版本。");
    if (b.decision === "approved" && eligibility(s, c))
      fail("COC_CARD_INELIGIBLE", "角色卡不符合剧本的购点规则。");
    const updated = await scenarios.findOneAndUpdate(
      {
        _id: s._id,
        version: s.version,
        status: "recruiting",
        "participants.userId": userId,
      },
      {
        $set: {
          "participants.$.review": {
            status: b.decision,
            cardVersion: c.version,
            note: b.note,
            reviewedBy: req.user.id,
            reviewedAt: new Date(),
          },
          updatedAt: new Date(),
        },
        $inc: { version: 1 },
      },
      { returnDocument: "after" },
    );
    if (!updated) fail("COC_REVIEW_STALE", "参与名单或审核信息已变化，请刷新。");
    push.listed(updated._id, updated.status, updated.visibility);
    return { data: await scenarioView(updated, req) };
  });
  app.post("/api/v1/coc7/scenarios/:id/start", async (req) => {
    const s = await loadScenario(id(req), req);
    ownedScenario(s, req);
    if (s.status !== "recruiting" || !s.participants.length)
      fail("COC_START", "需要至少一名参与者，且剧本尚未开场。");
    const operationId = randomUUID();
    let started = false;
    try {
      for (const p of s.participants) {
        const c = await cards.findOne({
          _id: p.characterId,
          ownerId: p.userId,
        });
        if (!c || eligibility(s, c))
          fail("COC_CARD_INELIGIBLE", "报名调查员已失效，请重新处理报名。");
        if (p.review?.status !== "approved" || p.review.cardVersion !== c.version)
          fail("COC_REVIEW_REQUIRED", "所有参与者的当前版本角色卡均须通过审核。");
        const locked = await cards.updateOne(
          { _id: c._id, version: p.review.cardVersion },
          {
            $push: {
              editLocks: { scenarioId: s._id, operationId, phase: "starting" },
            },
          },
        );
        if (!locked.matchedCount) fail("COC_REVIEW_STALE", "审核后角色卡已变化，请重新审核。");
      }
      const updated = await scenarios.findOneAndUpdate(
        { _id: s._id, status: "recruiting", version: s.version },
        {
          $set: {
            status: "active",
            startOperationId: operationId,
            updatedAt: new Date(),
          },
          $unset: { _invites: "", _roomCode: "" },
          $inc: { version: 1 },
        },
        { returnDocument: "after" },
      );
      if (!updated) fail("COC_STALE", "剧本或审核结果已更新，请刷新。");
      started = true;
      await cards.updateMany(
        { "editLocks.operationId": operationId },
        { $set: { "editLocks.$[lock].phase": "active" } },
        { arrayFilters: [{ "lock.operationId": operationId }] },
      );
      await insertMessage(
        updated,
        req,
        "system",
        "角色卡审核完成。守密人已手动开场，调查记录自此开始。",
      );
      await syncTable(updated, true);
      push.changed(updated._id, "room");
      return { data: await scenarioView(updated, req) };
    } finally {
      if (!started)
        await cards.updateMany(
          { "editLocks.operationId": operationId },
          { $pull: { editLocks: { operationId } } },
        );
    }
  });
  app.post("/api/v1/coc7/scenarios/:id/end", async (req) => {
    const s = await loadScenario(id(req), req);
    ownedScenario(s, req);
    // Free rolls and handbook deliveries admitted before sealing must finish first.
    // A concurrent reservation also makes the final close CAS report "pending".
    const close = () => scenarioCombat.close(s._id, req.user.id, dice, push);
    let closed = await close();
    for (let attempt = 0; closed.kind === "pending" && attempt < 5; attempt++) {
      await finishFreeRolls(s._id);
      await flushStudio(storage, s._id, push);
      await finishSuggestion(storage, push, s._id);
      closed = await close();
    }
    if (closed.kind === "pending") fail("COC_END_PENDING", "有操作正在写入记录，请稍后再封存。");
    if (closed.kind === "busy") fail("COC_COMBAT_ACTIVE", "请先完成战斗与伤势裁定，再封存调查。");
    if (closed.kind === "missing") fail("COC_END", "调查员档案缺失或归属不符，无法封存。");
    if (closed.kind !== "closed") return fail("COC_END", "仅进行中的剧本可以结束。");
    const updated = closed.scenario;
    await finishSnapshot(storage, updated, push);
    await syncTable(updated, true);
    push.changed(updated._id, "room");
    return { data: await scenarioView(updated, req) };
  });
  app.get("/api/v1/coc7/scenarios/:id/room", async (req) => {
    const s = await loadRoom(id(req), req);
    const access = await viewRoom(s, req);
    const archived = async (sealed: Scenario) => {
      const viewer = await viewRoom(sealed, req);
      const recap = studioRecap(sealed, req.user.id);
      return {
        data: {
          scenario: await scenarioView(sealed, req, viewer),
          characters: snapshotCards(sealed, viewer.secrets ? undefined : req.user.id),
          ...(recap && { studioRecap: recap }),
        },
      };
    };
    if (s.status === "completed") return archived(s);
    const members = s.participants.filter((p) => access.secrets || p.userId === req.user.id);
    const roomCards = await cards
      .find({ _id: { $in: members.map((p) => p.characterId) } })
      .toArray();
    const scenario = await scenarioView(s, req, access);
    // A simultaneous close could have released the sheets during the reads above.
    const latest = await loadRoom(s._id, req);
    if (latest.status === "completed") return archived(latest);
    if (s.keeperId !== latest.keeperId) fail("COC_STALE", "守密人已更换，请刷新。");
    return {
      data: {
        scenario,
        characters: await visibleCardViews(
          scenarios,
          roomCards.filter((c) =>
            members.some((p) => p.characterId === c._id && p.userId === c.ownerId),
          ),
          req.user.id,
        ),
      },
    };
  });
  app.get("/api/v1/coc7/scenarios/:id/messages", async (req) => {
    const s = await loadRoom(id(req), req);
    const { secrets } = await viewRoom(s, req);
    const q = z.object({ before: z.uuid().optional(), ...channelQuery }).parse(req.query);
    const visible = await visibleMessages(s, req.user, secrets);
    let where: any = { $and: [visible, channelFilter(q)] };
    if (q.before) {
      const m = await messages.findOne({
        _id: q.before,
        ...visible,
      });
      if (!m) fail("COC_CURSOR", "记录游标无效。", 400);
      where = {
        $and: [
          where,
          {
            $or: [
              { createdAt: { $lt: m.createdAt } },
              { createdAt: m.createdAt, _id: { $lt: m._id } },
            ],
          },
        ],
      };
    }
    const list = await messages.find(where).sort({ createdAt: -1, _id: -1 }).limit(101).toArray();
    return {
      data: {
        items: list
          .slice(0, 100)
          .reverse()
          .map((m) => messageView(m, s)),
        hasMore: list.length > 100,
      },
    };
  });
  app.post("/api/v1/coc7/scenarios/:id/messages", async (req, reply) => {
    const s = await writable(req);
    const b = cocRequestSchemas["POST /coc7/scenarios/{id}/messages"].parse(req.body);
    const command = await bridgeCommand(
      ctx.diceBridge,
      s._id,
      req.user.id,
      b,
      (req.body as { content: string }).content,
    );
    const said = await push.scenes.tag(s._id, req.user, b);
    return reply.code(201).send({
      data: await insertMessage(s, req, "text", b.content, {
        ...said,
        ...command,
        ...(await speech(s, req, b.npcId)),
        presentation:
          req.user.id === s.keeperId
            ? (b.presentation ?? (b.npcId ? "bubble" : "narration"))
            : "bubble",
      }),
    });
  });
  app.post("/api/v1/coc7/scenarios/:id/images", async (req, reply) => {
    const s = await writable(req);
    const q = z
      .object({
        presentation: z.enum(["bubble", "narration"]).optional(),
        npcId: z.uuid().optional(),
        ...channelBody,
      })
      .parse(req.query);
    const part = await req.file({
      limits: { fileSize: 1024 * 1024, files: 1 },
    });
    if (!part) fail("COC_IMAGE", "请选择图片。", 400);
    const formPresentation = (part.fields.presentation as any)?.value;
    const presentation = z
      .enum(["bubble", "narration"])
      .optional()
      .parse(formPresentation ?? q.presentation);
    const data = await part.toBuffer();
    if (part.file.truncated) fail("COC_IMAGE_TOO_LARGE", "图片不能超过 1 MB。", 413);
    const mime = detectImage(data);
    if (!mime) fail("COC_IMAGE", "仅支持 PNG、JPEG、GIF 或 WebP 图片。", 400);
    const said = await push.scenes.tag(s._id, req.user, q);
    return reply.code(201).send({
      data: await insertMessage(s, req, "image", "图片", {
        ...said,
        image: { data, mime },
        ...(await speech(s, req, q.npcId)),
        presentation: req.user.id === s.keeperId ? (presentation ?? "narration") : "bubble",
      }),
    });
  });
  app.get("/api/v1/coc7/scenarios/:id/images/:messageId", async (req, reply) => {
    const s = await loadRoom(id(req), req);
    const { secrets } = await viewRoom(s, req);
    const m = await messages.findOne({
      _id: (req.params as any).messageId,
      ...(await visibleMessages(s, req.user, secrets)),
    });
    if (!m?.image) fail("COC_IMAGE", "图片不存在。", 404);
    return reply
      .header("Cache-Control", "private, no-store")
      .header("Vary", "Authorization")
      .header("X-Content-Type-Options", "nosniff")
      .type(m.image.mime)
      .send(Buffer.from(m.image.data instanceof Binary ? m.image.data.value() : m.image.data));
  });
  app.get("/api/v1/coc7/scenarios/:id/archive", async (req, reply) => {
    const s = await loadRoom(id(req), req);
    const { secrets } = await viewRoom(s, req);
    const visible = {
      ...(await visibleMessages(s, req.user, secrets)),
      _botPrivateTo: { $exists: false },
    };
    return reply
      .type("application/zip")
      .header("Vary", "Authorization")
      .header("X-Content-Type-Options", "nosniff")
      .header("Content-Disposition", `attachment; filename="coc7-${s._id}.zip"`)
      .send(investigationArchive(storage, s, visible, req.user.id, secrets));
  });
  app.get("/api/v1/coc7/scenarios/:id/export", async (req, reply) => {
    const s = await loadRoom(id(req), req);
    const { secrets } = await viewRoom(s, req);
    const list = await messages
      .find({ ...(await visibleMessages(s, req.user, secrets)), _botPrivateTo: { $exists: false } })
      .sort({ createdAt: 1, _id: 1 })
      .limit(20001)
      .toArray();
    const privateList =
      s.status === "completed"
        ? await storage
            .collection<any>("coc7Whispers")
            .find(whisperExportFilter(s._id, req.user.id, secrets))
            .sort({ createdAt: 1, _id: 1 })
            .limit(20001)
            .toArray()
        : [];
    const combined = [
      ...list.map((m) => ({
        at: m.createdAt,
        id: m._id,
        body: `[${m.createdAt.toISOString()}] ${m.scene ? `〔${m.scene.name}〕` : m.faction ? `〔阵营：${m.faction}〕` : ""}${m.author}：${m.content}${m.roll ? "\n" + JSON.stringify(project(m.roll, rollFields)) : ""}${m.image ? " [图片保存在房间中]" : ""}`,
      })),
      ...privateList.map((m) => ({
        at: m.createdAt,
        id: m._id,
        body: whisperExportText(m),
      })),
    ].sort((a, b) => a.at.getTime() - b.at.getTime() || a.id.localeCompare(b.id));
    const truncated = combined.length > 20000;
    const transcript = combined
      .slice(0, 20000)
      .map((m) => m.body)
      .join("\n\n");
    const body = transcript + studioRecapText(s, req.user.id);
    return reply
      .type("text/plain; charset=utf-8")
      .header("Content-Disposition", `attachment; filename="coc7-${s._id}.txt"`)
      .send(
        `${s.title}\nCall of Cthulhu 7 · 调查记录\n${s.status === "completed" ? "私聊范围：" + (secrets ? "本剧本全部私聊" : "仅本人参与的私聊") : "调查尚未结束：本次导出不含私聊。"}\n\n${body}${truncated ? "\n\n[导出已截断：仅包含当前身份可见记录中最早的 20000 条。]" : ""}`,
      );
  });
  app.post("/api/v1/coc7/scenarios/:id/rolls", async (req, reply) => {
    const s = await participantRoom(req);
    const b = cocRequestSchemas["POST /coc7/scenarios/{id}/rolls"].parse(req.body);
    const fingerprint = b.operationId
      ? createHash("sha256")
          .update(
            JSON.stringify({ kind: "card-roll", scenarioId: s._id, userId: req.user.id, body: b }),
          )
          .digest("hex")
      : undefined;
    const replay = async (m: Message) => {
      if (!fingerprint || m._requestHash !== fingerprint)
        fail("COC_OPERATION_CONFLICT", "操作编号已用于其他请求。");
      // Read the original channel, not a new audience at the time of the retry.
      if (hasChannel(m) && !seesChannel(m, await channelReader(s, req.user, isKeeper(s, req.user))))
        fail("COC_MESSAGE", "消息不存在。", 404);
      if (m._pendingDice?.length) await dice.settleCommitted(messages, m._id);
      return { data: messageView(m, s) };
    };
    if (b.operationId) {
      const prior = await messages.findOne({ _id: b.operationId });
      if (prior) return replay(prior);
    }
    requireActive(s);
    const participant = isKeeper(s, req.user)
      ? s.participants.find((p) => p.characterId === b.characterId)
      : s.participants.find((p) => p.userId === req.user.id);
    if (!participant) fail("COC_ROLL_CHARACTER", "请选择本剧本的调查员。", 400);
    const c = await cards.findOne({ _id: participant.characterId });
    if (!c) fail("COC_CARD", "调查员不存在。", 404);
    const said = await push.scenes.tag(s._id, req.user, b);
    const rolls = dice.batch();
    const { roll, diceRollIds } = rollForCard(c, b, rolls, {
      ...said,
      tableId: s._id,
      actorId: req.user.id,
      visibility: "table",
    });
    try {
      const data = await insertMessage(
        s,
        req,
        "roll",
        `${c.profile.name} · ${roll.label}：${b.purpose}`,
        {
          ...(b.operationId ? { _id: b.operationId, _requestHash: fingerprint } : {}),
          ...said,
          roll,
          author: c.profile.name,
          characterId: c._id,
          _diceRollIds: diceRollIds,
          _pendingDice: rolls.drafts,
        },
      );
      return reply.code(201).send({ data });
    } catch (error) {
      if (!b.operationId || !(error instanceof MongoServerError) || error.code !== 11000)
        throw error;
      const winner = await messages.findOne({ _id: b.operationId });
      if (!winner) throw error;
      return replay(winner);
    }
  });
  const playAccess = {
    loadScenario: loadRoom,
    roomAccess,
    viewRoom,
    visibleMessages,
    writable,
    messageView,
    insertMessage,
    dice,
    push,
    cardChanged,
  };
  registerStudioActions(ctx, push);
  await registerSuggestions(ctx, push);
  await registerOpposed(app, storage, playAccess);
  await registerPlay(app, storage, playAccess);
  await registerOpposedLinks(app, storage, playAccess);
  await registerPushRoll(app, storage, playAccess);
  await registerSanity(app, storage, playAccess);
  await registerExperience(app, storage, playAccess);
  await registerIntermission(app, storage, playAccess);
  await registerMythos(app, storage, playAccess);
  await registerChase(app, storage, playAccess);
  await registerCombat(app, storage, playAccess, scenarioCombat, ctx.autoCombat);
  await registerRecovery(app, storage, playAccess);
  await registerWhispers(app, storage, dice, push);
  await registerCocMusic(app, storage, {
    register: ctx.legacyMusic,
    canKeepAccount: (user) => grants.canHostIn(user, "coc7"),
    push,
  });
  await registerNpcs(app, storage, dice, async (s, req) => (await seat(s, req)).secrets, push);
}
