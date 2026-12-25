import type { Card, Message } from "./types";

export type PushAction = "request" | "review" | "terminate" | "roll";
type PushPeer = { userId: string; role: "gm" | "player" };

export function blocksPushLuck({ roll }: Message) {
  if (!roll || !("value" in roll)) return false;
  return !!(
    roll.pushed ||
    roll.pushOf ||
    (roll.pushRequest && roll.pushRequest.status !== "rejected")
  );
}

export function pushAction(
  message: Message,
  viewer: { userId: string; keeper: boolean; active: boolean; peer?: PushPeer },
  cards: Pick<Card, "id" | "ownerId">[],
): PushAction | null {
  const { roll } = message;
  const { active, keeper, userId, peer } = viewer;
  if (
    !active ||
    !userId ||
    !message.userId ||
    message.kind !== "roll" ||
    message.retractedAt ||
    message.visibility === "keeper" ||
    message.npcId ||
    message.authorRole === "gm" ||
    !roll ||
    (roll.kind !== "skill" && roll.kind !== "attribute") ||
    roll.success !== false ||
    roll.combatId !== undefined ||
    roll.attackId !== undefined ||
    roll.opposedId !== undefined ||
    roll.luck !== undefined ||
    roll.pushed ||
    roll.pushOf !== undefined ||
    !Number.isInteger(roll.value) ||
    roll.value < 1 ||
    roll.value > 100 ||
    !Number.isInteger(roll.target) ||
    roll.target < 0 ||
    !Number.isInteger(roll.bonus) ||
    Math.abs(roll.bonus) > 2 ||
    !["regular", "hard", "extreme"].includes(roll.difficulty) ||
    (message.characterId && message.characterId !== roll.characterId) ||
    !cards.some((c) => c.id === roll.characterId && c.ownerId === message.userId)
  )
    return null;

  // A keeper cannot be invited into a conversation between two players.
  const status = roll.pushRequest?.status;
  if (keeper) {
    if (peer && (peer.role !== "player" || peer.userId !== message.userId)) return null;
    return status === "pending" ? "review" : status === "approved" ? "terminate" : null;
  }
  if (message.userId !== userId || (peer && peer.role !== "gm")) return null;
  if (!roll.pushRequest) return "request";
  return status === "approved" ? "roll" : null;
}

export function pushPath(scenarioId: string, messageId: string, peer?: PushPeer) {
  const base = `/coc7/scenarios/${scenarioId}`;
  return `${base}${peer ? `/whispers/${peer.userId}` : ""}/rolls/${messageId}/push`;
}

export function pushScope(sessionGen: number, userId: string, path: string, action: PushAction) {
  return `${sessionGen}:${userId}:${path}:${action}`;
}

export type PushChoice = "request" | "approve" | "delegate" | "reject" | "roll";

/** Build exactly one action, never forwarding notes left in a different branch of the form. */
function pushBody(choice: PushChoice, note: string, bonus: number) {
  const operationId = crypto.randomUUID();
  const text = note.trim();
  switch (choice) {
    case "request":
      return { operationId, action: choice, ...(text && { justification: text }) };
    case "reject":
      return { operationId, action: choice, ...(text && { rejectionNote: text }) };
    case "roll":
      return { operationId, action: choice };
    default:
      return {
        operationId,
        action: "approve" as const,
        bonus,
        ...(text && { consequence: text }),
        ...(choice === "delegate" && { rollNow: true }),
      };
  }
}

export type PushAttempt = { path: string; body: ReturnType<typeof pushBody> };

/** Only the caller's current session/message/action draft may supply a pending attempt. */
export function pushAttempt(
  path: string,
  choice: PushChoice,
  note: string,
  bonus: number,
  pending: PushAttempt | null,
) {
  if (pending) return pending;
  return { path, body: pushBody(choice, note, bonus) };
}
