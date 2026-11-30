import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { MongoServerError, type Db } from "mongodb";
import { z } from "zod";
import type { ModuleAccounts } from "../sdk/index.js";
import type { AuthUser } from "./accounts.js";
import type { DiceRollDoc, DiceService, TableLogReader } from "./dice/index.js";
import { ApiError } from "./errors.js";
import type { TableAudience } from "./realtime.js";
import type { TableAccess, TableService } from "./tables.js";

// The platform's table chat and roll log, for the tables of modules that use them (the generic
// flow, or `tables.chat`). Messages are kept in `tableMessages`; rolls stay where the dice service
// records them and appear in the chat by their dice visibility, the same rule as
// `GET /dice/rolls/{id}` for these modules:
// - `table`: everyone who may read the table (its hosts, its players, platform GMs observing);
// - `hosts`: those who may read its secrets (its hosts, platform GMs who never played there);
// - `private`: only the roller.
// The roller always reads their own rolls. New messages and rolls are pushed as views on the
// table's channel (`table:message`) to exactly these readers.
//
// Triangle Agency and CoC7 keep their own chats. Their rolls are not listed here: their message
// visibility is not carried by their dice records (a CoC7 keeper-only roll is recorded `table`).

export type TableMessageDoc = {
  _id: string;
  tableId: string;
  module: string;
  /** Null for a module's system message. */
  authorId: string | null;
  kind: "text" | "system";
  text: string;
  /** The author's operation id, for replays of the post. */
  operationId?: string;
  createdAt: Date;
  /**
   * Set while a post is stored but not yet accepted: nobody reads it until the post has seen the
   * table still open and its author still seated. One a stop left behind expires.
   */
  pendingAt?: Date;
};

export const postMessageSchema = z
  .object({ text: z.string().trim().min(1).max(2000), operationId: z.uuid().optional() })
  .strict();
export const tablePageSchema = z
  .object({
    before: z.uuid().optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict();
export const tableChatRequestSchemas = { "POST /tables/{id}/messages": postMessageSchema };

type RollView = Awaited<ReturnType<DiceService["views"]>>[number];
type Item = { createdAt: Date; id: string; view: TableMessageView };
export type TableMessageView = {
  id: string;
  tableId: string;
  kind: "text" | "system" | "roll";
  authorId: string | null;
  authorName: string | null;
  text: string | null;
  roll: RollView | null;
  createdAt: Date;
};

const messageView = (m: TableMessageDoc, names: Map<string, string>): TableMessageView => ({
  id: m._id,
  tableId: m.tableId,
  kind: m.kind,
  authorId: m.authorId,
  authorName: m.authorId ? (names.get(m.authorId) ?? "") : null,
  text: m.text,
  roll: null,
  createdAt: m.createdAt,
});
const rollItem = (tableId: string, roll: RollView, names: Map<string, string>) => ({
  id: roll.id,
  tableId,
  kind: "roll" as const,
  authorId: roll.actorId,
  authorName: names.get(roll.actorId) ?? "",
  text: null,
  roll,
  createdAt: roll.createdAt,
});
/** Newest first: by time, then id (the order both collections are read in). */
const newestFirst = (a: Item, b: Item) =>
  b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);

export type TableChat = Awaited<ReturnType<typeof createTableChat>>;

export async function createTableChat(
  db: Db,
  deps: {
    tables: TableService;
    dice: DiceService;
    accounts: ModuleAccounts;
    /** "on": the module runs and uses the platform's chat; "off": it does not; "down": not running. */
    chat(module: string): "on" | "off" | "down";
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
  const messages = db.collection<TableMessageDoc>("tableMessages");
  await Promise.all([
    messages.createIndex({ tableId: 1, createdAt: -1, _id: -1 }),
    messages.createIndex({ pendingAt: 1 }, { expireAfterSeconds: 600 }),
    messages.createIndex(
      { tableId: 1, authorId: 1, operationId: 1 },
      { unique: true, partialFilterExpression: { operationId: { $exists: true } } },
    ),
  ]);
  async function names(ids: (string | null)[]) {
    const wanted = [...new Set(ids.filter((id): id is string => !!id))];
    const accounts = wanted.length ? await deps.accounts.find(wanted) : [];
    return new Map(accounts.map((a) => [a.id, a.displayName]));
  }

  /** The table, its module and the caller's access; 404 or 503 when there is no chat there. */
  async function seat(tableId: string, user: AuthUser) {
    const record = await deps.tables.get(tableId);
    if (!record) throw new ApiError(404, "TABLE_NOT_FOUND", "没有找到这张桌。");
    const chat = deps.chat(record.module);
    if (chat === "down")
      throw new ApiError(503, "TABLE_UNAVAILABLE", "这张桌所属的规则模块暂不可用。");
    if (chat === "off")
      throw new ApiError(
        404,
        "TABLE_CHAT_UNSUPPORTED",
        "这张桌所属的规则模块使用自己的聊天，不使用平台的桌内聊天。",
      );
    const seats = await deps.tables.seats(tableId);
    if (!seats) throw new ApiError(404, "TABLE_NOT_FOUND", "没有找到这张桌。");
    return { module: seats.module, table: seats.table, access: seats.of(user) };
  }
  async function readerAt(tableId: string, user: AuthUser) {
    const at = await seat(tableId, user);
    if (!at.access.viewer)
      throw new ApiError(
        403,
        "TABLE_READ_FORBIDDEN",
        "只有这张桌的主持人、玩家和旁观的平台 GM 可以查看它的记录。",
      );
    return {
      ...at,
      reader: { id: user.id, viewer: at.access.viewer, secrets: at.access.secrets },
    };
  }
  const cursor = () => new ApiError(400, "TABLE_CURSOR", "翻页位置不是这张桌上你能看到的记录。");
  /** A roll the reader may see, as the roll log decides. */
  const sees = (roll: DiceRollDoc, reader: TableLogReader) =>
    roll.actorId === reader.id ||
    (roll.visibility === "table" && reader.viewer) ||
    (roll.visibility === "hosts" && reader.secrets);

  /** Pushes a view to everyone who may read it, by the rule at the top of this file. */
  async function announce(module: string, tableId: string, view: TableMessageView) {
    const roll = view.roll;
    const send = (audience: TableAudience) =>
      deps.push(module, tableId, audience, "table:message", view);
    if (!roll || roll.visibility === "table") return send("table");
    if (roll.visibility === "private") return send({ users: [roll.actorId] });
    // Hosts' rolls: those who may read secrets, and the roller if they are not one of them.
    await send("secrets");
    const [seats, actor] = await Promise.all([
      deps.tables.seats(tableId),
      deps.accounts.get(roll.actorId),
    ]);
    const secrets = !!seats && !!actor && seats.of({ ...actor, email: "" }).secrets;
    if (!secrets) await send({ users: [roll.actorId] });
  }

  async function insert(doc: TableMessageDoc, author: AuthUser | null) {
    await messages.insertOne(doc);
    const view = messageView(doc, new Map(author ? [[author.id, author.displayName]] : []));
    void announce(doc.module, doc.tableId, view).catch((err) =>
      deps.log(err, "Could not push a table message"),
    );
    return view;
  }

  return {
    collection: messages,
    /** A page of the table's chat, messages and rolls, oldest first; `more` if older ones follow. */
    async list(tableId: string, user: AuthUser, page: z.infer<typeof tablePageSchema>) {
      const { module, reader } = await readerAt(tableId, user);
      let before: { createdAt: Date; id: string } | undefined;
      if (page.before) {
        const message = await messages.findOne({
          _id: page.before,
          tableId,
          pendingAt: { $exists: false },
        });
        const roll = message
          ? null
          : await deps.dice
              .tableRoll(module, tableId, page.before)
              .then((r) => (r && sees(r, reader) ? r : null));
        const at = message ?? roll;
        if (!at) throw cursor();
        before = { createdAt: at.createdAt, id: at._id };
      }
      const [own, rolls] = await Promise.all([
        messages
          .find({
            tableId,
            pendingAt: { $exists: false },
            ...(before
              ? {
                  $or: [
                    { createdAt: { $lt: before.createdAt } },
                    { createdAt: before.createdAt, _id: { $lt: before.id } },
                  ],
                }
              : {}),
          })
          .sort({ createdAt: -1, _id: -1 })
          .limit(page.limit + 1)
          .toArray(),
        deps.dice.tableLog(module, tableId, reader, { before, limit: page.limit }),
      ]);
      const people = await names([
        ...own.map((m) => m.authorId),
        ...rolls.rolls.map((r) => r.actorId),
      ]);
      const items: Item[] = [
        ...own.map((m) => ({ createdAt: m.createdAt, id: m._id, view: messageView(m, people) })),
        ...rolls.rolls.map((r) => ({
          createdAt: r.createdAt,
          id: r.id,
          view: rollItem(tableId, r, people),
        })),
      ].sort(newestFirst);
      return {
        items: items
          .slice(0, page.limit)
          .reverse()
          .map((i) => i.view),
        more: items.length > page.limit || rolls.more,
      };
    },
    /** A page of the table's rolls alone, oldest first; `more` if older ones follow. */
    async rolls(tableId: string, user: AuthUser, page: z.infer<typeof tablePageSchema>) {
      const { module, reader } = await readerAt(tableId, user);
      let before: { createdAt: Date; id: string } | undefined;
      if (page.before) {
        const roll = await deps.dice.tableRoll(module, tableId, page.before);
        if (!roll || !sees(roll, reader)) throw cursor();
        before = { createdAt: roll.createdAt, id: roll._id };
      }
      const log = await deps.dice.tableLog(module, tableId, reader, { before, limit: page.limit });
      return { items: log.rolls.reverse(), more: log.more };
    },
    /**
     * Posts a host's or player's message while the table has not ended. The message is stored
     * first and accepted only if, once stored, the table is still open and its author still hosts
     * or plays there: a post that an end, a leave or a hand-over overtook is withdrawn and refused,
     * never read or pushed.
     */
    async post(tableId: string, user: AuthUser, body: z.infer<typeof postMessageSchema>) {
      const { module, table, access } = await seat(tableId, user);
      const refusal = (status: string, at: TableAccess | null) =>
        !at || (!at.host && !at.member)
          ? new ApiError(403, "TABLE_CHAT_FORBIDDEN", "只有这张桌的主持人和玩家可以发言。")
          : status === "ended"
            ? new ApiError(409, "TABLE_ENDED", "这张桌已经结束。")
            : null;
      const refused = refusal(table.status, access);
      if (refused) throw refused;
      const names = new Map([[user.id, user.displayName]]);
      // A copy of this post: its first copy's message, once that one is accepted.
      const replay = async () => {
        for (let step = 0; step < 30; step++) {
          const prior =
            body.operationId &&
            (await messages.findOne({ tableId, authorId: user.id, operationId: body.operationId }));
          if (!prior) return null;
          if (prior.text !== body.text)
            throw new ApiError(409, "TABLE_OPERATION_CONFLICT", "该操作编号已用于另一项请求。");
          if (!prior.pendingAt) return { view: messageView(prior, names), created: false };
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        throw new ApiError(409, "TABLE_BUSY", "这张桌正在变化，请稍后重试。");
      };
      const prior = await replay();
      if (prior) return prior;
      const now = new Date();
      const doc: TableMessageDoc = {
        _id: randomUUID(),
        tableId,
        module,
        authorId: user.id,
        kind: "text",
        text: body.text,
        ...(body.operationId ? { operationId: body.operationId } : {}),
        createdAt: now,
        pendingAt: now,
      };
      try {
        await messages.insertOne(doc);
      } catch (error) {
        if (body.operationId && error instanceof MongoServerError && error.code === 11000) {
          const replayed = await replay();
          if (replayed) return replayed;
        }
        throw error;
      }
      let accepted = false;
      try {
        const seats = await deps.tables.seats(tableId);
        const at = seats?.module === module ? seats.of(user) : null;
        const late = refusal(seats?.table.status ?? "ended", at);
        if (late) throw late;
        await messages.updateOne({ _id: doc._id }, { $unset: { pendingAt: "" } });
        accepted = true;
      } finally {
        if (!accepted) await messages.deleteOne({ _id: doc._id, pendingAt: { $exists: true } });
      }
      const { pendingAt: _pending, ...stored } = doc;
      const view = messageView(stored, names);
      void announce(module, tableId, view).catch((err) =>
        deps.log(err, "Could not push a table message"),
      );
      return { view, created: true };
    },
    /** A module's own system message at one of its tables (`ctx.chat.system`). */
    async system(moduleId: string, tableId: string, text: string) {
      const body = z.string().trim().min(1).max(2000).safeParse(text);
      if (!body.success) throw new Error("A system message has 1 to 2000 characters");
      if (deps.chat(moduleId) !== "on")
        throw new Error(`Module ${moduleId} does not use the platform's table chat`);
      const seats = await deps.tables.seats(tableId);
      if (seats?.module !== moduleId)
        throw new Error(`Module ${moduleId} may post only at its own tables`);
      await insert(
        {
          _id: randomUUID(),
          tableId,
          module: moduleId,
          authorId: null,
          kind: "system",
          text: body.data,
          createdAt: new Date(),
        },
        null,
      );
    },
    /** Pushes rolls just recorded at tables with the platform's chat to their readers. */
    rollsRecorded(rolls: readonly DiceRollDoc[]) {
      for (const roll of rolls) {
        const tableId = roll.tableId;
        if (!tableId || deps.chat(roll.module) !== "on") continue;
        void (async () => {
          const [view] = await deps.dice.views([roll]);
          const people = await names([roll.actorId]);
          await announce(roll.module, tableId, rollItem(tableId, view, people));
        })().catch((err) => deps.log(err, "Could not push a table roll"));
      }
    },
  };
}

const tableId = (params: unknown) => {
  const parsed = z.object({ id: z.uuid() }).safeParse(params);
  if (!parsed.success) throw new ApiError(404, "TABLE_NOT_FOUND", "没有找到这张桌。");
  return parsed.data.id;
};

export function registerTableChatRoutes(app: FastifyInstance, chat: TableChat) {
  app.get("/api/v1/tables/:id/messages", async (req) => ({
    data: await chat.list(tableId(req.params), req.user, tablePageSchema.parse(req.query ?? {})),
  }));
  app.post("/api/v1/tables/:id/messages", async (req, reply) => {
    const id = tableId(req.params);
    const { view, created } = await chat.post(id, req.user, postMessageSchema.parse(req.body));
    return reply.code(created ? 201 : 200).send({ data: view });
  });
  app.get("/api/v1/tables/:id/rolls", async (req) => ({
    data: await chat.rolls(tableId(req.params), req.user, tablePageSchema.parse(req.query ?? {})),
  }));
}
