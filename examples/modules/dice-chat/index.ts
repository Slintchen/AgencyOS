// SPDX-License-Identifier: MIT
// 通用团: generic tabletop module with pixel RPG UI, reusable GM sheet templates,
// per-table custom sheet layouts, and per-table custom character sheets.
import { randomUUID } from "node:crypto";
import { ApiError, defineModule, isPlatformGm } from "@agencyos/module-sdk";
import type { GenericTable, ModuleChat, ModuleSheets } from "@agencyos/module-sdk";
import {
  applyD100BonusPenalty,
  buildAttrMap,
  clampDefaultDie,
  DICE_HELP_TEXT,
  evalArithmetic,
  judgeCheck,
  normalizeDiceExpr,
  parseCheckExpression,
  type ParsedCheckSpec,
  type SyntheticRollResult,
} from "./dice-commands.js";

type DiceChat = { chat: ModuleChat; sheets: ModuleSheets };

export const defaultSeats = 8;

const statLabels: Record<string, string> = { might: "力", wits: "智" };

type WidgetKind =
  | "heading"
  | "divider"
  | "spacer"
  | "portrait"
  | "text"
  | "textarea"
  | "number"
  | "resource"
  | "select"
  | "checkbox"
  | "dots"
  | "list"
  | "dice"
  | "note";

type SheetStyle = "paper" | "cards";

type CustomWidget = {
  id: string;
  key: string;
  kind: WidgetKind;
  label: string;
  span: number;
  x?: number;
  y?: number;
  h?: number;
  framed?: boolean;
  rowSpan?: number;
  height?: number;
  imageFit?: "contain" | "cover";
  hint?: string;
  see?: "all" | "owner" | "hosts";
  edit?: "owner" | "host" | "both";
  min?: number | null;
  max?: number | null;
  defaultValue?: unknown;
  color?: "red" | "blue" | "green" | "gold" | "purple";
  options?: string[];
  columns?: string[];
  expression?: string;
  noteText?: string;
};

type TemplateDoc = {
  _id: string;
  name: string;
  description: string;
  sheetStyle?: SheetStyle;
  widgets: CustomWidget[];
  createdBy: string;
  createdByName: string;
  createdAt: Date;
  updatedAt: Date;
};

type TableTemplateDoc = {
  _id: string; // tableId
  sourceTemplateId?: string | null;
  name: string;
  description: string;
  sheetStyle?: SheetStyle;
  widgets: CustomWidget[];
  updatedBy: string;
  updatedAt: Date;
};

type CustomSheetDoc = {
  _id: string; // `${tableId}:${ownerId}`
  tableId: string;
  ownerId: string;
  ownerName: string;
  characterName: string;
  values: Record<string, unknown>;
  updatedAt: Date;
};

type TableSettingsDoc = {
  _id: string; // tableId
  defaultDie: number; // 1..1000
  updatedBy: string;
  updatedAt: Date;
};

const VALID_KINDS = new Set<WidgetKind>([
  "heading",
  "divider",
  "spacer",
  "portrait",
  "text",
  "textarea",
  "number",
  "resource",
  "select",
  "checkbox",
  "dots",
  "list",
  "dice",
  "note",
]);

function sanitizeWidgets(raw: unknown): CustomWidget[] {
  if (!Array.isArray(raw)) throw new ApiError(400, "INVALID_TEMPLATE", "组件列表必须是数组。");
  if (raw.length > 80) throw new ApiError(400, "INVALID_TEMPLATE", "单张样板最多包含 80 个组件。");
  const out: CustomWidget[] = [];
  const usedIds = new Set<string>();
  const usedKeys = new Set<string>();
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new ApiError(400, "INVALID_TEMPLATE", `第 ${i + 1} 个组件格式无效。`);
    }
    const r = item as Record<string, unknown>;
    const kind = r.kind as WidgetKind;
    if (!VALID_KINDS.has(kind)) {
      throw new ApiError(400, "INVALID_TEMPLATE", `不支持的组件类型：${String(r.kind)}`);
    }
    const id =
      typeof r.id === "string" && r.id.trim() && !usedIds.has(r.id.trim())
        ? r.id.trim().slice(0, 64)
        : `w_${i + 1}_${randomUUID().slice(0, 6)}`;
    usedIds.add(id);
    let key =
      typeof r.key === "string" && r.key.trim()
        ? r.key
            .trim()
            .replace(/[^a-zA-Z0-9_\u4e00-\u9fa5-]/g, "_")
            .slice(0, 48)
        : `field_${i + 1}`;
    while (usedKeys.has(key)) key = `${key}_${i + 1}`;
    usedKeys.add(key);

    const spanRaw = Math.trunc(Number(r.span ?? 6));
    const span = Number.isFinite(spanRaw) ? Math.max(1, Math.min(12, spanRaw)) : 6;
    const xRaw = r.x === undefined || r.x === null ? undefined : Math.trunc(Number(r.x));
    const yRaw = r.y === undefined || r.y === null ? undefined : Math.trunc(Number(r.y));
    const hRaw = r.h === undefined || r.h === null ? undefined : Math.trunc(Number(r.h));
    const x =
      xRaw !== undefined && Number.isFinite(xRaw) && xRaw >= 1
        ? Math.min(Math.max(1, xRaw), Math.max(1, 13 - span))
        : undefined;
    const y =
      yRaw !== undefined && Number.isFinite(yRaw) && yRaw >= 1 ? Math.min(400, yRaw) : undefined;
    const h =
      hRaw !== undefined && Number.isFinite(hRaw) && hRaw >= 2 ? Math.min(80, hRaw) : undefined;
    const rowSpanRaw =
      r.rowSpan === undefined || r.rowSpan === null ? undefined : Math.trunc(Number(r.rowSpan));
    const rowSpan =
      rowSpanRaw !== undefined && Number.isFinite(rowSpanRaw) && rowSpanRaw >= 1
        ? Math.min(6, rowSpanRaw)
        : undefined;
    const heightRaw =
      r.height === undefined || r.height === null ? undefined : Math.trunc(Number(r.height));
    const height =
      heightRaw !== undefined && Number.isFinite(heightRaw)
        ? kind === "spacer"
          ? Math.max(16, Math.min(320, heightRaw))
          : Math.max(80, Math.min(720, heightRaw))
        : undefined;
    const imageFit =
      r.imageFit === "cover" ? "cover" : r.imageFit === "contain" ? "contain" : undefined;
    const framed = typeof r.framed === "boolean" ? r.framed : undefined;
    const label = typeof r.label === "string" ? r.label.slice(0, 80) : "";
    const see = r.see === "owner" || r.see === "hosts" ? r.see : "all";
    const edit = r.edit === "host" || r.edit === "both" ? r.edit : "owner";
    const color =
      r.color === "blue" || r.color === "green" || r.color === "gold" || r.color === "purple"
        ? r.color
        : "red";
    const min = r.min === null || r.min === undefined || r.min === "" ? null : Number(r.min);
    const max = r.max === null || r.max === undefined || r.max === "" ? null : Number(r.max);
    const options = Array.isArray(r.options)
      ? r.options
          .map((o) => String(o).trim())
          .filter(Boolean)
          .slice(0, 40)
      : undefined;
    const columns = Array.isArray(r.columns)
      ? r.columns
          .map((c) => String(c).trim())
          .filter(Boolean)
          .slice(0, 8)
      : undefined;
    out.push({
      id,
      key,
      kind,
      label,
      span,
      ...(x !== undefined ? { x } : {}),
      ...(y !== undefined ? { y } : {}),
      ...(h !== undefined ? { h } : {}),
      ...(framed !== undefined ? { framed } : {}),
      ...(rowSpan !== undefined ? { rowSpan } : {}),
      ...(height !== undefined ? { height } : {}),
      ...(imageFit !== undefined ? { imageFit } : {}),
      hint: typeof r.hint === "string" ? r.hint.slice(0, 200) : undefined,
      see,
      edit,
      min: min !== null && Number.isFinite(min) ? min : null,
      max: max !== null && Number.isFinite(max) ? max : null,
      defaultValue: r.defaultValue,
      color,
      options,
      columns,
      expression: typeof r.expression === "string" ? r.expression.trim().slice(0, 80) : undefined,
      noteText: typeof r.noteText === "string" ? r.noteText.slice(0, 1000) : undefined,
    });
  }
  return out;
}

function projectCustomSheet(
  doc: CustomSheetDoc,
  template: TableTemplateDoc | null,
  viewerId: string,
  access: { host: boolean; secrets: boolean },
) {
  const isOwner = doc.ownerId === viewerId;
  const widgets = template?.widgets ?? [];
  const widgetByKey = new Map(widgets.map((w) => [w.key, w]));
  const visibleValues: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(doc.values)) {
    const w = widgetByKey.get(k);
    if (!w) continue;
    if (w.see === "hosts" && !access.secrets && !access.host) continue;
    if (w.see === "owner" && !isOwner && !access.secrets && !access.host) continue;
    visibleValues[k] = v;
  }
  return {
    tableId: doc.tableId,
    ownerId: doc.ownerId,
    ownerName: doc.ownerName,
    characterName: doc.characterName,
    values: visibleValues,
    canEdit: isOwner || access.host,
    isOwner,
    updatedAt: doc.updatedAt.toISOString(),
  };
}

export function createDiceChatModule(options: { seats?: number } = {}) {
  const seats = options.seats ?? defaultSeats;
  return defineModule<DiceChat>({
    id: "dice-chat",
    name: "通用团",
    version: "0.3.0",
    sdk: "0.2.3",
    routePrefixes: ["/dice-chat"],
    capabilities: ["dice-chat"],
    tables: {
      openHosting: true,
      generic: {
        kind: "session",
        async join(_module: DiceChat, table: GenericTable) {
          if (table.participantIds.length >= seats)
            throw new ApiError(409, "DICE_CHAT_FULL", `这张桌最多坐 ${seats} 位玩家。`);
        },
        async started(module: DiceChat, table: GenericTable) {
          await module.chat.system(
            table.id,
            "跑团开始了！可以自由掷骰，或使用本桌角色卡上的快捷骰点。",
          );
        },
        async ended(module: DiceChat, table: GenericTable) {
          await module.chat.system(table.id, "这张桌已经结束。");
        },
      },
    },
    dice: { freeRolls: true },
    realtime: { spectators: true },
    sheets: {
      format: 1,
      kinds: [
        {
          id: "character",
          label: "角色",
          seat: "optional",
          limit: 10,
          groups: [
            {
              id: "basics",
              label: "基本",
              fields: [
                { id: "concept", type: "text", label: "概念", hint: "一句话说明这个角色。" },
                { id: "notes", type: "text", label: "笔记", multiline: true, see: "owner" },
                {
                  id: "hostNote",
                  type: "text",
                  label: "主持人备注",
                  multiline: true,
                  see: "hosts",
                  edit: "host",
                },
              ],
            },
            {
              id: "stats",
              label: "数值",
              fields: [
                { id: "might", type: "integer", label: "力", min: 0, max: 10, default: 3 },
                { id: "wits", type: "integer", label: "智", min: 0, max: 10, default: 3 },
                { id: "total", type: "integer", label: "合计", computed: true },
                {
                  id: "luck",
                  type: "resource",
                  label: "运气",
                  max: 10,
                  default: { current: 3, max: 3 },
                  edit: "both",
                },
              ],
            },
            {
              id: "gear",
              label: "物品",
              fields: [
                {
                  id: "items",
                  type: "list",
                  label: "物品",
                  maxItems: 20,
                  item: [
                    { id: "name", type: "text", label: "名称", maxLength: 60 },
                    { id: "count", type: "integer", label: "数量", min: 0, max: 99, default: 1 },
                  ],
                },
              ],
            },
          ],
          actions: [
            {
              id: "roll",
              label: "掷骰",
              hint: "掷 1d20，加上选中的数值。",
              group: "stats",
              params: [
                {
                  id: "stat",
                  type: "choice",
                  label: "数值",
                  options: [
                    { value: "might", label: "力" },
                    { value: "wits", label: "智" },
                  ],
                },
              ],
            },
            { id: "use", label: "使用", hint: "用掉一件。", list: "items" },
          ],
        },
      ],
      compute: (_module, sheet) => ({
        total: (sheet.values.might as number) + (sheet.values.wits as number),
      }),
      async run(module, call) {
        if (call.action === "roll") {
          const stat = call.params.stat as string;
          const value = call.sheet.values[stat] as number;
          const expression = value > 0 ? `1d20+${value}` : "1d20";
          const roll = await call.roll(expression, {
            purpose: `${statLabels[stat]}（${expression}）`,
          });
          await call.say(`${call.sheet.name}以${statLabels[stat]}掷骰：${roll.total}。`);
          return;
        }
        const item = call.item!;
        const count = item.count as number;
        if (count < 1) throw new ApiError(409, "DICE_CHAT_NONE_LEFT", "这件物品已经用完了。");
        const rows = (call.sheet.values.items as Record<string, unknown>[]).map((row) =>
          row.id === item.id ? { ...row, count: count - 1 } : row,
        );
        await module.sheets.update(call.sheet.id, { items: rows }, { version: call.sheet.version });
        await call.say(`${call.sheet.name}用掉了一件「${item.name as string}」。`);
      },
    },
    async register(ctx) {
      const { app, storage, tables, grants, dice: diceService, chat } = ctx;
      const dice = diceService.registerModule();
      const templatesCol = storage.collection<TemplateDoc>("dice-chatTemplates");
      const tableTemplatesCol = storage.collection<TableTemplateDoc>("dice-chatTableTemplates");
      const customSheetsCol = storage.collection<CustomSheetDoc>("dice-chatCustomSheets");
      const tableSettingsCol = storage.collection<TableSettingsDoc>("dice-chatTableSettings");

      const wrap =
        <Req, Rep>(fn: (req: Req, reply: Rep) => Promise<unknown>) =>
        async (req: Req, reply: Rep) => {
          try {
            return await fn(req, reply);
          } catch (err) {
            const e = err as { status?: number; code?: string; message?: string };
            if (typeof e.status === "number" && e.status >= 400 && e.status < 600 && e.code) {
              return (reply as { code(s: number): { send(b: unknown): unknown } })
                .code(e.status)
                .send({ error: { code: e.code, message: e.message || "请求失败。" } });
            }
            throw err;
          }
        };

      async function rollAndRecord(request: {
        tableId: string;
        actorId: string;
        expression: string;
        purpose: string;
        visibility: "table" | "hosts" | "private";
      }) {
        const batch = dice.batch();
        let draft;
        try {
          draft = batch.roll(request);
        } catch (err) {
          throw new ApiError(400, "INVALID_DICE_EXPRESSION", (err as Error).message);
        }
        await dice.record(batch.drafts);
        return {
          id: draft._id,
          module: draft.module,
          tableId: draft.tableId,
          actorId: draft.actorId,
          expression: draft.expression,
          terms: draft.terms,
          modifier: draft.modifier,
          total: draft.total,
          purpose: draft.purpose,
          visibility: draft.visibility,
          createdAt: draft.createdAt.toISOString(),
          adjustments: [] as [],
        };
      }

      async function getTableDefaultDie(tableId: string): Promise<number> {
        const doc = await tableSettingsCol.findOne({ _id: tableId });
        return clampDefaultDie(doc?.defaultDie, 100);
      }

      function makeSyntheticRoll(opts: {
        tableId: string;
        actorId: string;
        expression: string;
        sides: number;
        total: number;
        purpose: string;
        visibility: "table" | "hosts" | "private";
      }): SyntheticRollResult {
        return {
          id: randomUUID(),
          module: "dice-chat",
          tableId: opts.tableId,
          actorId: opts.actorId,
          expression: opts.expression,
          terms: [
            {
              sign: 1,
              count: 1,
              sides: opts.sides,
              keep: null,
              faces: [opts.total],
              kept: [true],
            },
          ],
          modifier: 0,
          total: opts.total,
          purpose: opts.purpose,
          visibility: opts.visibility,
          createdAt: new Date().toISOString(),
          adjustments: [],
        };
      }

      async function executeSingleCheck(opts: {
        tableId: string;
        actorId: string;
        actorName: string;
        spec: ParsedCheckSpec;
        defaultDie: number;
        visibility: "table" | "hosts";
      }): Promise<{
        roll: unknown;
        line: string;
        finalVal: number;
        tier: string;
        success: boolean;
      }> {
        const { tableId, actorId, actorName, spec, defaultDie, visibility } = opts;
        const bp = spec.bonusPenalty;
        const reasonTail = spec.reason ? `（${spec.reason}）` : "";

        // 1-sided default die
        if (defaultDie === 1) {
          const outcome = judgeCheck(1, spec.target, 1);
          const line = `${actorName} 进行「${spec.label}」判定${reasonTail}：D1 = 1 / ${spec.target} 【${outcome.tier}】`;
          const roll = makeSyntheticRoll({
            tableId,
            actorId,
            expression: "1d1",
            sides: 1,
            total: 1,
            purpose: line,
            visibility,
          });
          return { roll, line, finalVal: 1, tier: outcome.tier, success: outcome.success };
        }

        // Standard / Bonus / Penalty check
        if (bp && defaultDie === 100) {
          const base = await rollAndRecord({
            tableId,
            actorId,
            expression: "1d100",
            purpose: `${actorName} 进行「${spec.label}」${bp.kind === "b" ? "奖励骰" : "惩罚骰"}判定${reasonTail}（目标 ${spec.target}）`,
            visibility,
          });
          const calc = applyD100BonusPenalty(base.total, bp.kind, bp.count);
          const outcome = judgeCheck(calc.finalRoll, spec.target, 100);
          const bpTag = bp.kind === "b" ? `奖励骰×${bp.count}` : `惩罚骰×${bp.count}`;
          const line = `${actorName} 进行「${spec.label}」判定${reasonTail}（${bpTag}，候选 [${calc.candidates.join(" / ")}]）：D100 = ${calc.finalRoll} / ${spec.target} 【${outcome.tier}】`;
          return {
            roll: base,
            line,
            finalVal: calc.finalRoll,
            tier: outcome.tier,
            success: outcome.success,
          };
        }

        const expr = bp
          ? `${1 + bp.count}d${defaultDie}${bp.kind === "b" ? "kl1" : "kh1"}`
          : `1d${defaultDie}`;
        const rolled = await rollAndRecord({
          tableId,
          actorId,
          expression: expr,
          purpose: `${actorName} 进行「${spec.label}」判定${reasonTail}（D${defaultDie} 目标 ${spec.target}）`,
          visibility,
        });
        const outcome = judgeCheck(rolled.total, spec.target, defaultDie);
        const bpSuffix = bp
          ? bp.kind === "b"
            ? `（奖励骰×${bp.count}）`
            : `（惩罚骰×${bp.count}）`
          : "";
        const line = `${actorName} 进行「${spec.label}」判定${reasonTail}${bpSuffix}：D${defaultDie} = ${rolled.total} / ${spec.target} 【${outcome.tier}】`;
        return {
          roll: rolled,
          line,
          finalVal: rolled.total,
          tier: outcome.tier,
          success: outcome.success,
        };
      }

      async function canManageTemplates(user: {
        id: string;
        displayName: string;
        email: string;
        role: "gm" | "player";
      }) {
        return grants.canHostIn(user, "dice-chat");
      }

      const templateView = (t: TemplateDoc) => ({
        id: t._id,
        name: t.name,
        description: t.description,
        sheetStyle: t.sheetStyle === "cards" ? "cards" : "paper",
        widgets: t.widgets,
        createdBy: t.createdBy,
        createdByName: t.createdByName,
        createdAt: t.createdAt.toISOString(),
        updatedAt: t.updatedAt.toISOString(),
      });

      // 1. GM / Host reusable sheet template library
      app.get("/api/v1/dice-chat/templates", async (req) => {
        if (!(await canManageTemplates(req.user))) {
          throw new ApiError(
            403,
            "FORBIDDEN",
            "仅平台 GM 或持有通用团主持授权的用户可管理样板库。",
          );
        }
        const filter = isPlatformGm(req.user) ? {} : { createdBy: req.user.id };
        const list = await templatesCol.find(filter).sort({ updatedAt: -1 }).limit(100).toArray();
        return { data: list.map(templateView) };
      });

      app.post("/api/v1/dice-chat/templates", async (req, reply) => {
        if (!(await canManageTemplates(req.user))) {
          throw new ApiError(403, "FORBIDDEN", "仅平台 GM 或持有通用团主持授权的用户可保存样板。");
        }
        const body = (req.body ?? {}) as Record<string, unknown>;
        const name = typeof body.name === "string" ? body.name.trim().slice(0, 80) : "";
        if (!name) throw new ApiError(400, "INVALID_TEMPLATE", "请填写角色卡样板名称。");
        const description =
          typeof body.description === "string" ? body.description.trim().slice(0, 300) : "";
        const sheetStyle: SheetStyle = body.sheetStyle === "cards" ? "cards" : "paper";
        const widgets = sanitizeWidgets(body.widgets ?? []);
        const now = new Date();
        const doc: TemplateDoc = {
          _id: randomUUID(),
          name,
          description,
          sheetStyle,
          widgets,
          createdBy: req.user.id,
          createdByName: req.user.displayName,
          createdAt: now,
          updatedAt: now,
        };
        await templatesCol.insertOne(doc);
        reply.code(201);
        return { data: templateView(doc) };
      });

      app.patch("/api/v1/dice-chat/templates/:id", async (req) => {
        if (!(await canManageTemplates(req.user))) {
          throw new ApiError(403, "FORBIDDEN", "无权修改该样板。");
        }
        const { id } = req.params as { id: string };
        const existing = await templatesCol.findOne({ _id: id });
        if (!existing) throw new ApiError(404, "NOT_FOUND", "样板不存在。");
        if (!isPlatformGm(req.user) && existing.createdBy !== req.user.id) {
          throw new ApiError(403, "FORBIDDEN", "只能修改自己创建的样板。");
        }
        const body = (req.body ?? {}) as Record<string, unknown>;
        const name = typeof body.name === "string" ? body.name.trim().slice(0, 80) : existing.name;
        if (!name) throw new ApiError(400, "INVALID_TEMPLATE", "样板名称不能为空。");
        const description =
          typeof body.description === "string"
            ? body.description.trim().slice(0, 300)
            : existing.description;
        const sheetStyle: SheetStyle =
          body.sheetStyle === "cards" || body.sheetStyle === "paper"
            ? body.sheetStyle
            : (existing.sheetStyle ?? "paper");
        const widgets =
          body.widgets !== undefined ? sanitizeWidgets(body.widgets) : existing.widgets;
        const updatedAt = new Date();
        await templatesCol.updateOne(
          { _id: id },
          { $set: { name, description, sheetStyle, widgets, updatedAt } },
        );
        return {
          data: templateView({ ...existing, name, description, sheetStyle, widgets, updatedAt }),
        };
      });

      app.delete("/api/v1/dice-chat/templates/:id", async (req) => {
        if (!(await canManageTemplates(req.user))) {
          throw new ApiError(403, "FORBIDDEN", "无权删除该样板。");
        }
        const { id } = req.params as { id: string };
        const existing = await templatesCol.findOne({ _id: id });
        if (!existing) throw new ApiError(404, "NOT_FOUND", "样板不存在。");
        if (!isPlatformGm(req.user) && existing.createdBy !== req.user.id) {
          throw new ApiError(403, "FORBIDDEN", "只能删除自己创建的样板。");
        }
        await templatesCol.deleteOne({ _id: id });
        return { data: { deleted: true, id } };
      });

      // 2. Per-table independent custom sheet template
      app.get("/api/v1/dice-chat/tables/:tableId/template", async (req) => {
        const { tableId } = req.params as { tableId: string };
        const seat = await tables.seats(tableId);
        if (!seat || seat.module !== "dice-chat") {
          throw new ApiError(404, "TABLE_NOT_FOUND", "未找到该通用团桌。");
        }
        const acc = seat.of(req.user);
        if (!acc.viewer)
          throw new ApiError(403, "FORBIDDEN", "仅本桌成员与主持可查看本桌卡面样板。");
        const doc = await tableTemplatesCol.findOne({ _id: tableId });
        if (!doc) return { data: null };
        return {
          data: {
            tableId: doc._id,
            sourceTemplateId: doc.sourceTemplateId ?? null,
            name: doc.name,
            description: doc.description,
            sheetStyle: doc.sheetStyle === "cards" ? "cards" : "paper",
            widgets: doc.widgets,
            updatedBy: doc.updatedBy,
            updatedAt: doc.updatedAt.toISOString(),
          },
        };
      });

      app.put("/api/v1/dice-chat/tables/:tableId/template", async (req) => {
        const { tableId } = req.params as { tableId: string };
        const seat = await tables.seats(tableId);
        if (!seat || seat.module !== "dice-chat") {
          throw new ApiError(404, "TABLE_NOT_FOUND", "未找到该通用团桌。");
        }
        const acc = seat.of(req.user);
        if (!acc.host) throw new ApiError(403, "FORBIDDEN", "仅本桌主持人可修改本桌角色卡样板。");
        if (seat.table.status === "ended") {
          throw new ApiError(409, "TABLE_ENDED", "本桌已结束，不能再修改卡面样板。");
        }
        const body = (req.body ?? {}) as Record<string, unknown>;
        const name = typeof body.name === "string" ? body.name.trim().slice(0, 80) : "";
        if (!name) throw new ApiError(400, "INVALID_TEMPLATE", "请填写本桌角色卡样板名称。");
        const description =
          typeof body.description === "string" ? body.description.trim().slice(0, 300) : "";
        const sheetStyle: SheetStyle = body.sheetStyle === "cards" ? "cards" : "paper";
        const widgets = sanitizeWidgets(body.widgets ?? []);
        const sourceTemplateId =
          typeof body.sourceTemplateId === "string" && body.sourceTemplateId
            ? body.sourceTemplateId
            : null;
        const now = new Date();
        const doc: TableTemplateDoc = {
          _id: tableId,
          sourceTemplateId,
          name,
          description,
          sheetStyle,
          widgets,
          updatedBy: req.user.id,
          updatedAt: now,
        };
        await tableTemplatesCol.replaceOne({ _id: tableId }, doc, { upsert: true });
        return {
          data: {
            tableId: doc._id,
            sourceTemplateId: doc.sourceTemplateId ?? null,
            name: doc.name,
            description: doc.description,
            sheetStyle: doc.sheetStyle,
            widgets: doc.widgets,
            updatedBy: doc.updatedBy,
            updatedAt: doc.updatedAt.toISOString(),
          },
        };
      });

      // 2.5 Per-table settings (defaultDie 1..1000)
      app.get(
        "/api/v1/dice-chat/tables/:tableId/settings",
        wrap(async (req: any) => {
          const { tableId } = req.params as { tableId: string };
          const seat = await tables.seats(tableId);
          if (!seat || seat.module !== "dice-chat") {
            throw new ApiError(404, "TABLE_NOT_FOUND", "未找到该通用团桌。");
          }
          const acc = seat.of(req.user);
          if (!acc.viewer) throw new ApiError(403, "FORBIDDEN", "仅本桌成员与主持可查看桌面设定。");
          const doc = await tableSettingsCol.findOne({ _id: tableId });
          return {
            data: {
              tableId,
              defaultDie: clampDefaultDie(doc?.defaultDie, 100),
              updatedAt: doc?.updatedAt ? doc.updatedAt.toISOString() : null,
            },
          };
        }),
      );

      app.put(
        "/api/v1/dice-chat/tables/:tableId/settings",
        wrap(async (req: any) => {
          const { tableId } = req.params as { tableId: string };
          const seat = await tables.seats(tableId);
          if (!seat || seat.module !== "dice-chat") {
            throw new ApiError(404, "TABLE_NOT_FOUND", "未找到该通用团桌。");
          }
          const acc = seat.of(req.user);
          if (!acc.host) throw new ApiError(403, "FORBIDDEN", "仅本桌主持人可修改默认骰面。");
          if (seat.table.status === "ended") {
            throw new ApiError(409, "TABLE_ENDED", "本桌已结束，不能再修改桌面设定。");
          }
          const body = (req.body ?? {}) as Record<string, unknown>;
          const rawDie = Number(body.defaultDie);
          if (!Number.isInteger(rawDie) || rawDie < 1 || rawDie > 1000) {
            throw new ApiError(400, "INVALID_DEFAULT_DIE", "默认骰面必须是 1 到 1000 之间的整数。");
          }
          const now = new Date();
          await tableSettingsCol.replaceOne(
            { _id: tableId },
            { defaultDie: rawDie, updatedBy: req.user.id, updatedAt: now },
            { upsert: true },
          );
          return {
            data: {
              tableId,
              defaultDie: rawDie,
              updatedAt: now.toISOString(),
            },
          };
        }),
      );

      // 3. Per-table custom character sheets
      app.get("/api/v1/dice-chat/tables/:tableId/custom-sheets", async (req) => {
        const { tableId } = req.params as { tableId: string };
        const seat = await tables.seats(tableId);
        if (!seat || seat.module !== "dice-chat") {
          throw new ApiError(404, "TABLE_NOT_FOUND", "未找到该通用团桌。");
        }
        const acc = seat.of(req.user);
        if (!acc.viewer) throw new ApiError(403, "FORBIDDEN", "仅本桌成员与主持可查看本桌角色卡。");
        const tpl = await tableTemplatesCol.findOne({ _id: tableId });
        const docs = await customSheetsCol.find({ tableId }).sort({ updatedAt: -1 }).toArray();
        return {
          data: docs.map((d) => projectCustomSheet(d, tpl, req.user.id, acc)),
        };
      });

      app.put("/api/v1/dice-chat/tables/:tableId/custom-sheets/:ownerId", async (req) => {
        const { tableId, ownerId } = req.params as { tableId: string; ownerId: string };
        const seat = await tables.seats(tableId);
        if (!seat || seat.module !== "dice-chat") {
          throw new ApiError(404, "TABLE_NOT_FOUND", "未找到该通用团桌。");
        }
        const acc = seat.of(req.user);
        const isSelf = ownerId === req.user.id;
        if (!acc.host && !(isSelf && acc.member)) {
          throw new ApiError(403, "FORBIDDEN", "只能编辑自己在本桌的角色卡，或由本桌主持人编辑。");
        }
        if (seat.table.status === "ended") {
          throw new ApiError(409, "TABLE_ENDED", "本桌已结束，角色卡已锁定。");
        }
        const tpl = await tableTemplatesCol.findOne({ _id: tableId });
        if (!tpl) {
          throw new ApiError(409, "NO_TABLE_TEMPLATE", "本桌尚未配置角色卡样板。");
        }
        const body = (req.body ?? {}) as Record<string, unknown>;
        const sheetId = `${tableId}:${ownerId}`;
        const existing = await customSheetsCol.findOne({ _id: sheetId });
        const ownerAcc = await ctx.accounts.get(ownerId);
        const ownerName = existing?.ownerName ?? ownerAcc?.displayName ?? req.user.displayName;
        const characterName =
          typeof body.characterName === "string" && body.characterName.trim()
            ? body.characterName.trim().slice(0, 80)
            : existing?.characterName || `${ownerName} 的角色`;
        const incoming =
          body.values && typeof body.values === "object" && !Array.isArray(body.values)
            ? (body.values as Record<string, unknown>)
            : {};
        const mergedValues: Record<string, unknown> = { ...(existing?.values ?? {}) };
        for (const w of tpl.widgets) {
          if (!Object.hasOwn(incoming, w.key)) continue;
          const canWrite =
            w.edit === "both"
              ? isSelf || acc.host
              : w.edit === "host"
                ? acc.host
                : isSelf || acc.host;
          if (!canWrite) continue;
          if (w.kind === "portrait") {
            const val = incoming[w.key];
            const rawVal = typeof val === "string" ? val.trim() : "";
            if (
              rawVal === "" ||
              /^https?:\/\//i.test(rawVal) ||
              /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(rawVal)
            ) {
              mergedValues[w.key] = rawVal.slice(0, 450_000);
            }
            continue;
          }
          mergedValues[w.key] = incoming[w.key];
        }
        const now = new Date();
        const doc: CustomSheetDoc = {
          _id: sheetId,
          tableId,
          ownerId,
          ownerName,
          characterName,
          values: mergedValues,
          updatedAt: now,
        };
        await customSheetsCol.replaceOne({ _id: sheetId }, doc, { upsert: true });
        return { data: projectCustomSheet(doc, tpl, req.user.id, acc) };
      });

      app.post(
        "/api/v1/dice-chat/tables/:tableId/custom-sheets/:ownerId/roll",
        wrap(async (req: any) => {
          const { tableId, ownerId } = req.params as { tableId: string; ownerId: string };
          const seat = await tables.seats(tableId);
          if (!seat || seat.module !== "dice-chat") {
            throw new ApiError(404, "TABLE_NOT_FOUND", "未找到该通用团桌。");
          }
          const acc = seat.of(req.user);
          const isSelf = ownerId === req.user.id;
          if (!acc.host && !(isSelf && acc.member)) {
            throw new ApiError(403, "FORBIDDEN", "无权使用这张角色卡掷骰。");
          }
          if (seat.table.status !== "active") {
            throw new ApiError(409, "TABLE_NOT_ACTIVE", "请等待主持人开始本桌后再使用角色卡掷骰。");
          }
          const tpl = await tableTemplatesCol.findOne({ _id: tableId });
          if (!tpl) throw new ApiError(409, "NO_TABLE_TEMPLATE", "本桌尚未配置角色卡样板。");
          const body = (req.body ?? {}) as Record<string, unknown>;
          const widgetId = typeof body.widgetId === "string" ? body.widgetId : "";
          const widget = tpl.widgets.find((w) => w.id === widgetId && w.kind === "dice");
          if (!widget) throw new ApiError(404, "WIDGET_NOT_FOUND", "未找到对应的骰点组件。");
          const sheet = await customSheetsCol.findOne({ _id: `${tableId}:${ownerId}` });
          const values = sheet?.values ?? {};
          const defaultDie = await getTableDefaultDie(tableId);
          const attrMap = buildAttrMap(tpl.widgets, values);
          const actorName = sheet?.characterName ?? req.user.displayName;
          const label = widget.label || "快捷掷骰";
          const rawExpr = (widget.expression || `1d${defaultDie}`).trim();

          // Check expression: ra / rc / rah / rch / rb / rp
          const checkSpec = parseCheckExpression(rawExpr, attrMap, label);
          if (checkSpec) {
            if (!Number.isFinite(checkSpec.target)) {
              throw new ApiError(
                400,
                "INVALID_CHECK_TARGET",
                `无法解析判定目标「${checkSpec.label}」，请检查字段键名或填写数值。`,
              );
            }
            const vis = checkSpec.hidden || body.visibility === "hosts" ? "hosts" : "table";
            const res = await executeSingleCheck({
              tableId,
              actorId: req.user.id,
              actorName,
              spec: { ...checkSpec, label: checkSpec.label || label },
              defaultDie,
              visibility: vis,
            });
            if (vis === "table") {
              await chat.system(tableId, `🎲 ${res.line}`);
            } else {
              await chat.system(tableId, `🎲 ${actorName} 触发了暗骰判定「${label}」。`);
            }
            return { data: res.roll };
          }

          // Standard XdN dice expression
          const normalized = normalizeDiceExpr(rawExpr, defaultDie, attrMap);
          const vis = body.visibility === "hosts" ? "hosts" : "table";
          if (normalized.constantTotal !== null) {
            const line = `${actorName} 触发「${label}」（${normalized.displayExpr}）：总计 ${normalized.constantTotal}`;
            if (vis === "table") await chat.system(tableId, `🎲 ${line}`);
            return {
              data: makeSyntheticRoll({
                tableId,
                actorId: req.user.id,
                expression: normalized.displayExpr,
                sides: 1,
                total: normalized.constantTotal,
                purpose: line,
                visibility: vis,
              }),
            };
          }

          const roll = await rollAndRecord({
            tableId,
            actorId: req.user.id,
            expression: normalized.expression,
            purpose: `${actorName} · ${label}（${normalized.displayExpr}）`,
            visibility: vis,
          });
          if (vis === "table") {
            await chat.system(
              tableId,
              `🎲 ${actorName} 触发「${label}」（${normalized.displayExpr}）：总计 ${roll.total}`,
            );
          } else {
            await chat.system(tableId, `🎲 ${actorName} 触发了暗骰「${label}」。`);
          }
          return { data: roll };
        }),
      );

      // 4. Dice! (溯洄骰) slash-command execution inside table chat
      app.post(
        "/api/v1/dice-chat/tables/:tableId/command",
        wrap(async (req: any) => {
          const { tableId } = req.params as { tableId: string };
          const seat = await tables.seats(tableId);
          if (!seat || seat.module !== "dice-chat") {
            throw new ApiError(404, "TABLE_NOT_FOUND", "未找到该通用团桌。");
          }
          const acc = seat.of(req.user);
          if (!acc.host && !acc.member) {
            throw new ApiError(403, "FORBIDDEN", "仅本桌主持人或入座玩家可使用骰子指令。");
          }
          if (seat.table.status === "ended") {
            throw new ApiError(409, "TABLE_ENDED", "本桌已结束，不能再执行指令。");
          }
          const body = (req.body ?? {}) as Record<string, unknown>;
          const rawCmd = typeof body.command === "string" ? body.command.trim() : "";
          if (!rawCmd.startsWith("/") && !rawCmd.startsWith("／")) {
            throw new ApiError(400, "INVALID_COMMAND", "指令必须以 / 开头。");
          }
          const stripped = rawCmd.slice(1).trim();
          if (!stripped) {
            return { data: { reply: DICE_HELP_TEXT } };
          }

          const defaultDie = await getTableDefaultDie(tableId);
          const tpl = await tableTemplatesCol.findOne({ _id: tableId });
          const sheetId = `${tableId}:${req.user.id}`;
          const sheet = await customSheetsCol.findOne({ _id: sheetId });
          const actorName = sheet?.characterName || req.user.displayName;
          const attrMap = buildAttrMap(tpl?.widgets ?? [], sheet?.values ?? {});

          // /help
          if (/^(help|h|\?)$/i.test(stripped)) {
            return {
              data: {
                defaultDie,
                reply: `${DICE_HELP_TEXT}\n当前本桌默认骰面：D${defaultDie}`,
              },
            };
          }

          // /set [1-1000]
          const setMatch = /^set(?:\s+(\S+))?$/i.exec(stripped);
          if (setMatch) {
            const arg = setMatch[1];
            if (!arg) {
              return {
                data: {
                  defaultDie,
                  reply: `当前本桌默认骰面为 D${defaultDie}（合法范围 1–1000）。主持人可输入 /set <面数> 修改。`,
                },
              };
            }
            if (!acc.host) {
              throw new ApiError(403, "FORBIDDEN", "仅本桌主持人可通过 /set 修改默认骰面。");
            }
            const n = Number(arg.replace(/^d/i, ""));
            if (!Number.isInteger(n) || n < 1 || n > 1000) {
              throw new ApiError(
                400,
                "INVALID_DEFAULT_DIE",
                "默认骰面必须是 1 到 1000 之间的整数。",
              );
            }
            const now = new Date();
            await tableSettingsCol.replaceOne(
              { _id: tableId },
              { defaultDie: n, updatedBy: req.user.id, updatedAt: now },
              { upsert: true },
            );
            await chat.system(
              tableId,
              `🎲 主持人 ${req.user.displayName} 将本桌默认骰面设为 D${n}。`,
            );
            return {
              data: {
                defaultDie: n,
                reply: `已将本桌默认骰面更新为 D${n}。`,
              },
            };
          }

          // /st (inspect or update player's custom sheet attributes)
          const stMatch = /^st(?:\s+(.*))?$/i.exec(stripped);
          if (stMatch) {
            const args = (stMatch[1] ?? "").trim();
            if (!tpl) {
              throw new ApiError(
                409,
                "NO_TABLE_TEMPLATE",
                "本桌尚未配置角色卡样板，无法使用 /st。",
              );
            }
            if (!args || /^show$/i.test(args)) {
              const items: string[] = [];
              for (const w of tpl.widgets) {
                if (w.kind !== "number" && w.kind !== "resource" && w.kind !== "dots") continue;
                const rawV = Object.hasOwn(sheet?.values ?? {}, w.key)
                  ? sheet!.values[w.key]
                  : w.defaultValue;
                if (
                  w.kind === "resource" &&
                  rawV &&
                  typeof rawV === "object" &&
                  !Array.isArray(rawV)
                ) {
                  const r = rawV as { current?: unknown; max?: unknown };
                  items.push(`${w.label || w.key}: ${r.current ?? 0}/${r.max ?? 0}`);
                } else {
                  items.push(`${w.label || w.key}: ${rawV ?? 0}`);
                }
              }
              return {
                data: {
                  defaultDie,
                  reply: items.length
                    ? `【${actorName} 的属性】\n${items.join(" · ")}`
                    : "当前角色卡暂无数值/资源属性。",
                },
              };
            }

            // Parse tokens like `力量:65`, `hp-3`, `san+1d6`, `str=70`
            const tokens = args.split(/\s+/);
            const nextValues: Record<string, unknown> = { ...(sheet?.values ?? {}) };
            const changes: string[] = [];
            for (const token of tokens) {
              const setPair = /^([^:：=+-]+)[:：=](.+)$/.exec(token);
              const deltaPair = !setPair ? /^([^:：=+-]+)([+-])(.+)$/.exec(token) : null;
              const rawName = (setPair?.[1] ?? deltaPair?.[1] ?? "").trim().toLowerCase();
              if (!rawName) continue;
              const entry = attrMap.get(rawName);
              const widget = entry
                ? tpl.widgets.find((w) => w.key === entry.key)
                : tpl.widgets.find(
                    (w) =>
                      w.key.toLowerCase() === rawName ||
                      (w.label && w.label.trim().toLowerCase() === rawName),
                  );
              if (!widget) {
                throw new ApiError(400, "ATTR_NOT_FOUND", `角色卡上未找到属性「${rawName}」。`);
              }
              if (widget.edit === "host" && !acc.host) {
                throw new ApiError(
                  403,
                  "FORBIDDEN",
                  `属性「${widget.label || widget.key}」仅主持人可修改。`,
                );
              }
              const curVal = entry ? entry.value : 0;
              const rhsRaw = (setPair?.[2] ?? deltaPair?.[3] ?? "").trim();
              let rhsVal = evalArithmetic(rhsRaw, attrMap);
              if (rhsVal === null && /d/i.test(rhsRaw)) {
                const norm = normalizeDiceExpr(rhsRaw, defaultDie, attrMap);
                if (norm.constantTotal !== null) {
                  rhsVal = norm.constantTotal;
                } else if (seat.table.status === "active") {
                  const r = await rollAndRecord({
                    tableId,
                    actorId: req.user.id,
                    expression: norm.expression,
                    purpose: `${actorName} · /st ${token}`,
                    visibility: "table",
                  });
                  rhsVal = r.total;
                } else {
                  throw new ApiError(409, "TABLE_NOT_ACTIVE", "本桌尚未开始，不能在 /st 中掷骰。");
                }
              }
              if (rhsVal === null) {
                throw new ApiError(400, "INVALID_ST", `无法解析属性数值「${token}」。`);
              }
              const updatedNum = setPair
                ? rhsVal
                : deltaPair![2] === "+"
                  ? curVal + rhsVal
                  : curVal - rhsVal;
              if (widget.kind === "resource") {
                const prevObj =
                  nextValues[widget.key] &&
                  typeof nextValues[widget.key] === "object" &&
                  !Array.isArray(nextValues[widget.key])
                    ? (nextValues[widget.key] as { current?: number; max?: number })
                    : ((widget.defaultValue as { current?: number; max?: number }) ?? {
                        current: curVal,
                        max: Math.max(curVal, updatedNum, 10),
                      });
                nextValues[widget.key] = { ...prevObj, current: updatedNum };
              } else {
                nextValues[widget.key] = updatedNum;
              }
              changes.push(`${widget.label || widget.key}：${curVal} → ${updatedNum}`);
            }
            if (!changes.length) {
              throw new ApiError(400, "INVALID_ST", "用法示例：/st show 或 /st 力量:65 hp-3");
            }
            const now = new Date();
            await customSheetsCol.replaceOne(
              { _id: sheetId },
              {
                tableId,
                ownerId: req.user.id,
                ownerName: sheet?.ownerName ?? req.user.displayName,
                characterName: actorName,
                values: nextValues,
                updatedAt: now,
              },
              { upsert: true },
            );
            await chat.system(tableId, `📝 ${actorName} 更新属性：${changes.join("，")}`);
            return {
              data: {
                defaultDie,
                sheetUpdated: true,
                reply: `已更新属性：${changes.join("，")}`,
              },
            };
          }

          // All rolling commands below require an active table
          if (seat.table.status !== "active") {
            throw new ApiError(
              409,
              "TABLE_NOT_ACTIVE",
              "本桌尚未开始，请等待主持人点击「开始本桌」后再使用掷骰指令。",
            );
          }

          // /sc <successLoss>/<failLoss> [sanValue]
          const scMatch = /^sc\s+([^\s/]+)\/([^\s]+)(?:\s+(\S+))?$/i.exec(stripped);
          if (scMatch) {
            const sucLossRaw = scMatch[1];
            const failLossRaw = scMatch[2];
            const explicitSan = scMatch[3];
            const sanEntry =
              attrMap.get("san") ??
              attrMap.get("理智") ??
              attrMap.get("理智值") ??
              attrMap.get("san值");
            const currentSan =
              explicitSan !== undefined
                ? evalArithmetic(explicitSan, attrMap)
                : (sanEntry?.value ?? null);
            if (currentSan === null) {
              throw new ApiError(
                400,
                "INVALID_SC",
                "未在角色卡中找到 SAN/理智 属性，请指定当前值，例如 /sc 0/1d6 65",
              );
            }
            const checkRes = await executeSingleCheck({
              tableId,
              actorId: req.user.id,
              actorName,
              spec: {
                cmd: "ra",
                hidden: false,
                rounds: 1,
                difficulty: "normal",
                label: "理智检定",
                target: currentSan,
                reason: `${sucLossRaw}/${failLossRaw}`,
              },
              defaultDie,
              visibility: "table",
            });
            const lossExprRaw = checkRes.success ? sucLossRaw : failLossRaw;
            let lossVal = evalArithmetic(lossExprRaw, attrMap);
            const rollsOut: unknown[] = [checkRes.roll];
            if (lossVal === null) {
              const normLoss = normalizeDiceExpr(lossExprRaw, defaultDie, attrMap);
              if (normLoss.constantTotal !== null) {
                lossVal = normLoss.constantTotal;
              } else {
                const lr = await rollAndRecord({
                  tableId,
                  actorId: req.user.id,
                  expression: normLoss.expression,
                  purpose: `${actorName} · 理智损失（${normLoss.displayExpr}）`,
                  visibility: "table",
                });
                lossVal = lr.total;
                rollsOut.push(lr);
              }
            }
            lossVal = Math.max(0, lossVal);
            const newSan = Math.max(0, currentSan - lossVal);
            let sheetUpdated = false;
            if (sanEntry && tpl) {
              const sanWidget = tpl.widgets.find((w) => w.key === sanEntry.key);
              if (sanWidget && (sanWidget.edit !== "host" || acc.host)) {
                const nextValues: Record<string, unknown> = { ...(sheet?.values ?? {}) };
                if (sanWidget.kind === "resource") {
                  const prevObj =
                    nextValues[sanWidget.key] && typeof nextValues[sanWidget.key] === "object"
                      ? (nextValues[sanWidget.key] as { current?: number; max?: number })
                      : { current: currentSan, max: Math.max(currentSan, 99) };
                  nextValues[sanWidget.key] = { ...prevObj, current: newSan };
                } else {
                  nextValues[sanWidget.key] = newSan;
                }
                await customSheetsCol.replaceOne(
                  { _id: sheetId },
                  {
                    tableId,
                    ownerId: req.user.id,
                    ownerName: sheet?.ownerName ?? req.user.displayName,
                    characterName: actorName,
                    values: nextValues,
                    updatedAt: new Date(),
                  },
                  { upsert: true },
                );
                sheetUpdated = true;
              }
            }
            await chat.system(
              tableId,
              `🧠 ${checkRes.line} → 理智损失 ${lossVal}（${currentSan} → ${newSan}）`,
            );
            return { data: { defaultDie, rolls: rollsOut, sheetUpdated } };
          }

          // /ra, /rc, /rah, /rch, /rb, /rp, /rbh, /rph
          const checkSpec = parseCheckExpression(stripped, attrMap);
          if (checkSpec) {
            if (!Number.isFinite(checkSpec.target)) {
              throw new ApiError(
                400,
                "INVALID_CHECK_TARGET",
                `未找到属性「${checkSpec.label}」，请先在角色卡中填写该字段，或直接写目标值（如 /ra 60）。`,
              );
            }
            const vis = checkSpec.hidden ? "hosts" : "table";
            const rollsOut: unknown[] = [];
            const lines: string[] = [];
            for (let i = 0; i < checkSpec.rounds; i++) {
              const res = await executeSingleCheck({
                tableId,
                actorId: req.user.id,
                actorName,
                spec: checkSpec,
                defaultDie,
                visibility: vis,
              });
              rollsOut.push(res.roll);
              lines.push(checkSpec.rounds > 1 ? `第${i + 1}轮：${res.line}` : res.line);
            }
            if (vis === "table") {
              await chat.system(tableId, lines.map((l) => `🎲 ${l}`).join("\n"));
            } else {
              await chat.system(
                tableId,
                `🎲 ${actorName} 进行了暗骰判定${checkSpec.rounds > 1 ? `（${checkSpec.rounds} 轮）` : ""}。`,
              );
            }
            return {
              data: {
                defaultDie,
                rolls: rollsOut,
                reply:
                  vis === "hosts"
                    ? `【暗骰结果，仅本人与主持可见】\n${lines.join("\n")}`
                    : undefined,
              },
            };
          }

          // /r, /rd, /rh, /rhd [rounds#][expr] [reason]
          const rollMatch = /^(rhd|rh|rd|r)(?:\s+(.*))?$/i.exec(stripped);
          if (rollMatch) {
            const cmd = rollMatch[1].toLowerCase();
            const hidden = cmd === "rh" || cmd === "rhd";
            const vis = hidden ? "hosts" : "table";
            let rest = (rollMatch[2] ?? "").trim();

            let rounds = 1;
            const rPrefix = /^(\d+)#\s*(.*)$/.exec(rest);
            if (rPrefix) {
              rounds = Math.max(1, Math.min(10, Number(rPrefix[1])));
              rest = rPrefix[2].trim();
            }

            let rawExpr = `1d${defaultDie}`;
            let reason = "";
            if (rest) {
              const parts = rest.split(/\s+/);
              const first = parts[0];
              // If first token looks like a dice expr or contains {key} or known attr
              if (/[dD0-9{+-]/.test(first) || attrMap.has(first.toLowerCase())) {
                rawExpr = first;
                reason = parts.slice(1).join(" ");
              } else {
                // e.g. `/r 偷听` -> roll default die with reason "偷听"
                reason = rest;
              }
            }

            const normalized = normalizeDiceExpr(rawExpr, defaultDie, attrMap);
            const rollsOut: unknown[] = [];
            const lines: string[] = [];
            const reasonTag = reason ? `「${reason}」` : "";

            for (let i = 0; i < rounds; i++) {
              if (normalized.constantTotal !== null) {
                const line = `${actorName} 掷骰${reasonTag}（${normalized.displayExpr}）= ${normalized.constantTotal}`;
                rollsOut.push(
                  makeSyntheticRoll({
                    tableId,
                    actorId: req.user.id,
                    expression: normalized.displayExpr,
                    sides: 1,
                    total: normalized.constantTotal,
                    purpose: line,
                    visibility: vis,
                  }),
                );
                lines.push(rounds > 1 ? `第${i + 1}次：${line}` : line);
              } else {
                const rolled = await rollAndRecord({
                  tableId,
                  actorId: req.user.id,
                  expression: normalized.expression,
                  purpose: `${actorName} · ${reason || "掷骰"}（${normalized.displayExpr}）`,
                  visibility: vis,
                });
                rollsOut.push(rolled);
                const line = `${actorName} 掷骰${reasonTag}（${normalized.displayExpr}）= ${rolled.total}`;
                lines.push(rounds > 1 ? `第${i + 1}次：${line}` : line);
              }
            }

            if (vis === "hosts") {
              await chat.system(
                tableId,
                `🎲 ${actorName} 进行了暗骰${reasonTag}${rounds > 1 ? `（${rounds} 次）` : ""}。`,
              );
            } else if (rounds > 1 || normalized.constantTotal !== null) {
              await chat.system(tableId, lines.map((l) => `🎲 ${l}`).join("\n"));
            }

            return {
              data: {
                defaultDie,
                rolls: rollsOut,
                reply:
                  vis === "hosts"
                    ? `【暗骰结果，仅本人与主持可见】\n${lines.join("\n")}`
                    : undefined,
              },
            };
          }

          throw new ApiError(
            400,
            "UNKNOWN_COMMAND",
            `未识别的指令「/${stripped.split(/\s+/)[0]}」，可输入 /help 查看可用指令。`,
          );
        }),
      );

      return { chat: ctx.chat, sheets: ctx.sheets };
    },
  });
}

export default createDiceChatModule({
  seats: Number(process.env.DICE_CHAT_SEATS) || defaultSeats,
});
