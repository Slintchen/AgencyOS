import { combatStartSchema, combatCommandSchema } from "./coc7/combat-rules.js";
import {
  customDiceSchema,
  luckSchema,
  retractSchema,
  messageUpdatesSchema,
} from "./coc7/play-schemas.js";
// Shared request validation and language-neutral OpenAPI input source.
import { z } from "zod";
import { randomUUID } from "node:crypto";
import {
  registerSchema,
  loginSchema,
  missionSchema,
  missionPatchSchema,
  characterPatchSchema,
  reportSchema,
  finalizeSchema,
  qualityIds,
  trackIds,
  rollSchema,
  adjustRollSchema,
} from "./domain.js";
import { profileSchema, statsSchema, statKeys, text } from "./coc7/rules.js";
import { npcInput } from "./coc7/npc.js";
import { cardRollSchema } from "./coc7/card-roll.js";
// Values a player fills in for an imported sheet; only fields the preview lists in `missing`. null clears.
// Each field's own range (ImportField.min/max) is checked by the handler so the error names the field.
const fillInt = z.number().int().min(0).max(999).nullable().optional();
const importValues = z
  .object({
    ...(Object.fromEntries(
      [...statKeys, "age", "luck", "hp", "mp", "san"].map((k) => [k, fillInt]),
    ) as Record<(typeof statKeys)[number] | "age" | "luck" | "hp" | "mp" | "san", typeof fillInt>),
    occupationId: z.string().max(50).nullable().optional(),
  })
  .strict();
const scenarioInput = z
  .object({
    title: text(100).min(1),
    summary: text(12000).default(""),
    keeperNotes: text(16000).default(""),
    era: text(60).default("1920年代"),
    scheduledAt: text(80).default(""),
    startMode: z.enum(["scheduled", "when_full", "unscheduled", "legacy"]).optional(),
    scheduledFor: z.string().datetime({ offset: true }).nullable().optional(),
    capacity: z.number().int().min(1).max(30),
    pointBuy: z.boolean().default(false),
    pointCap: z.number().int().min(40).max(720).nullable().default(null),
    recommendation: text(6000).default(""),
  })
  .superRefine((s, ctx) => {
    if (s.startMode === "scheduled" && !s.scheduledFor)
      ctx.addIssue({
        code: "custom",
        path: ["scheduledFor"],
        message: "请选择开场日期和时间",
      });
    if (s.pointBuy && s.pointCap === null)
      ctx.addIssue({
        code: "custom",
        path: ["pointCap"],
        message: "启用购点时请填写属性总点数上限",
      });
  });
const bodyBase = {
  version: z.number().int().min(0),
  operationId: z.uuid().default(() => randomUUID()),
  reason: text(500).min(1),
  scenarioId: z.uuid().optional(),
};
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
    if (b.action === "use" && (b.consumable === undefined || b.quantity === undefined))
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
export const requestSchemas = {
  "POST /coc7/scenarios/{id}/combat/start": combatStartSchema,
  "POST /coc7/scenarios/{id}/combat/commands": combatCommandSchema,
  "POST /coc7/scenarios/{id}/dice": customDiceSchema,
  "POST /coc7/scenarios/{id}/whispers/{peerId}/dice": customDiceSchema,
  "POST /coc7/scenarios/{id}/whispers/{peerId}/rolls/{messageId}/luck": luckSchema,
  "POST /coc7/scenarios/{id}/whispers/{peerId}/messages/{messageId}/retract": retractSchema,
  "POST /coc7/scenarios/{id}/whispers/{peerId}/messages/updates": messageUpdatesSchema,
  "POST /coc7/scenarios/{id}/rolls/{messageId}/luck": luckSchema,
  "POST /coc7/scenarios/{id}/messages/{messageId}/retract": retractSchema,
  "POST /coc7/scenarios/{id}/messages/updates": messageUpdatesSchema,
  "POST /auth/register": registerSchema,
  "POST /auth/login": loginSchema,
  "POST /characters/me/qa/spend": z
    .object({
      quality: z.enum(qualityIds),
      amount: z.number().int().min(1).max(9),
      reason: z.string().trim().min(1).max(300),
      operationId: z.string().uuid().optional(),
    })
    .strict(),
  "POST /missions": missionSchema,
  "PATCH /missions/{id}": missionPatchSchema,
  "PUT /missions/{id}/reports/me": reportSchema,
  "PATCH /missions/{id}/reports/{playerId}/review": z
    .object({
      status: z.enum(["approved", "changes_requested"]),
      note: z.string().max(5000).default(""),
    })
    .strict(),
  "POST /missions/{id}/finalize": finalizeSchema,
  "PATCH /rooms/{id}/chaos": z
    .object({ value: z.number().int().min(0).max(999999), reason: z.string().min(1).max(300) })
    .strict(),
  "POST /rooms/{id}/messages": z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("text"), text: z.string().trim().min(1).max(5000) }).strict(),
    z
      .object({
        kind: z.literal("image"),
        mediaId: z.string().uuid(),
        text: z.string().max(1000).default(""),
      })
      .strict(),
  ]),
  "POST /rooms/{id}/rolls": rollSchema,
  "POST /rooms/{id}/rolls/{rollId}/adjust": adjustRollSchema,
  "POST /coc7/sheet-preview": z.object({
    profile: profileSchema,
    stats: z.object(Object.fromEntries(statKeys.map((k) => [k, z.number().int().min(1).max(999)]))),
    cardId: z.uuid().optional(),
  }),
  "POST /coc7/characters": z.object({
    batchId: z.uuid(),
    choice: z.number().int().min(0).max(4).default(0),
    method: z.enum(["random", "point_buy"]),
    stats: statsSchema.optional(),
    profile: profileSchema,
  }),
  "PATCH /coc7/imports/{id}": z.object({ values: importValues }).strict(),
  "POST /coc7/imports/{id}/confirm": z.object({
    method: z.enum(["random", "point_buy"]),
    name: text(60).min(1),
    trustDeclaration: z.literal(true),
    values: importValues.optional(),
  }),
  "PATCH /coc7/characters/{id}": z.object({ version: z.number().int(), profile: profileSchema }),
  "POST /coc7/scenarios": scenarioInput,
  "PATCH /coc7/scenarios/{id}": scenarioInput.extend({ version: z.number().int() }),
  "POST /coc7/scenarios/{id}/join": z.object({ characterId: z.uuid() }),
  "POST /coc7/scenarios/{id}/reviews/{userId}": z.object({
    characterId: z.uuid(),
    cardVersion: z.number().int().min(0),
    decision: z.enum(["approved", "changes_requested"]),
    note: text(1500).default(""),
  }),
  "POST /coc7/scenarios/{id}/messages": z.object({
    content: text(6000).min(1),
    presentation: z.enum(["bubble", "narration"]).optional(),
    npcId: z.uuid().optional(),
  }),
  "POST /coc7/scenarios/{id}/rolls": cardRollSchema,
  "PATCH /coc7/characters/{id}/resources": z.object({
    ...bodyBase,
    hp: z.number().int().min(0),
    mp: z.number().int().min(0),
    san: z.number().int().min(0),
    luck: z.number().int().min(0).max(99),
  }),
  "POST /coc7/characters/{id}/growth": z.object({
    ...bodyBase,
    scenarioId: z.uuid(),
    skillId: text(50)
      .min(1)
      .regex(/^[a-zA-Z0-9_-]+$/),
    mode: z.enum(["direct", "check"]),
    amount: z.number().int().min(1).max(99).optional(),
    experienceConfirmed: z.boolean().default(false),
  }),
  "PATCH /coc7/scenarios/{id}/music": z.object({
    version: z.number().int().min(0),
    operationId: z.uuid(),
    action: z.enum(["add", "remove", "select", "play", "pause", "loop"]),
    input: z.string().trim().max(500).optional(),
    title: z.string().trim().max(100).optional(),
    trackId: z.uuid().optional(),
    loop: z.boolean().optional(),
  }),
  "POST /coc7/scenarios/{id}/npcs": npcInput,
  "PATCH /coc7/scenarios/{id}/npcs/{npcId}": npcInput.extend({ version: z.number().int().min(0) }),
  "POST /coc7/scenarios/{id}/npcs/import-text": z.object({ text: text(24000).min(1) }),
  "POST /coc7/scenarios/{id}/npcs/{npcId}/rolls": z.object({
    kind: z.enum(["attribute", "skill", "weapon", "sanity", "damage"]),
    key: text(80).default(""),
    difficulty: z.enum(["regular", "hard", "extreme"]).default("regular"),
    bonus: z.number().int().min(-2).max(2).default(0),
    purpose: text(500).min(1),
    audience: z.enum(["keeper", "table"]).default("keeper"),
  }),
  "POST /coc7/scenarios/{id}/whispers/{peerId}/read": z.object({ messageId: z.uuid() }),
  "POST /coc7/scenarios/{id}/whispers/{peerId}/messages": z.object({
    operationId: z.uuid(),
    content: text(6000).min(1),
  }),
  "POST /coc7/scenarios/{id}/whispers/{peerId}/rolls": cardRollSchema.extend({
    operationId: z.uuid(),
  }),
  "POST /coc7/scenarios/{id}/characters/{characterId}/backpack": operation,
  "POST /gm/characters/{id}/work-life/time": z
    .object({
      version: z.number().int().min(0),
      availableTime: z.number().int().min(0).max(30),
      operationId: z.string().uuid(),
    })
    .strict(),
  "POST /characters/me/work-life/mark": z
    .object({
      track: z.enum(trackIds),
      position: z.number().int().min(1).max(30),
      version: z.number().int().min(0),
      operationId: z.string().uuid(),
    })
    .strict(),
  "PATCH /characters/me": characterPatchSchema,
  "PATCH /gm/characters/{id}": characterPatchSchema,
};
