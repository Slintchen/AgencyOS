import { useCallback, useEffect, useRef } from "react";
import { io, type Socket } from "socket.io-client";
import { api, getToken, onSessionChange } from "../api";
import type { MusicChannel, MusicObserver } from "../platform/music/feed";

// The CoC7 pages refresh when the server says something changed instead of polling every few
// seconds. Notices carry no content (`coc7:changed {tableId, topic}`, `coc7:scenarios {tableId}`):
// the page fetches the REST view, which applies every visibility rule. One socket per tab is
// shared by every page and panel and joins each table a mounted component watches
// (`table:join`). While the socket is down, the join is refused, or the server is too old to
// answer it, pages poll at their old pace; while a table is live they still poll slowly, so a
// lost notice is caught up within a minute. Push counts only once the server lists
// `coc7.push-v1` in GET /protocol: an older server accepts the socket but sends no notices. The
// server is asked again on every (re)connect, since it may have been replaced meanwhile.

export type Coc7Topic = "chat" | "room" | "scenario" | "whispers" | "combat" | "music" | "npcs";
/** A watcher hears a topic, or "*" when it may have missed notices (after a join or reconnect). */
type Watcher = (topic: string) => void;

let socket: Socket | null = null;
let socketToken: string | null = null;
const watchers = new Map<string, Set<Watcher>>();
const joined = new Set<string>();
const listWatchers = new Set<(tableId: string) => void>();
const liveWatchers = new Set<() => void>();
const music = new Map<string, Set<MusicObserver>>();
let musicPush: boolean | null = null;
let musicWithdrawn = false;

// Music borrows the investigation's membership. It never joins, leaves or opens a socket.
export const watchRoomMusic: MusicChannel = (tableId, observer) => {
  const owners = music.get(tableId) ?? new Set<MusicObserver>();
  owners.add(observer);
  music.set(tableId, owners);
  const update = () => {
    if (musicWithdrawn) observer.revoked();
    else observer.live(!!socket?.connected && musicPush === true && joined.has(tableId));
  };
  liveWatchers.add(update);
  update();
  return () => {
    liveWatchers.delete(update);
    owners.delete(observer);
    if (!owners.size) music.delete(tableId);
  };
};

// Whether the server this socket is connected to sends CoC7 notices: unknown (null) from each
// (re)connect until GET /protocol answers; only the answer to the latest question counts.
let pushed: boolean | null = null;
let question = 0;
function askServer() {
  const asked = ++question;
  pushed = null;
  musicPush = null;
  musicWithdrawn = false;
  void api<{ capabilities?: string[] }>("/protocol")
    .then((protocol) => {
      if (asked !== question) return;
      pushed = !!protocol.capabilities?.includes("coc7.push-v1");
      musicWithdrawn =
        Array.isArray(protocol.capabilities) && !protocol.capabilities.includes("tables.music-v1");
      musicPush = !musicWithdrawn && !!protocol.capabilities?.includes("tables.push-v1");
      liveChanged();
    })
    .catch(() => {});
}

const isLive = (tableId?: string) =>
  pushed === true && !!socket?.connected && (tableId === undefined || joined.has(tableId));
const liveChanged = () => liveWatchers.forEach((watch) => watch());

function join(tableId: string) {
  const current = socket;
  if (!current?.connected) return;
  const connection = question;
  current
    .timeout(5000)
    .emit("table:join", { tableId }, (error: Error | null, ack?: { ok: boolean }) => {
      if (current !== socket || connection !== question || !watchers.has(tableId)) return;
      if (!error && ack?.ok) {
        joined.add(tableId);
        // Whatever changed before the join was not announced.
        watchers.get(tableId)?.forEach((watch) => watch("*"));
      } else joined.delete(tableId);
      liveChanged();
    });
}

function ensureSocket() {
  const token = getToken();
  if (socket && socketToken === token) return;
  socket?.disconnect();
  socket = null;
  joined.clear();
  musicWithdrawn = false;
  musicPush = null;
  socketToken = token;
  if (!token || (!watchers.size && !listWatchers.size)) return liveChanged();
  const next = io({ auth: { token, taBranchId: null } });
  next.on("connect", () => {
    askServer();
    for (const tableId of watchers.keys()) join(tableId);
    listWatchers.forEach((watch) => watch(""));
    liveChanged();
  });
  next.on("disconnect", () => {
    if (next !== socket) return;
    ++question;
    joined.clear();
    pushed = null;
    musicPush = null;
    musicWithdrawn = false;
    liveChanged();
  });
  next.on("connect_error", (error) => {
    if (error.message === "UNAUTHENTICATED") next.disconnect();
  });
  next.on("coc7:changed", (event: { tableId?: string; topic?: string }) => {
    if (event?.tableId && event.topic)
      watchers.get(event.tableId)?.forEach((watch) => watch(event.topic!));
  });
  next.on("table:music", (event: { tableId?: string }) => {
    const id = event?.tableId;
    if (next === socket && id && next.connected && musicPush && joined.has(id))
      music.get(id)?.forEach((observer) => observer.event(event));
  });
  next.on("coc7:scenarios", (event: { tableId?: string }) =>
    listWatchers.forEach((watch) => watch(event?.tableId ?? "")),
  );
  socket = next;
}

function releaseSocket() {
  if (watchers.size || listWatchers.size) return;
  socket?.disconnect();
  socket = null;
  socketToken = null;
  joined.clear();
}

onSessionChange(() => {
  if (socket || watchers.size || listWatchers.size) ensureSocket();
});

/**
 * Calls `refresh` on a timer, every `pollMs` until the shared socket is live (for the table when
 * `tableId` is given) and every `fallbackMs` while it is, plus whatever `subscribe` triggers.
 */
function usePacedRefresh(
  refresh: () => void,
  pollMs: number,
  fallbackMs: number,
  live: () => boolean,
  subscribe: (trigger: () => void) => () => void,
) {
  const latest = useRef(refresh);
  useEffect(() => {
    latest.current = refresh;
  });
  useEffect(() => {
    let timer: number | undefined, debounce: number | undefined;
    const run = () => {
      if (debounce !== undefined) window.clearTimeout(debounce);
      debounce = undefined;
      latest.current();
    };
    // Notices often come in bursts (a roll, then its chat line); one fetch answers them all.
    const trigger = () => {
      if (debounce === undefined) debounce = window.setTimeout(run, 150);
    };
    const schedule = () => {
      if (timer !== undefined) window.clearTimeout(timer);
      timer = window.setTimeout(
        () => {
          run();
          schedule();
        },
        live() ? fallbackMs : pollMs,
      );
    };
    liveWatchers.add(schedule);
    const unsubscribe = subscribe(trigger);
    schedule();
    return () => {
      liveWatchers.delete(schedule);
      unsubscribe();
      if (timer !== undefined) window.clearTimeout(timer);
      if (debounce !== undefined) window.clearTimeout(debounce);
    };
  }, [pollMs, fallbackMs, live, subscribe]);
}

/**
 * Refreshes a view of the table `tableId` when one of `topics` changes there. Without push it
 * polls every `pollMs`, as the pages always did.
 */
export function useTableRefresh(
  tableId: string | undefined,
  topics: readonly Coc7Topic[],
  refresh: () => void,
  pollMs: number,
  fallbackMs = 60000,
) {
  const key = topics.join(",");
  const live = useCallback(() => isLive(tableId), [tableId]);
  const subscribe = useCallback(
    (trigger: () => void) => {
      if (!tableId) return () => {};
      const wanted = new Set(key.split(","));
      const watch: Watcher = (topic) => {
        if (topic === "*" || wanted.has(topic)) trigger();
      };
      let set = watchers.get(tableId);
      const first = !set;
      if (!set) watchers.set(tableId, (set = new Set()));
      const mine = set;
      mine.add(watch);
      ensureSocket();
      if (first) join(tableId);
      return () => {
        mine.delete(watch);
        if (mine.size) return;
        watchers.delete(tableId);
        joined.delete(tableId);
        if (socket?.connected) socket.emit("table:leave", { tableId });
        releaseSocket();
      };
    },
    [tableId, key],
  );
  usePacedRefresh(refresh, pollMs, fallbackMs, live, subscribe);
}

const liveSocket = () => isLive();

/**
 * Refreshes the scenario list, or one scenario (`only`), when any scenario's listed state
 * changes (`coc7:scenarios`, sent to every signed-in client). Without push it polls.
 */
export function useScenarioListRefresh(
  refresh: () => void,
  pollMs: number,
  only?: string,
  fallbackMs = 60000,
) {
  const subscribe = useCallback(
    (trigger: () => void) => {
      const watch = (tableId: string) => {
        if (!only || !tableId || tableId === only) trigger();
      };
      listWatchers.add(watch);
      ensureSocket();
      return () => {
        listWatchers.delete(watch);
        releaseSocket();
      };
    },
    [only],
  );
  usePacedRefresh(refresh, pollMs, fallbackMs, liveSocket, subscribe);
}
