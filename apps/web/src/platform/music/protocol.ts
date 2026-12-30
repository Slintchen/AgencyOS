import { api, ApiError } from "../../api";

export type MusicSummary = {
  tableId: string;
  module: string;
  version: number;
  queueVersion: number;
  currentId: string | null;
  title: string | null;
  playing: boolean;
  loop: boolean;
  position: number;
  startedAt: string | null;
  serverTime: string;
  sourceRevision: string;
};
export type MusicQueue = { queueVersion: number; tracks: { id: string; title: string }[] };
export type NeteaseResult = {
  name: string;
  truncated: boolean;
  queueVersion: number;
  tracks: {
    id: string;
    title: string;
    artist: string;
    album: string;
    duration: number | null;
    inQueue: boolean;
  }[];
};
export type MusicSource = { url: string; sourceRevision: string; expiresAt?: string };
export type MusicBinding =
  | { version: number; bound: true; provider: string; scope: "catalog" }
  | { version: number; bound: false; provider: null; scope: null };
const statuses = ["unconfigured", "available", "connected", "expired", "cleanup-only"] as const;
export type MusicAccount = {
  provider: string;
  status: (typeof statuses)[number];
  tableIds: string[];
};
export type MusicAction =
  | { action: "add"; input: string; title?: string }
  | { action: "import"; ids: string[] }
  | { action: "remove" | "select"; trackId: string }
  | { action: "play" | "pause" | "unbind" }
  | { action: "loop"; loop: boolean }
  | { action: "bind"; provider: string };
export type MusicCommand = MusicAction & { version: number; operationId: string };

const object = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);
const uuid = (v: unknown): v is string =>
  typeof v === "string" && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(v);
const version = (v: unknown): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const time = (v: unknown): v is string =>
  typeof v === "string" &&
  /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/.test(v) &&
  Number.isFinite(Date.parse(v));
const name = (v: unknown): v is string => typeof v === "string" && v.length <= 100;
const providerId = (v: unknown): v is string =>
  typeof v === "string" && /^[a-z][a-z0-9-]{0,39}$/.test(v);

// Project HTTP and Socket.IO input through the same allowlist. Incomplete events are hints only.
export function parseSummary(value: unknown): MusicSummary | undefined {
  if (!object(value)) return;
  const {
    tableId,
    module,
    version: v,
    queueVersion,
    currentId,
    title,
    playing,
    loop,
    position,
    startedAt,
    serverTime,
    sourceRevision,
  } = value;
  if (
    !uuid(tableId) ||
    typeof module !== "string" ||
    !module ||
    !version(v) ||
    !version(queueVersion) ||
    !(currentId === null || uuid(currentId)) ||
    !(title === null || name(title)) ||
    (currentId === null) !== (title === null) ||
    (currentId === null && playing) ||
    typeof playing !== "boolean" ||
    typeof loop !== "boolean" ||
    typeof position !== "number" ||
    !Number.isFinite(position) ||
    position < 0 ||
    !(startedAt === null || time(startedAt)) ||
    !time(serverTime) ||
    !uuid(sourceRevision)
  )
    return;
  return {
    tableId,
    module,
    version: v,
    queueVersion,
    currentId,
    title,
    playing,
    loop,
    position,
    startedAt,
    serverTime,
    sourceRevision,
  };
}

function invalid(): never {
  throw new ApiError("音乐响应格式不正确。", 502, "MUSIC_INVALID_RESPONSE");
}

async function request(path: string, signal: AbortSignal, init: RequestInit = {}) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal.aborted) throw signal.reason ?? new DOMException("Aborted", "AbortError");
  signal.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, 15000);
  try {
    const value = await api<unknown>(path, {
      ...init,
      cache: "no-store",
      signal: controller.signal,
    });
    if (controller.signal.aborted) throw new DOMException("Aborted", "AbortError");
    return value;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
  }
}

const personal = "/me/music/accounts";
export async function readAccounts(signal: AbortSignal): Promise<MusicAccount[]> {
  const result = await request(personal, signal);
  if (!object(result) || !Array.isArray(result.accounts)) invalid();
  return result.accounts.map((entry: unknown) => {
    if (
      !object(entry) ||
      !providerId(entry.provider) ||
      !Array.isArray(entry.tableIds) ||
      !entry.tableIds.every(uuid)
    )
      invalid();
    const status = statuses.find((s) => s === entry.status);
    if (!status) invalid();
    return { provider: entry.provider, status, tableIds: entry.tableIds };
  });
}

export async function removeAccount(provider: string, signal: AbortSignal) {
  if (!providerId(provider)) invalid();
  const result = await request(`${personal}/${provider}`, signal, { method: "DELETE" });
  if (!object(result) || result.removed !== true) invalid();
}

export function parseMusicSource(value: unknown): MusicSource | undefined {
  if (
    !object(value) ||
    typeof value.url !== "string" ||
    !value.url.startsWith("https://") ||
    value.url.length > 8192 ||
    !uuid(value.sourceRevision) ||
    !(value.expiresAt === undefined || time(value.expiresAt)) ||
    Object.keys(value).some((k) => !["url", "sourceRevision", "expiresAt"].includes(k))
  )
    return;
  try {
    const url = new URL(value.url);
    if (url.username || url.password || url.hash) return;
    return { url: value.url, sourceRevision: value.sourceRevision, expiresAt: value.expiresAt };
  } catch {
    return;
  }
}

export async function browseNetease(
  tableId: string,
  query: { kind: "search" | "song" | "playlist"; input: string },
  signal: AbortSignal,
): Promise<NeteaseResult> {
  const value = await request(`/tables/${encodeURIComponent(tableId)}/music/netease`, signal, {
    method: "POST",
    body: JSON.stringify(query),
  });
  if (
    !object(value) ||
    !name(value.name) ||
    typeof value.truncated !== "boolean" ||
    !version(value.queueVersion) ||
    !Array.isArray(value.tracks) ||
    value.tracks.length > 100 ||
    Object.keys(value).some((k) => !["name", "truncated", "queueVersion", "tracks"].includes(k))
  )
    invalid();
  const tracks = value.tracks.map((track: unknown) => {
    if (!object(track)) invalid();
    const { id, title, artist, album, duration, inQueue } = track;
    if (
      typeof id !== "string" ||
      !/^[1-9]\d{0,17}$/.test(id) ||
      !name(title) ||
      !title.trim() ||
      !name(artist) ||
      !name(album) ||
      !(duration === null || (typeof duration === "number" && duration > 0 && duration <= 86400)) ||
      typeof inQueue !== "boolean" ||
      Object.keys(track).some(
        (k) => !["id", "title", "artist", "album", "duration", "inQueue"].includes(k),
      )
    )
      invalid();
    return { id, title, artist, album, duration, inQueue };
  });
  return { name: value.name, truncated: value.truncated, queueVersion: value.queueVersion, tracks };
}

export function musicApi(tableId: string, module: string) {
  const base = `/tables/${encodeURIComponent(tableId)}/music`;
  return {
    async summary(since: number | undefined, signal: AbortSignal) {
      const value = await request(base + (since === undefined ? "" : `?since=${since}`), signal);
      if (
        since !== undefined &&
        object(value) &&
        value.unchanged === true &&
        value.version === since
      )
        return null;
      const summary = parseSummary(value);
      if (!summary || summary.tableId !== tableId || summary.module !== module) invalid();
      return summary;
    },
    async queue(signal: AbortSignal): Promise<MusicQueue> {
      const value = await request(`${base}/queue`, signal);
      if (
        !object(value) ||
        !version(value.queueVersion) ||
        !Array.isArray(value.tracks) ||
        value.tracks.length > 30
      )
        invalid();
      const tracks = value.tracks.map((t: unknown) => {
        if (!object(t) || !uuid(t.id) || !name(t.title)) invalid();
        return { id: t.id, title: t.title };
      });
      return { queueVersion: value.queueVersion, tracks };
    },
    async binding(signal: AbortSignal): Promise<MusicBinding> {
      const value = await request(`${base}/binding`, signal);
      if (!object(value) || !version(value.version)) invalid();
      const { version: v, bound, provider, scope } = value;
      if (bound === true && providerId(provider) && scope === "catalog")
        return { version: v, bound, provider, scope };
      if (bound === false && provider === null && scope === null)
        return { version: v, bound, provider, scope };
      return invalid();
    },
    accounts: readAccounts,
    async command(body: MusicCommand, signal: AbortSignal) {
      const binding = body.action === "bind" || body.action === "unbind";
      const value = await request(base + (binding ? "/binding" : ""), signal, {
        method: "PATCH",
        body: JSON.stringify(body),
      });
      if (!object(value) || !version(value.version)) invalid();
      return value.version;
    },
    async source(trackId: string, signal: AbortSignal): Promise<MusicSource> {
      if (!uuid(trackId)) invalid();
      const value = await request(`${base}/tracks/${trackId}/source`, signal);
      return parseMusicSource(value) ?? invalid();
    },
  };
}

export type MusicApi = ReturnType<typeof musicApi>;

export function retryDelay(error: unknown) {
  return error instanceof ApiError && error.status === 429 ? (error.retryAfterMs ?? 30000) : 0;
}

// Do not echo an upstream response (including a signed media URL) into the panel.
const problems: Record<string, string> = {
  TABLE_MUSIC_ACCOUNT: "请先确认本人音乐账号仍可用于本桌。",
  TABLE_MUSIC_STALE: "桌内配乐已变化，请核对最新状态后再操作。",
  TABLE_MUSIC_CONFLICT: "这次操作与已有记录不一致，请核对最新状态。",
  TABLE_MUSIC_DUPLICATE: "这首曲目已在歌单中。",
  TABLE_MUSIC_CAP: "一桌最多添加 30 首曲目。",
  TABLE_MUSIC_TRACK: "这首曲目已不在歌单中。",
  TABLE_MUSIC_SELECTION: "请先选择一首曲目。",
  TABLE_MUSIC_REFERENCE: "未找到可用曲目，请核对曲目编号或输入格式。",
  TABLE_MUSIC_UNAVAILABLE: "音乐服务暂不可用，请稍后重试。",
  TABLE_MUSIC_DENIED: "当前曲目没有可供你使用的完整播放许可。",
  TABLE_STATUS: "本桌已停止配乐。",
};
export function musicError(error: unknown) {
  if (error instanceof ApiError) {
    if (error.status === 429) return "音乐请求过于频繁，请稍后再试。";
    if (error.code && Object.hasOwn(problems, error.code)) return problems[error.code];
    if (error.status === 401) return "请重新登录平台。";
    if (error.status === 403 || error.status === 404) return "当前已无法使用这项音乐功能。";
    if (error.status === 0) return "无法连接服务器，请检查网络。";
  }
  return "音乐请求未能完成，请稍后重试。";
}
