import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError, isCurrentSession, sessionGeneration } from "../../api";
import { getTableChannels } from "../api";
import { useGenericTableRealtime, useTableNotice } from "../realtime";
import type { TableChannels } from "../types";
import {
  aimed,
  channelOf,
  channelTabs,
  channelTo,
  inView,
  mayShow,
  nextTarget,
  noChannels,
  openChannels,
  readableChanged,
  viewQuery,
  type Channel,
  type ChannelKey,
  type ChannelRole,
  type ChannelTo,
  type ChannelView,
  type Said,
} from "./channels";

/** Every step on the map announces a change; one request answers those made within this time. */
const THROTTLE_MS = 1500;
/** The same while the table keeps no channels apart, when a step changes nothing here. */
const IDLE_MS = 5000;
/** After a request that got no answer: the player may have left a channel meanwhile. */
const RETRY_MS = 5000;

type State = {
  channels: TableChannels | null;
  view: ChannelView;
  target: ChannelKey;
  mapScope?: string;
};
const start: State = { channels: null, view: "all", target: "table" };

/**
 * The channels of one table: what may be read, what is shown and where the next message goes.
 * `generation` changes whenever the history on the page must be dropped and fetched again: for
 * another view, or because the reader is in other channels now. `scope` changes only for the
 * latter. `tableId` is undefined while the table has none.
 */
export function useChannels(tableId: string | undefined, role: ChannelRole) {
  const [state, setState] = useState<State>(start);
  const [generation, setGeneration] = useState(0);
  const [scope, setScope] = useState(0);
  const [seen, setSeen] = useState<Channel[]>([]);
  const [unread, setUnread] = useState<ReadonlySet<ChannelKey>>(new Set());
  // Read by callbacks that outlive a render (push, answers to requests).
  const now = useRef<State>(start);
  const seenRef = useRef<Channel[]>([]);
  const roleRef = useRef(role);
  roleRef.current = role;
  const request = useRef({ seq: 0, at: 0, timer: undefined as number | undefined });
  // Something arrived from a channel not listed here yet; it is fetched with the next answer.
  const missed = useRef(false);

  const reload = useCallback(() => {
    setGeneration((g) => g + 1);
    setScope((s) => s + 1);
  }, []);
  const apply = useCallback((next: State) => {
    now.current = next;
    setState(next);
  }, []);

  /** Reads the channels again. False when that has to be tried once more. */
  const read = useCallback(async (): Promise<boolean> => {
    if (!tableId) return true;
    const seq = ++request.current.seq;
    const gen = sessionGeneration();
    let channels: TableChannels;
    let mapScope: string | undefined;
    try {
      channels = await getTableChannels(tableId, (value) => {
        mapScope = value ?? undefined;
      });
    } catch (e) {
      // Out of reach for a moment: keep what was known. Refused: there is nothing to read.
      if (!(e instanceof ApiError) || (e.status !== 403 && e.status !== 404))
        return seq !== request.current.seq || !isCurrentSession(gen);
      channels = noChannels;
    }
    if (seq !== request.current.seq || !isCurrentSession(gen)) return true;
    const old = now.current;
    // A different map may reuse every scene id and faction name, even for the keeper.
    const switched = old.mapScope !== mapScope;
    if (switched) {
      seenRef.current = [];
      setSeen([]);
    }
    const moved = switched || readableChanged(old.channels, channels, roleRef.current);
    const offered = channelTabs(channels, seenRef.current, roleRef.current);
    const view =
      old.view === "all" || old.view === "table" || offered.some((c) => c.key === old.view)
        ? old.view
        : "all";
    if (moved) setUnread(new Set());
    if (moved || missed.current) reload();
    else if (view !== old.view) setGeneration((g) => g + 1);
    missed.current = false;
    apply({ channels, view, target: nextTarget(old.target, old.channels, channels), mapScope });
    return true;
  }, [tableId, apply, reload]);

  const refresh = useCallback(() => {
    const r = request.current;
    const ask = (wait: number) => {
      if (r.timer !== undefined) return;
      const run = () => {
        r.timer = undefined;
        r.at = Date.now();
        void read().then((answered) => {
          if (!answered) ask(RETRY_MS);
        });
      };
      if (wait <= 0) run();
      else r.timer = window.setTimeout(run, wait);
    };
    const { channels } = now.current;
    const idle = !!channels && !channels.sceneChat && !missed.current;
    ask(r.at + (idle ? IDLE_MS : THROTTLE_MS) - Date.now());
  }, [read]);

  // The table whose end this page saw: its readers may read everything they heard from then on.
  const running = useRef<string>(undefined);
  useEffect(() => {
    const r = request.current;
    if (role.ended && tableId && running.current === tableId) reload();
    else if (now.current.view !== "all") setGeneration((g) => g + 1);
    running.current = role.ended ? undefined : tableId;
    now.current = start;
    seenRef.current = [];
    missed.current = false;
    setState(start);
    setSeen([]);
    setUnread(new Set());
    r.at = 0;
    refresh();
    return () => {
      r.seq++;
      if (r.timer !== undefined) window.clearTimeout(r.timer);
      r.timer = undefined;
    };
    // The rights at the table decide what the server lists.
  }, [tableId, refresh, reload, role.secrets, role.ended]);

  useTableNotice(tableId, "table:tactical", refresh);
  useGenericTableRealtime(tableId, {
    onMessage: () => {},
    onTableChanged: refresh,
    onSheetChanged: () => {},
    onRejoin: refresh,
    onPoll: refresh,
  });

  const setView = useCallback(
    (view: ChannelView) => {
      const old = now.current;
      setUnread((u) => {
        if (view === "all") return new Set();
        const left = new Set(u);
        left.delete(view);
        return left;
      });
      if (view === old.view) return;
      const speakable = view !== "all" && aimed(view, old.channels);
      apply({ ...old, view, target: speakable || old.target });
      setGeneration((g) => g + 1);
    },
    [apply],
  );
  const setTarget = useCallback((target: ChannelKey) => apply({ ...now.current, target }), [apply]);

  /** Remembers the channels of messages the server returned, for the tabs of a full reader. */
  const note = useCallback((items: readonly Said[]) => {
    const add = new Map<ChannelKey, Channel>();
    for (const m of items) {
      const key = channelOf(m);
      if (key !== "table" && !seenRef.current.some((c) => c.key === key))
        add.set(key, { key, name: m.scene?.name ?? m.faction!, players: null });
    }
    if (!add.size) return;
    seenRef.current = [...seenRef.current, ...add.values()];
    setSeen(seenRef.current);
  }, []);

  /**
   * Messages in hand: those to show in the current view. The rest mark their channel unread
   * (`fresh`: news, not history). Something from a channel this page does not know yet asks for
   * the channels again, which brings it in if it may be read.
   */
  const admit = useCallback(
    <T extends Said>(items: readonly T[], fresh = false): T[] => {
      const { channels, view } = now.current;
      const shown: T[] = [];
      const others = new Set<ChannelKey>();
      let unknown = false;
      note(items);
      for (const m of items) {
        if (!mayShow(m, channels, roleRef.current)) unknown = true;
        else if (inView(m, view)) shown.push(m);
        else if (fresh) others.add(channelOf(m));
      }
      if (unknown) {
        missed.current = true;
        refresh();
      }
      if (others.size)
        setUnread((u) => ([...others].every((c) => u.has(c)) ? u : new Set([...u, ...others])));
      return shown;
    },
    [note, refresh],
  );

  /** The history query of the current view. */
  const query = useCallback(() => viewQuery(now.current.view), []);
  /** The fields naming the channel of the next message or roll. Throws while it is closed. */
  const speakIn = useCallback((): ChannelTo => {
    const { channels, target } = now.current;
    if (tableId && !channels) {
      refresh();
      throw new Error("聊天频道还在载入，请稍后再发送。");
    }
    const key = aimed(target, channels);
    if (!key) throw new Error("原来的频道现在不能发言，请先在「发到」里重新选择。");
    return channelTo(key);
  }, [tableId, refresh]);

  const channels = state.channels ?? noChannels;
  const ready = !tableId || !!state.channels;
  const { secrets, ended } = role;
  const tabs = useMemo(
    () => channelTabs(channels, seen, { secrets, ended }),
    [channels, seen, secrets, ended],
  );
  const open = useMemo(() => openChannels(channels), [channels]);
  const target = aimed(state.target, channels);
  return useMemo(
    () => ({
      channels,
      /** Whether `channels` is what the server lists, not what stands in until it answers. */
      ready,
      tabs,
      /** The channels beside the whole table's that can be spoken in now. */
      open,
      view: state.view,
      /** Where the next message goes; null while a choice is needed. */
      target,
      unread,
      generation,
      scope,
      /** Whether there is any channel beside the whole table's to show. */
      visible: channels.sceneChat || state.view !== "all" || seen.length > 0,
      /** Whether the sender must see, or choose, where their words go. */
      choosing: channels.sceneChat || target !== "table",
      setView,
      setTarget,
      admit,
      note,
      query,
      speakIn,
      refresh,
    }),
    [
      channels,
      ready,
      tabs,
      open,
      state.view,
      target,
      unread,
      generation,
      scope,
      seen.length,
      setView,
      setTarget,
      admit,
      note,
      query,
      speakIn,
      refresh,
    ],
  );
}
export type Channels = ReturnType<typeof useChannels>;
