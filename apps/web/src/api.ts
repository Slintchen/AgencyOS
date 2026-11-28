export const API = "/api/v1";
const TOKEN_KEY = "triangle.agency.session";
export function getToken() {
  return sessionStorage.getItem(TOKEN_KEY);
}
const sessionListeners = new Set<() => void>();
/** Calls `listener` whenever the signed-in session changes (sign-in, sign-out, another account). */
export function onSessionChange(listener: () => void) {
  sessionListeners.add(listener);
  return () => void sessionListeners.delete(listener);
}
export function setToken(token: string | null) {
  const changed = token !== getToken();
  if (token) sessionStorage.setItem(TOKEN_KEY, token);
  else sessionStorage.removeItem(TOKEN_KEY);
  if (changed) for (const listener of sessionListeners) listener();
}
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}
export async function api<T = any>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (getToken()) headers.set("Authorization", `Bearer ${getToken()}`);
  if (init.body && !(init.body instanceof FormData))
    headers.set("Content-Type", "application/json");
  let response: Response;
  try {
    response = await fetch(API + path, { ...init, headers });
  } catch {
    throw new ApiError("暂时无法连接机构服务器。请稍后重试。", 0);
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new ApiError(
      body?.error?.message || body?.message || "请求未能完成，请重试。",
      response.status,
    );
  }
  if (response.status === 204) return undefined as T;
  const body = await response.json();
  return (body?.data ?? body) as T;
}
export function post<T = any>(path: string, body?: unknown) {
  return api<T>(path, { method: "POST", body: JSON.stringify(body ?? {}) });
}
export function patch<T = any>(path: string, body: unknown) {
  return api<T>(path, { method: "PATCH", body: JSON.stringify(body) });
}
export async function upload(
  file: File,
  purpose: "portrait" | "chat",
  roomId?: string,
  ownerId?: string,
) {
  const body = new FormData();
  body.append("file", file);
  return api<any>(
    `/media?purpose=${purpose}${roomId ? `&roomId=${encodeURIComponent(roomId)}` : ""}${ownerId ? `&ownerId=${encodeURIComponent(ownerId)}` : ""}`,
    { method: "POST", body },
  );
}
export async function download(path: string, name: string) {
  const response = await fetch(API + path, { headers: { Authorization: `Bearer ${getToken()}` } });
  if (!response.ok) throw new Error("导出失败，请重试。");
  const url = URL.createObjectURL(await response.blob());
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export type User = { id: string; email: string; displayName: string; role: "player" | "gm" };
/** `GET /auth/me`: the account, its host grants in effect and where it may start a table. */
export type Me = User & {
  grants?: { id: string; module: string; state: string }[];
  canLaunch?: string[];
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
  roomId?: string;
  participants?: User[];
  createdBy?: string;
  finalGrade?: string;
  chaosAtEnd?: number | null;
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
export function dateTime(value?: string) {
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
