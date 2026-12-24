import { api, getToken, isCurrentSession, sessionGeneration } from "../../../api";
import type { GenericTableStatus } from "../../types";

type RecentTable = {
  id: string;
  title: string;
  edition: "2014" | "2024" | "";
  status: GenericTableStatus;
  host: boolean;
  updatedAt: string;
};

export type AdventureLog = {
  adventures: number;
  lives: number;
  battles: number;
  dungeons: number;
  active: number;
  completed: number;
  limited: boolean;
  recent: RecentTable[];
};

function count(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function invalid(): never {
  throw Error("冒险记录不完整，请重新读取。");
}

export function parseLog(data: unknown): AdventureLog {
  if (!data || typeof data !== "object") invalid();
  const { adventures, lives, battles, dungeons, active, completed, limited, recent } =
    data as Record<string, unknown>;
  if (
    !count(adventures) ||
    !count(lives) ||
    !count(battles) ||
    !count(dungeons) ||
    !count(active) ||
    !count(completed) ||
    active + completed !== adventures ||
    typeof limited !== "boolean" ||
    !Array.isArray(recent) ||
    recent.length > 6
  )
    invalid();

  const seen = new Set<string>();
  const tables = recent.map((item): RecentTable => {
    if (!item || typeof item !== "object") invalid();
    const { id, title, edition, status, host, updatedAt } = item;
    if (
      typeof id !== "string" ||
      !/^[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(id) ||
      seen.has(id) ||
      typeof title !== "string" ||
      !title.trim() ||
      title.length > 80 ||
      (edition !== "" && edition !== "2014" && edition !== "2024") ||
      (status !== "active" && status !== "recruiting" && status !== "ended") ||
      typeof host !== "boolean" ||
      typeof updatedAt !== "string" ||
      !/^\d{4}-\d{2}-\d{2}T/.test(updatedAt) ||
      !Number.isFinite(Date.parse(updatedAt))
    )
      invalid();
    seen.add(id);
    return { id, title, edition, status, host, updatedAt };
  });
  return { adventures, lives, battles, dungeons, active, completed, limited, recent: tables };
}

export async function readLog(moduleId: string, signal: AbortSignal) {
  signal.throwIfAborted();
  if (!getToken()) throw Error("请先登录平台。");
  if (moduleId.length > 40 || !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(moduleId))
    throw Error("无效的规则模块。");
  const generation = sessionGeneration();
  const data = await api<unknown>(`/${moduleId}/overview`, { cache: "no-store", signal }).finally(
    () => {
      signal.throwIfAborted();
      if (!isCurrentSession(generation)) throw Error("登录状态已改变，请重新读取冒险记录。");
    },
  );
  return parseLog(data);
}
