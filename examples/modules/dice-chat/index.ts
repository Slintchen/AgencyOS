// SPDX-License-Identifier: MIT
// 骰子与聊天（示例模块）: a rules module that has no rules and no pages of its own. Its tables
// run on the platform's generic table flow, so any client can list them, join, chat and roll
// there with the generic table pages, and draw its character sheet with the generic sheet
// renderer. It shows the parts of the module SDK such a module needs: a manifest, a hook that may
// refuse a join, hooks that react to a table starting and ending, the table chat, and a sheet
// declaration with a computed value and actions. The platform decides nothing about what a roll
// means; this module decides only what its own two actions roll and say, and leaves free rolls as
// the faces and total the dice service returns.
//
// Install it on a server with AGENCY_MODULES=./examples/modules/dice-chat/index.ts (see the
// README). A module runs inside the server with the platform's own rights: install only modules
// you trust.
//
// It imports the SDK by its package name only, and nothing else of the platform. It uses only
// TypeScript that Node.js can run by stripping types (`import type`, no enums), so a server
// running from its build loads this file as it is.
import { ApiError, defineModule } from "@agencyos/module-sdk";
import type { GenericTable, ModuleChat, ModuleSheets } from "@agencyos/module-sdk";

/** What the module keeps while it runs: the platform's chat and its own sheets. */
type DiceChat = { chat: ModuleChat; sheets: ModuleSheets };

/** Players a table seats unless the server sets another number. */
export const defaultSeats = 6;

const statLabels: Record<string, string> = { might: "力", wits: "智" };

/** The module, seating `seats` players at each table. */
export function createDiceChatModule(options: { seats?: number } = {}) {
  const seats = options.seats ?? defaultSeats;
  return defineModule<DiceChat>({
    id: "dice-chat",
    name: "骰子与聊天（示例）",
    version: "0.2.0",
    sdk: "0.2.3",
    routePrefixes: ["/dice-chat"],
    capabilities: ["dice-chat"],
    tables: {
      // Under the deployment's multi-GM mode every signed-in user may start a table here.
      openHosting: true,
      generic: {
        kind: "session",
        // The platform writes the join only if the table is still as this hook saw it, so the
        // seat count cannot be overtaken by a second player joining at the same moment.
        async join(_module: DiceChat, table: GenericTable) {
          if (table.participantIds.length >= seats)
            throw new ApiError(409, "DICE_CHAT_FULL", `这张桌最多坐 ${seats} 位玩家。`);
        },
        async started(module: DiceChat, table: GenericTable) {
          await module.chat.system(table.id, "开始了。可以自由掷骰，例如 1d20、2d6+1 或 2d20kh1。");
        },
        async ended(module: DiceChat, table: GenericTable) {
          await module.chat.system(table.id, "这张桌已经结束。");
        },
      },
    },
    // Players roll freely at a table they play at, once it has started.
    dice: { freeRolls: true },
    // Platform GMs who neither host nor play may follow a table's push channel.
    realtime: { spectators: true },
    // One kind of sheet, which players may bring to a table. The platform stores it, checks each
    // value by its type, and shows each reader the fields they may see; the module only computes
    // `total` and decides what its actions do.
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
                // Only the owner and the table's hosts read the notes.
                { id: "notes", type: "text", label: "笔记", multiline: true, see: "owner" },
                // Only hosts read and write this one; the owner never sees it.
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
                // Both the owner and a host may change it during play.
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
            // Runs on one row of the list: the module, not the platform, changes the sheet.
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
        // "use": one fewer of the chosen item.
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
      return { chat: ctx.chat, sheets: ctx.sheets };
    },
  });
}

export default createDiceChatModule({
  seats: Number(process.env.DICE_CHAT_SEATS) || defaultSeats,
});
