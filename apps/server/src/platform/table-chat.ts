import { createHash, randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { MongoServerError, type Db } from "mongodb";
import { z } from "zod";
import type { ModuleAccounts } from "../sdk/index.js";
import type { AuthUser } from "./accounts.js";
import type { DiceRollDoc, DiceService, TableLogReader } from "./dice/index.js";
import { ApiError } from "./errors.js";
import type { TableAudience } from "./realtime.js";
import {
  channelBody,
  channelFilter,
  channelQuery,
  channelView,
  currentChannel,
  channelFields,
  readerFilter,
  seesChannel,
  type SceneChat,
  type ChannelFields,
  type SceneTag,
} from "./scene-chat.js";
import { messageJournal, type AdmittedMessage } from "./message-journal.js";
import type { TableAccess, TableService } from "./tables.js";

// The platform's table chat and roll log, independent of table ownership. A
// message is first admitted on the table or its projection (message-journal.ts: in one write,
// only while the table is open and its author seated) and then published to `tableMessages`; an
// end publishes what was admitted before it takes effect. Rolls stay where the dice service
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
  /** The post that admitted it (see `AdmittedMessage.attempt`). Never returned. */
  attempt?: string;
  /** A replayable system message whose dispatch has not been marked complete. */
  _systemPushPending?: true;
  /** Only this user can see a direct bot command or private reply. */
  privateTo?: string;
  /** Module-owned public message consumer UUIDs that have acknowledged this post. */
  consumedBy?: string[];
  bridgeCommand?: true;
} & ChannelFields;

/**
 * The id of a post with an operation id: the same for every copy of the post, so copies admit,
 * publish and replay one message. A UUID (version 8) made from the table, author and operation.
 */
export function messageIdOf(tableId: string, authorId: string, operationId: string) {
  const h = createHash("sha256").update(`${tableId}:${authorId}:${operationId}`).digest("hex");
  const variant = ((parseInt(h[16], 16) & 3) | 8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

// Only the literal first character can opt a message into bot handling.
// Do not search prose, strip leading whitespace or normalize full-width punctuation.
const dicePrefix = /^[/.\\]/u;
export const postMessageSchema = z
  .object({
    text: z
      .string()
      .min(1)
      .max(2000)
      .refine((v) => v.trim().length > 0),
    operationId: z.uuid().optional(),
    botPrivate: z.boolean().optional(),
    // Said in the channel of a scene or faction of the table's map, instead of to the whole table.
    ...channelBody,
  })
  .strict();
export const tablePageSchema = z
  .object({
    before: z.uuid().optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
    ...channelQuery,
  })
  .strict();
export const tableChatRequestSchemas = { "POST /tables/{id}/messages": postMessageSchema };

type RollView = Awaited<ReturnType<DiceService["views"]>>[number];
type Item = { createdAt: Date; id: string; view: TableMessageView };
export type TableMessageView = {
  id: string;
  tableId: string;
  kind: "text" | "system" | "roll";
  botPrivate: boolean;
  authorId: string | null;
  authorName: string | null;
  text: string | null;
  roll: RollView | null;
  /** The scene or the faction it was said to; both null for the whole table. */
  scene: SceneTag | null;
  faction: string | null;
  createdAt: Date;
};

const messageView = (m: TableMessageDoc, names: Map<string, string>): TableMessageView => ({
  id: m._id,
  tableId: m.tableId,
  kind: m.kind,
  botPrivate: !!m.privateTo,
  authorId: m.authorId,
  authorName: m.authorId ? (names.get(m.authorId) ?? "") : null,
  text: m.text,
  roll: null,
  ...channelView(m),
  createdAt: m.createdAt,
});
const rollItem = (tableId: string, roll: RollView, names: Map<string, string>) => ({
  id: roll.id,
  tableId,
  kind: "roll" as const,
  botPrivate: false,
  authorId: roll.actorId,
  authorName: names.get(roll.actorId) ?? "",
  text: null,
  roll,
  scene: roll.scene,
  faction: roll.faction,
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
    scenes: SceneChat;
    botActive: (module: string, tableId: string) => Promise<boolean>;
    accounts: ModuleAccounts;
    /** "on": the module runs and uses the platform's chat; "off": it does not; "down": not running. */
    chat(module: string): "on" | "off" | "down";
    generic(module: string): boolean;
    /** Admits a message on its table (generic-tables.ts `admitMessage`). */
    admit(message: AdmittedMessage): Promise<boolean>;
    /**
     * Publishes the table's admitted messages (generic-tables.ts `settleMessagesSoon`): never
     * throws; a failure is retried in the background.
     */
    settle(module: string, tableId: string): Promise<void>;
    /** An admitted message not published yet. */
    admitted(tableId: string, id: string): Promise<AdmittedMessage | null>;
    push(
      module: string,
      tableId: string,
      audience: TableAudience,
      event: string,
      payload: unknown,
      onFailure?: "log" | "throw",
    ): Promise<void>;
    log(err: unknown, message: string): void;
  },
) {
  const messages = db.collection<TableMessageDoc>("tableMessages");
  await Promise.all([
    messages.createIndex({ tableId: 1, createdAt: -1, _id: -1 }),
    messages.createIndex(
      { tableId: 1, module: 1, createdAt: 1, _id: 1 },
      { partialFilterExpression: { bridgeCommand: true } },
    ),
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
        "这张桌所属的规则模块未启用平台的桌内聊天。",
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
      reader: {
        ...(await deps.scenes.reader(tableId, {
          id: user.id,
          secrets: at.access.secrets,
          ended: at.table.status === "ended",
        })),
        viewer: at.access.viewer,
      },
    };
  }
  const visibleMessagesTo = (userId: string) => ({
    $or: [{ privateTo: { $exists: false } }, { privateTo: userId }],
  });
  const cursor = () => new ApiError(400, "TABLE_CURSOR", "翻页位置不是这张桌上你能看到的记录。");
  /** A roll the reader may see, as the roll log decides. */
  const sees = (roll: DiceRollDoc, reader: TableLogReader) =>
    seesChannel(roll, reader) &&
    (roll.actorId === reader.id ||
      (roll.visibility === "table" && reader.viewer) ||
      (roll.visibility === "hosts" && reader.secrets));

  /** Pushes a view to everyone who may read it, by the rule at the top of this file. */
  async function announce(
    module: string,
    tableId: string,
    view: TableMessageView,
    said: ChannelFields & { privateTo?: string },
  ) {
    const roll = view.roll;
    const send = (audience: TableAudience) =>
      deps.push(module, tableId, audience, "table:message", view);
    if (said.privateTo) return send({ users: [said.privateTo] });
    if (!roll || roll.visibility === "table") {
      for (const audience of await deps.scenes.audiences(tableId, said)) await send(audience);
      return;
    }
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

  const systemDispatches = new Map<string, Promise<void>>();

  function dispatchPendingSystemMessage(stored: TableMessageDoc, view: TableMessageView) {
    const underway = systemDispatches.get(stored._id);
    if (underway) return underway;

    const filter = { _id: stored._id, _systemPushPending: true as const };
    const dispatch = (async () => {
      // Old rows and completed retries have no marker. Check within the per-process single flight.
      if (!(await messages.findOne(filter, { projection: { _id: 1 } }))) return;
      for (const audience of stored.privateTo
        ? [{ users: [stored.privateTo] }]
        : await deps.scenes.audiences(stored.tableId, stored))
        await deps.push(stored.module, stored.tableId, audience, "table:message", view, "throw");
      // Clear only once dispatch succeeds. If clearing fails before writing, a replay can resend
      // this same ID; the history entry stays unique and clients merge it by ID.
      await messages.updateOne(filter, { $unset: { _systemPushPending: "" } });
    })().finally(() => systemDispatches.delete(stored._id));
    systemDispatches.set(stored._id, dispatch);
    return dispatch;
  }

  async function insertSystemMessage(doc: TableMessageDoc, replayable: boolean) {
    let stored = doc;
    try {
      await messages.insertOne(replayable ? { ...doc, _systemPushPending: true } : doc);
    } catch (error) {
      if (!replayable || !(error instanceof MongoServerError) || error.code !== 11000) throw error;
      // A previous attempt may have stored the message before its acknowledgement was lost.
      const existing = await messages.findOne({
        _id: doc._id,
        tableId: doc.tableId,
        module: doc.module,
        kind: "system",
        authorId: null,
        ...(doc.privateTo ? { privateTo: doc.privateTo } : { privateTo: { $exists: false } }),
      });
      if (!existing || existing.text !== doc.text) throw error;
      stored = existing;
    }
    const view = messageView(stored, new Map());
    if (replayable) await dispatchPendingSystemMessage(stored, view);
    else
      void announce(stored.module, stored.tableId, view, stored).catch((err) =>
        deps.log(err, "Could not push a table message"),
      );
    return view;
  }

  /**
   * Puts an admitted message into the chat and pushes it, once: a message already there is left
   * as it is and not pushed again.
   */
  async function publish(message: AdmittedMessage) {
    const { _id, ...fields } = message;
    const command = message.kind === "text" && dicePrefix.test(message.text);
    const published = command ? { ...fields, bridgeCommand: true as const } : fields;
    const written = await messages.updateOne(
      { _id },
      { $setOnInsert: published },
      { upsert: true },
    );
    if (!written.upsertedCount || deps.chat(message.module) !== "on") return;
    const view = messageView(message, await names([message.authorId]));
    void announce(message.module, message.tableId, view, message).catch((err) =>
      deps.log(err, "Could not push a table message"),
    );
  }

  const own = messageJournal(db, deps.tables.collection.collectionName, publish);
  return {
    collection: messages,
    settleOwn: own.settleMessages,
    async recoverOwn() {
      const pending = deps.tables.collection.find(
        { "_messages.0": { $exists: true } },
        { projection: { _id: 1, module: 1 } },
      );
      for await (const doc of pending) {
        if (deps.chat(doc.module) === "on") {
          await own
            .settleMessages(doc._id)
            .catch((err) => deps.log(err, `Could not recover messages of table ${doc._id}`));
        }
      }
    },
    /** A page of the table's chat, messages and rolls, oldest first; `more` if older ones follow. */
    async list(tableId: string, user: AuthUser, page: z.infer<typeof tablePageSchema>) {
      const { module, reader } = await readerAt(tableId, user);
      let before: { createdAt: Date; id: string } | undefined;
      if (page.before) {
        const message = await messages.findOne({
          _id: page.before,
          tableId,
          $and: [visibleMessagesTo(user.id), readerFilter(reader)],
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
            $and: [
              visibleMessagesTo(user.id),
              readerFilter(reader),
              channelFilter(page),
              ...(before
                ? [
                    {
                      $or: [
                        { createdAt: { $lt: before.createdAt } },
                        { createdAt: before.createdAt, _id: { $lt: before.id } },
                      ],
                    },
                  ]
                : []),
            ],
          })
          .sort({ createdAt: -1, _id: -1 })
          .limit(page.limit + 1)
          .toArray(),
        deps.dice.tableLog(module, tableId, reader, { ...page, before }),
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
      const log = await deps.dice.tableLog(module, tableId, reader, { ...page, before });
      return { items: log.rolls.reverse(), more: log.more };
    },
    /** Earliest unacknowledged command addressed to the bot, including late publication after a restart. */
    async nextBridgePost(moduleId: string, tableId: string, consumer: string, since: Date) {
      const seats = await deps.tables.seats(tableId);
      if (
        seats?.module !== moduleId ||
        seats.table.status === "ended" ||
        deps.chat(moduleId) !== "on"
      )
        return null;
      const message = await messages.findOne(
        {
          tableId,
          module: moduleId,
          kind: "text",
          authorId: { $ne: null },
          bridgeCommand: true,
          text: dicePrefix,
          consumedBy: { $ne: `${moduleId}:${consumer}` },
          createdAt: { $gte: since },
        },
        { sort: { createdAt: 1, _id: 1 } },
      );
      if (!message?.authorId) return null;
      const { authorId, text, createdAt, _id: id } = message;
      return {
        id,
        tableId,
        authorId,
        authorName: (await names([authorId])).get(authorId) ?? "",
        text,
        ...channelFields(message),
        direct: !!message.privateTo,
        createdAt,
      };
    },
    async acknowledgePublicMessage(
      moduleId: string,
      tableId: string,
      messageId: string,
      consumer: string,
    ) {
      z.uuid().parse(consumer);
      const seats = await deps.tables.seats(tableId);
      if (seats?.module !== moduleId || deps.chat(moduleId) !== "on")
        throw new Error("Public message acknowledgement requires the module's own table chat");
      await messages.updateOne(
        {
          _id: messageId,
          tableId,
          module: moduleId,
          kind: "text",
          authorId: { $ne: null },
        },
        { $addToSet: { consumedBy: `${moduleId}:${consumer}` } },
      );
    },
    /**
     * Posts a host's or player's message while the table has not ended. On the generic flow it is admitted on the
     * table in one write that requires the table open and the author seated, then published; an
     * end publishes every admitted message before it takes effect, so none appears after it. A
     * copy of a post (the same `operationId`) answers with the first copy's message, also after
     * the end, for anyone who may still read the table.
     */
    async post(tableId: string, user: AuthUser, body: z.infer<typeof postMessageSchema>) {
      const { module, table, access } = await seat(tableId, user);
      const generic = deps.generic(module);
      const admitted = generic ? deps.admitted : own.admittedMessage;
      const settle = () => (generic ? deps.settle(module, tableId) : own.settleMessages(tableId));
      const names = new Map([[user.id, user.displayName]]);
      const refusal = (status: string, at: TableAccess | null) =>
        !at || (!at.host && !at.member)
          ? new ApiError(403, "TABLE_CHAT_FORBIDDEN", "只有这张桌的主持人和玩家可以发言。")
          : status === "ended"
            ? new ApiError(409, "TABLE_ENDED", "这张桌已经结束。")
            : null;
      const id = body.operationId ? messageIdOf(tableId, user.id, body.operationId) : randomUUID();
      /** The operation was used to say something else, or somewhere else. */
      const other = (m: { text: string; privateTo?: string } & ChannelFields) =>
        !!m.privateTo !== !!body.botPrivate ||
        m.text !== body.text ||
        m.scene?.id !== body.scene ||
        m.faction !== body.faction;
      const conflict = () =>
        new ApiError(409, "TABLE_OPERATION_CONFLICT", "该操作编号已用于另一项请求。");
      // The message of this post's operation as the chat has it: published, or admitted and not
      // published yet, which is published first so the history has what the answer says.
      // A message is put into the chat before it leaves the table, so a look at the chat, then
      // the table, then the chat again finds it wherever it is just then.
      const look = async () =>
        (await messages.findOne({ _id: id })) ??
        (await admitted(tableId, id)) ??
        (await messages.findOne({ _id: id }));
      const final = async () => {
        const stored = await messages.findOne({ _id: id });
        if (stored) return stored;
        // Not on the table either: published between the two looks.
        if (!(await admitted(tableId, id))) return messages.findOne({ _id: id });
        await settle();
        return look();
      };
      const replay = async () => {
        if (!body.operationId) return null;
        const prior = await final();
        if (!prior) return null;
        if (other(prior)) throw conflict();
        return { view: messageView(prior, names), created: false };
      };
      if (access.viewer) {
        const prior = await replay();
        if (prior) return prior;
      }
      const refused = refusal(table.status, access);
      if (refused) throw refused;
      if (body.botPrivate && (body.scene || body.faction))
        throw new ApiError(400, "DICE_BRIDGE_TARGET", "私聊骰娘不能同时指定场景或阵营。");
      if (body.botPrivate && !(await deps.botActive(module, tableId)))
        throw new ApiError(409, "DICE_BRIDGE_OFF", "本桌没有启用外部骰娘，私聊没有发出。");
      if (body.botPrivate && !dicePrefix.test(body.text))
        throw new ApiError(
          400,
          "DICE_BRIDGE_PREFIX",
          "私聊骰娘的指令必须以半角斜杠、点或反斜杠开头。",
        );
      const said = await deps.scenes.tag(tableId, user, body);
      const message: AdmittedMessage = {
        _id: id,
        tableId,
        module,
        authorId: user.id,
        kind: "text",
        text: body.text,
        ...(body.operationId ? { operationId: body.operationId } : {}),
        ...said,
        ...(body.botPrivate ? { privateTo: user.id } : {}),
        createdAt: new Date(),
        attempt: randomUUID(),
      };
      if (!generic) {
        // Do not authorize from a possibly stale synchronized projection alone.
        const now = await seat(tableId, user);
        const denied = refusal(now.table.status, now.module === module ? now.access : null);
        if (denied) throw denied;
      }
      const admit = generic ? deps.admit : own.admitMessage;
      if (!(await admit(message))) {
        // A copy was admitted first, or the table ended or the author lost the seat meanwhile.
        const prior = await replay();
        if (prior) return prior;
        const seats = await deps.tables.seats(tableId);
        throw (
          refusal(
            seats?.table.status ?? "ended",
            seats?.module === module ? seats.of(user) : null,
          ) ?? new ApiError(409, "TABLE_BUSY", "这张桌正在变化，请稍后重试。")
        );
      }
      // Admitted, so final: published now, or else by a retry, the end, the next post or the
      // next start. Which copy's message the chat keeps decides the answer: this post's (201),
      // another copy's with the same text (200), or another copy's with other text (409).
      await settle();
      const kept = await final();
      if (!kept || kept.attempt === message.attempt)
        return { view: messageView(message, names), created: true };
      if (other(kept)) throw conflict();
      return { view: messageView(kept, names), created: false };
    },
    publish,
    /** A module's own system message at one of its tables (`ctx.chat.system`). */
    async system(moduleId: string, tableId: string, text: string, operationId?: string) {
      const body = z.string().trim().min(1).max(2000).safeParse(text);
      if (!body.success) throw new Error("A system message has 1 to 2000 characters");
      if (deps.chat(moduleId) !== "on")
        throw new Error(`Module ${moduleId} does not use the platform's table chat`);
      const seats = await deps.tables.seats(tableId);
      if (seats?.module !== moduleId)
        throw new Error(`Module ${moduleId} may post only at its own tables`);
      const operation = z.uuid().optional().parse(operationId);
      return insertSystemMessage(
        {
          _id: operation ? messageIdOf(tableId, `system:${moduleId}`, operation) : randomUUID(),
          tableId,
          module: moduleId,
          authorId: null,
          kind: "system",
          text: body.data,
          ...currentChannel(tableId),
          createdAt: new Date(),
        },
        operation !== undefined,
      );
    },
    /** Stores and pushes one replay-safe response to exactly its triggering table reader. */
    async privateSystem(
      moduleId: string,
      tableId: string,
      userId: string,
      text: string,
      operationId: string,
    ) {
      const body = z.string().trim().min(1).max(2000).safeParse(text);
      if (!body.success) throw new Error("A private system message has 1 to 2000 characters");
      if (deps.chat(moduleId) !== "on")
        throw new Error(`Module ${moduleId} does not use the platform's table chat`);
      const seats = await deps.tables.seats(tableId);
      if (seats?.module !== moduleId)
        throw new Error(`Module ${moduleId} may post only at its own tables`);
      const account = await deps.accounts.get(userId);
      if (!account || !seats.of({ ...account, email: "" }).viewer)
        throw new ApiError(403, "TABLE_CHAT_RECIPIENT_GONE", "收件人当前不能查看这张桌。");
      const operation = z.uuid().parse(operationId);
      const privateOperation = `private:${userId}:${operation}`;
      return insertSystemMessage(
        {
          _id: messageIdOf(tableId, `system:${moduleId}:${userId}`, operation),
          tableId,
          module: moduleId,
          authorId: null,
          kind: "system",
          text: body.data,
          createdAt: new Date(),
          operationId: privateOperation,
          privateTo: userId,
        },
        true,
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
          await announce(roll.module, tableId, rollItem(tableId, view, people), roll);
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
