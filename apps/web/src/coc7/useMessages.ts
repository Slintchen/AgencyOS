import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { ApiError, api, isCurrentSession, post } from "../api";
import type { Channels } from "../platform/scene-chat/useChannels";
import type { Feed } from "../platform/tactical-map/chat";
import { catchUpMessages, mergeRoomMessages, type MessagePage } from "./messages";
import type { Message } from "./types";

function pageReader(base: string, query: Record<string, string>, signal: AbortSignal) {
  return async (before?: string) => {
    signal.throwIfAborted();
    const params = new URLSearchParams(query);
    if (before) params.set("before", before);
    const search = params.toString();
    const result = await api<MessagePage>(base + (search ? `?${search}` : ""), { signal });
    signal.throwIfAborted();
    return result;
  };
}

// The map has its own all-channel timeline, discarded when the map closes or access changes.
export function useMapMessages(base: string, scope: string, feed: Feed) {
  return useMemo(() => {
    let controller = new AbortController();
    let previous: Message[] | undefined;
    let pending = Promise.resolve();
    return {
      load(before?: string) {
        if (!scope) return Promise.reject(new Error("当前无法读取调查记录。"));
        const { signal } = controller;
        const page = pageReader(base, {}, signal);
        if (before) return page(before);
        const result = pending.then(async () => {
          const r = await catchUpMessages(page, previous);
          signal.throwIfAborted();
          previous = r.items.slice(-100);
          return r;
        });
        pending = result.then(
          () => {},
          () => {},
        );
        return result;
      },
      listen(fn: Parameters<Feed["listen"]>[0]) {
        const stop = feed.listen(fn);
        return () => {
          stop();
          controller.abort();
          controller = new AbortController();
          previous = undefined;
          pending = Promise.resolve();
        };
      },
    };
  }, [base, scope, feed]);
}

// One reader per room, login, set of permissions and channel. No history from a previous
// scope can render while the effect that discards it is waiting to run.
export function useMessages(
  base: string,
  access: string,
  sessionGen: number,
  { generation, view, admit, note, query }: Channels,
  setError: Dispatch<SetStateAction<string>>,
) {
  const scope = `${access}:${generation}:${view}`;
  const [shown, setShown] = useState<{ scope: string; items: Message[]; hasMore: boolean }>();
  const pollNow = useRef<() => void>(() => {});
  const older = useRef<() => void>(() => {});
  const local = useRef<(m: Message, from: string) => void>(() => {});
  const tail = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const pollError = useRef("");
  useEffect(() => {
    setShown(undefined);
    if (!access) return;
    const controller = new AbortController();
    const live = () => !controller.signal.aborted && isCurrentSession(sessionGen);
    const page = pageReader(base, query(), controller.signal);
    const allChannels = pageReader(base, {}, controller.signal);
    let previous: Message[] | undefined, others: Message[] | undefined;
    let items: Message[] = [];
    let hasMore = false;
    let polling = false,
      queued = false,
      readingOlder = false;
    const publish = (rows: Message[]) => {
      items = mergeRoomMessages([...items, ...rows]);
      setShown({ scope, items, hasMore });
    };
    local.current = (m, from) => {
      if (live() && from === scope) publish(admit([m], true));
    };
    const failed = (e: unknown) => {
      if (!live()) return;
      if (
        e instanceof ApiError &&
        ([401, 403, 404].includes(e.status) || e.code === "COC_CURSOR")
      ) {
        items = [];
        previous = others = undefined;
        hasMore = false;
        setShown(undefined);
      }
      setError((pollError.current = (e as Error).message));
    };
    // This second stream drives unread badges only, never the selected channel's timeline.
    async function pollOthers() {
      const r = await catchUpMessages(allChannels, others);
      if (!live()) return;
      if (others) {
        const since = others.at(-1)?.createdAt ?? "";
        const known = new Set(others.map((m) => m.id));
        admit(
          r.items.filter((m) => m.createdAt >= since && !known.has(m.id)),
          true,
        );
      } else note(r.items);
      others = r.items.slice(-100);
    }
    async function poll() {
      const r = await catchUpMessages(page, previous);
      if (!live()) return;
      // Fresh pages already carry current versions. Only ask for mutable, older messages;
      // /updates is a sparse patch, not a new source of visible messages.
      const fresh = new Set(r.items.map((m) => m.id));
      const ids = items
        .filter((m) => !fresh.has(m.id) && !m.retractedAt && m.kind !== "system")
        .map((m) => m.id);
      const updates: Message[] = [];
      for (let start = 0; start < ids.length; start += 500) {
        const batch = ids.slice(start, start + 500);
        const patch = await post<{ items: Message[] }>(`${base}/updates`, { ids: batch });
        if (!live()) return;
        updates.push(...patch.items.filter((m) => batch.includes(m.id)));
      }
      const said = pollError.current;
      pollError.current = "";
      if (said) setError((now) => (now === said ? "" : now));
      note(r.items);
      const log = scroller.current;
      const atBottom = !log || log.scrollHeight - log.scrollTop - log.clientHeight < 100;
      if (previous === undefined || !r.hasMore) hasMore = r.hasMore;
      if (atBottom && r.items.at(-1)?.id !== previous?.at(-1)?.id)
        setTimeout(() => {
          if (live() && !scroller.current?.closest(".m2-room"))
            tail.current?.scrollIntoView({ block: "end", behavior: "smooth" });
        }, 80);
      previous = r.items.slice(-100);
      publish([...r.items, ...updates]);
    }
    // Coalesce notices during a multi-page read, without losing a notice for a newer head.
    const pollAll = async () => {
      if (polling) {
        queued = true;
        return;
      }
      polling = true;
      do {
        queued = false;
        await Promise.all([poll().catch(failed), view !== "all" && pollOthers().catch(() => {})]);
      } while (live() && queued);
      polling = false;
    };
    older.current = async () => {
      if (readingOlder || !hasMore || !items.length) return;
      readingOlder = true;
      const before = items[0].id;
      try {
        const r = await page(before);
        if (!live() || before !== items[0]?.id) return;
        note(r.items);
        hasMore = r.hasMore;
        publish(r.items);
      } catch (e) {
        failed(e);
      } finally {
        readingOlder = false;
      }
    };
    pollNow.current = pollAll;
    void pollAll();
    return () => {
      controller.abort();
      pollNow.current = older.current = local.current = () => {};
    };
  }, [base, access, scope, sessionGen, view, admit, note, query, setError]);
  return {
    all: access && shown?.scope === scope ? shown.items : [],
    hasMore: !!access && shown?.scope === scope && shown.hasMore,
    loadOlder: () => older.current(),
    show: (m: Message) => local.current(m, scope),
    pollNow,
    tail,
    scroller,
  };
}
