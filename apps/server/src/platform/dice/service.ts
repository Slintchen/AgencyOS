import { randomUUID } from "node:crypto";
import type { FastifyRequest } from "fastify";
import type { Collection, Db } from "mongodb";
import type { AuthUser } from "../accounts.js";
import {
  channelFields,
  channelFilter,
  channelView,
  currentChannel,
  hasChannel,
  readerFilter,
  seesChannel,
  type ChannelQuery,
  type ChannelFields,
  type ChannelReader,
} from "../scene-chat.js";
import { parseDiceExpression, rollParsed, type DiceTerm, type DieSource } from "./expression.js";

// Every roll any module makes goes through this service and is written once to the shared
// `diceRolls` collection. Records are never changed afterwards: a module that later changes a
// result (a Triangle Agency QA spend, a CoC7 Luck spend) appends an adjustment entry that
// refers to the original roll.

export const diceVisibilities = ["table", "hosts", "private"] as const;
/**
 * Who may read a record besides the roller: `table` everyone at the table, `hosts` the table's
 * hosts (GM or keeper), `private` nobody else. A roll outside any table is only the roller's.
 */
export type DiceVisibility = (typeof diceVisibilities)[number];

export type DiceRollDoc = {
  _id: string;
  kind: "roll";
  module: string;
  /** The mission, scenario or other table the roll belongs to; null outside any table. */
  tableId: string | null;
  actorId: string;
  expression: string;
  terms: DiceTerm[];
  modifier: number;
  total: number;
  purpose: string;
  visibility: DiceVisibility;
  createdAt: Date;
  /** Initial adjustments persisted atomically with the roll document (never exposed raw). */
  initialAdjustments?: DiceAdjustmentDoc[];
} & ChannelFields;
export type DiceFaceChange = { term: number; index: number; from: number; to: number };
export type DiceAdjustmentDoc = {
  _id: string;
  kind: "adjustment";
  module: string;
  tableId: string | null;
  actorId: string;
  /** The roll this entry adjusts. */
  adjusts: string;
  /** The module's own idempotency key; never published. */
  key?: string;
  purpose: string;
  faces: DiceFaceChange[];
  /** A change the module made to its own reading of the roll (e.g. a CoC7 value after Luck). */
  result: { from: number; to: number } | null;
  visibility: DiceVisibility;
  createdAt: Date;
};
type DiceEntryDoc = DiceRollDoc | DiceAdjustmentDoc;

export type RollRequest = {
  tableId: string | null;
  actorId: string;
  expression: string;
  purpose?: string;
  visibility: DiceVisibility;
} & ChannelFields;
export type AdjustRequest = {
  rollId: string;
  actorId: string;
  /** Replaying the same key for the same roll records the adjustment only once. */
  key: string;
  purpose: string;
  faces?: DiceFaceChange[];
  result?: { from: number; to: number };
};
export type DiceTableAccess = {
  /** The user plays at this table. */
  member: boolean;
  /** The user hosts this table (GM or keeper). */
  host: boolean;
  /** The table has started and has not ended. */
  active: boolean;
  /**
   * May read the table's records (`TableAccess.viewer`: hosts, players, platform GMs observing).
   * When given, a `table` roll is readable by viewers instead of by players and hosts only.
   */
  viewer?: boolean;
  /**
   * May read the table's secrets (`TableAccess.secrets`: hosts, and platform GMs who never played
   * there). When given, a `hosts` roll is readable by these instead of by hosts only. The
   * platform's table chat and roll log read rolls this way; it fills both in for their modules.
   */
  secrets?: boolean;
};
export type DiceModuleOptions = {
  id: string;
  /** Whether players may make free rolls on this module's tables (`POST /dice/rolls`). */
  freeRolls: boolean;
  /** How the user relates to a table, or null when the id is not one of this module's tables. */
  table(tableId: string, user: AuthUser): Promise<DiceTableAccess | null>;
  /**
   * Takes a free roll onto the table. The module must check, in the same write that admits the
   * roll, that the table is still active (it may have ended since the access check), and record
   * the roll with `record` once it is admitted. Returns false when the table is no longer active.
   * Without this hook the platform records the roll itself.
   */
  admitFreeRoll?(roll: DiceRollDoc, req: FastifyRequest): Promise<boolean>;
  /**
   * A free roll this module admitted whose record is not written yet (its id was already
   * returned to the roller), or null. Required with `admitFreeRoll`. The module must record a
   * roll before it stops reporting it here, so a roll is always in one place or the other.
   */
  admittedRoll?(id: string): Promise<DiceRollDoc | null>;
};
/**
 * Rolls drafted for one operation. Nothing is recorded until the module stores `drafts` with
 * its own write (as `_pendingDice` on the document that write creates or changes) and then
 * calls `settle`: an operation that never takes effect leaves no record, and one interrupted
 * after its write is finished by `recover`.
 */
export type DiceBatch = {
  roll(request: RollRequest): DiceRollDoc;
  readonly drafts: DiceRollDoc[];
};
/** Documents that carry rolls waiting to be recorded. */
type PendingHolder = Collection<any>;
/**
 * How many rolls one account made in one module, and when it made the last. The platform counts
 * rolls and never reads them: what a result means (a success, a critical) is the module's to
 * decide and, if it wants to count it, to keep in its own collections.
 */
export type ModuleDiceActorStats = {
  totalRolls: number;
  lastRollAt: Date | null;
};

/** A module's handle on the service. Every record it writes carries its module id. */
export type ModuleDice = {
  batch(): DiceBatch;
  /** Records drafted rolls. Idempotent: a roll already recorded is left as it is. */
  record(drafts: DiceRollDoc[]): Promise<void>;
  /**
   * Records drafted rolls together with their initial adjustments before announcing them to
   * realtime listeners, and returns the exact persisted views (including adjustment ids).
   */
  recordWithAdjustments(
    drafts: DiceRollDoc[],
    adjustments: readonly AdjustRequest[],
  ): Promise<ReturnType<typeof diceRollView>[]>;
  /**
   * Records the `_pendingDice` of one document and removes them from it; throws if it cannot.
   * Call it before an adjustment, so the original roll is recorded before anything is charged.
   */
  settle(collection: PendingHolder, id: string): Promise<void>;
  /**
   * `settle` for a write that has already taken effect: it never throws, so the caller still
   * answers with the committed result; a failure is logged and retried in the background, and
   * the next start (`recover`) or the next `settle` of the document finishes it.
   */
  settleCommitted(collection: PendingHolder, id: string): Promise<void>;
  /** Runs follow-up work of a committed write the same way as `settleCommitted`. */
  retryCommitted(label: string, task: () => Promise<void>): Promise<void>;
  /** Settles every document of the collection that still has `_pendingDice`; run at startup. */
  recover(collection: PendingHolder): Promise<void>;
  /**
   * Appends an adjustment to a recorded roll. Returns false, recording nothing, when the roll
   * has no record (it predates the dice service); settle the holder first.
   */
  adjust(request: AdjustRequest): Promise<boolean>;
  /**
   * How many rolls `actorId` made in this module (whatever their visibility; adjustments do not
   * count) and when the last was recorded. Free rolls are recorded once their table admits them.
   */
  actorStats(actorId: string): Promise<ModuleDiceActorStats>;
};

export function diceRollView(roll: DiceRollDoc, adjustments: DiceAdjustmentDoc[] = []) {
  return {
    id: roll._id,
    module: roll.module,
    tableId: roll.tableId,
    actorId: roll.actorId,
    expression: roll.expression,
    terms: roll.terms.map((t) => ({
      sign: t.sign,
      count: t.count,
      sides: t.sides,
      keep: t.keep && { mode: t.keep.mode, count: t.keep.count },
      faces: t.faces,
      kept: t.kept,
    })),
    modifier: roll.modifier,
    total: roll.total,
    purpose: roll.purpose,
    visibility: roll.visibility,
    ...channelView(roll),
    createdAt: roll.createdAt,
    adjustments: adjustments.map((a) => ({
      id: a._id,
      actorId: a.actorId,
      purpose: a.purpose,
      faces: a.faces.map((f) => ({ term: f.term, index: f.index, from: f.from, to: f.to })),
      result: a.result && { from: a.result.from, to: a.result.to },
      createdAt: a.createdAt,
    })),
  };
}

/** Hands out the faces of recorded rolls in order, for rules code written against a die source. */
export function facesOf(...rolls: DiceRollDoc[]): DieSource {
  const queue = rolls.flatMap((roll) =>
    roll.terms.flatMap((term) => term.faces.map((face) => ({ face, sides: term.sides }))),
  );
  let next = 0;
  return (sides) => {
    const entry = queue[next++];
    if (!entry || entry.sides !== sides)
      throw new Error(`Recorded dice do not match the rules: wanted a d${sides}.`);
    return entry.face;
  };
}

export type DiceService = Awaited<ReturnType<typeof createDiceService>>;

/** Background retries of follow-up work after a committed write. */
const retryDelaysMs = [500, 2000, 10000, 60000, 300000];

export async function createDiceService(
  db: Db,
  options: {
    unavailable: (module: string) => Error;
    /** Whether a module is running; the public routes serve only modules that are. */
    ready: (module: string) => boolean;
    log: (error: unknown, message: string) => void;
    /**
     * Told of rolls once they are recorded (the platform pushes those at tables with its chat).
     * A roll recorded again (a replay, a recovery) may be told again. Must not throw.
     */
    recorded?: (rolls: readonly DiceRollDoc[]) => void;
    /** How someone reads the rolls made in the scenes of a table. */
    scenes?: (tableId: string, who: { id: string; secrets: boolean }) => Promise<ChannelReader>;
  },
) {
  const entries = db.collection<DiceEntryDoc>("diceRolls");
  await Promise.all([
    entries.createIndex({ tableId: 1, createdAt: 1 }),
    entries.createIndex({ module: 1, kind: 1, actorId: 1, createdAt: -1 }),
    entries.createIndex(
      { adjusts: 1, createdAt: 1 },
      { partialFilterExpression: { kind: "adjustment" } },
    ),
    entries.createIndex(
      { module: 1, adjusts: 1, key: 1 },
      { unique: true, partialFilterExpression: { kind: "adjustment" } },
    ),
  ]);
  const modules = new Map<string, DiceModuleOptions>();
  // A module registers while it initializes; the public routes serve it only while it is ready.
  const requireReady = (module: string) => {
    if (!options.ready(module)) throw options.unavailable(module);
  };

  function draft(module: string, request: RollRequest): DiceRollDoc {
    const outcome = rollParsed(parseDiceExpression(request.expression));
    return {
      _id: randomUUID(),
      kind: "roll",
      module,
      tableId: request.tableId,
      actorId: request.actorId,
      expression: outcome.expression,
      terms: outcome.terms,
      modifier: outcome.modifier,
      total: outcome.total,
      purpose: (request.purpose ?? "").slice(0, 500),
      visibility: request.visibility,
      ...(hasChannel(request) ? channelFields(request) : currentChannel(request.tableId)),
      createdAt: new Date(),
    };
  }
  function batch(module: string): DiceBatch {
    const drafts: DiceRollDoc[] = [];
    return {
      drafts,
      roll(request) {
        const doc = draft(module, request);
        drafts.push(doc);
        return doc;
      },
    };
  }
  async function writeDrafts(module: string, drafts: DiceRollDoc[]) {
    if (!drafts.length) return [] as DiceRollDoc[];
    for (const doc of drafts)
      if (doc.module !== module || doc.kind !== "roll")
        throw new Error(`Module ${module} cannot record this dice entry.`);
    let inserted: Record<number, unknown> = {};
    try {
      const result = await entries.bulkWrite(
        drafts.map(({ _id, ...doc }) => ({
          updateOne: { filter: { _id }, update: { $setOnInsert: doc }, upsert: true },
        })),
        { ordered: false },
      );
      inserted = result.upsertedIds;
    } catch (error) {
      // A concurrent settle of the same document inserted the same rolls first.
      const writeErrors = (error as { writeErrors?: { code: number }[] }).writeErrors;
      if (!writeErrors?.length || writeErrors.some((e) => e.code !== 11000)) throw error;
      inserted =
        (error as { result?: { upsertedIds?: Record<number, unknown> } }).result?.upsertedIds ?? {};
    }
    // Only the rolls this call wrote: one already recorded was told when it was written.
    return drafts.filter((_, i) => Object.hasOwn(inserted, i));
  }
  function announceRecorded(written: DiceRollDoc[]) {
    if (written.length && options.recorded)
      try {
        options.recorded(written);
      } catch (error) {
        options.log(error, "Dice: could not announce recorded rolls");
      }
  }
  async function record(module: string, drafts: DiceRollDoc[]) {
    const written = await writeDrafts(module, drafts);
    announceRecorded(written);
  }
  async function recordWithAdjustments(
    module: string,
    drafts: DiceRollDoc[],
    adjustments: readonly AdjustRequest[],
  ) {
    if (!drafts.length) return [];
    const draftById = new Map<string, DiceRollDoc>();
    for (const doc of drafts) {
      if (doc.module !== module || doc.kind !== "roll")
        throw new Error(`Module ${module} cannot record this dice entry.`);
      draftById.set(doc._id, doc);
    }
    const grouped = new Map<string, DiceAdjustmentDoc[]>();
    const seenKeys = new Set<string>();
    const now = new Date();
    for (const req of adjustments) {
      const target = draftById.get(req.rollId);
      if (!target) throw new Error("Initial dice adjustment must target a roll in the same batch.");
      const faces = req.faces ?? [];
      for (const change of faces)
        if (target.terms[change.term]?.faces[change.index] === undefined)
          throw new Error("Dice adjustment refers to a die the roll does not have.");
      const dedupKey = `${req.rollId}:${req.key}`;
      if (seenKeys.has(dedupKey)) continue;
      seenKeys.add(dedupKey);
      const list = grouped.get(req.rollId) ?? [];
      list.push({
        _id: randomUUID(),
        kind: "adjustment",
        module,
        tableId: target.tableId,
        actorId: req.actorId,
        adjusts: target._id,
        key: req.key,
        purpose: req.purpose.slice(0, 500),
        faces,
        result: req.result ?? null,
        visibility: target.visibility,
        createdAt: now,
      });
      grouped.set(req.rollId, list);
    }
    // Persist each roll together with its initial adjustments in one atomic document write so
    // neither history queries nor crashes can ever observe an unadjusted intermediate state.
    const enriched: DiceRollDoc[] = drafts.map((d) => {
      const init = grouped.get(d._id);
      return init?.length
        ? { ...d, initialAdjustments: [...(d.initialAdjustments ?? []), ...init] }
        : d;
    });
    const written = await writeDrafts(module, enriched);
    announceRecorded(written);
    const writtenIds = new Set(written.map((r) => r._id));
    // Fast path for confirmed first writes: build the response directly from the persisted draft
    // with zero follow-up read so a transient read error can never turn a committed roll into 500.
    if (writtenIds.size === enriched.length) {
      return enriched.map((d) => diceRollView(d, d.initialAdjustments ?? []));
    }
    const replayIds = enriched.filter((d) => !writtenIds.has(d._id)).map((d) => d._id);
    const storedReplays = replayIds.length
      ? ((await entries.find({ _id: { $in: replayIds }, kind: "roll" }).toArray()) as DiceRollDoc[])
      : [];
    const replayViews = storedReplays.length ? await viewsOf(storedReplays) : [];
    const replayById = new Map(replayViews.map((v) => [v.id, v]));
    return enriched.map(
      (d) => replayById.get(d._id) ?? diceRollView(d, d.initialAdjustments ?? []),
    );
  }
  async function settle(module: string, collection: PendingHolder, id: string) {
    const doc = await collection.findOne({ _id: id }, { projection: { _pendingDice: 1 } });
    const pending: DiceRollDoc[] = doc?._pendingDice ?? [];
    if (!pending.length) return;
    await record(module, pending);
    // Pull only what was recorded, so rolls another operation added meanwhile stay pending.
    await collection.updateOne({ _id: id }, {
      $pull: { _pendingDice: { _id: { $in: pending.map((d) => d._id) } } },
    } as any);
  }
  const timers = new Set<NodeJS.Timeout>();
  let stopped = false;
  function retryCommitted(label: string, task: () => Promise<void>) {
    const attempt = async (n: number): Promise<void> => {
      try {
        await task();
      } catch (error) {
        options.log(error, `Dice: ${label} failed (attempt ${n + 1}); it will be retried.`);
        if (stopped || n >= retryDelaysMs.length) return;
        const timer = setTimeout(() => {
          timers.delete(timer);
          void attempt(n + 1);
        }, retryDelaysMs[n]);
        timer.unref();
        timers.add(timer);
      }
    };
    return attempt(0);
  }
  async function adjust(module: string, request: AdjustRequest) {
    const roll = await entries.findOne({ _id: request.rollId, kind: "roll", module });
    if (!roll || roll.kind !== "roll") return false;
    const faces = request.faces ?? [];
    for (const change of faces)
      if (roll.terms[change.term]?.faces[change.index] === undefined)
        throw new Error("Dice adjustment refers to a die the roll does not have.");
    try {
      await entries.updateOne(
        { kind: "adjustment", module, adjusts: roll._id, key: request.key },
        {
          $setOnInsert: {
            _id: randomUUID(),
            tableId: roll.tableId,
            actorId: request.actorId,
            purpose: request.purpose.slice(0, 500),
            faces,
            result: request.result ?? null,
            visibility: roll.visibility,
            createdAt: new Date(),
          },
        },
        { upsert: true },
      );
    } catch (error) {
      // Two replays racing on the same key: the other one recorded it.
      if ((error as { code?: number }).code !== 11000) throw error;
    }
    return true;
  }
  async function readable(roll: DiceRollDoc, user: AuthUser) {
    const own = roll.actorId === user.id;
    if (!roll.tableId || (!own && roll.visibility === "private")) return own;
    // A module can withhold a sealed table even from a former seat. Ownership bypasses
    // the roll's audience, not the module's decision to withhold the table itself.
    const access = await modules.get(roll.module)?.table(roll.tableId, user);
    if (!access) return false;
    let secrets = false;
    if (!own) {
      secrets = access.secrets ?? access.host;
      if (
        roll.visibility === "table" ? !(access.viewer ?? (access.member || access.host)) : !secrets
      )
        return false;
    }
    if (!hasChannel(roll)) return true;
    const reader = await options.scenes?.(roll.tableId, { id: user.id, secrets });
    if (!reader) return (own || secrets) && roll.mapInstanceId === undefined;
    // The roller still owns a roll after moving to another scene on the same map.
    if (own) return reader.ended || reader.mapInstanceId === roll.mapInstanceId;
    return seesChannel(roll, reader);
  }
  /**
   * `readable` as a query, for a reader whose access gives `viewer` and `secrets` (the tables of
   * the platform's chat): their own rolls, `table` rolls for viewers, `hosts` rolls for those who
   * may read secrets, and nobody else's `private` rolls.
   */
  const visibleTo = (reader: TableLogReader) => [
    { actorId: reader.id },
    ...(reader.viewer ? [{ visibility: "table" as const }] : []),
    ...(reader.secrets ? [{ visibility: "hosts" as const }] : []),
  ];
  /** A page position: rolls before this one (by time, then id) come next. */
  const before = (at: { createdAt: Date; id: string } | undefined) =>
    at
      ? {
          $or: [
            { createdAt: { $lt: at.createdAt } },
            { createdAt: at.createdAt, _id: { $lt: at.id } },
          ],
        }
      : {};

  function mergeRollAdjustments(roll: DiceRollDoc, extra: readonly DiceAdjustmentDoc[]) {
    const initial = roll.initialAdjustments ?? [];
    if (!initial.length) return [...extra];
    const seen = new Set(initial.map((a) => a.key ?? a._id));
    return [...initial, ...extra.filter((a) => !seen.has(a.key ?? a._id))];
  }

  async function viewsOf(rolls: readonly DiceRollDoc[]) {
    const adjustments = rolls.length
      ? ((await entries
          .find({ kind: "adjustment", adjusts: { $in: rolls.map((r) => r._id) } })
          .sort({ createdAt: 1, _id: 1 })
          .toArray()) as DiceAdjustmentDoc[])
      : [];
    return rolls.map((roll) =>
      diceRollView(
        roll,
        mergeRollAdjustments(
          roll,
          adjustments.filter((a) => a.adjusts === roll._id),
        ),
      ),
    );
  }

  return {
    /** Called once by each module while it registers. */
    registerModule(module: DiceModuleOptions): ModuleDice {
      if (modules.has(module.id)) throw new Error(`Dice module ${module.id} registered twice.`);
      modules.set(module.id, module);
      return {
        batch: () => batch(module.id),
        record: (drafts) => record(module.id, drafts),
        recordWithAdjustments: (drafts, adjs) => recordWithAdjustments(module.id, drafts, adjs),
        settle: (collection, id) => settle(module.id, collection, id),
        settleCommitted: (collection, id) =>
          retryCommitted(`recording ${module.id} dice of ${collection.collectionName}/${id}`, () =>
            settle(module.id, collection, id),
          ),
        retryCommitted,
        // One document that cannot be recorded is logged and retried; it never stops the module
        // from starting.
        async recover(collection) {
          for await (const doc of collection.find(
            { "_pendingDice.0": { $exists: true } },
            { projection: { _id: 1 } },
          ))
            await retryCommitted(
              `recovering ${module.id} dice of ${collection.collectionName}/${doc._id}`,
              () => settle(module.id, collection, doc._id),
            );
        },
        adjust: (request) => adjust(module.id, request),
        async actorStats(actorId: string): Promise<ModuleDiceActorStats> {
          const mine = { module: module.id, kind: "roll" as const, actorId };
          const [totalRolls, last] = await Promise.all([
            entries.countDocuments(mine),
            entries.findOne(mine, { sort: { createdAt: -1 }, projection: { createdAt: 1 } }),
          ]);
          return { totalRolls, lastRollAt: last?.createdAt ?? null };
        },
      };
    },
    /** Cancels scheduled retries when the server shuts down. */
    stop() {
      stopped = true;
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
    },
    /** Finds which module's table an id names, and how the user relates to it. */
    async findTable(tableId: string, user: AuthUser) {
      for (const module of modules.values()) {
        const access = await module.table(tableId, user);
        if (access) {
          requireReady(module.id);
          return { module, access };
        }
      }
      return null;
    },
    /** A free roll: null when the table ended between the access check and the roll. */
    async freeRoll(module: DiceModuleOptions, request: RollRequest, req: FastifyRequest) {
      requireReady(module.id);
      const doc = draft(module.id, request);
      if (module.admitFreeRoll) {
        if (!(await module.admitFreeRoll(doc, req))) return null;
      } else await record(module.id, [doc]);
      return doc;
    },
    /** The roll and its adjustments, or null when it does not exist or the user may not see it. */
    async read(id: string, user: AuthUser) {
      const stored = await entries.findOne({ _id: id, kind: "roll" });
      let roll = stored?.kind === "roll" ? stored : null;
      // A free roll the module has admitted is final even while its record is still being
      // written; it reads the same, under the same visibility.
      for (const module of modules.values()) {
        if (roll) break;
        if (!options.ready(module.id) || !module.admittedRoll) continue;
        const admitted = await module.admittedRoll(id);
        if (admitted?.module === module.id && admitted.kind === "roll") roll = admitted;
      }
      if (!roll) {
        // The roll may have moved from the journal into the ledger between the two lookups;
        // since it is recorded before it leaves the journal, one more look finds it.
        const recorded = await entries.findOne({ _id: id, kind: "roll" });
        if (recorded?.kind === "roll") roll = recorded;
      }
      if (!roll) return null;
      requireReady(roll.module);
      if (!(await readable(roll, user))) return null;
      const adjustments = (await entries
        .find({ kind: "adjustment", adjusts: roll._id })
        .sort({ createdAt: 1, _id: 1 })
        .toArray()) as DiceAdjustmentDoc[];
      return diceRollView(roll, mergeRollAdjustments(roll, adjustments));
    },
    /** A recorded roll of the module at the table, for a page position; null if there is none. */
    async tableRoll(module: string, tableId: string, id: string) {
      const roll = await entries.findOne({ _id: id, kind: "roll", module, tableId });
      return roll?.kind === "roll" ? roll : null;
    },
    /**
     * A page of the rolls the module recorded at the table that `reader` may read (as `read`
     * decides for a module whose access gives `viewer` and `secrets`), newest first, older than
     * `page.before` when given. `more` tells whether older ones follow.
     */
    async tableLog(
      module: string,
      tableId: string,
      reader: TableLogReader,
      page: { before?: { createdAt: Date; id: string }; limit: number } & ChannelQuery,
    ) {
      const found = (await entries
        .find({
          kind: "roll",
          module,
          tableId,
          $and: [
            { $or: visibleTo(reader) },
            before(page.before),
            readerFilter(reader),
            channelFilter(page),
          ],
        })
        .sort({ createdAt: -1, _id: -1 })
        .limit(page.limit + 1)
        .toArray()) as DiceRollDoc[];
      const rolls = found.slice(0, page.limit);
      return { rolls: await this.views(rolls), more: found.length > page.limit };
    },
    /** The public views of recorded rolls, each with its adjustments. */
    views: viewsOf,
  };
}

/** Who reads a table's roll log, as the table's access has them. */
export type TableLogReader = ChannelReader & { viewer: boolean };
