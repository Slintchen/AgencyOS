import { useEffect, useState } from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import { useAuth } from "../Auth";
import { api, isCurrentSession } from "../api";
import { usePlatform } from "../platform/PlatformProvider";
import { useSocialEnabled } from "../platform/social/api";
import { canViewCocScenario } from "../platform/permissions";
import type { Card, Scenario } from "./types";

type Page<T> = { items: T[]; nextCursor: string | null };
type Filters = { q: string; scope: string; status: string };
type Position = { key: string; cursors: string[] };
export type JoinRules = Pick<
  Scenario,
  "id" | "private" | "pointBuy" | "pointCap" | "visibility"
> & {
  admission?: string;
};

// Old hosts and offline snapshots provide only the original, bounded array resources.
function matches(row: Card | Scenario, { scope, status, q }: Filters, me: string) {
  const term = q.trim().toLowerCase();
  const includes = (value: string) => value.toLowerCase().includes(term);
  if ("profile" in row) {
    return (
      (scope === "all" || row.ownerId === me) &&
      (row.id === q.trim() || includes(row.profile.name) || includes(row.ownerName))
    );
  }
  const keeper = row.keeperId === me;
  const player = row.participants.some((p) => p.userId === me);
  return (
    (scope === "all" ||
      (scope === "keeper" ? keeper : scope === "player" ? player : keeper || player)) &&
    (status === "all" || row.status === status) &&
    (row.id === q.trim() || includes(row.title) || includes(row.keeperName))
  );
}

export function useHistoryPage<T extends Card | Scenario>(
  resource: "characters" | "scenarios",
  scenario?: JoinRules,
) {
  const { user, sessionGen } = useAuth();
  const { moduleById, moduleList, error: platformError } = usePlatform();
  const social = useSocialEnabled();
  // An invitation only grants the restricted picker, never the legacy full list.
  const admission = scenario?.admission;
  const paged = !!admission || !!moduleById("coc7")?.capabilities.includes("coc7.history-v1");
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  // The join dialog has its own search; don't put that or its selected card in the table URL.
  const [picker, setPicker] = useState<{ q: string; position?: Position }>({ q: "" });
  const scenes = resource === "scenarios";
  const canSeeAll = scenes || (!scenario && user?.role === "gm");
  const requestedScope = params.get("scope") ?? "all";
  const requestedStatus = params.get("status") ?? "all";
  const filters = {
    q: scenario ? picker.q : (params.get("q") ?? "").slice(0, 100),
    scope:
      !canSeeAll || requestedScope === "mine"
        ? "mine"
        : scenes && ["keeper", "player"].includes(requestedScope)
          ? requestedScope
          : "all",
    status:
      scenes && ["recruiting", "active", "completed"].includes(requestedStatus)
        ? requestedStatus
        : "all",
  };
  const { q, scope, status } = filters;
  const limit = scenario ? 10 : 24;
  // Ask older paged hosts to apply the seat filter before selecting a page, too.
  const query = new URLSearchParams({
    scope: !social && status === "completed" && scope === "all" ? "mine" : scope,
    limit: String(limit),
  });
  if (q.trim()) query.set("q", q.trim());
  if (status !== "all") query.set("status", status);
  if (scenario) query.set("scenarioId", scenario.id);

  // Keep opaque positions, never rows, on the list's browser history entry. Back from a
  // dossier returns to the same page and asks the server for the current visible view.
  const reader = JSON.stringify([sessionGen, user?.id, user?.role, resource, paged]);
  const key = reader + query;
  const saved: Position | undefined = scenario ? picker.position : location.state?.cocHistory;
  const cursors = saved?.key === key && Array.isArray(saved.cursors) ? saved.cursors : [];
  const cursor = cursors.at(-1);
  if (cursor) query.set("cursor", cursor);
  const path = `/coc7/${resource}` + (paged ? `/page?${query}` : "");
  const request = reader + path + (admission ?? "");
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{ request: string; page?: Page<T>; error?: string }>();
  const current = result?.request === request ? result : undefined;
  const userId = user?.id;
  const ready = !!user && (!!moduleList || !!platformError);
  const debounce = paged && !!q.trim() && !cursor;
  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    const active = () => !controller.signal.aborted && isCurrentSession(sessionGen);
    const timer = window.setTimeout(
      async () => {
        try {
          const data = await api<Page<T> | T[]>(path, {
            signal: controller.signal,
            cache: "no-store",
            ...(admission && { headers: { "x-table-admission": admission } }),
          });
          if (!active()) return;
          const page = Array.isArray(data) ? { items: data, nextCursor: null } : data;
          const items = scenes
            ? page.items.filter(
                (row) =>
                  "status" in row &&
                  Array.isArray(row.participants) &&
                  canViewCocScenario(row, userId),
              )
            : page.items;
          setResult({ request, page: { items, nextCursor: page.nextCursor } });
        } catch (cause) {
          if (active()) setResult({ request, error: (cause as Error).message });
        }
      },
      debounce ? 250 : 0,
    );
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [ready, request, path, sessionGen, revision, debounce, scenes, userId, admission]);

  const page = current?.page;
  const items = page?.items.filter((item) => {
    if (scope === "all" && "status" in item && item.visibility === "unlisted") return false;
    if (scenario) {
      if (!("profile" in item) || item.ownerId !== user?.id) return false;
      if (
        item.method === "point_buy" &&
        (!scenario.pointBuy || item.total > (scenario.pointCap ?? 0))
      )
        return false;
    }
    return paged || matches(item, filters, user!.id);
  });
  function change(update: Partial<Filters>, cursors: string[] = []) {
    const position = { key, cursors };
    if (scenario) {
      setPicker({ q: update.q ?? q, position });
      return;
    }
    const next = new URLSearchParams(params);
    for (const [field, value] of Object.entries(update)) {
      if (!value || (field !== "q" && value === "all")) next.delete(field);
      else next.set(field, value);
    }
    setParams(next, { replace: true, state: { ...location.state, cocHistory: position } });
  }
  const refresh = () => setRevision((value) => value + 1);
  return {
    items,
    scenes,
    canSeeAll,
    paged,
    filters,
    filtered: !!q || (canSeeAll && scope !== "all") || status !== "all" || !!cursor,
    change,
    refresh,
    restart() {
      change({ q: "", scope: "all", status: "all" });
      refresh();
    },
    pageNumber: cursors.length + 1,
    previous: cursor ? () => change({}, cursors.slice(0, -1)) : undefined,
    next: page?.nextCursor ? () => change({}, [...cursors, page.nextCursor!]) : undefined,
    error: current?.error ?? "",
    loading: !current,
  };
}
