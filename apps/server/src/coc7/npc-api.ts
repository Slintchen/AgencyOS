import { cocRequestSchemas } from "./request-schemas.js";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { createHash, randomUUID } from "node:crypto";
import {
  ApiError,
  channelView,
  detectImage,
  dictionary,
  fields,
  pick,
  project,
  shapeOf,
  type DiceRollDoc,
  type Fields,
  type ModuleDice,
  type ModuleStorage,
} from "../sdk/index.js";
import { statNames } from "./rules.js";
import { npcInput, parseNpcText, type NpcInput } from "./npc.js";
import { damage, percentile, type CocRollContext } from "./rolls.js";
import { readImageText } from "./ocr.js";
import { isKeeper } from "./hosts.js";
import { roomScope } from "./closed-access.js";
import { messageFields, rollFields } from "./views.js";
import type { Message } from "./api.js";
import { noPush, requireMessageMap, type Coc7Push } from "./push.js";

export type Npc = NpcInput & {
  combatStatus?: { condition: string; major: boolean };
  _id: string;
  scenarioId: string;
  keeperId: string;
  version: number;
  createdAt: Date;
  updatedAt: Date;
};
// An NPC as its keeper reads it: the sheet as its request schema describes it, plus what the
// server keeps (owner, version, combat state). Nothing else stored on it is handed out.
const npcFields: Fields = {
  ...(shapeOf(npcInput) as Fields),
  ...fields("scenarioId", "keeperId", "version", "createdAt", "updatedAt"),
  ammunition: dictionary(fields("key", "rounds", "reserve", "jammed")),
  combatStatus: fields("condition", "major"),
};
export async function registerNpcs(
  app: FastifyInstance,
  storage: ModuleStorage,
  dice: ModuleDice,
  /** Who may read the scenario's secrets: its keeper, and platform GMs who never played in it. */
  readsSecrets: (s: any, req: FastifyRequest) => Promise<boolean>,
  push: Coc7Push = noPush,
) {
  const npcs = storage.collection<Npc>("coc7Npcs"),
    scenarios = storage.collection<any>("coc7Scenarios"),
    messages = storage.collection<any>("coc7Messages");
  await npcs.createIndex({ scenarioId: 1, createdAt: 1 });
  const params = (req: FastifyRequest) => req.params as { id: string; npcId: string };
  async function own(req: FastifyRequest, read = false) {
    const s = await scenarios.findOne({ _id: params(req).id, ...roomScope(req.user.id) });
    if (!s) throw new ApiError(404, "COC_SCENARIO", "剧本不存在。");
    if (!isKeeper(s, req.user) && !(read && (await readsSecrets(s, req))))
      throw new ApiError(403, "COC_KEEPER", "只能管理自己剧本的 NPC。");
    return s;
  }
  const view = (n: Npc) => ({ id: n._id, ...(project(n, npcFields) as Record<string, unknown>) });
  app.get("/api/v1/coc7/scenarios/:id/npcs", async (req) => {
    await own(req, true);
    return {
      data: (
        await npcs
          .find({ scenarioId: params(req).id })
          .sort({ createdAt: 1 })
          .limit(500)
          .toArray()
      ).map(view),
    };
  });
  app.post("/api/v1/coc7/scenarios/:id/npcs", async (req, reply) => {
    const s = await own(req);
    const input = cocRequestSchemas["POST /coc7/scenarios/{id}/npcs"].parse(req.body),
      now = new Date();
    const n: Npc = {
      ...input,
      _id: randomUUID(),
      scenarioId: s._id,
      keeperId: req.user.id,
      version: 0,
      createdAt: now,
      updatedAt: now,
    };
    await npcs.insertOne(n);
    push.changed(n.scenarioId, "npcs", "secrets");
    return reply.code(201).send({ data: view(n) });
  });
  app.patch("/api/v1/coc7/scenarios/:id/npcs/:npcId", async (req) => {
    await own(req);
    const { version, ...input } = cocRequestSchemas[
      "PATCH /coc7/scenarios/{id}/npcs/{npcId}"
    ].parse(req.body);
    const updated = await npcs.findOneAndUpdate(
      {
        _id: params(req).npcId,
        scenarioId: params(req).id,
        keeperId: req.user.id,
        version,
      },
      {
        $set: { ...input, updatedAt: new Date() },
        $unset: Object.fromEntries(
          ["hp", "hpMax", "san", "mp"]
            .filter((k) => input[k as keyof typeof input] === undefined)
            .map((k) => [k, ""]),
        ),
        $inc: { version: 1 },
      },
      { returnDocument: "after" },
    );
    if (!updated) throw new ApiError(409, "COC_NPC_STALE", "NPC 不存在或已更新，请刷新后重试。");
    push.changed(updated.scenarioId, "npcs", "secrets");
    return { data: view(updated) };
  });
  app.post("/api/v1/coc7/scenarios/:id/npcs/import-text", async (req) => {
    await own(req);
    const b = cocRequestSchemas["POST /coc7/scenarios/{id}/npcs/import-text"].parse(req.body);
    return { data: parseNpcText(b.text) };
  });
  app.post(
    "/api/v1/coc7/scenarios/:id/npcs/import-image",
    { config: { rateLimit: { max: 5, timeWindow: "1 minute" } } },
    async (req) => {
      await own(req);
      const part = await req.file({
        limits: { fileSize: 4 * 1024 * 1024, files: 1 },
      });
      if (!part) throw new ApiError(400, "COC_NPC_IMAGE", "请选择 NPC 图片。");
      const buffer = await part.toBuffer(),
        mime = detectImage(buffer);
      if (part.file.truncated)
        throw new ApiError(413, "COC_NPC_IMAGE_TOO_LARGE", "NPC 图片不能超过 4 MB。");
      if (!["image/png", "image/jpeg"].includes(mime ?? ""))
        throw new ApiError(400, "COC_NPC_IMAGE", "请上传 4 MB 以内的 PNG 或 JPEG 图片。");
      const result = await readImageText(buffer, mime!);
      if (!result.text.trim())
        throw new ApiError(
          400,
          "COC_NPC_OCR_EMPTY",
          "未识别到文字，请裁剪清晰的 NPC 属性区，或使用粘贴文本导入。",
        );
      return {
        data: {
          ...parseNpcText(result.text),
          ocr: { language: result.language, local: true },
        },
      };
    },
  );
  app.post("/api/v1/coc7/scenarios/:id/npcs/:npcId/rolls", async (req, reply) => {
    const s = await own(req);
    const b = cocRequestSchemas["POST /coc7/scenarios/{id}/npcs/{npcId}/rolls"].parse(req.body);
    const fingerprint = createHash("sha256")
      .update(
        JSON.stringify({
          scenarioId: s._id,
          npcId: params(req).npcId,
          keeperId: req.user.id,
          body: b,
        }),
      )
      .digest("hex");
    const result = (m: Message) => ({
      data: {
        id: m._id,
        ...pick(m, messageFields),
        ...channelView(m),
        roll: project(m.roll, rollFields),
      },
    });
    const replay = async (m: Message & { _requestHash?: string }) => {
      if (m._requestHash !== fingerprint)
        throw new ApiError(409, "COC_OPERATION_CONFLICT", "操作编号已用于其他请求。");
      await requireMessageMap(push, s, req.user, m);
      await dice.settleCommitted(messages, m._id);
      return result(m);
    };
    if (b.operationId) {
      const prior = await messages.findOne({ _id: b.operationId });
      if (prior) return replay(prior);
    }
    if (s.status !== "active")
      throw new ApiError(409, "COC_ROOM_CLOSED", "只有进行中的调查可以检定。");
    const n = await npcs.findOne({
      _id: params(req).npcId,
      scenarioId: s._id,
      keeperId: req.user.id,
    });
    if (!n) throw new ApiError(404, "COC_NPC", "NPC 不存在。");
    let label = "",
      target: number | undefined,
      roll: any,
      records: DiceRollDoc[] = [];
    const said = await push.scenes.tag(s._id, req.user, b);
    const rolls = dice.batch(),
      context: CocRollContext = {
        ...said,
        tableId: s._id,
        actorId: req.user.id,
        visibility: b.audience === "table" ? "table" : "hosts",
      };
    if (b.kind === "attribute") {
      target = n.stats[b.key as keyof typeof n.stats];
      label = statNames[b.key as keyof typeof statNames] ?? b.key;
    }
    if (b.kind === "skill") {
      const skill = n.skills.find((k) => k.id === b.key);
      target = skill?.value;
      label = skill?.name ?? "";
    }
    if (b.kind === "weapon" || b.kind === "damage") {
      const weapon = n.weapons.find((w) => w.id === b.key);
      if (!weapon) throw new ApiError(400, "COC_NPC_WEAPON", "请选择 NPC 的武器。");
      label = weapon.name;
      if (b.kind === "damage") {
        try {
          const rolled = damage(
            rolls,
            context,
            weapon.damage,
            n.damageBonus,
            "normal",
            `${n.name} · ${label}：${b.purpose}`,
          );
          roll = { kind: "damage", ...rolled.result };
          records = rolled.records;
        } catch (e) {
          throw new ApiError(400, "COC_NPC_DAMAGE", (e as Error).message);
        }
      } else target = weapon.value ?? n.skills.find((k) => k.name === weapon.skill)?.value;
    }
    if (b.kind === "sanity") {
      if (b.bonus || b.difficulty !== "regular")
        throw new ApiError(400, "COC_SPECIAL_ROLL", "理智只使用无奖励／惩罚骰的普通检定。");
      target = n.san;
      label = "理智";
    }
    if (!roll) {
      if (target === undefined)
        throw new ApiError(400, "COC_NPC_INCOMPLETE", "该 NPC 尚未填写这个数值，请补全后检定。");
      const rolled = percentile(
        rolls,
        context,
        target,
        b.difficulty,
        b.bonus,
        `${n.name} · ${label}：${b.purpose}`,
      );
      roll = { ...rolled.result, kind: b.kind };
      records = rolled.records;
    }
    const message: Message & { _requestHash: string } = {
      _id: b.operationId ?? randomUUID(),
      _requestHash: fingerprint,
      scenarioId: s._id,
      userId: req.user.id,
      author: n.name,
      authorRole: "gm",
      npcId: n._id,
      kind: "roll",
      visibility: b.audience,
      ...said,
      content: `${n.name} · ${label}：${b.purpose}`,
      roll: {
        ...roll,
        npcId: n._id,
        characterName: n.name,
        label,
        purpose: b.purpose,
      },
      createdAt: new Date(),
      _diceRollIds: records.map((r) => r._id),
      _pendingDice: rolls.drafts,
    };
    try {
      await messages.insertOne(message);
    } catch (error) {
      if (!b.operationId || (error as { code?: number }).code !== 11000) throw error;
      const prior = await messages.findOne({ _id: b.operationId });
      if (!prior) throw error;
      return replay(prior);
    }
    push.chat(s._id, message);
    await dice.settleCommitted(messages, message._id);
    return reply.code(201).send(result(message));
  });
}
