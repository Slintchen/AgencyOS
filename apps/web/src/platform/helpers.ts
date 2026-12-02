import type { DiceRoll, DiceTerm, GenericTableStatus, TableMessage } from "./types";

export const genericTableStatusLabels: Record<GenericTableStatus, string> = {
  recruiting: "招募中",
  active: "进行中",
  ended: "已结束",
};

export const diceVisibilityLabels: Record<string, string> = {
  table: "全桌可见",
  hosts: "仅主持人可见",
  private: "仅本人可见",
};

function compareByTimeAndId(
  a: { createdAt: string; id: string },
  b: { createdAt: string; id: string },
) {
  const diff = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
  if (diff !== 0) return diff;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * Merges incoming chat messages (REST page, `table:message` push, or action result) into existing
 * state by `id`, sorted oldest-first by `(createdAt, id)`.
 */
export function mergeTableMessages(
  existing: readonly TableMessage[],
  incoming: readonly TableMessage[],
): TableMessage[] {
  const map = new Map<string, TableMessage>();
  for (const item of existing) map.set(item.id, item);
  for (const item of incoming) map.set(item.id, item);
  return [...map.values()].sort(compareByTimeAndId);
}

/** Converts a `DiceRoll` into its shared `TableMessage` identity (`id === roll.id`). */
export function rollAsTableMessage(
  tableId: string,
  roll: DiceRoll,
  authorName: string | null = null,
): TableMessage {
  return {
    id: roll.id,
    tableId,
    kind: "roll",
    authorId: roll.actorId,
    authorName,
    text: null,
    roll,
    createdAt: roll.createdAt,
  };
}

/** Merges dice rolls by `id`, sorted newest-first for the roll log view. */
export function mergeDiceRollsNewestFirst(
  existing: readonly DiceRoll[],
  incoming: readonly DiceRoll[],
): DiceRoll[] {
  const map = new Map<string, DiceRoll>();
  for (const item of existing) map.set(item.id, item);
  for (const item of incoming) map.set(item.id, item);
  return [...map.values()].sort((a, b) => compareByTimeAndId(b, a));
}

export function formatDiceTerm(term: DiceTerm, index: number): string {
  const prefix = term.sign < 0 ? "-" : index > 0 ? "+" : "";
  const keep = term.keep ? `${term.keep.mode === "highest" ? "kh" : "kl"}${term.keep.count}` : "";
  return `${prefix}${term.count}d${term.sides}${keep}`;
}
