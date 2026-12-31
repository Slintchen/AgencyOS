import { useCallback, useEffect, useRef } from "react";
import { io, type Socket } from "socket.io-client";
import { api, getToken, onSessionChange } from "../api";
import type { MusicChannel } from "./music/feed";
import type { TableMessage } from "./types";

// Shared Socket.IO transport for generic tables and character sheets (`table:join`, `table:leave`,
// `table:message`, `tables:changed`, `sheet:changed`, `table:rulebooks`, `table:board`). Disconnected cleanly on session changes.
// While disconnected or lacking push capabilities, callers poll at `pollMs`; while live, they
// reconcile at `fallbackMs` (60 s) so a missed notice is always recovered.

type TableListener = {
  onMessage?: (msg: TableMessage) => void;
  onTableChanged?: () => void;
  onSheetChanged?: (event: { sheetId?: string; module?: string; version?: number }) => void;
  onRejoin?: () => void;
};

type ListListener = (event: { tableId?: string; module?: string }) => void;
/** A table event other than chat and sheets (`table:rulebooks`, `table:board`), or a rejoin of its channel. */
type NoticeListener = {
  event: TableNoticeEvent;
  fn: (payload: unknown) => void;
  onRejoin?: () => void;
};
/** The table events `useTableNotice` may listen to. */
const noticeEvents = [
  "table:rulebooks",
  "table:board",
  "table:tactical",
  "table:music",
  "coc7:changed",
] as const;
export type TableNoticeEvent = (typeof noticeEvents)[number];
type SheetListener = (event: { sheetId?: string; module?: string; version?: number }) => void;

let socket: Socket | null = null;
let socketToken: string | null = null;
const tableListeners = new Map<string, Set<TableListener>>();
const joinedTables = new Set<string>();
const listListeners = new Set<ListListener>();
const sheetListeners = new Map<string, Set<SheetListener>>();
const liveWatchers = new Set<() => void>();
const noticeListeners = new Map<string, Set<NoticeListener>>();
const scenarioListeners = new Set<(tableId: string) => void>();
const socialListeners = new Set<() => void>();
export function subscribeSocial(refresh: () => void) {
  socialListeners.add(refresh);
  ensureSocket();
  const visible = () => {
    if (!document.hidden) refresh();
  };
  document.addEventListener("visibilitychange", visible);
  window.addEventListener("focus", visible);
  const timer = window.setInterval(visible, 60_000);
  return () => {
    socialListeners.delete(refresh);
    document.removeEventListener("visibilitychange", visible);
    window.removeEventListener("focus", visible);
    window.clearInterval(timer);
    releaseSocketIfUnused();
  };
}
let capabilities: string[] | undefined;

let hasTablePush: boolean | null = null;
let protocolReq = 0;

function checkCapabilities() {
  const asked = ++protocolReq;
  capabilities = undefined;
  hasTablePush = null;
  void api<{ capabilities?: string[] }>("/protocol")
    .then((proto) => {
      if (asked !== protocolReq) return;
      capabilities = proto.capabilities;
      const caps = proto.capabilities ?? [];
      hasTablePush = caps.includes("tables.push-v1") || caps.includes("tables.chat-v1");
      notifyLive();
    })
    .catch(() => {});
}

function notifyLive() {
  liveWatchers.forEach((fn) => fn());
}

function isSocketLive(tableId?: string) {
  return (
    hasTablePush === true &&
    !!socket?.connected &&
    (tableId === undefined || joinedTables.has(tableId))
  );
}

const watchingTable = (id: string) => tableListeners.has(id) || noticeListeners.has(id);
function releaseTableChannel(tableId: string) {
  if (watchingTable(tableId)) return;
  joinedTables.delete(tableId);
  if (socket?.connected) socket.emit("table:leave", { tableId });
  releaseSocketIfUnused();
}

function joinTableChannel(tableId: string) {
  const current = socket;
  if (!current?.connected) return;
  const connection = protocolReq;
  current
    .timeout(5000)
    .emit("table:join", { tableId }, (err: Error | null, ack?: { ok: boolean }) => {
      if (current !== socket || connection !== protocolReq || !watchingTable(tableId)) return;
      if (!err && ack?.ok) {
        joinedTables.add(tableId);
        // Refetch latest table, chat, rolls, and seated sheets after ack.
        tableListeners.get(tableId)?.forEach((l) => l.onRejoin?.());
        noticeListeners.get(tableId)?.forEach((l) => l.onRejoin?.());
      } else {
        joinedTables.delete(tableId);
      }
      notifyLive();
    });
}

function hasAnyListeners() {
  return (
    tableListeners.size > 0 ||
    noticeListeners.size > 0 ||
    scenarioListeners.size > 0 ||
    socialListeners.size > 0 ||
    listListeners.size > 0 ||
    sheetListeners.size > 0
  );
}

function ensureSocket() {
  const token = getToken();
  if (socket && socketToken === token) return;
  socket?.disconnect();
  socket = null;
  ++protocolReq;
  capabilities = undefined;
  joinedTables.clear();
  socketToken = token;
  hasTablePush = null;
  if (!token || !hasAnyListeners()) {
    notifyLive();
    return;
  }
  const next = io({ auth: { token, taBranchId: null } });
  next.on("connect", () => {
    checkCapabilities();
    for (const tableId of new Set([...tableListeners.keys(), ...noticeListeners.keys()]))
      joinTableChannel(tableId);
    listListeners.forEach((fn) => fn({}));
    scenarioListeners.forEach((fn) => fn(""));
    socialListeners.forEach((fn) => fn());
    for (const [sheetId, set] of sheetListeners.entries()) {
      set.forEach((fn) => fn({ sheetId }));
    }
    notifyLive();
  });
  next.on("disconnect", () => {
    if (next !== socket) return;
    ++protocolReq;
    capabilities = undefined;
    joinedTables.clear();
    hasTablePush = null;
    notifyLive();
  });
  next.on("connect_error", (error) => {
    if (error.message === "UNAUTHENTICATED") next.disconnect();
  });
  next.on("table:message", (msg: TableMessage) => {
    if (!msg?.tableId) return;
    tableListeners.get(msg.tableId)?.forEach((l) => l.onMessage?.(msg));
  });
  next.on("tables:changed", (event: { tableId?: string; module?: string }) => {
    listListeners.forEach((fn) => fn(event ?? {}));
    if (event?.tableId) {
      tableListeners.get(event.tableId)?.forEach((l) => l.onTableChanged?.());
    }
    // Table host hand-over, leave, or end can change a standalone sheet's visibility or edit rights.
    for (const [sheetId, set] of sheetListeners.entries()) {
      set.forEach((fn) => fn({ sheetId, module: event?.module }));
    }
  });
  next.on("coc7:scenarios", (event: { tableId?: string }) => {
    if (next === socket) scenarioListeners.forEach((fn) => fn(event?.tableId ?? ""));
  });
  next.on("social:changed", () => {
    if (next === socket) socialListeners.forEach((fn) => fn());
  });
  for (const name of noticeEvents)
    next.on(name, (payload: { tableId?: string } | undefined) => {
      if (next !== socket || !payload?.tableId) return;
      noticeListeners.get(payload.tableId)?.forEach((l) => {
        if (l.event === name) l.fn(payload);
      });
    });
  next.on("sheet:changed", (event: { sheetId?: string; module?: string; version?: number }) => {
    if (event?.sheetId) {
      sheetListeners.get(event.sheetId)?.forEach((fn) => fn(event));
    }
    // Any watched table whose seated sheet changed should refetch its seated sheets.
    for (const set of tableListeners.values()) {
      set.forEach((l) => l.onSheetChanged?.(event ?? {}));
    }
  });
  socket = next;
}

function releaseSocketIfUnused() {
  if (hasAnyListeners()) return;
  socket?.disconnect();
  ++protocolReq;
  capabilities = undefined;
  socket = null;
  socketToken = null;
  joinedTables.clear();
  hasTablePush = null;
}

onSessionChange(() => {
  if (socket || hasAnyListeners()) ensureSocket();
});

function usePacedPolling(
  pollFn: () => void,
  pollMs: number,
  fallbackMs: number,
  live: () => boolean,
) {
  const latest = useRef(pollFn);
  useEffect(() => {
    latest.current = pollFn;
  });
  useEffect(() => {
    let timer: number | undefined;
    const schedule = () => {
      if (timer !== undefined) window.clearTimeout(timer);
      timer = window.setTimeout(
        () => {
          latest.current();
          schedule();
        },
        live() ? fallbackMs : pollMs,
      );
    };
    liveWatchers.add(schedule);
    schedule();
    return () => {
      liveWatchers.delete(schedule);
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [pollMs, fallbackMs, live]);
}

export function useGenericTableListRealtime(
  moduleId: string | undefined,
  refresh: () => void,
  pollMs = 10_000,
  fallbackMs = 60_000,
) {
  const latest = useRef(refresh);
  useEffect(() => {
    latest.current = refresh;
  });
  useEffect(() => {
    if (!moduleId) return;
    let debounce: number | undefined;
    const onEvent: ListListener = (event) => {
      if (event.module && event.module !== moduleId) return;
      if (debounce === undefined) {
        debounce = window.setTimeout(() => {
          debounce = undefined;
          latest.current();
        }, 150);
      }
    };
    listListeners.add(onEvent);
    ensureSocket();
    return () => {
      listListeners.delete(onEvent);
      if (debounce !== undefined) window.clearTimeout(debounce);
      releaseSocketIfUnused();
    };
  }, [moduleId]);

  const live = useCallback(() => isSocketLive(), []);
  usePacedPolling(refresh, pollMs, fallbackMs, live);
}

export function useGenericTableRealtime(
  tableId: string | undefined,
  handlers: {
    onMessage: (msg: TableMessage) => void;
    onTableChanged: () => void;
    onSheetChanged: (event: { sheetId?: string; module?: string; version?: number }) => void;
    onRejoin: () => void;
    onPoll: () => void;
  },
  pollMs = 6_000,
  fallbackMs = 60_000,
) {
  const ref = useRef(handlers);
  useEffect(() => {
    ref.current = handlers;
  });

  useEffect(() => {
    if (!tableId) return;
    let tableDebounce: number | undefined;
    let sheetDebounce: number | undefined;
    const listener: TableListener = {
      onMessage: (msg) => ref.current.onMessage(msg),
      onTableChanged: () => {
        if (tableDebounce === undefined) {
          tableDebounce = window.setTimeout(() => {
            tableDebounce = undefined;
            ref.current.onTableChanged();
          }, 150);
        }
      },
      onSheetChanged: (event) => {
        if (sheetDebounce === undefined) {
          sheetDebounce = window.setTimeout(() => {
            sheetDebounce = undefined;
            ref.current.onSheetChanged(event);
          }, 150);
        }
      },
      onRejoin: () => ref.current.onRejoin(),
    };
    let set = tableListeners.get(tableId);
    const first = !watchingTable(tableId);
    if (!set) tableListeners.set(tableId, (set = new Set()));
    set.add(listener);
    ensureSocket();
    if (first) joinTableChannel(tableId);
    else if (joinedTables.has(tableId)) ref.current.onRejoin();

    return () => {
      set?.delete(listener);
      if (tableDebounce !== undefined) window.clearTimeout(tableDebounce);
      if (sheetDebounce !== undefined) window.clearTimeout(sheetDebounce);
      if (set && set.size === 0) {
        tableListeners.delete(tableId);
        releaseTableChannel(tableId);
      }
    };
  }, [tableId]);

  const live = useCallback(() => isSocketLive(tableId), [tableId]);
  const poll = useCallback(() => ref.current.onPoll(), []);
  usePacedPolling(poll, pollMs, fallbackMs, live);
}

export function useSheetRealtime(
  sheetId: string | undefined,
  onChanged: (version?: number) => void,
  pollMs = 15_000,
  fallbackMs = 60_000,
) {
  const latest = useRef(onChanged);
  useEffect(() => {
    latest.current = onChanged;
  });

  useEffect(() => {
    if (!sheetId) return;
    let debounce: number | undefined;
    const listener: SheetListener = (event) => {
      if (debounce === undefined) {
        debounce = window.setTimeout(() => {
          debounce = undefined;
          latest.current(event.version);
        }, 150);
      }
    };
    let set = sheetListeners.get(sheetId);
    if (!set) sheetListeners.set(sheetId, (set = new Set()));
    set.add(listener);
    ensureSocket();
    return () => {
      set?.delete(listener);
      if (debounce !== undefined) window.clearTimeout(debounce);
      if (set && set.size === 0) {
        sheetListeners.delete(sheetId);
        releaseSocketIfUnused();
      }
    };
  }, [sheetId]);

  const live = useCallback(() => isSocketLive(), []);
  const poll = useCallback(() => latest.current(undefined), []);
  usePacedPolling(poll, pollMs, fallbackMs, live);
}

/**
 * Holds a shared channel subscription even without a generic table room: `onEvent` runs for each event, and `onRejoin` after every (re)join, when what the
 * events describe must be fetched again. Polls nothing itself.
 */
export function useTableNotice(
  tableId: string | undefined,
  event: TableNoticeEvent,
  onEvent: (payload: unknown) => void,
  onRejoin?: () => void,
) {
  const latest = useRef({ onEvent, onRejoin });
  useEffect(() => {
    latest.current = { onEvent, onRejoin };
  });
  useEffect(() => {
    if (!tableId) return;
    const listener: NoticeListener = {
      event,
      fn: (payload) => latest.current.onEvent(payload),
      onRejoin: () => latest.current.onRejoin?.(),
    };
    return subscribeNotice(tableId, listener);
  }, [tableId, event]);
}

export function subscribeNotice(tableId: string, listener: NoticeListener) {
  const first = !watchingTable(tableId);
  const set = noticeListeners.get(tableId) ?? new Set<NoticeListener>();
  noticeListeners.set(tableId, set);
  set.add(listener);
  ensureSocket();
  if (first) joinTableChannel(tableId);
  return () => {
    if (set.delete(listener) && !set.size) {
      noticeListeners.delete(tableId);
      releaseTableChannel(tableId);
    }
  };
}

export function subscribeScenarios(listener: (tableId: string) => void) {
  scenarioListeners.add(listener);
  ensureSocket();
  return () => {
    scenarioListeners.delete(listener);
    releaseSocketIfUnused();
  };
}

export function watchTransport(update: () => void) {
  liveWatchers.add(update);
  return () => {
    liveWatchers.delete(update);
  };
}

export const transportCapabilities = () => capabilities;
export const transportJoined = (id?: string) =>
  !!socket?.connected && (id === undefined || joinedTables.has(id));

/** Whether a table's channel is joined and push is available (else callers poll). */
export const isTableLive = (tableId: string) => isSocketLive(tableId);

/** Music needs explicit push support; chat-only sockets still use the feed's HTTP fallback. */
export const watchTableMusic: MusicChannel = (tableId, observer) => {
  const update = () => {
    if (capabilities && !capabilities.includes("tables.music-v1")) observer.revoked();
    else observer.live(transportJoined(tableId) && !!capabilities?.includes("tables.push-v1"));
  };
  const release = subscribeNotice(tableId, { event: "table:music", fn: observer.event });
  const stop = watchTransport(update);
  update();
  return () => {
    stop();
    release();
  };
};
