import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, isCurrentSession, sessionGeneration } from "../api";
import { requestFor, retryOriginal } from "./formalOpposedRules";
import { useTableRefresh } from "./tableEvents";
import type { DayReceipt, SanityData, Receipt } from "./sanityRules";
import type { Message, Scenario } from "./types";

export type Action = "roll" | "reality" | "settle" | "int" | "draw" | "state" | "prompt" | "day";
export function action(kind: Action, path: string, fields: object) {
  return { kind, ...requestFor(path, fields) };
}
export type Request = ReturnType<typeof action>;
type Result = { kind: Action; receipt: Receipt; request: Request };
type Batches = { gameDay: number; items: (DayReceipt & { action: string })[] };
const denied = (e: unknown) => e instanceof ApiError && [401, 403, 404].includes(e.status);

/** Kept outside every form. A retried operation uses its original path, audience, version and UUID. */
export function useSanity(scenario: Scenario, keeper: boolean, open: boolean, changed: () => void) {
  const base = `/coc7/scenarios/${scenario.id}`,
    active = scenario.status === "active";
  const [data, setData] = useState<SanityData>(),
    [result, setResult] = useState<Result>(),
    [lastRuling, setLastRuling] = useState<{ characterId: string; version: number }>(),
    [day, setDay] = useState<DayReceipt>();
  const [loadError, setLoadError] = useState(""),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [pending, setPending] = useState<Request>(),
    [busy, setBusy] = useState(false);
  const mounted = useRef(false),
    seq = useRef(0),
    sending = useRef(false);
  const [session] = useState(sessionGeneration);
  const live = useCallback(() => mounted.current && isCurrentSession(session), [session]);
  const clearPrivate = useCallback(() => {
    setData(undefined);
    setResult(undefined);
    setLastRuling(undefined);
    setDay(undefined);
    setPending(undefined);
    setNotice("");
  }, []);
  const refresh = useCallback(async () => {
    if (!live()) return;
    const n = ++seq.current;
    try {
      const [next, batches] = await Promise.all([
        api<SanityData>(base + "/sanity"),
        keeper && active ? api<Batches>(base + "/intermission") : undefined,
      ]);
      if (!live() || seq.current !== n) return;
      setData(next);
      const batch = batches?.items.find((r) => r.action === "new-day");
      setDay((last) => batch ?? (last?.complete && last.day === next.gameDay ? last : undefined));
      setLoadError("");
    } catch (e) {
      if (!live() || seq.current !== n) return;
      if (denied(e)) clearPrivate();
      setLoadError((e as Error).message);
    }
  }, [active, base, keeper, clearPrivate, live]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (open) void refresh();
  }, [open, refresh]);
  useTableRefresh(
    open && active ? scenario.id : undefined,
    ["room", "scenario"],
    () => {
      if (open && active) void refresh();
    },
    4500,
    15000,
  );

  async function send(request: Request) {
    if (!live() || !active || sending.current || (pending && pending !== request)) return;
    sending.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    const { kind, path, body } = request;
    try {
      const response = await api<Receipt | DayReceipt | { messageIds: string[] } | Message>(path, {
        method: "POST",
        body,
      });
      if (!live()) return;
      setPending(undefined);
      if ("cards" in response) {
        setDay(response);
        setNotice(
          response.complete
            ? `已推进至第 ${response.day} 日。`
            : "部分调查员尚未进入新日，请展开「推进新日」核对。",
        );
      } else if ("messageIds" in response) {
        setNotice(`检定邀请已发送（${response.messageIds.length} 条消息）。可逐人处理，无需等齐。`);
      } else if ("card" in response) {
        // An operation replay may describe an older version. Never rewind the live ledger.
        const updated = response.card;
        if (kind === "state")
          setLastRuling({ characterId: updated.characterId, version: updated.version });
        setData(
          (old) =>
            old && {
              ...old,
              cards: old.cards.map((c) =>
                c.characterId === updated.characterId && c.version < updated.version ? updated : c,
              ),
            },
        );
        setResult({ kind, receipt: response, request });
      } else if (response.roll?.kind === "sanity") {
        setNotice(
          `上次理智检定 ${response.roll.value} / ${response.roll.target}，${response.roll.success ? "成功" : "失败"}。投骰不自动扣点，实际损失以最新理智记录为准。`,
        );
      }
      changed();
    } catch (e) {
      if (!live()) return;
      if (denied(e)) clearPrivate();
      const retry = !(e instanceof ApiError) || retryOriginal(e.status, e.code);
      setPending(retry ? request : undefined);
      setError((e as Error).message);
    } finally {
      if (live()) {
        await refresh();
        if (live()) {
          sending.current = false;
          setBusy(false);
        }
      }
    }
  }
  return {
    base,
    data,
    result,
    lastRuling,
    day,
    busy,
    error,
    setError,
    notice,
    pending,
    loadError,
    refresh,
    send,
    clearPending: () => {
      setPending(undefined);
      setError("");
      void refresh();
    },
  };
}
