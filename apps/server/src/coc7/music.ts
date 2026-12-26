import { cocRequestSchemas } from "./request-schemas.js";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { createHash, randomUUID } from "node:crypto";
import { ApiError, project, type AuthUser, type ModuleStorage } from "../sdk/index.js";
import { musicFields } from "./views.js";
import type { Coc7Push } from "./push.js";
import { isKeeper } from "./hosts.js";
import { registerMusicAccounts } from "./music-account.js";
import { neteaseSongId } from "./music-provider.js";
export { allowedMusicSource, neteaseSongId } from "./music-provider.js";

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
type Config = {
  apiUrl?: string;
  fetcher?: typeof fetch;
  cookieKey?: string;
  /**
   * Who may keep a keeper's own music login: platform GMs, and holders of a CoC7 host grant in
   * effect. Defaults to platform GMs.
   */
  canKeepAccount?: (user: AuthUser) => Promise<boolean>;
  /** Tells the scenario's table that its BGM changed. */
  push?: Coc7Push;
};
export function musicPosition(
  state: Pick<Music, "position" | "playing" | "startedAt">,
  now = Date.now(),
) {
  return Math.max(
    0,
    state.position +
      (state.playing && state.startedAt ? (now - new Date(state.startedAt).getTime()) / 1000 : 0),
  );
}
export async function registerCocMusic(
  app: FastifyInstance,
  storage: ModuleStorage,
  options: Config = {},
) {
  const states = storage.collection<Music>("coc7Music"),
    scenarios = storage.collection<any>("coc7Scenarios");
  const accounts = await registerMusicAccounts(app, storage, options);
  const { provider, providerConfigured, catalog } = accounts;
  async function access(req: FastifyRequest) {
    const s = await scenarios.findOne({ _id: (req.params as any).id });
    if (!s) throw new ApiError(404, "COC_SCENARIO", "调查不存在。");
    if (s.keeperId !== req.user.id && !s.participants.some((p: any) => p.userId === req.user.id))
      throw new ApiError(403, "COC_MUSIC_ACCESS", "仅本次调查的参与者可以查看背景音乐。");
    if (s.status === "recruiting") throw new ApiError(409, "COC_NOT_STARTED", "调查尚未开场。");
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
    return {
      ...(project(state, musicFields) as Record<string, unknown>),
      scenarioId: state._id,
      serverTime: new Date(),
      provider,
      providerConfigured,
      sourceRevision: await accounts.revision(keeperId),
    };
  }
  app.get("/api/v1/coc7/scenarios/:id/music", async (req) => {
    const s = await access(req),
      state = await load(s._id);
    return {
      data: await view(
        s.status === "active" ? state : { ...state, playing: false, startedAt: null },
        s.keeperId,
      ),
    };
  });
  app.patch("/api/v1/coc7/scenarios/:id/music", async (req) => {
    const s = await access(req);
    if (!isKeeper(s, req.user))
      throw new ApiError(403, "COC_KEEPER", "只有本剧本守密人可以控制背景音乐。");
    const b = cocRequestSchemas["PATCH /coc7/scenarios/{id}/music"].parse(req.body);
    await states.updateOne({ _id: s._id }, { $setOnInsert: blank(s._id) }, { upsert: true });
    const current = await load(s._id),
      hash = createHash("sha256").update(JSON.stringify(b)).digest("hex");
    async function replay(state: Music) {
      if (!state._ops?.[b.operationId]) return null;
      if (state._ops[b.operationId] !== hash)
        throw new ApiError(409, "COC_OPERATION_CONFLICT", "同一操作编号不能用于不同的音乐操作。");
      return { data: await view(state, s.keeperId) };
    }
    const repeated = await replay(current);
    if (repeated) return repeated;
    if (s.status !== "active")
      throw new ApiError(409, "COC_MUSIC_CLOSED", "调查已结束，音乐列表仅供查看。");
    const next = {
      ...current,
      tracks: [...current.tracks],
      position: musicPosition(current),
      startedAt: current.playing ? new Date() : null,
      updatedAt: new Date(),
    };
    if (b.action === "add") {
      const songId = neteaseSongId(b.input ?? "");
      if (!songId) throw new ApiError(400, "COC_MUSIC_ID", "请输入网易云歌曲链接或数字歌曲 ID。");
      if (next.tracks.length >= 30)
        throw new ApiError(400, "COC_MUSIC_CAP", "每次调查最多添加30首音乐。");
      if (next.tracks.some((t) => t.songId === songId))
        throw new ApiError(409, "COC_MUSIC_DUPLICATE", "该歌曲已在本次调查的播放列表中。");
      const title = b.title || (await catalog.describe({ provider: "netease", ref: songId })).title;
      const track = { id: randomUUID(), songId, title };
      next.tracks.push(track);
      if (!next.currentId) next.currentId = track.id;
    }
    if (["remove", "select"].includes(b.action)) {
      const track = next.tracks.find((t) => t.id === b.trackId);
      if (!track) throw new ApiError(404, "COC_MUSIC_TRACK", "歌曲不在本次播放列表中。");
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
      if (!next.currentId) throw new ApiError(400, "COC_MUSIC_TRACK", "请先添加并选择一首歌曲。");
      next.playing = true;
      next.startedAt = new Date();
    }
    if (b.action === "pause") {
      next.playing = false;
      next.startedAt = null;
    }
    if (b.action === "loop") {
      if (b.loop === undefined) throw new ApiError(400, "COC_MUSIC_LOOP", "请选择是否循环。");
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
    options.push?.changed(s._id, "music");
    return { data: await view(updated, s.keeperId) };
  });
  app.get("/api/v1/coc7/scenarios/:id/music/tracks/:trackId/source", async (req) => {
    const s = await access(req),
      state = await load(s._id),
      track = state.tracks.find((t) => t.id === (req.params as any).trackId);
    if (!track) throw new ApiError(404, "COC_MUSIC_TRACK", "歌曲不存在。");
    const url = await accounts.legacySource(s.keeperId, track.songId);
    return { data: { songId: track.songId, provider, url } };
  });
}
