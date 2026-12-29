import {
  ApiError,
  channelFields,
  type ModuleBridgeChat,
  type ModuleBridgeMessage,
  type ModuleContext,
  type ModuleStorage,
} from "../sdk/index.js";
import type { Message, Scenario } from "./api.js";
import type { Coc7Push } from "./push.js";

const prefix = /^[/.\\]/u;
const direct = /^[/.\\](?:骰娘私聊|bot)(?:\s+|$)/iu;

/** Only the ordinary text route calls this. NPC lines, narration from Studio, and whispers never enqueue. */
export async function bridgeCommand(
  bridge: ModuleContext["diceBridge"],
  tableId: string,
  userId: string,
  body: { content: string; scene?: string; faction?: string; npcId?: string },
  raw: string,
): Promise<Partial<Message>> {
  if (!prefix.test(body.content)) return {};
  // The scenario schema trims ordinary speech. A space before a command must not send it
  // externally; a malformed private command must not become ordinary table speech either.
  if (!prefix.test(raw) && !direct.test(body.content)) return {};
  const personal = direct.test(body.content);
  const command = personal ? body.content.replace(direct, "") : body.content;
  if (personal) {
    if (body.scene || body.faction || body.npcId)
      throw new ApiError(400, "DICE_BRIDGE_TARGET", "私聊骰娘不能同时指定场景、阵营或 NPC。");
    if (!prefix.test(raw) || !prefix.test(command))
      throw new ApiError(400, "DICE_BRIDGE_PREFIX", "私聊骰娘示例：/bot .ra 侦查");
    if (!(await bridge?.active(tableId)))
      throw new ApiError(409, "DICE_BRIDGE_OFF", "本桌没有启用外部骰娘，私聊没有发出。");
  } else if (body.npcId || !(await bridge?.active(tableId))) return {};
  // Reject before enqueueing: a command the standalone host cannot accept would block the queue.
  if (command.length > 2000)
    throw new ApiError(400, "DICE_BRIDGE_LENGTH", "骰娘指令不能超过 2000 个字符。");
  return personal ? { _bridgeCommand: true, _botPrivateTo: userId } : { _bridgeCommand: true };
}

export function createCoc7BridgeChat(storage: ModuleStorage, push: Coc7Push): ModuleBridgeChat {
  const messages = storage.collection<Message>("coc7Messages");
  const scenarios = storage.collection<Scenario>("coc7Scenarios");
  const source = (tableId: string) => ({
    scenarioId: tableId,
    kind: "text" as const,
    _bridgeCommand: true as const,
    content: prefix,
    retractedAt: { $exists: false },
    npcId: { $exists: false },
    visibility: { $ne: "keeper" as const },
  });

  // A pending job belongs to the original seat and investigator, not their replacement.
  // Moving tokens doesn't reroute or cancel a reply: reads apply current permissions to
  // the original audience, including the keeper and anyone still in the old channel.
  async function eligible(m: Message) {
    const s = await scenarios.findOne(
      { _id: m.scenarioId, status: "active" },
      { projection: { keeperId: 1, "participants.userId": 1, "participants.characterId": 1 } },
    );
    if (!s) return false;
    const secrets = s.keeperId === m.userId;
    return secrets
      ? !m.characterId
      : s.participants.some((p) => p.userId === m.userId && p.characterId === m.characterId);
  }

  async function valid(message: ModuleBridgeMessage) {
    const m = await messages.findOne({
      ...source(message.tableId),
      _id: message.id,
      userId: message.authorId,
      _botPrivateTo: message.direct ? message.authorId : { $exists: false },
    });
    return !!m && (await eligible(m));
  }

  async function acknowledgePublicMessage(
    moduleId: string,
    tableId: string,
    id: string,
    consumer: string,
  ) {
    if (moduleId !== "coc7") return;
    await messages.updateOne(
      { _id: id, scenarioId: tableId, _bridgeCommand: true },
      { $addToSet: { _bridgeConsumers: consumer } },
    );
  }

  return {
    valid,
    acknowledgePublicMessage,
    async nextBridgePost(moduleId, tableId, consumer, since) {
      if (moduleId !== "coc7") return null;
      const pending = messages
        .find({
          ...source(tableId),
          createdAt: { $gte: since },
          _bridgeConsumers: { $ne: consumer },
        })
        .sort({ createdAt: 1, _id: 1 });
      for await (const m of pending) {
        if (!(await eligible(m))) {
          await acknowledgePublicMessage(moduleId, tableId, m._id, consumer);
          continue;
        }
        return {
          id: m._id,
          tableId,
          authorId: m.userId,
          authorName: m.author,
          createdAt: m.createdAt,
          text: m._botPrivateTo ? m.content.replace(direct, "") : m.content,
          direct: !!m._botPrivateTo,
          ...channelFields(m),
        };
      }
      return null;
    },
    async reply(message, text, operationId, privateReply) {
      if (!(await valid(message))) return;
      const personal = message.direct || privateReply;
      const reply: Message = {
        _id: operationId,
        scenarioId: message.tableId,
        userId: operationId,
        kind: "system",
        author: personal ? "骰娘（私信）" : "骰娘",
        presentation: "bubble",
        content: text,
        createdAt: new Date(),
        ...(personal ? { _botPrivateTo: message.authorId } : channelFields(message)),
      };
      const stored = await messages.updateOne(
        { _id: operationId },
        { $setOnInsert: reply },
        { upsert: true },
      );
      if (stored.upsertedCount) push.chat(message.tableId, reply);
    },
  };
}
