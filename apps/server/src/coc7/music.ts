import type { FastifyInstance } from "fastify";
import {
  ApiError,
  MusicError,
  musicSourceRevision,
  project,
  type AuthUser,
  type ModuleStorage,
  type MusicControls,
  type RegisterMusic,
} from "../sdk/index.js";
import { registerMusicAccounts } from "./music-account.js";
import { cocMusicStore, legacyMusicDigest, musicCommand, storedTrack } from "./music-store.js";
import type { Coc7Push } from "./push.js";
import { musicFields } from "./views.js";

export { musicPosition } from "../sdk/index.js";
export { allowedMusicSource, neteaseSongId } from "./music-provider.js";

type Config = {
  register: RegisterMusic | undefined;
  apiUrl?: string;
  fetcher?: typeof fetch;
  cookieKey?: string;
  canKeepAccount?: (user: AuthUser) => Promise<boolean>;
  push?: Coc7Push;
};

/** Keep the published module errors out of the provider-independent command handler. */
function legacyError(error: unknown): never {
  if (!(error instanceof MusicError)) throw error;
  switch (error.reason) {
    case "missing":
      throw new ApiError(404, "COC_SCENARIO", "调查不存在。");
    case "unavailable":
      throw new ApiError(503, "COC_MUSIC_PROVIDER", "音乐服务暂时不可用，请稍后重试。");
    case "account":
    case "current":
    case "denied":
    case "rate":
    case "unsupported":
      throw new ApiError(503, "COC_MUSIC_UNAVAILABLE", "此曲目没有可供你使用的完整音源。");
    case "seat":
      throw new ApiError(403, "COC_MUSIC_ACCESS", "仅本次调查的参与者可以查看背景音乐。");
    case "host":
      throw new ApiError(403, "COC_KEEPER", "只有本剧本守密人可以控制背景音乐。");
    case "recruiting":
      throw new ApiError(409, "COC_NOT_STARTED", "调查尚未开场。");
    case "closed":
      throw new ApiError(409, "COC_MUSIC_CLOSED", "调查已结束，音乐列表仅供查看。");
    case "conflict":
      throw new ApiError(409, "COC_OPERATION_CONFLICT", "同一操作编号不能用于不同的音乐操作。");
    case "stale":
      throw new ApiError(409, "COC_STALE", "音乐列表已更新，请刷新后重试。");
    case "reference":
      throw new ApiError(400, "COC_MUSIC_ID", "请输入当前音源支持的曲目编号或歌曲链接。");
    case "capacity":
      throw new ApiError(400, "COC_MUSIC_CAP", "每次调查最多添加30首音乐。");
    case "duplicate":
      throw new ApiError(409, "COC_MUSIC_DUPLICATE", "该歌曲已在本次调查的播放列表中。");
    case "track":
      throw new ApiError(404, "COC_MUSIC_TRACK", "歌曲不在本次播放列表中。");
    case "selection":
      throw new ApiError(400, "COC_MUSIC_TRACK", "请先添加并选择一首歌曲。");
    case "loop":
      throw new ApiError(400, "COC_MUSIC_LOOP", "请选择是否循环。");
  }
}

type Snapshot = Awaited<ReturnType<MusicControls["read"]>>;

export async function registerCocMusic(
  app: FastifyInstance,
  storage: ModuleStorage,
  options: Config,
) {
  const accounts = await registerMusicAccounts(app, storage, options);
  const controls = options.register?.({
    store: cocMusicStore(storage),
    catalog: accounts.catalog,
    cleanup: accounts.cleanup,
    legacyDigest: legacyMusicDigest,
    changed: (id) => options.push?.changed(id, "music"),
  });
  function music() {
    if (!controls) throw new MusicError("unavailable");
    return controls;
  }
  async function view({ state, table }: Snapshot) {
    const legacy = { ...state, tracks: state.tracks.map(storedTrack) };
    const library = music().libraryConfigured;
    return {
      data: {
        ...(project(legacy, musicFields) as Record<string, unknown>),
        scenarioId: state.tableId,
        serverTime: new Date(),
        provider: music().publicNetease
          ? "netease-public"
          : library === undefined
            ? accounts.provider
            : "library",
        providerConfigured: music().publicNetease || (library ?? accounts.providerConfigured),
        sourceRevision: music().queuedSource
          ? musicSourceRevision(state)
          : await accounts.revision(table.hostIds[0]),
      },
    };
  }
  const path = "/api/v1/coc7/scenarios/:id/music";
  app.get<{ Params: { id: string } }>(path, async (req) => {
    try {
      return await view(await music().read(req.params.id, req.user));
    } catch (error) {
      legacyError(error);
    }
  });
  app.patch<{ Params: { id: string } }>(path, async (req) => {
    try {
      return await view(
        await music().control(req.params.id, req.user, () => musicCommand.parse(req.body)),
      );
    } catch (error) {
      legacyError(error);
    }
  });
  app.get<{ Params: { id: string; trackId: string } }>(
    `${path}/tracks/:trackId/source`,
    async (req, reply) => {
      reply.header("Cache-Control", "private, no-store");
      try {
        // Old clients can query a queued track before play. This is not a platform source grant.
        const { id, trackId } = req.params;
        const controls = music();
        const { table, state } = await controls.read(id, req.user);
        if (table.status !== "active") throw new MusicError("closed");
        const track = state.tracks.find((t) => t.id === trackId);
        if (!track) throw new ApiError(404, "COC_MUSIC_TRACK", "歌曲不存在。");
        const { songId } = storedTrack(track);
        // In the candidate service both entry points use a per-listener decision. An old
        // client can still ask before playback, but cannot fall back to a keeper's login.
        if (controls.queuedSource) {
          const url = await controls.queuedSource(id, req.user, trackId);
          return {
            data: {
              songId,
              provider:
                track.provider === "library"
                  ? "library"
                  : controls.publicNetease
                    ? "netease-public"
                    : accounts.provider,
              url,
            },
          };
        }
        if (track.provider !== "netease") throw new MusicError("unavailable");
        const owner = table.hostIds[0];
        const url = await accounts.legacySource(owner, songId, async () => {
          const live = await music().read(id, req.user);
          if (live.table.status !== "active") throw new MusicError("closed");
          if (
            live.table.hostIds[0] !== owner ||
            live.table.musicHostTerm !== table.musicHostTerm ||
            !live.state.tracks.some(
              (t) => t.id === trackId && t.ref === songId && t.provider === track.provider,
            )
          )
            throw new MusicError("stale");
        });
        return { data: { songId, provider: accounts.provider, url } };
      } catch (error) {
        legacyError(error);
      }
    },
  );
}
