import { ApiError } from "../api";
import { createOperationId } from "../platform/api";

export type JoinIntent = { characterId: string; password?: string } & (
  { copy?: never } | { copy: true; cardVersion: number }
);
export type PendingCopy = { key: string; id: string } | null;

// Keep the retry key (potentially containing a password) only in the caller's
// table- and session-scoped ref. A new card, version or password is a new intent.
export function joinRequest(
  body: JoinIntent,
  pending: { current: PendingCopy },
  admission?: string,
) {
  const fields = admission ? { ...body, admission } : body;
  if (!body.copy) {
    pending.current = null;
    return fields;
  }
  const key = JSON.stringify(body);
  if (pending.current?.key !== key) pending.current = { key, id: createOperationId() };
  return { ...fields, operationId: pending.current.id };
}

export function joinFailure(e: unknown, pending: { current: PendingCopy }) {
  if (
    pending.current &&
    (!(e instanceof ApiError) ||
      !e.status ||
      e.status >= 500 ||
      e.status === 408 ||
      e.status === 429 ||
      e.code === "COC_BUSY")
  ) {
    return "尚未确认是否已报名。请保持原卡、版本和密码不变，再次点击「复制并加入调查」重试同一次报名。";
  }
  pending.current = null;
  return (e as Error).message;
}
