import { api, ApiError, isCurrentSession, onSessionChange } from "../api";
import { getBoard, postBoardOps } from "../platform/board/api";
import { LIMITS } from "../platform/board/model";
import { chapterView } from "../platform/chapter-resources";
import type { HandbookActionsProps, HandbookReaderProps } from "./handbookView";

export type Reader = HandbookReaderProps & { keeper: boolean };
export type Clue = {
  id: string;
  name: string;
  detail: string;
  createdAt: string;
  audience: "table" | "private";
  resourceId?: string;
  recipientIds?: string[];
};
type Resources = { clues: Clue[]; npcs?: { resourceId: string; npcId: string }[] };
export type ResourceState = Resources & { error: string };
export const emptyResources: ResourceState = { clues: [], error: "" };

// A role change can reach this request before the room knows. Never consume the
// other projection (even temporarily), or keep extra fields from a response.
function project({ clues, npcs }: Resources, keeper: boolean): Resources {
  if (!Array.isArray(clues) || (keeper ? !Array.isArray(npcs) : npcs !== undefined))
    throw Error("资料权限已变化。");
  return {
    ...(keeper && { npcs: npcs?.map(({ resourceId, npcId }) => ({ resourceId, npcId })) }),
    clues: clues.map(({ id, name, detail, audience, createdAt, resourceId, recipientIds }) => {
      const privateList = keeper && audience === "private";
      if (
        !id ||
        typeof id !== "string" ||
        typeof name !== "string" ||
        typeof detail !== "string" ||
        typeof createdAt !== "string" ||
        (audience !== "table" && audience !== "private") ||
        (keeper ? !resourceId || typeof resourceId !== "string" : resourceId !== undefined) ||
        (privateList
          ? !Array.isArray(recipientIds) ||
            !recipientIds.length ||
            recipientIds.some((userId) => typeof userId !== "string")
          : recipientIds !== undefined)
      )
        throw Error("线索资料不完整。");
      return {
        id,
        name,
        detail,
        audience,
        createdAt,
        ...(keeper && { resourceId }),
        ...(privateList && { recipientIds }),
      };
    }),
  };
}

// Only rate-limit metadata survives collapsing the reader, never its payload.
let cooldown: { scope: string; until: number; delay: number } | undefined;

export function watchResources(
  { tableId, session, keeper }: Reader,
  publish: (state: ResourceState) => void,
) {
  const scope = `${session}:${tableId}:${keeper}`;
  let request: AbortController | undefined;
  let timer: number | undefined;
  let next = 0;
  let queued = false;
  let closed = false;

  function clear() {
    request?.abort();
    request = undefined;
    queued = false;
    window.clearTimeout(timer);
    if (!closed) publish(emptyResources);
  }

  function refresh() {
    if (closed || document.hidden || !isCurrentSession(session)) return;
    if (request) {
      queued = true;
      return;
    }
    window.clearTimeout(timer);
    const limit = cooldown?.scope === scope ? cooldown.until : 0;
    const delay = Math.max(limit, next) - Date.now();
    if (delay > 0) {
      if (limit > Date.now()) publish({ ...emptyResources, error: "读取过于频繁，稍后自动重试。" });
      timer = window.setTimeout(refresh, Math.min(delay, 2_147_483_647));
      return;
    }
    next = Date.now() + 500;
    request = new AbortController();
    void load(request.signal);
  }

  async function load(signal: AbortSignal) {
    try {
      const result = await api<Resources>(
        `/coc7/scenarios/${encodeURIComponent(tableId)}/studio/resources`,
        {
          cache: "no-store",
          signal,
        },
      );
      if (signal.aborted || !isCurrentSession(session)) return;
      if (cooldown?.scope === scope) cooldown = undefined;
      publish({ ...project(result, keeper), error: "" });
    } catch (error) {
      if (signal.aborted || !isCurrentSession(session)) return;
      if (error instanceof ApiError && error.status === 429) {
        const delay = cooldown?.scope === scope ? Math.min(120_000, cooldown.delay * 2) : 20_000;
        cooldown = { scope, until: Date.now() + (error.retryAfterMs || delay), delay };
        queued = true;
      } else {
        next = Date.now() + 2000;
        publish({ ...emptyResources, error: "暂时无法核对本桌资料，请重新读取。" });
      }
    } finally {
      if (!signal.aborted) {
        request = undefined;
        if (queued) {
          queued = false;
          refresh();
        }
      }
    }
  }

  const visible = () => (document.hidden ? clear() : refresh());
  const unsubscribe = onSessionChange(clear);
  document.addEventListener("visibilitychange", visible);
  window.addEventListener("offline", clear);
  window.addEventListener("online", refresh);
  refresh();
  return {
    refresh,
    close() {
      closed = true;
      clear();
      unsubscribe();
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener("offline", clear);
      window.removeEventListener("online", refresh);
    },
  };
}

export function deliveryFields(
  { resources, participants }: HandbookActionsProps,
  resourceId: string,
  audience: Clue["audience"],
  recipientIds: string[],
) {
  if (!resources.some((item) => item.kind === "线索" && item.id === resourceId)) return;
  if (audience === "table") return { resourceId, audience };
  const seats = new Set(participants.map((item) => item.userId));
  if (
    audience !== "private" ||
    !recipientIds.length ||
    recipientIds.length > 30 ||
    new Set(recipientIds).size !== recipientIds.length ||
    recipientIds.some((id) => !seats.has(id))
  )
    return;
  // Even an explicit tick next to every player never means public.
  return { resourceId, audience, recipientIds };
}

export function canPin(clue: Clue, resources: HandbookActionsProps["resources"]) {
  return (
    clue.audience === "table" &&
    clue.recipientIds === undefined &&
    resources.some(
      (item) =>
        item.kind === "线索" &&
        item.id === clue.resourceId &&
        item.name === clue.name &&
        item.detail === clue.detail,
    )
  );
}

// Board IDs are UUIDs. Never substitute a resource ID or generate a fresh ID on failure.
const boardId =
  /^(?:[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/i;

export function cardProblem({ id, name, detail }: Clue) {
  if (!boardId.test(id)) return "线索编号不符合线索板要求，不能添加。";
  if (name.length > 80 || detail.length > 1000)
    return "标题最多 80 字，正文最多 1000 字。线索已保留，不截断上板。";
  if (
    (!name.trim() && !detail.trim()) ||
    /[\r\n]/.test(name) ||
    /[\u0000-\u0008\u000b-\u001f\u007f]/.test(name + detail)
  )
    return "线索板不接受空卡、换行标题或控制字符。原线索已保留。";
  return "";
}

type PinResult = { message: string; done?: boolean; stale?: boolean };
const exists: PinResult = { message: "板上已有同编号内容，未覆盖。", done: true };
const removed: PinResult = { message: "原卡已删除或清空，不会重新添加。", done: true };
const stale: PinResult = { message: "请重新核对当前章和主持权限。", stale: true };

/** A separate, explicit board edit. The original delivery is never retried here. */
export async function pinClue(
  { tableId, session, chapterId, version, resources }: HandbookActionsProps,
  clue: Clue,
  signal: AbortSignal,
): Promise<PinResult> {
  const live = () => !signal.aborted && isCurrentSession(session);
  if (!live() || !canPin(clue, resources)) return stale;
  const problem = cardProblem(clue);
  if (problem) return { message: problem };
  const id = encodeURIComponent(tableId);
  const options = { signal, cache: "no-store" } as const;
  try {
    const board = await getBoard(tableId);
    if (!live() || board.tableId !== tableId) return stale;
    if (board.objects.some((item) => item.id === clue.id)) return exists;
    if (board.deleted.includes(clue.id)) return removed;
    if (board.objects.length >= LIMITS.objects) return { message: "线索板已满，原线索已保留。" };
    // Only the current keeper receives the release, including on a same-user role change.
    const [progress, scenario] = await Promise.all([
      api<unknown>(`/tables/${id}/scenario`, options),
      api<{ id: string; status: string; hasScenario?: boolean }>(`/coc7/scenarios/${id}`, options),
    ]);
    if (!live() || scenario.id !== tableId || scenario.status !== "active" || !scenario.hasScenario)
      return stale;
    const current = chapterView(progress, true);
    if (
      !current.host?.edition ||
      current.id !== chapterId ||
      current.host.version !== version ||
      !canPin(clue, [...current.resources, ...current.host.secrets])
    )
      return stale;
  } catch {
    return stale;
  }
  try {
    const result = await postBoardOps(tableId, [
      {
        op: "put",
        onlyIfAbsent: true,
        object: {
          id: clue.id,
          kind: "card",
          x: 0,
          y: 0,
          w: 260,
          h: 180,
          title: clue.name,
          body: clue.detail,
          color: "#fef3c7",
        },
      },
    ]);
    const rejection = result.rejected?.[0];
    if (rejection?.code === "BOARD_OBJECT_EXISTS") return exists;
    if (rejection?.code === "BOARD_OBJECT_NOT_FOUND") return removed;
    if (rejection) return { message: rejection.message || "线索板拒绝了此次添加。" };
    if (
      Array.isArray(result.rejected) &&
      result.rejected.length === 0 &&
      result.tableId === tableId &&
      result.objects.some((item) => item.id === clue.id && item.kind === "card")
    )
      return { message: "已添加到共享线索板。", done: true };
  } catch (error) {
    if (
      error instanceof ApiError &&
      error.status >= 400 &&
      error.status < 500 &&
      error.status !== 408
    )
      return { message: "未能上板，请核对线索板状态和权限。" };
  }
  // An uncertain receipt is not permission to send another put (or restore).
  if (live()) {
    const board = await getBoard(tableId).catch(() => undefined);
    if (
      board?.tableId === tableId &&
      Array.isArray(board.objects) &&
      board.objects.some((item) => item?.id === clue.id)
    )
      return { message: "回执不完整，已在板上找到同编号内容。未重新发送。", done: true };
  }
  return { message: "无法确认上板结果，请查看线索板。未重新发送。", done: true };
}
