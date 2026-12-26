import { useLayoutEffect, useRef, useState } from "react";
import { api, ApiError, isCurrentSession } from "../api";
import { createOperationId } from "../platform/api";
import type { HandbookActionsProps } from "./handbookView";

type Scope = Pick<HandbookActionsProps, "tableId" | "session" | "chapterId" | "version">;
type WriteState = { busy: boolean; pending: boolean; error: string };
const idle: WriteState = { busy: false, pending: false, error: "" };
const receipt = { narrate: "messageId", npcs: "npcId", clues: "clueId" } as const;
type Action = keyof typeof receipt;

/** One in-memory request per open control. A retry takes no fields: the wire body,
 * including the original operation ID and progress version, cannot be edited or recomputed. */
export function createHandbookWriter<T extends object>(
  { tableId, session, version }: Scope,
  action: Action,
  publish: (state: WriteState) => void,
) {
  const path = `/coc7/scenarios/${encodeURIComponent(tableId)}/studio/${action}`;
  let body: string | undefined;
  let busy = false;
  let closed = false;
  const live = () => !closed && isCurrentSession(session);

  function discard() {
    if (busy || !live()) return;
    body = undefined;
    publish(idle);
  }

  async function send(
    fields: object | undefined,
    onSuccess: (result: T) => void,
    onConflict: () => void,
  ) {
    const retry = fields === undefined;
    if (!live() || busy || retry !== (body !== undefined)) return;
    body ??= JSON.stringify({
      ...(action === "narrate" ? {} : fields),
      version,
      operationId: createOperationId(),
      confirm: true,
    });
    busy = true;
    publish({ ...idle, busy: true });
    let result: T;
    try {
      result = await api<T>(path, { method: "POST", body });
      const id = (result as Record<string, unknown>)?.[receipt[action]];
      if (typeof id !== "string" || !id) throw Error("未收到操作回执。");
    } catch (error) {
      if (!live()) return;
      busy = false;
      // COC_BUSY also covers a committed action whose message/NPC has not been delivered yet.
      if (
        !(error instanceof ApiError) ||
        !error.status ||
        error.status >= 500 ||
        error.status === 408 ||
        (retry && error.status === 429) ||
        error.code === "COC_BUSY"
      ) {
        publish({
          ...idle,
          pending: true,
          error: "结果尚未确认。请先核对记录，重试将沿用原请求。",
        });
        return;
      }
      body = undefined;
      const changed =
        [401, 403, 404, 409].includes(error.status) || error.code === "COC_STUDIO_RECIPIENTS";
      publish({
        ...idle,
        error: changed ? "资料或权限有变化，请刷新后重新选择并确认。" : error.message,
      });
      if (changed) onConflict();
      return;
    }
    if (!live()) return;
    busy = false;
    discard();
    onSuccess(result);
  }

  return {
    send,
    discard,
    close() {
      closed = true;
      body = undefined;
    },
  };
}

export function useHandbookWrite<T extends object>(
  { tableId, session, chapterId, version, refresh }: Scope & Pick<HandbookActionsProps, "refresh">,
  action: Action,
  onSuccess: (result: T) => void,
  onConflict?: () => void,
) {
  const [state, publish] = useState(idle);
  const current = useRef<ReturnType<typeof createHandbookWriter<T>> | null>(null);
  useLayoutEffect(() => {
    const writer = createHandbookWriter<T>(
      { tableId, session, chapterId, version },
      action,
      publish,
    );
    current.current = writer;
    publish(idle);
    return () => {
      writer.close();
      current.current = null;
    };
  }, [tableId, session, chapterId, version, action]);

  const conflict = () => {
    onConflict?.();
    refresh();
  };
  return {
    ...state,
    submit: async (fields: object) => current.current?.send(fields, onSuccess, conflict),
    retry: async () => current.current?.send(undefined, onSuccess, conflict),
    discard: () => current.current?.discard(),
  };
}
