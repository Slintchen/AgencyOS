import type { FastifyInstance } from "fastify";
import type { Db } from "mongodb";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { ApiError } from "../domain.js";
import type { Card, Message } from "./api.js";
import { normalizedSheet } from "./sheet.js";
import { text } from "./rules.js";
import { flushCardMessages } from "./operations.js";

const operation = z
  .object({
    version: z.number().int().min(0),
    operationId: z.uuid(),
    action: z.enum(["show", "use", "add", "remove"]),
    slot: z.number().int().min(0).max(9),
    quantity: z.number().int().min(1).max(99999).optional(),
    consumable: z.boolean().optional(),
    item: z
      .object({
        name: text(100).min(1),
        quantity: z.number().int().min(1).max(99999),
        icon: text(16).default("📦"),
      })
      .optional(),
    reason: text(500).default(""),
    lossKind: z.enum(["lost", "damaged"]).optional(),
  })
  .superRefine((b, ctx) => {
    if (
      b.action === "use" &&
      (b.consumable === undefined || b.quantity === undefined)
    )
      ctx.addIssue({
        code: "custom",
        message: "使用物品时请选择是否消耗品和使用数量",
      });
    if (b.action === "add" && (!b.item || !b.reason))
      ctx.addIssue({ code: "custom", message: "请填写获得的物品与原因" });
    if (b.action === "remove" && (!b.quantity || !b.lossKind || !b.reason))
      ctx.addIssue({
        code: "custom",
        message: "请选择移除数量、遗失或损坏，并填写原因",
      });
  });
export async function registerBackpack(
  app: FastifyInstance,
  db: Db,
  cardView: (c: Card) => any,
) {
  const cards = db.collection<Card>("coc7Characters"),
    scenarios = db.collection<any>("coc7Scenarios");
  app.post(
    "/api/v1/coc7/scenarios/:id/characters/:characterId/backpack",
    async (req) => {
      const p = req.params as { id: string; characterId: string },
        b = operation.parse(req.body),
        s = await scenarios.findOne({ _id: p.id });
      if (!s) throw new ApiError(404, "COC_SCENARIO", "调查不存在。");
      const keeper = req.user.role === "gm" && s.keeperId === req.user.id;
      const owner = s.participants.find(
        (m: any) => m.characterId === p.characterId && m.userId === req.user.id,
      );
      if (!keeper && !owner)
        throw new ApiError(
          403,
          "COC_BACKPACK_ACCESS",
          "只有本次调查的守密人或该调查员本人可以操作背包。",
        );
      if (!s.participants.some((m: any) => m.characterId === p.characterId))
        throw new ApiError(404, "COC_CARD", "该调查员未参加本次调查。");
      if (!keeper && ["add", "remove"].includes(b.action))
        throw new ApiError(
          403,
          "COC_KEEPER",
          "物品增减与损坏须由本剧本守密人操作。",
        );
      let c = await cards.findOne({ _id: p.characterId });
      if (!c) throw new ApiError(404, "COC_CARD", "调查员不存在。");
      const hash = createHash("sha256")
        .update(JSON.stringify({ scenarioId: p.id, ...b }))
        .digest("hex");
      const replay = async (card: Card) => {
        const prior = card._appliedCocOps?.[b.operationId];
        if (!prior) return null;
        if (prior !== hash)
          throw new ApiError(
            409,
            "COC_OPERATION_CONFLICT",
            "同一操作编号不能用于不同的变更。",
          );
        await flushCardMessages(db, card);
        return { data: cardView((await cards.findOne({ _id: card._id }))!) };
      };
      const duplicate = await replay(c);
      if (duplicate) return duplicate;
      if (s.status !== "active")
        throw new ApiError(
          409,
          "COC_BACKPACK_CLOSED",
          "仅在调查进行中可以展示、使用或调整背包物品。",
        );
      const backpack = normalizedSheet(c.profile).backpack,
        item = backpack.items[b.slot];
      let content = "";
      if (b.action === "add") {
        const added = b.item!;
        if (item && (item.name !== added.name || item.icon !== added.icon))
          throw new ApiError(
            409,
            "COC_BACKPACK_OCCUPIED",
            "该槽位已有其他物品，请选择空槽位。",
          );
        const quantity = (item?.quantity ?? 0) + added.quantity;
        if (quantity > 99999)
          throw new ApiError(400, "COC_BACKPACK_CAP", "物品数量超过上限。");
        backpack.items[b.slot] = { ...added, quantity };
        content = `因为【${b.reason}】，调查员 ${c.profile.name} 获得了 ${added.icon}【${added.name}】×${added.quantity}。`;
      } else {
        if (!item)
          throw new ApiError(404, "COC_BACKPACK_EMPTY", "该物品槽为空。");
        const quantity = b.quantity ?? item.quantity;
        if (quantity > item.quantity)
          throw new ApiError(
            409,
            "COC_BACKPACK_QUANTITY",
            "背包中的物品数量不足，请刷新后重试。",
          );
        const title = `${item.icon}【${item.name}】×${quantity}`;
        if (b.action === "show")
          content = `调查员 ${c.profile.name} 展示了 ${title}。${b.reason ? `「${b.reason}」` : ""}`;
        if (b.action === "use") {
          if (b.consumable)
            backpack.items[b.slot] =
              quantity === item.quantity
                ? null
                : { ...item, quantity: item.quantity - quantity };
          content = `调查员 ${c.profile.name} 使用了 ${title}（${b.consumable ? "消耗品，剩余 " + (item.quantity - quantity) : "非消耗品，数量不变"}）。${b.reason ? `「${b.reason}」` : ""}`;
        }
        if (b.action === "remove") {
          backpack.items[b.slot] =
            quantity === item.quantity
              ? null
              : { ...item, quantity: item.quantity - quantity };
          content =
            b.lossKind === "damaged"
              ? `因为【${b.reason}】，调查员 ${c.profile.name} 的 ${title} 损坏了。`
              : `因为【${b.reason}】，调查员 ${c.profile.name} 遗失了 ${title}。`;
        }
      }
      const message: Message = {
        _id: randomUUID(),
        scenarioId: s._id,
        userId: req.user.id,
        author: req.user.displayName,
        kind: "system",
        content,
        createdAt: new Date(),
      };
      // An in-room operation also uses the card version, so two clicks cannot consume the same unit twice.
      const updated = await cards.findOneAndUpdate(
        {
          _id: c._id,
          version: b.version,
          "editLocks.phase": { $ne: "starting" },
        },
        {
          $set: {
            "profile.backpack": backpack,
            updatedAt: new Date(),
            [`_appliedCocOps.${b.operationId}`]: hash,
          },
          $inc: { version: 1 },
          $push: { _pendingMessages: message },
        },
        { returnDocument: "after" },
      );
      if (!updated) {
        c = await cards.findOne({ _id: c._id });
        const repeated = c && (await replay(c));
        if (repeated) return repeated;
        throw new ApiError(
          409,
          "COC_STALE",
          "背包或角色状态已更新，请刷新后重试。",
        );
      }
      await flushCardMessages(db, updated);
      return { data: cardView(updated) };
    },
  );
}
