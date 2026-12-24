import { createOperationId, createSheet, getTable, seatTableNpc } from "../../api";
import type { GenericTable } from "../../types";
import type { Edition, monsterCard } from "./card";

export type MonsterToken = { id: string; name: string };

/** One explicit confirmation, one operation ID even if either response is lost. */
export function prepareMonster(
  tableId: string,
  edition: Edition,
  card: ReturnType<typeof monsterCard>,
) {
  return {
    tableId,
    edition,
    request: { ...card, operationId: createOperationId() },
    token: null as MonsterToken | null,
  };
}

export type Attempt = ReturnType<typeof prepareMonster>;

export async function seatMonster(attempt: Attempt, active: () => boolean) {
  const { request, tableId, edition } = attempt;
  const check = (table: GenericTable) => {
    if (
      table.id !== tableId ||
      table.module !== request.module ||
      table.ruleSet !== edition ||
      (table.status !== "recruiting" && table.status !== "active") ||
      table.access?.host !== true
    )
      throw new Error("本桌状态、规则版本或主持权限已变化，请重新打开棋子盒。");
  };
  if (!active()) return;
  const table = await getTable(tableId);
  if (!active()) return;
  check(table);
  if (!attempt.token) {
    const sheet = await createSheet(request);
    if (!active()) return;
    if (
      !sheet.id ||
      sheet.module !== request.module ||
      sheet.kind !== request.kind ||
      sheet.access?.owner !== true
    )
      throw new Error("未确认本人的 NPC 卡，请核对角色卡列表。");
    attempt.token = { id: sheet.id, name: sheet.name };
  }
  const token = attempt.token;
  const seated = (view: GenericTable) => view.npcs?.some((npc) => npc.sheetId === token.id);
  if (!seated(table)) {
    const updated = await seatTableNpc(tableId, token.id);
    if (!active()) return;
    check(updated);
    if (!seated(updated)) throw new Error("未确认 NPC 入桌，请重试。");
  }
  return token;
}
