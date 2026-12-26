import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import type { FastifyInstance } from "fastify";
import { MongoServerError, type AnyBulkWriteOperation, type Db } from "mongodb";
import { z } from "zod";
import type { AuthUser } from "./accounts.js";
import { ApiError } from "./errors.js";
import type { TableAudience } from "./realtime.js";
import type { TableService } from "./tables.js";

// The clue board of an enabled table: one whiteboard the whole table shares. Its hosts and players
// draw on it (strokes, rectangles, arrows, text, clue cards and red strings between the cards'
// pins); everyone who may read the table sees it, also after the end. Everyone edits and removes
// what they made; hosts edit and remove anything, may lock the board so only they can change it,
// and may clear it (also after the end).
//
// The board changes object by object. A batch of operations (put, patch, erase, delete, restore)
// is applied in order under the board's lease and gets the next sequence number; an operation that is not
// allowed (someone else's object, out of the world, ...) is left out and reported, the others are
// applied. Each change is pushed to the table's channel with the objects it wrote and the ids it
// removed, and `GET ?since=` gives what changed after a number, so a client that missed a push
// catches up. Objects lie in the world square from -1000 to 1000 on both axes.
//
// The eraser rubs out areas, as on paper: an `erase` operation adds eraser paths to a stroke,
// rectangle, arrow or text (relative to the object, so they move with it), and clients hide
// what lies under them. Whoever may change an object may rub parts of it out. `restore` puts a
// removed object back as it was (undo), by its owner or a host.

export const boardLimits = {
  /** Objects lie within -extent..extent on both axes. */
  extent: 1000,
  /** The most objects one board holds. */
  objects: 3000,
  /** The most operations in one batch. */
  ops: 200,
  /** The most points in one stroke. */
  strokePoints: 1500,
  text: 2000,
  cardTitle: 80,
  cardBody: 1000,
  /** The most eraser paths on one object, and points in them together. */
  erasePaths: 64,
  erasePoints: 2000,
} as const;

export const boardObjectKinds = ["stroke", "rect", "arrow", "text", "card", "link"] as const;
export type BoardObjectKind = (typeof boardObjectKinds)[number];
/** The kinds the eraser rubs parts out of; cards and strings are removed whole. */
const erasable = new Set<BoardObjectKind>(["stroke", "rect", "arrow", "text"]);

/** Why one operation of a batch was left out. */
export const boardRejections = [
  "BOARD_NOT_OWNER",
  "BOARD_OBJECT_NOT_FOUND",
  "BOARD_OBJECT_EXISTS",
  "BOARD_KIND",
  "BOARD_INVALID",
  "BOARD_OUT_OF_RANGE",
  "BOARD_FULL",
  "BOARD_LINK_TARGET",
  "BOARD_ERASE_LIMIT",
] as const;
type Rejection = (typeof boardRejections)[number];
const rejectionText: Record<Rejection, string> = {
  BOARD_NOT_OWNER: "只能修改自己画的内容（主持人可以修改全部）。",
  BOARD_OBJECT_NOT_FOUND: "这个对象已经不在线索板上了。",
  BOARD_OBJECT_EXISTS: "线索板上已有相同编号的对象，未覆盖。",
  BOARD_KIND: "不能把一个对象改成另一种。",
  BOARD_INVALID: "修改后的对象不符合要求。",
  BOARD_OUT_OF_RANGE: "对象超出了线索板的范围（-1000 到 1000）。",
  BOARD_FULL: "线索板上的对象已经太多了。",
  BOARD_LINK_TARGET: "红线只能连接线索板上的两张不同的线索卡。",
  BOARD_ERASE_LIMIT: "这个对象已经擦得太碎了，请整个删掉它或重画。",
};

// A sane bound for any number; the world's extent is checked per operation.
const coord = z.number().finite().min(-100_000).max(100_000);
const color = z.string().regex(/^#[0-9a-f]{6}$/, "颜色写成 #rrggbb（小写）。");
const lineWidth = z.number().finite().min(1).max(48);
const objectId = z.string().uuid();
/** Text without control characters other than line breaks and tabs. */
const plain = (max: number, min = 0) =>
  z
    .string()
    .min(min)
    .max(max)
    .refine((s) => !/[\u0000-\u0008\u000b-\u001f\u007f]/.test(s), "包含不能显示的字符。");

/** One eraser path over an object: its width and [dx, dy] pairs from the object's (x, y). */
const erasePathSchema = z
  .object({
    w: z.number().finite().min(1).max(400),
    p: z
      .array(coord)
      .min(2)
      .max(boardLimits.erasePoints * 2)
      .refine((p) => p.length % 2 === 0, "p 是 [dx, dy] 两个一组。"),
  })
  .strict();
const erasePoints = (paths: { p: number[] }[]) => paths.reduce((n, e) => n + e.p.length / 2, 0);
const eraseSchema = z
  .array(erasePathSchema)
  .max(boardLimits.erasePaths)
  .refine((paths) => erasePoints(paths) <= boardLimits.erasePoints, "擦除的点太多了。")
  .optional();

const strokeSchema = z
  .object({
    id: objectId,
    kind: z.literal("stroke"),
    x: coord,
    y: coord,
    points: z
      .array(coord)
      .min(3)
      .max(boardLimits.strokePoints * 3)
      .refine((p) => p.length % 3 === 0, "points 是 [dx, dy, pressure] 三个一组。")
      .refine(
        (p) => p.every((v, i) => i % 3 !== 2 || (v >= 0 && v <= 1)),
        "pressure 在 0 到 1 之间。",
      ),
    pressure: z.boolean(),
    color,
    width: lineWidth,
    erase: eraseSchema,
  })
  .strict();
const rectSchema = z
  .object({
    id: objectId,
    kind: z.literal("rect"),
    x: coord,
    y: coord,
    w: z.number().finite().min(1).max(2000),
    h: z.number().finite().min(1).max(2000),
    color,
    width: lineWidth,
    fill: color.nullable(),
    erase: eraseSchema,
  })
  .strict();
const arrowSchema = z
  .object({
    id: objectId,
    kind: z.literal("arrow"),
    x: coord,
    y: coord,
    dx: coord,
    dy: coord,
    color,
    width: lineWidth,
    erase: eraseSchema,
  })
  .strict();
const textSchema = z
  .object({
    id: objectId,
    kind: z.literal("text"),
    x: coord,
    y: coord,
    w: z.number().finite().min(40).max(800),
    text: plain(boardLimits.text, 1).refine((s) => s.trim() !== "", "文字不能为空。"),
    size: z.number().finite().min(10).max(96),
    color,
    erase: eraseSchema,
  })
  .strict();
const cardSchema = z
  .object({
    id: objectId,
    kind: z.literal("card"),
    x: coord,
    y: coord,
    w: z.number().finite().min(120).max(480),
    h: z.number().finite().min(80).max(480),
    title: plain(boardLimits.cardTitle).refine((s) => !/[\r\n]/.test(s), "标题只能有一行。"),
    body: plain(boardLimits.cardBody),
    color,
  })
  .strict()
  .refine((c) => c.title.trim() !== "" || c.body.trim() !== "", "线索卡要有标题或内容。");
const linkSchema = z
  .object({ id: objectId, kind: z.literal("link"), from: objectId, to: objectId, color })
  .strict()
  .refine((l) => l.from !== l.to, "红线要连接两张不同的线索卡。");

const objectSchemas = {
  stroke: strokeSchema,
  rect: rectSchema,
  arrow: arrowSchema,
  text: textSchema,
  card: cardSchema,
  link: linkSchema,
} as const;
const boardObjectSchema = z.discriminatedUnion("kind", [
  strokeSchema,
  rectSchema,
  arrowSchema,
  textSchema,
  cardSchema,
  linkSchema,
]);
export type BoardObjectInput = z.infer<typeof boardObjectSchema>;

/** The fields a patch may set; the object as patched must still be valid for its kind. */
const patchSetSchema = z
  .object({
    x: coord,
    y: coord,
    w: coord,
    h: coord,
    dx: coord,
    dy: coord,
    text: z.string().max(boardLimits.text),
    size: coord,
    title: z.string().max(boardLimits.cardTitle),
    body: z.string().max(boardLimits.cardBody),
    color,
    width: coord,
    fill: color.nullable(),
    /** All of the object's eraser paths (an empty list shows it whole again, as undo does). */
    erase: z.array(erasePathSchema),
  })
  .partial()
  .strict()
  .refine((s) => Object.keys(s).length > 0, "set 至少要有一项。");

const boardOpSchema = z.discriminatedUnion("op", [
  z
    .object({
      op: z.literal("put"),
      object: boardObjectSchema,
      onlyIfAbsent: z.literal(true).optional(),
    })
    .strict(),
  z.object({ op: z.literal("patch"), id: objectId, set: patchSetSchema }).strict(),
  z
    .object({
      op: z.literal("erase"),
      id: objectId,
      paths: z.array(erasePathSchema).min(1).max(boardLimits.erasePaths),
    })
    .strict(),
  z.object({ op: z.literal("delete"), id: objectId }).strict(),
  z.object({ op: z.literal("restore"), object: boardObjectSchema }).strict(),
]);
const boardOpsSchema = z
  .object({ ops: z.array(boardOpSchema).min(1).max(boardLimits.ops) })
  .strict();
const boardLockSchema = z.object({ locked: z.boolean() }).strict();
const sinceQuerySchema = z.object({ since: z.coerce.number().int().min(0).optional() }).strict();

export const tableBoardRequestSchemas = {
  "POST /tables/{id}/board/ops": boardOpsSchema,
  "PUT /tables/{id}/board/lock": boardLockSchema,
};

type ObjectData = Record<string, unknown>;

export type BoardObjectDoc = {
  /** `${tableId}/${id}`: object ids are the clients', unique within a board. */
  _id: string;
  /** An onlyIfAbsent put used this id. Even a clear must remember it for retries. */
  reserved?: true;
  tableId: string;
  id: string;
  kind: BoardObjectKind;
  /** The kind's fields; null once removed. */
  data: ObjectData | null;
  deleted: boolean;
  createdBy: string;
  createdAt: Date;
  updatedBy: string;
  updatedAt: Date;
  /** The change that wrote it last. */
  seq: number;
};

export type BoardDoc = {
  /** The table id. */
  _id: string;
  module: string;
  /** The last change. */
  seq: number;
  locked: boolean;
  /** The change that cleared the board last: changes before it cannot be caught up on. */
  resetSeq: number;
  /** The request holding the board's lease, and until when. */
  writer: string | null;
  writerUntil: Date | null;
  updatedAt: Date;
};

export type BoardObjectView = {
  id: string;
  kind: BoardObjectKind;
  createdBy: string;
  createdAt: string;
  updatedBy: string;
  updatedAt: string;
  seq: number;
} & ObjectData;

export type BoardChangeView = {
  tableId: string;
  seq: number;
  locked: boolean;
  /** True when `objects` is the whole board: drop what you hold first. */
  reset: boolean;
  objects: BoardObjectView[];
  deleted: string[];
};

/** The fields each kind shows, beside the ones every object has: views list what they show. */
const kindFields: Record<BoardObjectKind, readonly string[]> = {
  stroke: ["x", "y", "points", "pressure", "color", "width", "erase"],
  rect: ["x", "y", "w", "h", "color", "width", "fill", "erase"],
  arrow: ["x", "y", "dx", "dy", "color", "width", "erase"],
  text: ["x", "y", "w", "text", "size", "color", "erase"],
  card: ["x", "y", "w", "h", "title", "body", "color"],
  link: ["from", "to", "color"],
};

const objectView = (doc: BoardObjectDoc): BoardObjectView => ({
  ...Object.fromEntries(
    kindFields[doc.kind]
      .filter((key) => doc.data?.[key] !== undefined && !(key === "erase" && !hasErase(doc.data)))
      .map((key) => [key, doc.data?.[key]]),
  ),
  id: doc.id,
  kind: doc.kind,
  createdBy: doc.createdBy,
  createdAt: doc.createdAt.toISOString(),
  updatedBy: doc.updatedBy,
  updatedAt: doc.updatedAt.toISOString(),
  seq: doc.seq,
});

/** The box an object covers, or null for a link (it follows its cards). */
function extentOf(kind: BoardObjectKind, d: ObjectData): [number, number, number, number] | null {
  const n = (key: string) => d[key] as number;
  switch (kind) {
    case "stroke": {
      const points = d.points as number[];
      let minX = 0,
        minY = 0,
        maxX = 0,
        maxY = 0;
      for (let i = 0; i < points.length; i += 3) {
        minX = Math.min(minX, points[i]);
        maxX = Math.max(maxX, points[i]);
        minY = Math.min(minY, points[i + 1]);
        maxY = Math.max(maxY, points[i + 1]);
      }
      return [n("x") + minX, n("y") + minY, n("x") + maxX, n("y") + maxY];
    }
    case "rect":
    case "card":
      return [n("x"), n("y"), n("x") + n("w"), n("y") + n("h")];
    case "arrow":
      return [
        Math.min(n("x"), n("x") + n("dx")),
        Math.min(n("y"), n("y") + n("dy")),
        Math.max(n("x"), n("x") + n("dx")),
        Math.max(n("y"), n("y") + n("dy")),
      ];
    case "text":
      return [n("x"), n("y"), n("x") + n("w"), n("y") + n("size")];
    case "link":
      return null;
  }
}
const hasErase = (d: ObjectData | null) => Array.isArray(d?.erase) && d.erase.length > 0;
const inWorld = (kind: BoardObjectKind, d: ObjectData) => {
  const box = extentOf(kind, d);
  // Coordinates come in tenths; their sums may land a hair past the edge.
  const e = boardLimits.extent + 1e-6;
  return !box || (box[0] >= -e && box[1] >= -e && box[2] <= e && box[3] <= e);
};

/** The fields of an object without its id and kind (nor an empty list of erased areas). */
function dataOf(object: Record<string, unknown>): ObjectData {
  const { id: _id, kind: _kind, ...rest } = object;
  if (Array.isArray(rest.erase) && rest.erase.length === 0) delete rest.erase;
  return rest;
}

const leaseMs = 10_000;
const waitMs = 5_000;

const busy = () => new ApiError(409, "BOARD_BUSY", "线索板正忙，请稍后再试。");
const hostRequired = () =>
  new ApiError(403, "TABLE_HOST_REQUIRED", "只有这张桌的主持人可以这样做。");
const wrongStatus = () => new ApiError(409, "TABLE_STATUS", "这张桌当前的状态不能这样操作。");

export async function createTableBoards(
  db: Db,
  deps: {
    tables: TableService;
    /** "on": the module enables this component; "off": it does not; "down": not running. */
    available(module: string): "on" | "off" | "down";
    push(
      module: string,
      tableId: string,
      audience: TableAudience,
      event: string,
      payload: unknown,
    ): Promise<void>;
    log(err: unknown, message: string): void;
  },
) {
  const boards = db.collection<BoardDoc>("tableBoards");
  const objects = db.collection<BoardObjectDoc>("tableBoardObjects");
  await Promise.all([
    objects.createIndex({ tableId: 1, seq: 1 }),
    objects.createIndex({ tableId: 1, deleted: 1, kind: 1 }),
  ]);

  /** The table, its module and the caller's access; 404 or 503 where there is no board. */
  async function seat(tableId: string, user: AuthUser) {
    const record = await deps.tables.get(tableId);
    if (!record) throw new ApiError(404, "TABLE_NOT_FOUND", "没有找到这张桌。");
    const available = deps.available(record.module);
    if (available === "down")
      throw new ApiError(503, "TABLE_UNAVAILABLE", "这张桌所属的规则模块暂不可用。");
    if (available === "off")
      throw new ApiError(404, "TABLE_BOARD_UNSUPPORTED", "这张桌所属的规则模块未启用线索板。");
    const seats = await deps.tables.seats(tableId);
    if (!seats) throw new ApiError(404, "TABLE_NOT_FOUND", "没有找到这张桌。");
    return { module: seats.module, status: seats.table.status, access: seats.of(user) };
  }
  /** Someone who may draw on the board now: a host or player of a table that has not ended. */
  async function drawer(tableId: string, user: AuthUser) {
    const at = await seat(tableId, user);
    if (!at.access.host && !at.access.member)
      throw new ApiError(
        403,
        "BOARD_WRITE_FORBIDDEN",
        "只有这张桌的主持人和玩家可以在线索板上画。",
      );
    if (at.status === "ended") throw wrongStatus();
    return at;
  }
  /** A host of the table; (`ended`) also after its end. */
  async function hostOf(tableId: string, user: AuthUser, ended = false) {
    const at = await seat(tableId, user);
    if (!at.access.host) throw hostRequired();
    if (!ended && at.status === "ended") throw wrongStatus();
    return at;
  }
  async function reader(tableId: string, user: AuthUser) {
    const at = await seat(tableId, user);
    if (!at.access.viewer)
      throw new ApiError(
        403,
        "TABLE_READ_FORBIDDEN",
        "只有这张桌的主持人、玩家和旁观的平台 GM 可以查看它的记录。",
      );
    return at;
  }

  /** Takes the board's lease (creating the board), waiting up to `waitMs` for another writer. */
  async function acquire(tableId: string, module: string) {
    const deadline = Date.now() + waitMs;
    for (;;) {
      const token = randomUUID();
      const now = new Date();
      try {
        const board = await boards.findOneAndUpdate(
          { _id: tableId, $or: [{ writer: null }, { writerUntil: { $lt: now } }] },
          {
            $set: { writer: token, writerUntil: new Date(now.getTime() + leaseMs) },
            $setOnInsert: { module, seq: 0, locked: false, resetSeq: 0, updatedAt: now },
          },
          { upsert: true, returnDocument: "after" },
        );
        if (board) return { board, token };
      } catch (error) {
        // The board exists and another request holds it: the upsert collided with it.
        if (!(error instanceof MongoServerError && error.code === 11000)) throw error;
      }
      if (Date.now() > deadline) throw busy();
      await sleep(15 + Math.random() * 25);
    }
  }
  /** Gives the lease back, recording `set` (the next sequence number, say) with it. */
  async function release(tableId: string, token: string, set: Partial<BoardDoc> = {}) {
    const result = await boards.updateOne(
      { _id: tableId, writer: token },
      { $set: { ...set, writer: null, writerUntil: null } },
    );
    return result.matchedCount === 1;
  }
  /** Runs `work` holding the board's lease; the lease goes back however it ends. */
  async function holding<T>(
    tableId: string,
    module: string,
    work: (board: BoardDoc, commit: (set: Partial<BoardDoc>) => Promise<void>) => Promise<T>,
  ) {
    const { board, token } = await acquire(tableId, module);
    let released = false;
    const commit = async (set: Partial<BoardDoc>) => {
      released = true;
      // Lost the lease (it ran out): what this request wrote may be partly visible; say so.
      if (!(await release(tableId, token, { ...set, updatedAt: new Date() }))) throw busy();
    };
    try {
      return await work(board, commit);
    } finally {
      if (!released)
        await release(tableId, token).catch((err) =>
          deps.log(err, "Could not release a board lease"),
        );
    }
  }

  function announce(module: string, change: BoardChangeView) {
    void deps
      .push(module, change.tableId, "table", "table:board", { ...change, module })
      .catch((err) => deps.log(err, "Could not push a board change"));
  }

  const keyOf = (tableId: string, id: string) => `${tableId}/${id}`;

  return {
    async get(tableId: string, user: AuthUser, since?: number): Promise<BoardChangeView> {
      await reader(tableId, user);
      const board = await boards.findOne({ _id: tableId });
      if (!board) return { tableId, seq: 0, locked: false, reset: true, objects: [], deleted: [] };
      const whole = since === undefined || since < board.resetSeq || since > board.seq;
      // Only what changes up to the board's number wrote: a change being written is not yet in.
      if (whole) {
        const live = await objects
          .find({ tableId, deleted: false, seq: { $lte: board.seq } })
          .sort({ seq: 1, createdAt: 1 })
          .toArray();
        return {
          tableId,
          seq: board.seq,
          locked: board.locked,
          reset: true,
          objects: live.map(objectView),
          deleted: [],
        };
      }
      const changed = await objects
        .find({ tableId, seq: { $gt: since, $lte: board.seq } })
        .sort({ seq: 1, createdAt: 1 })
        .toArray();
      return {
        tableId,
        seq: board.seq,
        locked: board.locked,
        reset: false,
        objects: changed.filter((o) => !o.deleted).map(objectView),
        deleted: changed.filter((o) => o.deleted).map((o) => o.id),
      };
    },

    async apply(tableId: string, user: AuthUser, body: z.infer<typeof boardOpsSchema>) {
      const first = await drawer(tableId, user);
      return holding(tableId, first.module, async (board, commit) => {
        // The lease may have taken a while: the table may have ended, the seat been lost.
        const at = await drawer(tableId, user);
        const host = at.access.host;
        if (board.locked && !host)
          throw new ApiError(409, "BOARD_LOCKED", "主持人锁定了线索板，现在只有主持人可以修改。");
        const seq = board.seq + 1;
        const now = new Date();
        // Everything the batch names: its objects and the cards its strings hang on.
        const ids = new Set<string>();
        for (const op of body.ops) {
          const object = op.op === "put" || op.op === "restore" ? op.object : null;
          ids.add(object ? object.id : (op as { id: string }).id);
          if (object?.kind === "link") {
            ids.add(object.from);
            ids.add(object.to);
          }
        }
        const state = new Map<string, BoardObjectDoc>();
        // A clear keeps just the keys of one-time puts. They are not objects (even for undo).
        const cleared = new Set<string>();
        const keys = [...ids].map((id) => keyOf(tableId, id));
        const named = objects.find<BoardObjectDoc | Pick<BoardObjectDoc, "_id">>({
          _id: { $in: keys },
        });
        for (const doc of await named.toArray()) {
          if ("tableId" in doc) state.set(doc.id, doc);
          else cleared.add(doc._id);
        }
        let live = await objects.countDocuments({ tableId, deleted: false });
        const changed = new Map<string, BoardObjectDoc>();
        const inserts = new Set<string>();
        const rejected: { index: number; id: string; code: Rejection; message: string }[] = [];
        const reject = (index: number, id: string, code: Rejection) =>
          rejected.push({ index, id, code, message: rejectionText[code] });
        const write = (doc: BoardObjectDoc) => {
          state.set(doc.id, doc);
          changed.set(doc.id, doc);
        };
        const mayEdit = (doc: BoardObjectDoc) => host || doc.createdBy === user.id;
        const isCard = (id: string) => {
          const doc = state.get(id);
          return !!doc && !doc.deleted && doc.kind === "card";
        };
        /** Removes `doc` and, for a card, the strings on it (whoever drew them). */
        const remove = async (doc: BoardObjectDoc) => {
          write({ ...doc, data: null, deleted: true, updatedBy: user.id, updatedAt: now, seq });
          live--;
          if (doc.kind !== "card") return;
          const strings = await objects
            .find({
              tableId,
              deleted: false,
              kind: "link",
              $or: [{ "data.from": doc.id }, { "data.to": doc.id }],
            })
            .toArray();
          for (const s of strings) if (!state.has(s.id)) state.set(s.id, s);
          for (const s of state.values())
            if (
              s.kind === "link" &&
              !s.deleted &&
              (s.data?.from === doc.id || s.data?.to === doc.id)
            ) {
              write({ ...s, data: null, deleted: true, updatedBy: user.id, updatedAt: now, seq });
              live--;
            }
        };

        for (const [index, op] of body.ops.entries()) {
          if (op.op === "put" || op.op === "restore") {
            const { id, kind } = op.object;
            const key = keyOf(tableId, id);
            const data = dataOf(op.object);
            const existing = state.get(id);
            const once = op.op === "put" && op.onlyIfAbsent;
            if (once && (existing || cleared.has(key))) {
              reject(
                index,
                id,
                existing && !existing.deleted ? "BOARD_OBJECT_EXISTS" : "BOARD_OBJECT_NOT_FOUND",
              );
              continue;
            }
            // Put adds or replaces a live object; restore brings back a removed one (or replaces
            // a live one) and never adds one that was not there.
            if (op.op === "put" ? existing?.deleted : !existing) {
              reject(index, id, "BOARD_OBJECT_NOT_FOUND");
              continue;
            }
            if (existing && existing.kind !== kind) {
              reject(index, id, "BOARD_KIND");
              continue;
            }
            if (existing && !mayEdit(existing)) {
              reject(index, id, "BOARD_NOT_OWNER");
              continue;
            }
            if (!inWorld(kind, data)) {
              reject(index, id, "BOARD_OUT_OF_RANGE");
              continue;
            }
            if (kind === "link" && !(isCard(data.from as string) && isCard(data.to as string))) {
              reject(index, id, "BOARD_LINK_TARGET");
              continue;
            }
            const adding = !existing || existing.deleted;
            if (adding && live >= boardLimits.objects) {
              reject(index, id, "BOARD_FULL");
              continue;
            }
            if (adding) live++;
            if (once) inserts.add(key);
            write({
              _id: key,
              ...(once || existing?.reserved || cleared.has(key) ? { reserved: true } : {}),
              tableId,
              id,
              kind,
              data,
              deleted: false,
              createdBy: existing?.createdBy ?? user.id,
              createdAt: existing?.createdAt ?? now,
              updatedBy: user.id,
              updatedAt: now,
              seq,
            });
          } else if (op.op === "patch") {
            const existing = state.get(op.id);
            if (!existing || existing.deleted) {
              reject(index, op.id, "BOARD_OBJECT_NOT_FOUND");
              continue;
            }
            if (!mayEdit(existing)) {
              reject(index, op.id, "BOARD_NOT_OWNER");
              continue;
            }
            const merged = { ...existing.data, ...op.set, id: existing.id, kind: existing.kind };
            const parsed = objectSchemas[existing.kind].safeParse(merged);
            if (!parsed.success) {
              reject(index, op.id, "BOARD_INVALID");
              continue;
            }
            const data = dataOf(parsed.data as Record<string, unknown>);
            if (!inWorld(existing.kind, data)) {
              reject(index, op.id, "BOARD_OUT_OF_RANGE");
              continue;
            }
            write({ ...existing, data, updatedBy: user.id, updatedAt: now, seq });
          } else if (op.op === "erase") {
            const existing = state.get(op.id);
            if (!existing || existing.deleted) {
              reject(index, op.id, "BOARD_OBJECT_NOT_FOUND");
              continue;
            }
            if (!erasable.has(existing.kind)) {
              reject(index, op.id, "BOARD_KIND");
              continue;
            }
            if (!mayEdit(existing)) {
              reject(index, op.id, "BOARD_NOT_OWNER");
              continue;
            }
            const erase = [...((existing.data?.erase as { p: number[] }[]) ?? []), ...op.paths];
            if (
              erase.length > boardLimits.erasePaths ||
              erasePoints(erase) > boardLimits.erasePoints
            ) {
              reject(index, op.id, "BOARD_ERASE_LIMIT");
              continue;
            }
            write({
              ...existing,
              data: { ...existing.data, erase },
              updatedBy: user.id,
              updatedAt: now,
              seq,
            });
          } else {
            const existing = state.get(op.id);
            // Removing what is not there (any more) is done already.
            if (!existing || existing.deleted) continue;
            if (!mayEdit(existing)) {
              reject(index, op.id, "BOARD_NOT_OWNER");
              continue;
            }
            await remove(existing);
          }
        }

        if (changed.size === 0)
          return {
            tableId,
            seq: board.seq,
            locked: board.locked,
            reset: false,
            objects: [],
            deleted: [],
            rejected,
          };
        // Even if the lease expires, a late one-time insert must not replace another writer's work.
        const writes: AnyBulkWriteOperation<BoardObjectDoc>[] = [...changed.values()].map((doc) =>
          inserts.has(doc._id)
            ? { insertOne: { document: doc } }
            : { replaceOne: { filter: { _id: doc._id }, replacement: doc, upsert: true } },
        );
        try {
          await objects.bulkWrite(writes, { ordered: false });
        } catch (error) {
          if (error instanceof MongoServerError && error.code === 11000) throw busy();
          throw error;
        }
        await commit({ seq });
        const change: BoardChangeView = {
          tableId,
          seq,
          locked: board.locked,
          reset: false,
          objects: [...changed.values()].filter((d) => !d.deleted).map(objectView),
          deleted: [...changed.values()].filter((d) => d.deleted).map((d) => d.id),
        };
        announce(at.module, change);
        return { ...change, rejected };
      });
    },

    async lock(tableId: string, user: AuthUser, locked: boolean) {
      const first = await hostOf(tableId, user);
      return holding(tableId, first.module, async (board, commit) => {
        const at = await hostOf(tableId, user);
        const seq = board.seq + 1;
        await commit({ seq, locked });
        const change: BoardChangeView = {
          tableId,
          seq,
          locked,
          reset: false,
          objects: [],
          deleted: [],
        };
        announce(at.module, change);
        return change;
      });
    },

    /** Removes everything on the board (hosts, also after the end). */
    async clear(tableId: string, user: AuthUser) {
      const first = await hostOf(tableId, user, true);
      return holding(tableId, first.module, async (board, commit) => {
        const at = await hostOf(tableId, user, true);
        const seq = board.seq + 1;
        // Without tableId, content or authorship the key is invisible to both snapshots and deltas.
        await objects.updateMany({ tableId, reserved: true }, [{ $project: { _id: 1 } }]);
        await objects.deleteMany({ tableId, reserved: { $ne: true } });
        await commit({ seq, resetSeq: seq });
        const change: BoardChangeView = {
          tableId,
          seq,
          locked: board.locked,
          reset: true,
          objects: [],
          deleted: [],
        };
        announce(at.module, change);
        return change;
      });
    },
  };
}

export type TableBoards = Awaited<ReturnType<typeof createTableBoards>>;

export function registerTableBoardRoutes(app: FastifyInstance, boards: TableBoards) {
  const params = z.object({ id: z.string().min(1).max(64) });
  const tableIdOf = (raw: unknown) => {
    const parsed = params.safeParse(raw);
    if (!parsed.success) throw new ApiError(404, "TABLE_NOT_FOUND", "没有找到这张桌。");
    return parsed.data.id;
  };

  app.get("/api/v1/tables/:id/board", async (req) => {
    const query = sinceQuerySchema.parse(req.query);
    return { data: await boards.get(tableIdOf(req.params), req.user!, query.since) };
  });
  app.post("/api/v1/tables/:id/board/ops", { bodyLimit: 2 * 1024 * 1024 }, async (req) => ({
    data: await boards.apply(tableIdOf(req.params), req.user!, boardOpsSchema.parse(req.body)),
  }));
  app.put("/api/v1/tables/:id/board/lock", async (req) => ({
    data: await boards.lock(
      tableIdOf(req.params),
      req.user!,
      boardLockSchema.parse(req.body).locked,
    ),
  }));
  app.delete("/api/v1/tables/:id/board", async (req) => ({
    data: await boards.clear(tableIdOf(req.params), req.user!),
  }));
}
