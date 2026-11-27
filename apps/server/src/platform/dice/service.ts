import { randomUUID } from "node:crypto";
import type { FastifyRequest } from "fastify";
import type { Db } from "mongodb";
import type { AuthUser } from "../accounts.js";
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
};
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
};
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
};
export type DiceModuleOptions = {
  id: string;
  /** Whether players may make free rolls on this module's tables (`POST /dice/rolls`). */
  freeRolls: boolean;
  /** How the user relates to a table, or null when the id is not one of this module's tables. */
  table(tableId: string, user: AuthUser): Promise<DiceTableAccess | null>;
  /** Puts a recorded free roll into the table's own log, if the module keeps one. */
  recordFreeRoll?(roll: DiceRollDoc, req: FastifyRequest): Promise<void>;
};
/** Rolls made now and written together by `commit`, for rules code that cannot wait. */
export type DiceBatch = {
  roll(request: RollRequest): DiceRollDoc;
  commit(): Promise<void>;
};
/** A module's handle on the service. Every record it writes carries its module id. */
export type ModuleDice = {
  roll(request: RollRequest): Promise<DiceRollDoc>;
  batch(): DiceBatch;
  adjust(request: AdjustRequest): Promise<void>;
};

export function diceRollView(roll: DiceRollDoc, adjustments: DiceAdjustmentDoc[] = []) {
  return {
    id: roll._id,
    module: roll.module,
    tableId: roll.tableId,
    actorId: roll.actorId,
    expression: roll.expression,
    terms: roll.terms,
    modifier: roll.modifier,
    total: roll.total,
    purpose: roll.purpose,
    visibility: roll.visibility,
    createdAt: roll.createdAt,
    adjustments: adjustments.map((a) => ({
      id: a._id,
      actorId: a.actorId,
      purpose: a.purpose,
      faces: a.faces,
      result: a.result,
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

export async function createDiceService(db: Db) {
  const entries = db.collection<DiceEntryDoc>("diceRolls");
  await Promise.all([
    entries.createIndex({ tableId: 1, createdAt: 1 }),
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
      createdAt: new Date(),
    };
  }
  function batch(module: string): DiceBatch {
    const pending: DiceRollDoc[] = [];
    return {
      roll(request) {
        const doc = draft(module, request);
        pending.push(doc);
        return doc;
      },
      async commit() {
        const docs = pending.splice(0);
        if (docs.length) await entries.insertMany(docs);
      },
    };
  }
  async function adjust(module: string, request: AdjustRequest) {
    const roll = await entries.findOne({ _id: request.rollId, kind: "roll", module });
    if (!roll || roll.kind !== "roll")
      throw new Error(`Dice adjustment refers to an unknown ${module} roll.`);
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
  }
  async function readable(roll: DiceRollDoc, user: AuthUser) {
    if (roll.actorId === user.id) return true;
    if (!roll.tableId || roll.visibility === "private") return false;
    const access = await modules.get(roll.module)?.table(roll.tableId, user);
    if (!access) return false;
    return roll.visibility === "table" ? access.member || access.host : access.host;
  }

  return {
    /** Called once by each module while it registers. */
    registerModule(options: DiceModuleOptions): ModuleDice {
      if (modules.has(options.id)) throw new Error(`Dice module ${options.id} registered twice.`);
      modules.set(options.id, options);
      return {
        async roll(request) {
          const one = batch(options.id);
          const doc = one.roll(request);
          await one.commit();
          return doc;
        },
        batch: () => batch(options.id),
        adjust: (request) => adjust(options.id, request),
      };
    },
    /** Finds which module's table an id names, and how the user relates to it. */
    async findTable(tableId: string, user: AuthUser) {
      for (const module of modules.values()) {
        const access = await module.table(tableId, user);
        if (access) return { module, access };
      }
      return null;
    },
    async freeRoll(module: DiceModuleOptions, request: RollRequest, req: FastifyRequest) {
      const one = batch(module.id);
      const doc = one.roll(request);
      await one.commit();
      await module.recordFreeRoll?.(doc, req);
      return doc;
    },
    /** The roll and its adjustments, or null when it does not exist or the user may not see it. */
    async read(id: string, user: AuthUser) {
      const roll = await entries.findOne({ _id: id, kind: "roll" });
      if (!roll || roll.kind !== "roll" || !(await readable(roll, user))) return null;
      const adjustments = (await entries
        .find({ kind: "adjustment", adjusts: roll._id })
        .sort({ createdAt: 1, _id: 1 })
        .toArray()) as DiceAdjustmentDoc[];
      return diceRollView(roll, adjustments);
    },
  };
}
