// SPDX-License-Identifier: MIT
import { inChannel } from "./scene-chat.js";
import { bridgeSheets, type SheetPlan } from "./dice-bridge-sheets.js";
import type { ModuleBridgeChat, ModuleBridgeMessage, ModuleContext } from "../sdk/index.js";
import { createHash, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
  ApiError,
  arr,
  bool,
  date,
  en,
  isPlatformGm,
  nullable,
  obj,
  ref,
  str,
  type AuthUser,
  type ModuleAccounts,
  type ModuleContract,
} from "../sdk/index.js";
import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { Db } from "mongodb";
import type { TableService } from "./tables.js";
import type { TableChat } from "./table-chat.js";
type PublicTableMessage = ModuleBridgeMessage;

const id = z.string().regex(/^[A-Za-z0-9_-]{16,80}$/);
const manifest = z
  .object({
    format: z.literal("agencyos.dice-connection/v1"),
    mode: z.enum(["standalone", "onebot"]).default("standalone"),
    name: z.string().trim().min(1).max(80),
    bridgeId: id,
    bridgeToken: z.string().regex(/^[A-Za-z0-9_-]{43,100}$/),
  })
  .strict();
const importBody = z.object({ package: manifest, scope: z.enum(["personal", "global"]) }).strict();
const editBot = z
  .object({ name: manifest.shape.name, description: z.string().trim().max(200) })
  .strict();
const bindBody = z.object({ botId: id.nullable() }).strict();
const syncBody = z.object({}).strict();
const outputSchema = z
  .object({ visibility: z.enum(["table", "private"]), text: z.string().trim().min(1).max(2000) })
  .strict();
const resultBody = z
  .object({
    requestId: z.uuid(),
    outputs: z.array(outputSchema).max(32),
    sheetOk: z.boolean().optional(),
  })
  .strict();
type Output = z.infer<typeof outputSchema>;
type Bot = {
  _id: string;
  mode: "standalone" | "onebot";
  name: string;
  description?: string;
  ownerId: string;
  scope: "personal" | "global";
  tokenHash: string;
  personalSlot?: number;
  createdAt: Date;
  supportsSheets?: boolean;
  lastSeenAt?: Date;
  revokedAt?: Date;
};
type Binding = {
  _id: string;
  module: string;
  botId: string | null;
  generation: string;
  createdBy: string;
  createdAt: Date;

  pending?: string;
  pendingMessageId?: string;
  polledAt: Date;
};
type Job = {
  _id: string;
  botId: string;
  tableId: string;
  generation: string;
  message: PublicTableMessage;
  sheet?: SheetPlan;
  sheetOk?: boolean;
  cancelled?: boolean;
  outputs?: Output[];
  completed?: boolean;
};
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
function uuid(value: string) {
  const h = hash(value);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
const botView = (b: Bot) => ({
  id: b._id,
  name: b.name,
  description: b.description ?? "",
  mode: b.mode,
  ownerId: b.ownerId,
  scope: b.scope,
  createdAt: b.createdAt,
  lastSeenAt: b.lastSeenAt ?? null,
});

const bridgeHeader = {
  name: "X-Dice-Bridge-Token",
  in: "header",
  required: true,
  schema: str,
  description: "Connector credential. Never send a player session.",
};
export const bridgeRequests = {
  "POST /dice-bridge/bots": importBody,
  "PATCH /dice-bridge/bots/{botId}": editBot,
  "PUT /dice-bridge/tables/{tableId}/bot": bindBody,
  "POST /dice-bridge/tables/{tableId}/sheet": syncBody,
  "POST /dice-bridge/bridges/{bridgeId}/result": resultBody,
};
export const bridgeContract: ModuleContract = {
  schemas: {
    DiceChatBot: obj(
      {
        id: str,
        name: str,
        description: str,
        mode: en("standalone", "onebot"),
        ownerId: str,
        scope: en("personal", "global"),
        createdAt: date,
        lastSeenAt: nullable(date),
      },
      ["id", "name", "description", "mode", "ownerId", "scope", "createdAt", "lastSeenAt"],
    ),
    DiceChatBotSelection: obj({ bot: nullable(ref("DiceChatBot")) }, ["bot"]),
    DiceChatBotInbox: obj(
      {
        message: nullable(
          obj(
            {
              requestId: str,
              virtualUser: str,
              virtualGroup: nullable(str),
              sheetCommands: arr(str),
              direct: bool,
              id: str,
              tableId: str,
              authorId: str,
              authorName: str,
              text: str,
              createdAt: date,
            },
            [
              "requestId",
              "id",
              "tableId",
              "authorId",
              "authorName",
              "text",
              "createdAt",
              "virtualGroup",
              "virtualUser",
              "direct",
            ],
          ),
        ),
      },
      ["message"],
    ),
  },
  routes: [
    {
      path: "/dice-bridge/bots",
      method: "get",
      summary: "List own and global Dice! bots",
      response: arr(ref("DiceChatBot")),
    },
    {
      path: "/dice-bridge/bots",
      method: "post",
      summary: "Import a Dice! connection package",
      schema: importBody,
      status: ["201"],
      response: ref("DiceChatBot"),
    },
    {
      path: "/dice-bridge/bots/{botId}",
      method: "patch",
      summary: "Update a personal or platform bot's display name and description",
      schema: editBot,
      response: ref("DiceChatBot"),
    },
    {
      path: "/dice-bridge/bots/{botId}",
      method: "delete",
      summary: "Revoke a Dice! bot",
      response: obj({ revoked: bool }, ["revoked"]),
    },
    {
      path: "/dice-bridge/tables/{tableId}/bot",
      method: "get",
      summary: "Get the selected table bot",
      response: ref("DiceChatBotSelection"),
    },
    {
      path: "/dice-bridge/tables/{tableId}/bot",
      method: "put",
      summary: "Select or disable a table bot",
      schema: bindBody,
      response: ref("DiceChatBotSelection"),
    },
    {
      path: "/dice-bridge/tables/{tableId}/sheet",
      method: "get",
      summary: "Get my check-field sync status, never the card values",
      response: obj(
        {
          state: en("off", "missing", "pending", "synced", "unsupported", "failed"),
          count: { type: "integer" },
        },
        ["state", "count"],
      ),
    },
    {
      path: "/dice-bridge/tables/{tableId}/sheet",
      method: "post",
      summary: "Resend my check fields before my next standalone command",
      schema: syncBody,
      response: obj({ pending: bool }, ["pending"]),
    },
    {
      path: "/dice-bridge/bridges/{bridgeId}/inbox",
      method: "get",
      public: true,
      parameters: [
        bridgeHeader,
        {
          name: "X-Dice-Bridge-Sheets",
          in: "header",
          schema: { type: "string", enum: ["1"] },
          description: "Process sheetCommands before the command and return sheetOk.",
        },
        {
          name: "X-Dice-Bridge-Channels",
          in: "header",
          schema: { type: "string", enum: ["1"] },
          description:
            "Required for private or scoped commands. Upgrade the connector on DICE_BRIDGE_UPGRADE.",
        },
      ],
      summary: "Poll channel commands and direct bot messages from bound tables",
      response: ref("DiceChatBotInbox"),
    },
    {
      path: "/dice-bridge/bridges/{bridgeId}/result",
      method: "post",
      public: true,
      parameters: [bridgeHeader],
      schema: resultBody,
      summary: "Commit immutable replies for the current request",
      response: obj({ accepted: bool }, ["accepted"]),
    },
    {
      path: "/dice-bridge/connector",
      method: "get",
      summary: "Download the standalone connector",
      rawResponse: {
        description: "Node.js connector",
        content: { "text/javascript": { schema: { type: "string" } } },
      },
    },
  ],
};

export async function registerDiceBridge(
  app: FastifyInstance,
  storage: Db,
  tables: TableService,
  accounts: ModuleAccounts,
  chat: TableChat,
  ready: (module: string) => boolean,
  platformChat: (module: string) => boolean,
) {
  const adapters = new Map<string, ModuleBridgeChat>();
  const sheets = bridgeSheets(storage);
  const enabled = (module: string) =>
    ready(module) && (platformChat(module) || adapters.has(module));
  const source = (module: string) => adapters.get(module) ?? chat;
  // Numbers are strings at the API boundary. The four-digit subchannel suffix is
  // scoped to a persistent virtual table. No player list or channel title leaves here.
  const identities = storage.collection<{ _id: string; scope: string; number: string }>(
    "diceBridgeIdentities",
  );
  await identities.createIndex({ scope: 1, number: 1 }, { unique: true });
  async function allocate(scope: string, key: string, limit: number, width: number) {
    const _id = JSON.stringify([scope, key]);
    const existing = await identities.findOne({ _id });
    if (existing) return existing.number;
    // Start at random and probe deterministically on collisions, including simultaneous first polls.
    let candidate =
      limit === 1e15 ? randomInt(1e8, 1e9) * 1e6 + randomInt(1e6) : randomInt(1, limit);
    for (let tries = 0; tries < Math.min(limit - 1, 10000); tries++) {
      const number = String(candidate).padStart(width, "0");
      try {
        await identities.insertOne({ _id, scope, number });
        return number;
      } catch (error) {
        if ((error as { code?: number }).code !== 11000) throw error;
        const winner = await identities.findOne({ _id });
        if (winner) return winner.number;
        candidate = (candidate % (limit - 1)) + 1;
      }
    }
    throw new ApiError(409, "DICE_BRIDGE_ID_LIMIT", "虚拟频道编号已用尽。");
  }
  async function address(message: PublicTableMessage, cardId?: string) {
    const { tableId, authorId, scene, faction } = message;
    const virtualUser = await allocate(
      "user",
      JSON.stringify(cardId ? [tableId, authorId, cardId] : [tableId, authorId]),
      1e15,
      16,
    );
    if (message.direct) return { direct: true, virtualUser, virtualGroup: null };
    const table = await allocate("table", tableId, 100000, 5);
    const key = scene ? `scene:${scene.id}` : faction !== undefined ? `faction:${faction}` : null;
    const suffix = key ? await allocate(`channel:${tableId}`, key, 10000, 4) : "0000";
    return { direct: false, virtualUser, virtualGroup: table + suffix };
  }
  const bots = storage.collection<Bot>("diceBridgeBots");
  const bindings = storage.collection<Binding>("diceBridgeBindings");
  const jobs = storage.collection<Job>("diceBridgeJobs");
  await Promise.all([
    bots.createIndex({ ownerId: 1, scope: 1 }),
    bots.createIndex(
      { ownerId: 1, personalSlot: 1 },
      { unique: true, partialFilterExpression: { personalSlot: { $exists: true } } },
    ),
    bindings.createIndex({ botId: 1, polledAt: 1 }),
    jobs.createIndex({ botId: 1, tableId: 1 }),
  ]);
  // Serializes selection and result dispatch in the local server. Immutable jobs and
  // chat operation IDs also make replays safe across server restarts.
  const locks = new Map<string, Promise<unknown>>();
  async function serial<T>(key: string, run: () => Promise<T>): Promise<T> {
    const previous = locks.get(key) ?? Promise.resolve();
    const next = previous.catch(() => {}).then(run);
    locks.set(key, next);
    try {
      return await next;
    } finally {
      if (locks.get(key) === next) locks.delete(key);
    }
  }
  const stale = () =>
    new ApiError(409, "DICE_BRIDGE_STALE", "该桌已结束或已切换骰娘，旧请求已作废。");
  const denied = () => new ApiError(403, "DICE_BRIDGE_FORBIDDEN", "骰娘凭据或桌内权限无效。");
  async function tableAccess(tableId: string, user: AuthUser) {
    const seat = await tables.seats(tableId);
    if (!seat || !enabled(seat.module))
      throw new ApiError(404, "TABLE_NOT_FOUND", "没有找到这张桌。");
    const access = seat.of(user);
    if (!access.viewer) throw denied();
    return { seat, access };
  }
  async function selectable(userId: string, botId: string) {
    const bot = await bots.findOne({ _id: botId, revokedAt: { $exists: false } });
    if (!bot || (bot.scope === "personal" && bot.ownerId !== userId)) throw denied();
    if (bot.scope === "global") {
      const owner = await accounts.get(bot.ownerId);
      if (!owner || !isPlatformGm(owner)) throw denied();
    }
    return bot;
  }
  async function validateLaunch(module: string, userId: string, botId: string) {
    if (!enabled(module))
      throw new ApiError(400, "TABLE_DICE_BOT_UNSUPPORTED", "该模块不支持外部骰娘。");
    await selectable(userId, botId);
  }
  function bindingFor(module: string, createdBy: string, botId: string | null, createdAt: Date) {
    return { module, botId, generation: randomUUID(), createdBy, createdAt, polledAt: new Date(0) };
  }
  // The launch receipt can be replayed or recovered after a restart. Never
  // replace a selection explicitly changed by the host via the existing API.
  async function bindAtLaunch(
    tableId: string,
    module: string,
    userId: string,
    botId: string,
    createdAt: Date,
  ) {
    await bindings.updateOne(
      { _id: tableId },
      { $setOnInsert: bindingFor(module, userId, botId, createdAt) },
      { upsert: true },
    );
  }
  async function usable(binding: Binding, bot: Bot) {
    if (binding.botId !== bot._id || bot.revokedAt) return false;
    const seat = await tables.seats(binding._id);
    if (
      !seat ||
      seat.module !== binding.module ||
      !enabled(seat.module) ||
      seat.table.status === "ended"
    )
      return false;
    const owner = await accounts.get(bot.ownerId);
    if (!owner) return false;
    return bot.scope === "global" ? isPlatformGm(owner) : seat.of({ ...owner, email: "" }).host;
  }
  async function selected(tableId: string, module?: string) {
    const binding = await bindings.findOne({ _id: tableId });
    if (module && binding?.module !== module) return null;
    const bot = binding?.botId ? await bots.findOne({ _id: binding.botId }) : null;
    return binding && bot && (await usable(binding, bot)) ? bot : null;
  }
  async function authenticate(bridgeId: string, token: unknown) {
    if (typeof token !== "string" || token.length > 100) throw denied();
    const bot = await bots.findOne({ _id: bridgeId, revokedAt: { $exists: false } });
    const expected = Buffer.from(bot?.tokenHash ?? "0".repeat(64), "hex");
    if (!timingSafeEqual(Buffer.from(hash(token), "hex"), expected) || !bot) throw denied();
    if (bot.scope === "global") {
      const owner = await accounts.get(bot.ownerId);
      if (!owner || !isPlatformGm(owner)) throw denied();
    }
    const cutoff = new Date(Date.now() - 30000);
    if (!bot.lastSeenAt || bot.lastSeenAt < cutoff)
      await bots.updateOne(
        {
          _id: bot._id,
          $or: [{ lastSeenAt: { $exists: false } }, { lastSeenAt: { $lt: cutoff } }],
        },
        { $set: { lastSeenAt: new Date() } },
      );
    return bot;
  }
  const tableIdFrom = (params: unknown) => {
    const parsed = z.object({ tableId: z.uuid() }).safeParse(params);
    if (!parsed.success) throw new ApiError(404, "TABLE_NOT_FOUND", "没有找到这张桌。");
    return parsed.data.tableId;
  };
  const bridgeIdFrom = (params: unknown) => z.object({ bridgeId: id }).parse(params).bridgeId;

  app.get("/api/v1/dice-bridge/connector", async (_req, reply) => {
    const source = await readFile(
      new URL("../../../../examples/modules/dice-chat/dice-bridge-connector.mjs", import.meta.url),
      "utf8",
    );
    return reply
      .header("Content-Disposition", 'attachment; filename="dice-bridge-connector.mjs"')
      .type("text/javascript")
      .send(source);
  });
  app.get("/api/v1/dice-bridge/bots", async (req) => ({
    data: (
      await bots
        .find({
          revokedAt: { $exists: false },
          $or: [{ ownerId: req.user.id }, { scope: "global" }],
        })
        .sort({ createdAt: -1 })
        .toArray()
    ).map(botView),
  }));
  app.post(
    "/api/v1/dice-bridge/bots",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const body = importBody.parse(req.body);
      if (body.scope === "global" && !isPlatformGm(req.user)) throw denied();
      const bot: Bot = {
        _id: body.package.bridgeId,
        name: body.package.name,
        mode: body.package.mode,
        scope: body.scope,
        ownerId: req.user.id,
        tokenHash: hash(body.package.bridgeToken),
        createdAt: new Date(),
      };
      // A unique slot index enforces the quota even across simultaneous imports on multiple workers.
      const personalLimit = 5;
      for (let slot = 0; slot < personalLimit; slot++) {
        if (bot.scope === "personal") bot.personalSlot = slot;
        try {
          await bots.insertOne(bot);
          break;
        } catch (error) {
          if ((error as { code?: number }).code !== 11000) throw error;
          if (
            bot.scope !== "personal" ||
            (await bots.findOne({ _id: bot._id }, { projection: { _id: 1 } }))
          )
            throw new ApiError(
              409,
              "DICE_BRIDGE_EXISTS",
              "此连接包已导入，请在骰娘设备生成新包以轮换凭据。",
            );
          if (slot === personalLimit - 1)
            throw new ApiError(
              409,
              "DICE_BRIDGE_LIMIT",
              "每个账号最多启用 5 个个人骰娘，请先撤销旧连接。",
            );
        }
      }
      return reply
        .code(201)
        .header("Cache-Control", "no-store")
        .send({ data: botView(bot) });
    },
  );
  function managedBot(user: AuthUser, params: unknown) {
    const { botId } = z.object({ botId: id }).parse(params);
    return {
      _id: botId,
      revokedAt: { $exists: false as const },
      $or: [
        { scope: "personal" as const, ownerId: user.id },
        ...(isPlatformGm(user) ? [{ scope: "global" as const }] : []),
      ],
    };
  }
  app.patch("/api/v1/dice-bridge/bots/:botId", async (req) => {
    const updated = await bots.findOneAndUpdate(
      managedBot(req.user, req.params),
      { $set: editBot.parse(req.body) },
      { returnDocument: "after" },
    );
    if (!updated) throw denied();
    return { data: botView(updated) };
  });
  app.delete("/api/v1/dice-bridge/bots/:botId", async (req) => {
    const result = await bots.updateOne(managedBot(req.user, req.params), {
      $set: { revokedAt: new Date() },
      $unset: { personalSlot: "" },
    });
    if (!result.matchedCount) throw denied();
    return { data: { revoked: true } };
  });
  app.get("/api/v1/dice-bridge/tables/:tableId/bot", async (req) => {
    const tableId = tableIdFrom(req.params);
    await tableAccess(tableId, req.user);
    const bot = await selected(tableId);
    return { data: { bot: bot ? botView(bot) : null } };
  });
  app.put("/api/v1/dice-bridge/tables/:tableId/bot", async (req) => {
    const tableId = tableIdFrom(req.params);
    const body = bindBody.parse(req.body);
    return serial(tableId, async () => {
      const { seat, access } = await tableAccess(tableId, req.user);
      if (!access.host) throw denied();
      if (seat.table.status === "ended")
        throw new ApiError(409, "TABLE_ENDED", "已结束的桌不能设置骰娘。");
      const bot = body.botId ? await selectable(req.user.id, body.botId) : null;
      const current = await bindings.findOne({ _id: tableId });
      if (current?.botId === body.botId) return { data: { bot: bot ? botView(bot) : null } };

      await bindings.replaceOne(
        { _id: tableId },
        bindingFor(seat.module, req.user.id, body.botId, new Date()),
        { upsert: true },
      );
      return { data: { bot: bot ? botView(bot) : null } };
    });
  });
  async function projection(binding: Binding, userId: string, text: string) {
    if (!sheets.readers.has(binding.module)) return null;
    const seat = await tables.seats(binding._id);
    if (
      seat?.module !== binding.module ||
      seat.table.status !== "active" ||
      !seat.table.participantIds.includes(userId)
    )
      return null;
    return sheets.prepare(binding.module, binding._id, binding.generation, userId, text);
  }
  async function personalSheet(tableId: string, user: AuthUser) {
    const { seat } = await tableAccess(tableId, user);
    const binding = await bindings.findOne({ _id: tableId });
    const bot = binding?.botId ? await bots.findOne({ _id: binding.botId }) : null;
    if (!binding || !bot || !(await usable(binding, bot))) return { state: "off", count: 0 };
    if (
      bot.mode !== "standalone" ||
      bot.supportsSheets === false ||
      !sheets.readers.has(seat.module)
    )
      return { state: "unsupported", count: 0 };
    const own = await projection(binding, user.id, "");
    if (!own) return { state: "missing", count: 0 };
    const state = own.failed ? "failed" : own.plan.commands.length ? "pending" : "synced";
    return { state, count: Object.keys(own.plan.values).length, plan: own.plan };
  }
  app.get("/api/v1/dice-bridge/tables/:tableId/sheet", async (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const { state, count } = await personalSheet(tableIdFrom(req.params), req.user);
    return { data: { state, count } };
  });
  app.post("/api/v1/dice-bridge/tables/:tableId/sheet", async (req) => {
    const tableId = tableIdFrom(req.params);
    syncBody.parse(req.body);
    return serial(tableId, async () => {
      const { plan } = await personalSheet(tableId, req.user);
      if (!plan)
        throw new ApiError(
          409,
          "DICE_BRIDGE_SHEET_UNAVAILABLE",
          "本桌没有可同步的本人角色卡或独立版骰娘。",
        );
      await sheets.reset(plan);
      return { data: { pending: true } };
    });
  });
  async function current(binding: Binding, job: Job) {
    const adapter = adapters.get(binding.module);
    if (adapter && !(await adapter.valid(job.message))) return false;
    if (!job.sheet) return true;
    const own = await projection(binding, job.message.authorId, job.message.text);
    return own?.plan.cardId === job.sheet.cardId;
  }
  async function finish(binding: Binding, job: Job, cancelled = false) {
    // Keep only the receipt, not a permanent copy of the sheet per chat line.
    await jobs.updateOne(
      { _id: job._id },
      { $set: { completed: true, cancelled }, $unset: { sheet: "" } },
    );
    await source(binding.module).acknowledgePublicMessage(
      binding.module,
      job.tableId,
      job.message.id,
      job.generation,
    );
    await bindings.updateOne(
      { _id: job.tableId, generation: job.generation, pending: job._id },
      { $unset: { pending: "", pendingMessageId: "" } },
    );
  }
  const bridgeLimits = { config: { rateLimit: { max: 180, timeWindow: "1 minute" } } };
  app.get("/api/v1/dice-bridge/bridges/:bridgeId/inbox", bridgeLimits, async (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const bot = await authenticate(bridgeIdFrom(req.params), req.headers["x-dice-bridge-token"]);
    const supportsSheets = req.headers["x-dice-bridge-sheets"] === "1";
    if (bot.mode === "standalone" && bot.supportsSheets !== supportsSheets)
      await bots.updateOne({ _id: bot._id }, { $set: { supportsSheets } });
    const candidates = await bindings
      .find({ botId: bot._id })
      .sort({ polledAt: 1, _id: 1 })
      .toArray();
    for (const candidate of candidates) {
      const job = await serial(candidate._id, async () => {
        const binding = await bindings.findOne({ _id: candidate._id });
        if (!binding || !(await usable(binding, bot))) return null;
        if (binding.pending) {
          const prior = await jobs.findOne({ _id: binding.pending });
          if (prior && !prior.completed) {
            if (!(await current(binding, prior))) {
              await finish(binding, prior, true);
              return null;
            }
            await bindings.updateOne(
              { _id: binding._id, generation: binding.generation, pending: prior._id },
              { $set: { polledAt: new Date() } },
            );
            return prior;
          }
          // Never execute an orphaned roll again. Acknowledge its source and free the slot.
          const messageId = prior?.message.id ?? binding.pendingMessageId;
          if (messageId)
            await source(binding.module).acknowledgePublicMessage(
              binding.module,
              binding._id,
              messageId,
              binding.generation,
            );
          const cleared = await bindings.updateOne(
            { _id: binding._id, generation: binding.generation, pending: binding.pending },
            { $unset: { pending: "", pendingMessageId: "" } },
          );
          if (!cleared.matchedCount) return null;
        }
        const message = await source(binding.module).nextBridgePost(
          binding.module,
          binding._id,
          binding.generation,
          binding.createdAt,
        );
        if (!message) return null;
        const own =
          bot.mode === "standalone"
            ? await projection(binding, message.authorId, message.text)
            : null;
        const requestId = uuid(`${binding.generation}:${message.id}`);
        const job: Job = {
          _id: requestId,
          botId: bot._id,
          tableId: binding._id,
          generation: binding.generation,
          message: own ? { ...message, text: own.command } : message,
          ...(own ? { sheet: own.plan } : {}),
        };
        await jobs.updateOne({ _id: requestId }, { $setOnInsert: job }, { upsert: true });
        const claimed = await bindings.updateOne(
          { _id: binding._id, generation: binding.generation, pending: { $exists: false } },
          { $set: { pending: requestId, pendingMessageId: message.id, polledAt: new Date() } },
        );
        if (!claimed.matchedCount) return null;
        const claimedJob = await jobs.findOne({ _id: requestId });
        if (claimedJob && (claimedJob.completed || !(await current(binding, claimedJob)))) {
          await finish(binding, claimedJob, true);
          return null;
        }
        return claimedJob;
      });
      if (job) {
        // A 1.24 connector would turn a DM into a group event, or mix two channels.
        if (
          (job.message.direct || job.message.scene || job.message.faction) &&
          req.headers["x-dice-bridge-channels"] !== "1"
        )
          throw new ApiError(
            409,
            "DICE_BRIDGE_UPGRADE",
            "请更新骰娘连接器以接收场景、阵营和私聊消息。",
          );
        if (job.sheet?.commands.length && !supportsSheets)
          throw new ApiError(409, "DICE_BRIDGE_UPGRADE", "请更新骰娘连接器以自动同步角色卡。");
        const { id, tableId, authorId, authorName, text, createdAt } = job.message;
        return {
          data: {
            message: {
              id,
              tableId,
              authorId,
              authorName,
              text,
              createdAt,
              requestId: job._id,
              ...(job.sheet?.commands.length ? { sheetCommands: job.sheet.commands } : {}),
              ...(await address(job.message, job.sheet?.cardId)),
            },
          },
        };
      }
    }
    return { data: { message: null } };
  });
  app.post("/api/v1/dice-bridge/bridges/:bridgeId/result", bridgeLimits, async (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const bot = await authenticate(bridgeIdFrom(req.params), req.headers["x-dice-bridge-token"]);
    const body = resultBody.parse(req.body);
    const found = await jobs.findOne({ _id: body.requestId, botId: bot._id });
    if (!found) throw stale();
    return serial(found.tableId, async () => {
      const job = await jobs.findOne({ _id: found._id });
      if (!job) throw stale();
      const binding = await bindings.findOne({ _id: job.tableId });
      if (!binding || binding.generation !== job.generation || !(await usable(binding, bot)))
        throw stale();
      if (job.cancelled) throw stale();
      if (
        job.outputs &&
        (job.sheetOk !== body.sheetOk ||
          JSON.stringify(job.outputs) !== JSON.stringify(body.outputs))
      )
        throw new ApiError(409, "DICE_BRIDGE_RESULT_CONFLICT", "该请求已保存不同的骰娘结果。");
      if (job.completed) return { data: { accepted: true } };
      if (binding.pending !== job._id) throw stale();
      if (!(await current(binding, job))) {
        await finish(binding, job, true);
        throw stale();
      }
      if (
        !!job.sheet?.commands.length !== (body.sheetOk !== undefined) ||
        (body.sheetOk === false && body.outputs.length)
      )
        throw new ApiError(409, "DICE_BRIDGE_RESULT_CONFLICT", "存卡回执与指令不一致。");
      await jobs.updateOne(
        { _id: job._id, outputs: { $exists: false } },
        {
          $set: {
            outputs: body.outputs,
            ...(body.sheetOk === undefined ? {} : { sheetOk: body.sheetOk }),
          },
        },
      );
      const stored = await jobs.findOne({ _id: job._id });
      if (!stored) throw stale();
      if (
        stored.sheetOk !== body.sheetOk ||
        JSON.stringify(stored.outputs) !== JSON.stringify(body.outputs)
      )
        throw new ApiError(409, "DICE_BRIDGE_RESULT_CONFLICT", "该请求已保存不同的骰娘结果。");
      if (job.sheet && stored.sheetOk !== undefined)
        await sheets.acknowledge(job.sheet, stored.sheetOk);
      const outputs: Output[] =
        stored.sheetOk === false
          ? [
              {
                visibility: "private",
                text: "角色卡同步失败，本次指令未执行。请重试或联系主持检查骰娘连接器。",
              },
            ]
          : stored.outputs!;
      const adapter = adapters.get(binding.module);
      for (const [index, output] of outputs.entries()) {
        const operationId = uuid(`${job._id}:${index}`);
        if (adapter) {
          await adapter.reply(
            job.message,
            output.text,
            operationId,
            job.message.direct || output.visibility === "private",
          );
          continue;
        }
        if (job.message.direct || output.visibility === "private") {
          try {
            await chat.privateSystem(
              binding.module,
              job.tableId,
              job.message.authorId,
              output.text,
              operationId,
            );
          } catch (error) {
            // A departed reader cannot receive a reply. Never broaden the audience or stall other tables.
            if (!(error instanceof ApiError && error.code === "TABLE_CHAT_RECIPIENT_GONE"))
              throw error;
          }
        } else
          await inChannel(job.tableId, job.message, () =>
            chat.system(binding.module, job.tableId, output.text, operationId),
          );
      }
      // A completed job remains discoverable from the pending slot after a crash.
      // Inbox polling finishes clearing that slot before reading another message.
      await finish(binding, job);
      return { data: { accepted: true } };
    });
  });
  return {
    validateLaunch,
    bindAtLaunch,
    forModule(module: string): NonNullable<ModuleContext["diceBridge"]> {
      return {
        active: async (tableId) => !!(await selected(tableId, module)),
        registerChat: (adapter) => {
          adapters.set(module, adapter);
        },
        registerSheet: (reader) => {
          sheets.readers.set(module, reader);
        },
      };
    },
    active: async (module: string, tableId: string) => !!(await selected(tableId, module)),
  };
}
