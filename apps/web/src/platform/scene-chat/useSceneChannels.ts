import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError, isCurrentSession, sessionGeneration } from "../../api";
import { getTableChannels } from "../api";
import { useGenericTableRealtime, useTableNotice } from "../realtime";
import type { TableChannels } from "../types";
import {
  channelTabs,
  inView,
  mayShow,
  nextTarget,
  noChannels,
  readableChanged,
  viewQuery,
  type ChannelRole,
  type ChannelTarget,
  type ChannelView,
  type SceneTag,
} from "./channels";

/** Every step on the map announces a change; one request answers those made within this time. */
const THROTTLE_MS = 1500;
/** The same while the table keeps no scenes apart, when a step changes nothing here. */
const IDLE_MS = 5000;
/** After a request that got no answer: the player may have left a scene meanwhile. */
const RETRY_MS = 5000;

type Said = { id: string; scene?: SceneTag | null };
type State = { channels: TableChannels | null; view: ChannelView; target: ChannelTarget };
const start: State = { channels: null, view: "all", target: "table" };

/**
 * The scene channels of one table: what may be read, what is shown and where the next message
 * goes. `generation` changes whenever the history on the page must be dropped and fetched again
 * (another view, or other scenes to read). `tableId` is undefined while the table has none.
 */
export function useSceneChannels(tableId: string | undefined, role: ChannelRole) {
  const [state, setState] = useState<State>(start);
  const [generation, setGeneration] = useState(0);
  const [seen, setSeen] = useState<SceneTag[]>([]);
  const [unread, setUnread] = useState<ReadonlySet<string>>(new Set());
  // Read by callbacks that outlive a render (push, answers to requests).
  const now = useRef<State>(start);
  const roleRef = useRef(role);
  roleRef.current = role;
  const request = useRef({ seq: 0, at: 0, timer: undefined as number | undefined });
  // Something arrived from a scene not listed here yet; it is fetched with the next answer.
  const missed = useRef(false);

  const apply = useCallback((next: State, reload: boolean) => {
    now.current = next;
    setState(next);
    if (reload) setGeneration((g) => g + 1);
  }, []);

  /** Reads the channels again. False when that has to be tried once more. */
  const read = useCallback(async (): Promise<boolean> => {
    if (!tableId) return true;
    const seq = ++request.current.seq;
    const gen = sessionGeneration();
    let channels: TableChannels;
    try {
      channels = await getTableChannels(tableId);
    } catch (e) {
      // Out of reach for a moment: keep what was known. Refused: there is nothing to read.
      if (!(e instanceof ApiError) || (e.status !== 403 && e.status !== 404))
        return seq !== request.current.seq || !isCurrentSession(gen);
      channels = noChannels;
    }
    if (seq !== request.current.seq || !isCurrentSession(gen)) return true;
    const old = now.current;
    const moved = readableChanged(old.channels, channels, roleRef.current);
    const gone =
      old.view !== "all" &&
      old.view !== "table" &&
      !roleRef.current.secrets &&
      !roleRef.current.ended &&
      !channels.scenes.some((s) => s.id === old.view);
    const view = gone ? "all" : old.view;
    if (moved) setUnread(new Set());
    const reload = moved || view !== old.view || missed.current;
    missed.current = false;
    apply(
      {
        channels,
        view,
        target: nextTarget(old.target, old.channels, channels, roleRef.current),
      },
      reload,
    );
    return true;
  }, [tableId, apply]);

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

  useEffect(() => {
    const r = request.current;
    if (now.current.view !== "all") setGeneration((g) => g + 1);
    now.current = start;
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
  }, [refresh, role.host, role.secrets, role.ended]);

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
      const speakable =
        view === "table" ||
        (!!old.channels?.sceneChat && old.channels.scenes.some((s) => s.id === view));
      apply({ ...old, view, target: speakable ? view : old.target }, true);
    },
    [apply],
  );
  const setTarget = useCallback(
    (target: ChannelTarget) => apply({ ...now.current, target }, false),
    [apply],
  );

  /** Remembers the scenes of messages the server returned, for the tabs of a full reader. */
  const note = useCallback((items: readonly Said[]) => {
    const scenes = new Map(items.flatMap((m) => (m.scene ? [[m.scene.id, m.scene]] : [])));
    if (!scenes.size) return;
    setSeen((old) => {
      const add = [...scenes.values()].filter((s) => !old.some((o) => o.id === s.id));
      return add.length ? [...old, ...add.map(({ id, name }) => ({ id, name }))] : old;
    });
  }, []);

  /**
   * Messages in hand: those to show in the current view. The rest mark their channel unread
   * (`fresh`: news, not history). Something from a scene this page does not know yet asks for
   * the channels again, which brings it in if it may be read.
   */
  const admit = useCallback(
    <T extends Said>(items: readonly T[], fresh = false): T[] => {
      const { channels, view } = now.current;
      const shown: T[] = [];
      const others = new Set<string>();
      let unknown = false;
      note(items);
      for (const m of items) {
        if (!mayShow(m, channels, roleRef.current)) unknown = true;
        else if (inView(m, view)) shown.push(m);
        else if (fresh) others.add(m.scene?.id ?? "table");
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
  /** The `scene` to send with the next message or roll. Throws while no channel is chosen. */
  const speakIn = useCallback((): string | undefined => {
    const { channels, target } = now.current;
    if (tableId && !channels) {
      refresh();
      throw new Error("聊天频道还在载入，请稍后再发送。");
    }
    if (target === null) throw new Error("原来的场景频道已不可用，请先在「发到」里选择频道。");
    return target === "table" ? undefined : target;
  }, [tableId, refresh]);

  const channels = state.channels ?? noChannels;
  const { host, secrets, ended } = role;
  const tabs = useMemo(
    () => channelTabs(channels, seen, { host, secrets, ended }),
    [channels, seen, host, secrets, ended],
  );
  return useMemo(
    () => ({
      channels,
      tabs,
      view: state.view,
      target: state.target,
      unread,
      generation,
      /** Whether there is any channel beside the whole table to show. */
      visible: channels.sceneChat || state.view !== "all" || seen.length > 0,
      /** Whether the sender must see, or choose, where their words go. */
      choosing: channels.sceneChat || state.target !== "table",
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
      tabs,
      state.view,
      state.target,
      unread,
      generation,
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
export type SceneChannels = ReturnType<typeof useSceneChannels>;
