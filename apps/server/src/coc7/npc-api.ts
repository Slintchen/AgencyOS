import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Db } from "mongodb";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { ApiError, detectImage } from "../domain.js";
import { statNames, text, rollPercentile } from "./rules.js";
import { npcInput, parseNpcText, rollDamage, type NpcInput } from "./npc.js";
import { readImageText } from "./ocr.js";

type Npc = NpcInput & {
  _id: string;
  scenarioId: string;
  keeperId: string;
  version: number;
  createdAt: Date;
  updatedAt: Date;
};
export async function registerNpcs(app: FastifyInstance, db: Db) {
  const npcs = db.collection<Npc>("coc7Npcs"),
    scenarios = db.collection<any>("coc7Scenarios"),
    messages = db.collection<any>("coc7Messages");
  await npcs.createIndex({ scenarioId: 1, createdAt: 1 });
  const params = (req: FastifyRequest) =>
    req.params as { id: string; npcId: string };
  async function own(req: FastifyRequest) {
    if (req.user.role !== "gm")
      throw new ApiError(403, "COC_KEEPER", "NPC 档案仅限本剧本守密人。");
    const s = await scenarios.findOne({ _id: params(req).id });
    if (!s) throw new ApiError(404, "COC_SCENARIO", "剧本不存在。");
    if (s.keeperId !== req.user.id)
      throw new ApiError(403, "COC_KEEPER", "只能管理自己剧本的 NPC。");
    return s;
  }
  const view = ({ _id, ...n }: Npc) => ({ id: _id, ...n });
  app.get("/api/v1/coc7/scenarios/:id/npcs", async (req) => {
    await own(req);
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
    const input = npcInput.parse(req.body),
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
    return reply.code(201).send({ data: view(n) });
  });
  app.patch("/api/v1/coc7/scenarios/:id/npcs/:npcId", async (req) => {
    await own(req);
    const { version, ...input } = npcInput
      .extend({ version: z.number().int().min(0) })
      .parse(req.body);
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
    if (!updated)
      throw new ApiError(
        409,
        "COC_NPC_STALE",
        "NPC 不存在或已更新，请刷新后重试。",
      );
    return { data: view(updated) };
  });
  app.post("/api/v1/coc7/scenarios/:id/npcs/import-text", async (req) => {
    await own(req);
    const b = z.object({ text: text(24000).min(1) }).parse(req.body);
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
      if (
        part.file.truncated ||
        !["image/png", "image/jpeg"].includes(mime ?? "")
      )
        throw new ApiError(
          400,
          "COC_NPC_IMAGE",
          "请上传 4 MB 以内的 PNG 或 JPEG 图片。",
        );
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
  app.post(
    "/api/v1/coc7/scenarios/:id/npcs/:npcId/rolls",
    async (req, reply) => {
      const s = await own(req);
      if (s.status !== "active")
        throw new ApiError(
          409,
          "COC_ROOM_CLOSED",
          "只有进行中的调查可以检定。",
        );
      const n = await npcs.findOne({
        _id: params(req).npcId,
        scenarioId: s._id,
        keeperId: req.user.id,
      });
      if (!n) throw new ApiError(404, "COC_NPC", "NPC 不存在。");
      const b = z
        .object({
          kind: z.enum(["attribute", "skill", "weapon", "sanity", "damage"]),
          key: text(80).default(""),
          difficulty: z.enum(["regular", "hard", "extreme"]).default("regular"),
          bonus: z.number().int().min(-2).max(2).default(0),
          purpose: text(500).min(1),
          audience: z.enum(["keeper", "table"]).default("keeper"),
        })
        .parse(req.body);
      let label = "",
        target: number | undefined,
        roll: any;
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
        if (!weapon)
          throw new ApiError(400, "COC_NPC_WEAPON", "请选择 NPC 的武器。");
        label = weapon.name;
        if (b.kind === "damage") {
          try {
            roll = {
              kind: "damage",
              ...rollDamage(weapon.damage, n.damageBonus),
            };
          } catch (e) {
            throw new ApiError(400, "COC_NPC_DAMAGE", (e as Error).message);
          }
        } else
          target =
            weapon.value ??
            n.skills.find((k) => k.name === weapon.skill)?.value;
      }
      if (b.kind === "sanity") {
        if (b.bonus || b.difficulty !== "regular")
          throw new ApiError(
            400,
            "COC_SPECIAL_ROLL",
            "理智只使用无奖励／惩罚骰的普通检定。",
          );
        target = n.san;
        label = "理智";
      }
      if (!roll) {
        if (target === undefined)
          throw new ApiError(
            400,
            "COC_NPC_INCOMPLETE",
            "该 NPC 尚未填写这个数值，请补全后检定。",
          );
        roll = {
          ...rollPercentile(target, b.difficulty, b.bonus),
          kind: b.kind,
        };
      }
      const message = {
        _id: randomUUID(),
        scenarioId: s._id,
        userId: req.user.id,
        author: req.user.displayName,
        kind: "roll",
        visibility: b.audience,
        content: `${n.name} · ${label}：${b.purpose}`,
        roll: {
          ...roll,
          npcId: n._id,
          characterName: n.name,
          label,
          purpose: b.purpose,
        },
        createdAt: new Date(),
      };
      await messages.insertOne(message);
      const { _id, ...rest } = message;
      return reply.code(201).send({ data: { id: _id, ...rest } });
    },
  );
}
