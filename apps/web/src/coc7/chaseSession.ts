import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, isCurrentSession, sessionGeneration } from "../api";
import type { ChaseAction, ChaseOption, ChaseStart, ChaseUnit, ChaseView } from "./chase";
import { requestFor, retryOriginal } from "./formalOpposedRules";
import { useTableRefresh } from "./tableEvents";
import type { Scenario } from "./types";

type Start = Omit<ChaseStart, "operationId">;
type Response = { chase: ChaseView | null };

/** Keep the exact serialized request, including both versions on a resource change. */
export function chaseRequest(base: string, body: ChaseAction | Start, chase?: ChaseView | null) {
  if (!("action" in body)) return { kind: "start", ...requestFor(base + "/start", body) };
  if (chase?.status !== "active") throw new Error("追逐已结束，请刷新。");
  return {
    kind: body.action,
    ...requestFor(base + "/commands", { ...body, chaseId: chase.id, version: chase.version }),
  };
}
type Request = ReturnType<typeof chaseRequest>;

export function chaseControls(chase: ChaseView, unit: ChaseUnit, keeper: boolean) {
  const current = chase.current === unit.id;
  const free = chase.mode === "narrative";
  const driver = chase.status === "active" && (keeper || unit.driver.mine);
  const turn = chase.status === "active" && (current || free);
  const points = free || unit.actions > 0;
  const passengers = unit.passengers.filter((p) => (keeper || p.mine) && (free || !p.used));
  return {
    speed: driver && unit.roll === undefined,
    next: current && driver,
    move: turn && driver && points && unit.position < chase.finish,
    actors: turn ? (driver && points ? [unit.driver, ...passengers] : passengers) : [],
  };
}

/** Empty stretches of the route are represented by the gap between numbered stations. */
export function stations(chase: ChaseView) {
  const at = new Set([
    0,
    chase.finish,
    ...chase.nodes.map((n) => n.at),
    ...chase.units.map((u) => u.position),
  ]);
  return [...at]
    .sort((a, b) => a - b)
    .map((position) => {
      const units = chase.units.filter((u) => u.position === position);
      return {
        position,
        units,
        node: chase.nodes.find((n) => n.at === position),
        contact: units.some((u) => u.side !== units[0].side),
      };
    });
}

const denied = (e: unknown) => e instanceof ApiError && [401, 403, 404].includes(e.status);

export function useChase(scenario: Scenario, keeper: boolean, open: boolean, changed: () => void) {
  const base = `/coc7/scenarios/${scenario.id}/chase`;
  const active = scenario.status === "active";
  const [session] = useState(sessionGeneration);
  const mounted = useRef(false),
    visible = useRef(false),
    sending = useRef(false),
    reads = useRef(0),
    rosters = useRef(0);
  const [chase, setChase] = useState<ChaseView | null>();
  const [options, setOptions] = useState<ChaseOption[]>();
  const [loadError, setLoadError] = useState(""),
    [optionError, setOptionError] = useState("");
  const [error, setError] = useState(""),
    [pending, setPending] = useState<Request>();
  const [busy, setBusy] = useState(false);
  const live = useCallback(() => mounted.current && isCurrentSession(session), [session]);
  const revoke = useCallback(() => {
    reads.current++;
    rosters.current++;
    setOptions(undefined);
    setChase(undefined);
    setPending(undefined);
  }, []);

  const refreshOptions = useCallback(async () => {
    if (!live() || !visible.current || !keeper || !active) return;
    const n = ++rosters.current;
    try {
      const data = await api<{ options: ChaseOption[] }>(base + "/options", { cache: "no-store" });
      if (!live() || rosters.current !== n) return;
      setOptions(data.options);
      setOptionError("");
    } catch (e) {
      if (!live() || rosters.current !== n) return;
      if (denied(e)) revoke();
      setOptionError((e as Error).message);
    }
  }, [live, keeper, active, base, revoke]);

  const refresh = useCallback(async () => {
    if (!live() || !visible.current) return;
    const n = ++reads.current;
    try {
      const data = await api<Response>(base, { cache: "no-store" });
      if (!live() || reads.current !== n) return;
      setChase(data.chase);
      setLoadError("");
    } catch (e) {
      if (!live() || reads.current !== n) return;
      if (denied(e)) revoke();
      setLoadError((e as Error).message);
    }
  }, [base, live, revoke]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    visible.current = open;
    if (!open) {
      reads.current++;
      rosters.current++;
      setOptions(undefined);
      setChase(undefined);
      return;
    }
    void refresh();
    void refreshOptions();
  }, [open, refresh, refreshOptions]);
  useTableRefresh(
    open && active ? scenario.id : undefined,
    ["room", "combat", "scenario"],
    () => {
      if (open && active && !sending.current) void refresh();
    },
    8000,
    45000,
  );

  async function submit(request: Request) {
    if (!live() || !active || sending.current || (pending && pending !== request)) return;
    sending.current = true;
    reads.current++;
    setBusy(true);
    setError("");
    try {
      const result = await api<Response>(request.path, { method: "POST", body: request.body });
      if (!live()) return;
      setPending(undefined);
      if (visible.current) {
        reads.current++;
        setLoadError("");
        setChase((old) =>
          old && old.id === result.chase?.id && old.version > result.chase.version
            ? old
            : result.chase,
        );
      }
      if (request.kind === "effect") {
        changed();
        await refreshOptions();
      }
    } catch (e) {
      if (!live()) return;
      if (denied(e)) revoke();
      const retry = !(e instanceof ApiError) || retryOriginal(e.status, e.code);
      setPending(retry ? request : undefined);
      setError((e as Error).message);
      if (e instanceof ApiError && e.status === 409)
        await Promise.all([refresh(), refreshOptions()]);
    } finally {
      sending.current = false;
      if (live()) setBusy(false);
    }
  }
  return {
    chase,
    options,
    loadError,
    optionError,
    error,
    pending,
    busy,
    locked: busy || !!pending,
    refresh,
    refreshOptions,
    start: (body: Start) => void submit(chaseRequest(base, body)),
    send: (body: ChaseAction) => void submit(chaseRequest(base, body, chase)),
    retry: () => pending && void submit(pending),
    discard: () => {
      setPending(undefined);
      setError("");
      void refresh();
      void refreshOptions();
    },
  };
}
