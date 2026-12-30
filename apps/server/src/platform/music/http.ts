import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import type { PublishedContract } from "../../rule-readiness.js";
import { ApiError } from "../errors.js";
import {
  musicBindingSchema,
  musicCommandSchema,
  musicCommandWithoutImportSchema,
  musicNeteaseSchema,
  musicProviderSchema,
  musicSinceSchema,
} from "./contract.js";
import { MusicError, musicQueue, musicSummary, revisionOf } from "./kernel.js";
import type { TableMusic } from "./runtime.js";

/** Each app has its own contract document. Hide unavailable operations just as for offline export. */
export function omitMusicCandidate(document: PublishedContract) {
  for (const path of Object.keys(document.paths))
    if (path.startsWith("/me/music/") || /^\/tables\/\{id\}\/music(?:\/|$)/.test(path))
      delete document.paths[path];
  const contract = document as PublishedContract & {
    components: { schemas: Record<string, unknown> };
    "x-socket-io": {
      serverEvents: Record<string, unknown>;
      audiences: Record<string, unknown>;
      tables: { audiences: Record<string, unknown> };
    };
  };
  const socket = contract["x-socket-io"];
  delete socket.serverEvents["table:music"];
  delete socket.audiences["table:music"];
  delete socket.tables.audiences.seats;
  for (const name of [
    "TableMusicSummary",
    "TableMusicState",
    "TableMusicReceipt",
    "TableMusicQueue",
    "TableMusicNetease",
    "TableMusicSource",
    "TableMusicBinding",
    "MusicAccounts",
    "MusicAccountRemoved",
  ])
    delete contract.components.schemas[name];
}

function failure(reason: MusicError["reason"]) {
  switch (reason) {
    case "missing":
      return new ApiError(404, "TABLE_NOT_FOUND", "没有找到这张桌。");
    case "unsupported":
      return new ApiError(404, "TABLE_MUSIC_UNSUPPORTED", "这张桌没有启用桌内配乐。");
    case "unavailable":
      return new ApiError(503, "TABLE_MUSIC_UNAVAILABLE", "当前没有可用的音乐服务或音源。");
    case "seat":
      return new ApiError(403, "TABLE_MUSIC_SEAT", "只有当前主持人和在座玩家可以收听。");
    case "host":
      return new ApiError(403, "TABLE_HOST_REQUIRED", "只有本桌主持人可以管理配乐。");
    case "recruiting":
    case "closed":
      return new ApiError(409, "TABLE_STATUS", "该操作需要一张进行中的桌。");
    case "stale":
      return new ApiError(409, "TABLE_MUSIC_STALE", "桌内配乐已变化，请重新读取摘要。");
    case "conflict":
      return new ApiError(409, "TABLE_MUSIC_CONFLICT", "不能使用相同的操作编号提交不同的请求。");
    case "account":
      return new ApiError(409, "TABLE_MUSIC_ACCOUNT", "请确认本人账号已连接且允许关联本桌。");
    case "denied":
      return new ApiError(403, "TABLE_MUSIC_DENIED", "该曲目没有可供你使用的完整播放许可。");
    case "rate":
      return new ApiError(429, "TABLE_MUSIC_RATE", "音乐服务请求过于频繁，请稍后再试。");
    case "current":
      return new ApiError(409, "TABLE_MUSIC_CURRENT", "只能收听当前正在播放的曲目。");
    case "track":
      return new ApiError(404, "TABLE_MUSIC_TRACK", "曲目不在本桌歌单中。");
    case "reference":
      return new ApiError(400, "TABLE_MUSIC_REFERENCE", "请提供受支持的曲目编号或分享链接。");
    case "capacity":
      return new ApiError(400, "TABLE_MUSIC_CAP", "每张桌最多添加 30 首配乐。");
    case "duplicate":
      return new ApiError(409, "TABLE_MUSIC_DUPLICATE", "该曲目已在本桌歌单中。");
    case "selection":
      return new ApiError(400, "TABLE_MUSIC_SELECTION", "请先选择一首曲目。");
    case "loop":
      return new ApiError(400, "TABLE_MUSIC_LOOP", "请选择是否循环。");
  }
}

async function respond<T>(reply: FastifyReply, read: () => Promise<T>) {
  reply.header("Cache-Control", "private, no-store");
  try {
    return { data: await read() };
  } catch (error) {
    if (error instanceof z.ZodError) throw error;
    const reason = error instanceof MusicError ? error.reason : "unavailable";
    if (reason === "rate") reply.header("Retry-After", "30");
    throw failure(reason);
  }
}

export function registerTableMusic(app: FastifyInstance, music: TableMusic) {
  const path = "/api/v1/tables/:id/music";
  const me = "/api/v1/me/music/accounts";
  const uuid = z.uuid();
  type Table = { Params: { id: string } };
  app.get<Table>(path, (req, reply) =>
    respond(reply, async () => {
      const id = uuid.parse(req.params.id);
      const { since } = musicSinceSchema.parse(req.query);
      const { state } = await (await music.forTable(id)).read(id, req.user);
      return since === state.version
        ? { unchanged: true, version: state.version }
        : musicSummary(state, revisionOf(state));
    }),
  );
  for (const view of ["queue", "binding"] as const) {
    app.get<Table>(`${path}/${view}`, (req, reply) =>
      respond(reply, async () => {
        const id = uuid.parse(req.params.id);
        const { table, state } = await (await music.forTable(id)).read(id, req.user, true);
        if (table.status !== "active") throw new MusicError("closed");
        if (view === "queue") return musicQueue(state);
        const own = state.binding?.owner === req.user.id ? state.binding : null;
        return {
          version: state.version,
          bound: !!own,
          provider: own?.provider ?? null,
          scope: own?.scope ?? null,
        };
      }),
    );
  }
  const browse = music.netease;
  if (browse) {
    app.post<Table>(
      `${path}/netease`,
      { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } },
      (req, reply) =>
        respond(reply, async () => {
          const id = uuid.parse(req.params.id);
          const controls = await music.forTable(id);
          const before = await controls.read(id, req.user, true);
          if (before.table.status !== "active") throw new MusicError("closed");
          const page = await browse(musicNeteaseSchema.parse(req.body));
          const { table, state } = await controls.read(id, req.user, true);
          if (table.status !== "active") throw new MusicError("closed");
          if (table.musicHostTerm !== before.table.musicHostTerm) throw new MusicError("stale");
          const queued = new Set(
            state.tracks.filter((t) => t.provider === "netease").map((t) => t.ref),
          );
          return {
            name: page.name,
            truncated: page.truncated,
            queueVersion: state.queueVersion,
            tracks: page.tracks.map((track) => ({ ...track, inQueue: queued.has(track.id) })),
          };
        }),
    );
  }
  for (const [suffix, schema] of [
    ["", browse ? musicCommandSchema : musicCommandWithoutImportSchema],
    ["/binding", musicBindingSchema],
  ] as const) {
    app.patch<Table>(path + suffix, (req, reply) =>
      respond(reply, async () => {
        const id = uuid.parse(req.params.id);
        const controls = await music.forTable(id);
        const { table, state } = await controls.control(id, req.user, () => schema.parse(req.body));
        if (table.status !== "active") throw new MusicError("closed");
        return { version: state.version };
      }),
    );
  }
  app.get<{ Params: { id: string; trackId: string } }>(
    `${path}/tracks/:trackId/source`,
    { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } },
    (req, reply) =>
      respond(reply, () =>
        music.source(req.user, uuid.parse(req.params.id), uuid.parse(req.params.trackId)),
      ),
  );
  app.get(me, (req, reply) => respond(reply, () => music.list(req.user)));
  app.delete<{ Params: { provider: string } }>(`${me}/:provider`, (req, reply) =>
    respond(reply, () => music.remove(req.user, musicProviderSchema.parse(req.params.provider))),
  );
}
