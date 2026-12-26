export const API = "/api/v1";
const companyKey = "agencyos.ta.branch";
export function selectedCompany() {
  return typeof sessionStorage === "undefined"
    ? "hq"
    : (sessionStorage.getItem(companyKey) ?? "hq");
}
export function companyHeaders(): Record<string, string> {
  const id = selectedCompany();
  return id === "hq" ? {} : { "X-TA-Branch": id };
}
export function enterCompany(id: string, to: string, replace = false) {
  sessionStorage.setItem(companyKey, id);
  if (replace) window.location.replace(to);
  else window.location.assign(to);
}
const TOKEN_KEY = "triangle.agency.session";
export const STUDIO_HANDOFF_KEY = "agencyos.studio.handoff";

let currentSessionGen = 0;

export function getToken() {
  return sessionStorage.getItem(TOKEN_KEY);
}

/** Monotonic generation incremented whenever the active session token changes. */
export function sessionGeneration() {
  return currentSessionGen;
}

export function isCurrentSession(gen: number) {
  return gen === currentSessionGen;
}

const sessionListeners = new Set<() => void>();
/** Calls `listener` whenever the signed-in session changes (sign-in, sign-out, another account). */
export function onSessionChange(listener: () => void) {
  sessionListeners.add(listener);
  return () => void sessionListeners.delete(listener);
}

const unauthorizedListeners = new Set<() => void>();
/** Calls `listener` when an authenticated API call returns HTTP 401 for the active session. */
export function onUnauthorized(listener: () => void) {
  unauthorizedListeners.add(listener);
  return () => void unauthorizedListeners.delete(listener);
}

export function setToken(token: string | null) {
  const changed = token !== getToken();
  if (token) sessionStorage.setItem(TOKEN_KEY, token);
  else sessionStorage.removeItem(TOKEN_KEY);
  if (changed) {
    sessionStorage.removeItem(companyKey);
    sessionStorage.removeItem(STUDIO_HANDOFF_KEY);
    currentSessionGen++;
    for (const listener of sessionListeners) listener();
  }
}

export type ApiErrorDetail = { path?: string; message?: string; code?: string };

function retryAfterMs(response: Response) {
  if (response.status !== 429) return;
  const value = response.headers.get("Retry-After")?.trim();
  if (!value) return;
  if (/^\d+$/.test(value)) {
    const delay = Number(value) * 1000;
    return Number.isSafeInteger(delay) ? delay : undefined;
  }
  // Date.parse also accepts malformed delays such as "1.5" as calendar dates.
  const date = new Date(value);
  if (date.toUTCString() === value && Number.isFinite(date.getTime())) {
    return Math.max(0, date.getTime() - Date.now());
  }
}

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: string,
    public details?: ApiErrorDetail[],
    public retryAfterMs?: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export function unwrapApiBody<T>(body: unknown): T {
  if (body !== null && typeof body === "object" && Object.hasOwn(body, "data")) {
    return (body as { data: T }).data;
  }
  return body as T;
}

export async function api<T = any>(
  path: string,
  init: RequestInit = {},
  onHeaders?: (headers: Headers) => void,
): Promise<T> {
  const token = getToken();
  const gen = currentSessionGen;
  const headers = new Headers(init.headers);
  if (
    ((path.startsWith("/ta/") && !path.startsWith("/ta/branches")) ||
      /^\/(mail|announcements|notifications)(?:[/?]|$)/.test(path)) &&
    !headers.has("X-TA-Branch")
  ) {
    for (const [key, value] of Object.entries(companyHeaders())) headers.set(key, value);
  }
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (init.body && !(init.body instanceof FormData))
    headers.set("Content-Type", "application/json");
  let response: Response;
  try {
    response = await fetch(API + path, { ...init, headers });
  } catch {
    throw new ApiError("暂时无法连接服务器。请稍后重试。", 0, "NETWORK_ERROR");
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    if (response.status === 401 && token && isCurrentSession(gen)) {
      for (const listener of unauthorizedListeners) listener();
    }
    throw new ApiError(
      body?.error?.message || body?.message || "请求未能完成，请重试。",
      response.status,
      typeof body?.error?.code === "string" ? body.error.code : undefined,
      Array.isArray(body?.error?.details) ? (body.error.details as ApiErrorDetail[]) : undefined,
      retryAfterMs(response),
    );
  }
  onHeaders?.(response.headers);
  if (response.status === 204) return undefined as T;
  const body = await response.json();
  return unwrapApiBody<T>(body);
}

export function post<T = any>(path: string, body?: unknown) {
  return api<T>(path, { method: "POST", body: JSON.stringify(body ?? {}) });
}

export function patch<T = any>(path: string, body: unknown) {
  return api<T>(path, { method: "PATCH", body: JSON.stringify(body) });
}

export function put<T = any>(path: string, body: unknown) {
  return api<T>(path, { method: "PUT", body: JSON.stringify(body) });
}

export function del<T = any>(path: string) {
  return api<T>(path, { method: "DELETE" });
}

/** Prefixes a Triangle Agency (`ta`) route under `/ta`. Platform paths must not use this. */
export function taPath(path: string) {
  return path.startsWith("/ta/") || path === "/ta" ? path : `/ta${path}`;
}

export function taApi<T = any>(path: string, init: RequestInit = {}) {
  return api<T>(taPath(path), init);
}

export function taPost<T = any>(path: string, body?: unknown) {
  return post<T>(taPath(path), body);
}

export function taPatch<T = any>(path: string, body: unknown) {
  return patch<T>(taPath(path), body);
}

export function taPut<T = any>(path: string, body: unknown) {
  return put<T>(taPath(path), body);
}

export async function upload(
  file: File,
  purpose: "portrait" | "chat",
  roomId?: string,
  ownerId?: string,
) {
  const body = new FormData();
  body.append("file", file);
  return taApi<any>(
    `/media?purpose=${purpose}${roomId ? `&roomId=${encodeURIComponent(roomId)}` : ""}${ownerId ? `&ownerId=${encodeURIComponent(ownerId)}` : ""}`,
    { method: "POST", body },
  );
}

export async function download(path: string, name: string) {
  const token = getToken();
  const gen = sessionGeneration();
  const response = await fetch(API + path, {
    cache: "no-store",
    headers: token
      ? { Authorization: `Bearer ${token}`, ...(path.startsWith("/ta/") ? companyHeaders() : {}) }
      : {},
  });
  if (!isCurrentSession(gen)) return;
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    if (!isCurrentSession(gen)) return;
    throw new ApiError(
      body?.error?.message || "导出失败，请重试。",
      response.status,
      typeof body?.error?.code === "string" ? body.error.code : undefined,
    );
  }
  const blob = await response.blob();
  if (!isCurrentSession(gen)) return;
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function taDownload(path: string, name: string) {
  return download(taPath(path), name);
}

export type User = { id: string; email: string; displayName: string; role: "player" | "gm" };

export type GrantState = "available" | "pending" | "active" | "ended" | "expired" | "revoked";

export type HostGrant = {
  id: string;
  userId: string;
  userName?: string;
  module: string;
  tableId: string | null;
  grantedBy: string;
  createdAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
  usedTableId: string | null;
  usedAt: string | null;
  tableTitle?: string;
  state: GrantState;
};

export type AccountProfile = { displayName: string; signature: string };

/** `GET /auth/me`: the account, its profile, host grants and available modules. */
export type Me = User & {
  signature: string;
  grants: HostGrant[];
  canLaunch: string[];
};

export type MissionSettlementPlan = {
  outcome: string;
  reportQuality: string;
  finalGrade?: string;
  looseEnds?: number;
  awards?: {
    playerId: string;
    commendations: number;
    demerits: number;
    growth?: Record<string, number>;
  }[];
};

export type Mission = {
  id: string;
  code: string;
  name: string;
  type: string;
  scheduledAt: string;
  summary: string;
  capacity: number;
  status: string;
  participantIds: string[];
  roomId?: string | null;
  participants?: { id: string; displayName: string }[];
  createdBy?: string;
  hostIds?: string[];
  finalGrade?: string;
  gmNotes?: string;
  chaos?: number;
  chaosAtEnd?: number | null;
  settlement?: {
    outcome?: string;
    reportQuality?: string;
    finalGrade?: string;
    looseEnds?: number;
  };
  settlementApproval?: {
    status: "pending" | "approved";
    submittedBy: string;
    submittedAt: string;
    approvedBy?: string;
    approvedAt?: string;
    plan: MissionSettlementPlan;
  };
  settlementReview?: {
    status: "rejected";
    note: string;
    reviewedBy?: string;
    reviewedAt?: string;
  };
};

export type Catalog = {
  qualities: { id: string; zh: string; en: string }[];
  anomalies: { id: string; zh: string; en: string; abilities: any[] }[];
  realities: { id: string; zh: string; en: string }[];
  competencies: {
    id: string;
    zh: string;
    en: string;
    qa_choices: string[][];
    initial_requisition: string;
    demerit_trigger_summary?: string;
  }[];
};

export const missionTypes: Record<string, string> = {
  retrieval: "异常收容",
  cleanup: "清理行动",
  disruption: "市场破坏",
};

export const missionStates: Record<string, string> = {
  published: "可领取",
  active: "外勤中",
  awaiting_reports: "待交报告",
  completed: "已归档",
  cancelled: "已取消",
};

export function dateTime(value?: string | null) {
  return value
    ? new Date(value).toLocaleString("zh-CN", {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      })
    : "尚未安排";
}
