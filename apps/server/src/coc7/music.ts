import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Db } from "mongodb";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { ApiError } from "../domain.js";
import {
  registerMusicAccounts,
  explicitMusicLoginFailure,
  musicCredentialEcho,
} from "./music-account.js";

type Track = { id: string; songId: string; title: string };
type Music = {
  _id: string;
  version: number;
  tracks: Track[];
  currentId: string | null;
  playing: boolean;
  loop: boolean;
  position: number;
  startedAt: Date | null;
  updatedAt: Date;
  _ops?: Record<string, string>;
};
type Config = { apiUrl?: string; fetcher?: typeof fetch; cookieKey?: string };
export function neteaseSongId(value: string) {
  const input = value.trim();
  if (/^\d{1,18}$/.test(input)) return input;
  try {
    const u = new URL(input);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    if (
      !["music.163.com", "y.music.163.com"].includes(u.hostname) ||
      u.username ||
      u.password
    )
      return null;
    const url = u.hash.startsWith("#/")
      ? new URL(u.hash.slice(1), "https://music.163.com")
      : u;
    const id = url.searchParams.get("id");
    return /\/song(?:\/|$)/.test(url.pathname) && id && /^\d{1,18}$/.test(id)
      ? id
      : null;
  } catch {
    return null;
  }
}
export function allowedMusicSource(value: string) {
  try {
    const u = new URL(value);
    if (
      !["http:", "https:"].includes(u.protocol) ||
      u.username ||
      u.password ||
      (u.port && u.port !== "443" && u.port !== "80")
    )
      return null;
    const allowed =
      u.hostname === "music.163.com" ||
      u.hostname.endsWith(".music.163.com") ||
      u.hostname.endsWith(".music.126.net");
    if (!allowed) return null;
    u.protocol = "https:";
    u.port = "";
    return u.href;
  } catch {
    return null;
  }
}
export function musicPosition(
  state: Pick<Music, "position" | "playing" | "startedAt">,
  now = Date.now(),
) {
  return Math.max(
    0,
    state.position +
      (state.playing && state.startedAt
        ? (now - new Date(state.startedAt).getTime()) / 1000
        : 0),
  );
}
export async function registerCocMusic(
  app: FastifyInstance,
  db: Db,
  options: Config = {},
) {
  const states = db.collection<Music>("coc7Music"),
    scenarios = db.collection<any>("coc7Scenarios"),
    fetcher = options.fetcher ?? fetch;
  const raw = options.apiUrl ?? process.env.COC7_NETEASE_API_URL;
  let base: URL | null = null;
  if (raw) {
    try {
      base = new URL(raw);
      if (
        !["http:", "https:"].includes(base.protocol) ||
        base.username ||
        base.password ||
        base.search ||
        base.hash
      )
        base = null;
    } catch {
      base = null;
    }
  }
  const provider = base ? "api-enhanced" : "netease-public";
  const secureCookieTransport =
    !!base &&
    (base.protocol === "https:" ||
      ["127.0.0.1", "localhost", "[::1]", "::1"].includes(base.hostname));
  async function request(
    path: string,
    params: Record<string, string>,
    cookie?: string,
  ) {
    if (!base)
      throw new ApiError(503, "COC_MUSIC_PROVIDER", "开源音乐 API 尚未配置。");
    const url = new URL(base);
    url.pathname = url.pathname.replace(/\/$/, "") + path;
    if (cookie && !secureCookieTransport)
      throw new ApiError(
        503,
        "COC_MUSIC_LOGIN_CONFIG",
        "Cookie登录需要HTTPS或本机音乐服务。",
      );
    if (!cookie)
      Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));
    try {
      const r = await fetcher(url, {
        signal: AbortSignal.timeout(8000),
        redirect: cookie ? "manual" : "error",
        headers: {
          accept: "application/json",
          ...(cookie
            ? {
                "Content-Type": "application/json",
                "Cache-Control": "no-store",
                "x-apicache-bypass": "1",
              }
            : {}),
        },
        ...(cookie
          ? {
              method: "POST",
              cache: "no-store" as const,
              body: JSON.stringify({
                ...params,
                cookie,
                timestamp: Date.now(),
                randomCNIP: false,
              }),
            }
          : {}),
      });
      if ([301, 401].includes(r.status)) return { code: r.status };
      if (!r.ok) throw new Error("provider");
      const reader = r.body?.getReader();
      if (!reader) throw new Error("empty");
      let size = 0;
      const chunks: Uint8Array[] = [];
      while (true) {
        const part = await reader.read();
        if (part.done) break;
        size += part.value.length;
        if (size > 1024 * 1024) {
          await reader.cancel();
          throw new Error("large");
        }
        chunks.push(part.value);
      }
      return JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      throw new ApiError(
        503,
        "COC_MUSIC_PROVIDER",
        "音乐服务暂时不可用，请稍后重试。",
      );
    }
  }
  const accounts = await registerMusicAccounts(app, db, {
    providerConfigured: !!base && secureCookieTransport,
    providerUnavailableReason: base
      ? "Cookie登录需要HTTPS或本机音乐服务。"
      : undefined,
    cookieKey: options.cookieKey,
    request,
  });
  async function access(req: FastifyRequest) {
    const s = await scenarios.findOne({ _id: (req.params as any).id });
    if (!s) throw new ApiError(404, "COC_SCENARIO", "调查不存在。");
    if (
      s.keeperId !== req.user.id &&
      !s.participants.some((p: any) => p.userId === req.user.id)
    )
      throw new ApiError(
        403,
        "COC_MUSIC_ACCESS",
        "仅本次调查的参与者可以查看背景音乐。",
      );
    if (s.status === "recruiting")
      throw new ApiError(409, "COC_NOT_STARTED", "调查尚未开场。");
    return s;
  }
  const blank = (id: string): Music => ({
    _id: id,
    version: 0,
    tracks: [],
    currentId: null,
    playing: false,
    loop: true,
    position: 0,
    startedAt: null,
    updatedAt: new Date(),
  });
  async function load(id: string) {
    return (await states.findOne({ _id: id })) ?? blank(id);
  }
  async function view(state: Music, keeperId: string) {
    const { _id, _ops, ...rest } = state;
    return {
      ...rest,
      scenarioId: _id,
      serverTime: new Date(),
      provider,
      providerConfigured: !!base,
      sourceRevision: await accounts.revision(keeperId),
    };
  }
  app.get("/api/v1/coc7/scenarios/:id/music", async (req) => {
    const s = await access(req),
      state = await load(s._id);
    return {
      data: await view(
        s.status === "active"
          ? state
          : { ...state, playing: false, startedAt: null },
        s.keeperId,
      ),
    };
  });
  app.patch("/api/v1/coc7/scenarios/:id/music", async (req) => {
    const s = await access(req);
    if (req.user.role !== "gm" || s.keeperId !== req.user.id)
      throw new ApiError(
        403,
        "COC_KEEPER",
        "只有本剧本守密人可以控制背景音乐。",
      );
    const b = z
      .object({
        version: z.number().int().min(0),
        operationId: z.uuid(),
        action: z.enum(["add", "remove", "select", "play", "pause", "loop"]),
        input: z.string().trim().max(500).optional(),
        title: z.string().trim().max(100).optional(),
        trackId: z.uuid().optional(),
        loop: z.boolean().optional(),
      })
      .parse(req.body);
    await states.updateOne(
      { _id: s._id },
      { $setOnInsert: blank(s._id) },
      { upsert: true },
    );
    const current = await load(s._id),
      hash = createHash("sha256").update(JSON.stringify(b)).digest("hex");
    async function replay(state: Music) {
      if (!state._ops?.[b.operationId]) return null;
      if (state._ops[b.operationId] !== hash)
        throw new ApiError(
          409,
          "COC_OPERATION_CONFLICT",
          "同一操作编号不能用于不同的音乐操作。",
        );
      return { data: await view(state, s.keeperId) };
    }
    const repeated = await replay(current);
    if (repeated) return repeated;
    if (s.status !== "active")
      throw new ApiError(
        409,
        "COC_MUSIC_CLOSED",
        "调查已结束，音乐列表仅供查看。",
      );
    const next = {
      ...current,
      tracks: [...current.tracks],
      position: musicPosition(current),
      startedAt: current.playing ? new Date() : null,
      updatedAt: new Date(),
    };
    if (b.action === "add") {
      const songId = neteaseSongId(b.input ?? "");
      if (!songId)
        throw new ApiError(
          400,
          "COC_MUSIC_ID",
          "请输入网易云歌曲链接或数字歌曲 ID。",
        );
      if (next.tracks.length >= 30)
        throw new ApiError(400, "COC_MUSIC_CAP", "每次调查最多添加30首音乐。");
      if (next.tracks.some((t) => t.songId === songId))
        throw new ApiError(
          409,
          "COC_MUSIC_DUPLICATE",
          "该歌曲已在本次调查的播放列表中。",
        );
      let title = b.title || "网易云歌曲 " + songId;
      if (base && !b.title) {
        try {
          const detail = await request("/song/detail", { ids: songId });
          title = String(detail.songs?.[0]?.name || title).slice(0, 100);
        } catch {
          /* Manual labels and IDs remain usable while metadata is unavailable. */
        }
      }
      const track = { id: randomUUID(), songId, title };
      next.tracks.push(track);
      if (!next.currentId) next.currentId = track.id;
    }
    if (["remove", "select"].includes(b.action)) {
      const track = next.tracks.find((t) => t.id === b.trackId);
      if (!track)
        throw new ApiError(404, "COC_MUSIC_TRACK", "歌曲不在本次播放列表中。");
      if (b.action === "remove") {
        next.tracks = next.tracks.filter((t) => t.id !== track.id);
        if (next.currentId === track.id) {
          next.currentId = next.tracks[0]?.id ?? null;
          next.position = 0;
        }
      } else {
        next.currentId = track.id;
        next.position = 0;
      }
      next.startedAt = next.playing ? new Date() : null;
    }
    if (b.action === "play") {
      if (!next.currentId)
        throw new ApiError(400, "COC_MUSIC_TRACK", "请先添加并选择一首歌曲。");
      next.playing = true;
      next.startedAt = new Date();
    }
    if (b.action === "pause") {
      next.playing = false;
      next.startedAt = null;
    }
    if (b.action === "loop") {
      if (b.loop === undefined)
        throw new ApiError(400, "COC_MUSIC_LOOP", "请选择是否循环。");
      next.loop = b.loop;
    }
    if (!next.currentId) {
      next.playing = false;
      next.startedAt = null;
      next.position = 0;
    }
    const { _id, _ops, version, ...fields } = next;
    const updated = await states.findOneAndUpdate(
      { _id: s._id, version: b.version },
      {
        $set: { ...fields, [`_ops.${b.operationId}`]: hash },
        $inc: { version: 1 },
      },
      { returnDocument: "after" },
    );
    if (!updated) {
      const latest = await load(s._id),
        retry = await replay(latest);
      if (retry) return retry;
      throw new ApiError(409, "COC_STALE", "音乐列表已更新，请刷新后重试。");
    }
    return { data: await view(updated, s.keeperId) };
  });
  app.get(
    "/api/v1/coc7/scenarios/:id/music/tracks/:trackId/source",
    async (req) => {
      const s = await access(req),
        state = await load(s._id),
        track = state.tracks.find((t) => t.id === (req.params as any).trackId);
      if (!track) throw new ApiError(404, "COC_MUSIC_TRACK", "歌曲不存在。");
      if (!base)
        return {
          data: {
            songId: track.songId,
            provider,
            url: `https://music.163.com/song/media/outer/url?id=${track.songId}.mp3`,
          },
        };
      let credential;
      try {
        credential = await accounts.credential(s.keeperId);
      } catch (error) {
        if (error instanceof ApiError && error.status === 401)
          throw new ApiError(409, error.code, error.message);
        throw error;
      }
      const result = await request(
        "/song/url/v1",
        {
          id: track.songId,
          level: "standard",
        },
        credential?.cookie,
      );
      if (credential && explicitMusicLoginFailure(result)) {
        await accounts.invalidate(s.keeperId, credential.revision);
        throw new ApiError(
          409,
          "COC_MUSIC_LOGIN_EXPIRED",
          "守密人的网易云登录已失效，请重新登录。",
        );
      }
      if (
        credential &&
        !(await accounts.current(s.keeperId, credential.revision))
      )
        throw new ApiError(
          409,
          "COC_MUSIC_ACCOUNT_CHANGED",
          "网易云登录已变化，请重新连接音源。",
        );
      const entry = Array.isArray(result?.data)
          ? result.data.find((v: any) => v && String(v.id) === track.songId)
          : null,
        url = allowedMusicSource(String(entry?.url ?? ""));
      if (
        !url ||
        (credential && musicCredentialEcho(url, credential.cookie)) ||
        entry?.code !== 200 ||
        entry?.freeTrialInfo ||
        (!credential && entry?.payed === 1)
      )
        throw new ApiError(
          503,
          "COC_MUSIC_UNAVAILABLE",
          credential
            ? "该账号当前无权完整播放此曲目，或音源暂不可用。"
            : "该歌曲无法匿名完整播放，请守密人登录有权限的网易云账号，或更换公开曲目。",
        );
      return { data: { songId: track.songId, provider, url } };
    },
  );
}
