import type { DiceRoll, DiceTerm, GenericTable, GenericTableStatus, TableMessage } from "./types";

export const genericTableStatusLabels: Record<GenericTableStatus, string> = {
  recruiting: "招募中",
  active: "进行中",
  ended: "已结束",
};

/**
 * Returns true when a user's visible scope in a table narrowed (e.g. a platform GM observer
 * joined as a player so `secrets` dropped from true to false, or lost host/viewer rights).
 * Callers must discard cached messages/rolls/sheets and invalidate earlier in-flight fetches.
 */
export function didTableAccessNarrow(
  prev: GenericTable["access"] | null | undefined,
  next: GenericTable["access"],
): boolean {
  if (!prev) return false;
  return (
    (prev.viewer && !next.viewer) || (prev.secrets && !next.secrets) || (prev.host && !next.host)
  );
}

/** Hosts may end a generic table while it is still `recruiting` or while `active`. */
export function canHostEndGenericTable(
  table: Pick<GenericTable, "status" | "access"> | null | undefined,
): boolean {
  return !!table && table.status !== "ended" && table.access.host;
}

/**
 * Defensive client-side check for `table:message` realtime push events.
 * The server sends `hosts`-visibility rolls to hosts, secret-capable observers, AND the
 * roll's own actor; allow the actor's own roll while dropping stale other-user `hosts`
 * rolls after an access narrowing.
 */
export function canDisplayRealtimeTableMessage(
  msg: TableMessage,
  access: GenericTable["access"] | null | undefined,
  currentUserId: string | undefined,
): boolean {
  if (msg.kind === "roll" && msg.roll?.visibility === "hosts") {
    const isOwnRoll = !!currentUserId && msg.roll.actorId === currentUserId;
    if (!isOwnRoll && !access?.secrets && !access?.host) {
      return false;
    }
  }
  return true;
}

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
    ...(roll.scene ? { scene: roll.scene } : {}),
    ...(roll.faction ? { faction: roll.faction } : {}),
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

/** What a roll came to after its last adjustment, if any changed the result. */
export const adjustedResult = (roll: Pick<DiceRoll, "adjustments">): number | undefined =>
  [...roll.adjustments].reverse().find((a) => a.result !== null)?.result?.to;

export function formatDiceTerm(term: DiceTerm, index: number): string {
  const prefix = term.sign < 0 ? "-" : index > 0 ? "+" : "";
  const keep = term.keep ? `${term.keep.mode === "highest" ? "kh" : "kl"}${term.keep.count}` : "";
  return `${prefix}${term.count}d${term.sides}${keep}`;
}
