// SPDX-License-Identifier: MIT
// 骰子与聊天（示例模块）: a rules module that has no rules and no pages of its own. Its tables
// run on the platform's generic table flow, so any client can list them, join, chat and roll
// there with the generic table pages. It shows the parts of the module SDK such a module needs:
// a manifest, a hook that may refuse a join, hooks that react to a table starting and ending,
// and the table chat. The platform decides nothing about what a roll means; neither does this
// module, which leaves free rolls as the faces and total the dice service returns.
//
// Install it on a server with AGENCY_MODULES=./examples/modules/dice-chat/index.ts (see the
// README). A module runs inside the server with the platform's own rights: install only modules
// you trust.
//
// It imports the SDK by its package name only, and nothing else of the platform. It uses only
// TypeScript that Node.js can run by stripping types (`import type`, no enums), so a server
// running from its build loads this file as it is.
import { ApiError, defineModule } from "@agencyos/module-sdk";
import type { GenericTable, ModuleChat } from "@agencyos/module-sdk";

/** What the module keeps while it runs: only the platform's chat, for its system messages. */
type DiceChat = { chat: ModuleChat };

/** Players a table seats unless the server sets another number. */
export const defaultSeats = 6;

/** The module, seating `seats` players at each table. */
export function createDiceChatModule(options: { seats?: number } = {}) {
  const seats = options.seats ?? defaultSeats;
  return defineModule<DiceChat>({
    id: "dice-chat",
    name: "骰子与聊天（示例）",
    version: "0.1.0",
    sdk: "0.2.2",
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
    async register(ctx) {
      return { chat: ctx.chat };
    },
  });
}

export default createDiceChatModule({
  seats: Number(process.env.DICE_CHAT_SEATS) || defaultSeats,
});
