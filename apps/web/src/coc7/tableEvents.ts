import { useCallback, useEffect, useRef } from "react";
import type { MusicChannel } from "../platform/music/feed";
import {
  subscribeNotice,
  subscribeScenarios,
  transportCapabilities,
  transportJoined,
  watchTransport,
} from "../platform/realtime";

// The board, tactical map, channels and the investigation share ONE table membership.
// Each feature checks its own push capability; older servers still get paced HTTP reads.
export type Coc7Topic = "chat" | "room" | "scenario" | "whispers" | "combat" | "music" | "npcs";
const isLive = (tableId?: string) =>
  transportJoined(tableId) && !!transportCapabilities()?.includes("coc7.push-v1");

export const watchRoomMusic: MusicChannel = (tableId, observer) => {
  const live = () =>
    transportJoined(tableId) && !!transportCapabilities()?.includes("tables.push-v1");
  const update = () => {
    const caps = transportCapabilities();
    if (caps && !caps.includes("tables.music-v1")) observer.revoked();
    else observer.live(live());
  };
  const release = subscribeNotice(tableId, {
    event: "table:music",
    fn: (payload) => {
      if (live() && transportCapabilities()?.includes("tables.music-v1")) observer.event(payload);
    },
  });
  const stop = watchTransport(update);
  update();
  return () => {
    stop();
    release();
  };
};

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
    const stop = watchTransport(schedule);
    const unsubscribe = subscribe(trigger);
    schedule();
    return () => {
      stop();
      unsubscribe();
      if (timer !== undefined) window.clearTimeout(timer);
      if (debounce !== undefined) window.clearTimeout(debounce);
    };
  }, [pollMs, fallbackMs, live, subscribe]);
}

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
      return subscribeNotice(tableId, {
        event: "coc7:changed",
        onRejoin: trigger,
        fn: (payload) => {
          const topic = (payload as { topic?: string }).topic;
          if (topic && wanted.has(topic)) trigger();
        },
      });
    },
    [tableId, key],
  );
  usePacedRefresh(refresh, pollMs, fallbackMs, live, subscribe);
}

export function useScenarioListRefresh(
  refresh: () => void,
  pollMs: number,
  only?: string,
  fallbackMs = 60000,
) {
  const subscribe = useCallback(
    (trigger: () => void) =>
      subscribeScenarios((tableId) => {
        if (!only || !tableId || tableId === only) trigger();
      }),
    [only],
  );
  usePacedRefresh(refresh, pollMs, fallbackMs, isLive, subscribe);
}
