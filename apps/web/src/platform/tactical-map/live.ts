import { useState, useRef, useCallback, useEffect } from "react";
import { api, post } from "../../api";
import { useTableNotice, useGenericTableRealtime } from "../realtime";
import { type Scene, type TacticalBar } from "./model";
export type Options = {
  enabled: boolean;
  turn: "free" | "shared" | "ordered";
  free: boolean;
  fog: boolean;
  share: "team" | "individual" | "faction";
  shape: "circle" | "cone";
  angle: number;
  vision: number;
  move: number;
  downVision: "keep" | "half" | "none";
  downMove: boolean;
  remember: boolean;
  /** Each scene has a chat channel of its own (API 1.24+). */
  sceneChat?: boolean;
};
// Hosts also get the players each hidden cell is shown to.
export type LiveScene = Scene & { id: string; privateItems?: { i: number; users: string[] }[] };
export type View = {
  version: number;
  /** What the module of this table takes part in; absent on older servers. */
  supports?: { sceneChat: boolean };
  /** True while an active cutscene event locks non-host player movement. */
  movementLocked?: boolean;
  settings: Options;
  round: number;
  turnId?: string;
  order?: string[];
  scenes: LiveScene[];
  cards: {
    id: string;
    owner?: string;
    name: string;
    vision?: number;
    equipment?: string[];
    movement?: number;
    down?: boolean;
    bars?: TacticalBar[];
  }[];
  designs: {
    id: string;
    sprite?: string;
    lamp?: { name: string; range: number; angle: number };
    approved?: boolean;
    fromInventory?: boolean;
    on?: boolean;
  }[];
  policy: {
    turns?: ("shared" | "ordered")[];
    downMove?: string;
    downVision?: string;
    annotations?: number;
    volume?: number;
  };
};
export type Send = (a: { op: string; [key: string]: unknown }) => Promise<boolean>;
export function useGame(tableId: string, active: boolean) {
  const path = `/tables/${encodeURIComponent(tableId)}/tactical`;
  const [view, setView] = useState<View>(),
    [error, setError] = useState(""),
    [busy, working] = useState(false);
  const sequence = useRef(0),
    writing = useRef(false),
    // What a failed read said; the next one that succeeds takes it back.
    missed = useRef("");
  const read = useCallback(async () => {
    if (!active) return;
    const request = ++sequence.current;
    try {
      const next = await api<View>(path);
      if (request !== sequence.current) return;
      setView((old) => (old && old.version > next.version ? old : next));
      const said = missed.current;
      missed.current = "";
      if (said) setError((now) => (now === said ? "" : now));
    } catch (e) {
      if (request === sequence.current) {
        setView(undefined);
        setError((missed.current = (e as Error).message));
      }
    }
  }, [path, active]);
  useTableNotice(active ? tableId : undefined, "table:tactical", () => void read());
  useGenericTableRealtime(
    active ? tableId : undefined,
    {
      onMessage: () => {},
      onTableChanged: read,
      onSheetChanged: read,
      onRejoin: read,
      onPoll: read,
    },
    6500,
    30000,
  );
  useEffect(() => {
    if (!active) {
      setView(undefined);
      return;
    }
    const sync = (event: Event) => {
      if ((event as CustomEvent).detail === tableId) void read();
    };
    window.addEventListener("agencyos-tactical-sync", sync);
    const invalidate = () => {
      sequence.current++;
    };
    return () => {
      invalidate();
      window.removeEventListener("agencyos-tactical-sync", sync);
    };
  }, [read, active, tableId]);
  const send: Send = async (action) => {
    if (!view) return false;
    if (writing.current) {
      setError("上一步尚未完成，请稍后重试这次操作。");
      return false;
    }
    working(true);
    writing.current = true;
    setError("");
    try {
      const next = await post<View>(path, { version: view.version, action });
      setView((old) => (old && old.version > next.version ? old : next));
      return true;
    } catch (e) {
      setError((e as Error).message);
      await read();
      return false;
    } finally {
      working(false);
      writing.current = false;
    }
  };
  return { view, error, busy, send, read, setError };
}
