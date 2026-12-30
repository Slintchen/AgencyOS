import type { FastifyInstance, FastifyRequest } from "fastify";
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { ApiError, isPlatformGm, type AuthUser, type ModuleStorage } from "../sdk/index.js";
import { allowedMusicSource, musicProvider } from "./music-provider.js";

type Account = {
  _id: string;
  revision: string;
  encrypted?: { iv: string; tag: string; data: string };
  nickname?: string;
  vipType?: number;
  checkedAt?: Date;
  reason?: string;
};
type MusicCredential = { cookie: string; revision: string };
export function musicCookieKey(input: string | undefined) {
  if (!input || !/^[A-Za-z0-9+/]{43}=$/.test(input)) return null;
  const key = Buffer.from(input, "base64");
  return key.length === 32 ? key : null;
}
function explicitMusicLoginFailure(answer: any) {
  return (
    [301, 401].includes(Number(answer?.code)) || [301, 401].includes(Number(answer?.data?.code))
  );
}
function musicCredentialEcho(value: string, cookie: string) {
  let decoded = value;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    // Malformed encoding must not prevent checking the raw provider value.
  }
  const secretValues = cookie
    .split(";")
    .map((v) => v.slice(v.indexOf("=") + 1).trim())
    .filter((v) => v.length > 8);
  return [value, decoded].some(
    (candidate) =>
      /(?:MUSIC_[UA]|__csrf|NMTID)\s*=/i.test(candidate) ||
      candidate.includes(cookie) ||
      secretValues.some(
        (v) => candidate.includes(v) || (v.length >= 12 && candidate.includes(v.slice(0, 12))),
      ),
  );
}
export async function registerMusicAccounts(
  app: FastifyInstance,
  storage: ModuleStorage,
  options: {
    apiUrl?: string;
    fetcher?: typeof fetch;
    cookieKey?: string;
    canKeepAccount?: (user: AuthUser) => Promise<boolean>;
  },
) {
  // An explicit public-mode selection (including a typo) never enables legacy login.
  // Existing records can still be removed via either account cleanup endpoint.
  const publicOnly = !!process.env.AGENCY_MUSIC_NETEASE;
  const source = musicProvider(publicOnly ? { apiUrl: "" } : options);
  const accounts = storage.collection<Account>("coc7MusicAccounts"),
    key = publicOnly
      ? null
      : musicCookieKey(options.cookieKey ?? process.env.COC7_MUSIC_COOKIE_KEY),
    configured = source.secureCookieTransport && !!key;
  const missingReason = publicOnly
    ? "当前仅使用公开音源，无需绑定网易云账号。"
    : !source.configured
      ? "服务端尚未配置网易云开源音乐服务。"
      : !source.secureCookieTransport
        ? "Cookie登录需要HTTPS或本机音乐服务。"
        : "服务端尚未配置音乐登录加密密钥。";
  // A keeper's own login: platform GMs, and players holding a CoC7 host grant in effect.
  const canKeepAccount = options.canKeepAccount ?? (async (user: AuthUser) => isPlatformGm(user));
  const keeper = async (req: FastifyRequest) => {
    if (!(await canKeepAccount(req.user)))
      throw new ApiError(403, "COC_KEEPER", "只有守密人可以管理自己的网易云登录。");
    return req.user.id;
  };
  const load = (owner: string) => accounts.findOne({ _id: owner });
  async function ensure(owner: string) {
    await accounts.updateOne(
      { _id: owner },
      { $setOnInsert: { _id: owner, revision: randomUUID() } },
      { upsert: true },
    );
    return (await load(owner))!;
  }
  function encrypt(owner: string, cookie: string) {
    const iv = randomBytes(12),
      cipher = createCipheriv("aes-256-gcm", key!, iv);
    cipher.setAAD(Buffer.from(owner));
    const data = Buffer.concat([cipher.update(cookie, "utf8"), cipher.final()]);
    return {
      iv: iv.toString("base64"),
      tag: cipher.getAuthTag().toString("base64"),
      data: data.toString("base64"),
    };
  }
  function decrypt(a: Account) {
    const data = a.encrypted!,
      decipher = createDecipheriv("aes-256-gcm", key!, Buffer.from(data.iv, "base64"));
    decipher.setAAD(Buffer.from(a._id));
    decipher.setAuthTag(Buffer.from(data.tag, "base64"));
    return Buffer.concat([
      decipher.update(Buffer.from(data.data, "base64")),
      decipher.final(),
    ]).toString("utf8");
  }
  async function invalidate(
    owner: string,
    revision: string,
    reason = "网易云登录已失效，请重新登录。",
  ) {
    await accounts.updateOne(
      { _id: owner, revision },
      {
        $set: { revision: randomUUID(), checkedAt: new Date(), reason },
        $unset: { encrypted: "", nickname: "", vipType: "" },
      },
    );
  }
  async function validate(cookie: string) {
    const answer = await source.request("/login/status", {}, cookie),
      data = answer?.data;
    if (
      explicitMusicLoginFailure(answer) ||
      (data?.code === 200 && (!data.profile || !data.account))
    )
      throw new ApiError(401, "COC_MUSIC_LOGIN_EXPIRED", "网易云Cookie无效或已过期，请重新登录。");
    if (
      data?.code !== 200 ||
      !data.profile ||
      !data.account ||
      !(data.profile.userId || data.account.id)
    )
      throw new ApiError(503, "COC_MUSIC_PROVIDER", "暂时无法验证网易云登录，请稍后重试。");
    const rawNickname = String(data.profile.nickname || "网易云账号");
    const nickname = musicCredentialEcho(rawNickname, cookie)
      ? "网易云账号"
      : rawNickname.replace(/[\x00-\x1f\x7f]/g, "").slice(0, 80);
    return {
      nickname,
      vipType: Math.max(0, Math.min(999, Number(data.profile.vipType) || 0)),
    };
  }
  async function credential(owner: string): Promise<MusicCredential | null> {
    if (!configured) return null;
    const stored = await load(owner);
    if (!stored?.encrypted) return null;
    let cookie: string;
    try {
      cookie = decrypt(stored);
    } catch {
      await invalidate(owner, stored.revision, "登录信息无法读取，请重新登录网易云。");
      return null;
    }
    if (!stored.checkedAt || Date.now() - stored.checkedAt.getTime() > 5 * 60 * 1000) {
      try {
        const identity = await validate(cookie);
        const result = await accounts.updateOne(
          { _id: owner, revision: stored.revision },
          {
            $set: { ...identity, checkedAt: new Date() },
            $unset: { reason: "" },
          },
        );
        if (!result.matchedCount)
          throw new ApiError(409, "COC_MUSIC_ACCOUNT_CHANGED", "网易云登录已变化，请重试。");
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) {
          await invalidate(owner, stored.revision);
          throw new ApiError(
            401,
            "COC_MUSIC_LOGIN_EXPIRED",
            "守密人的网易云登录已失效，请重新登录。",
          );
        }
        throw error;
      }
    }
    return { cookie, revision: stored.revision };
  }
  const revision = async (owner: string) => (await load(owner))?.revision ?? "anonymous";
  const current = async (owner: string, expected: string) => (await revision(owner)) === expected;
  function status(a: Account | null, reason?: string) {
    return {
      configured,
      loggedIn: configured && !!a?.encrypted,
      hasStored: !!a?.encrypted,
      ...(configured && a?.encrypted
        ? {
            account: {
              nickname: a.nickname ?? "网易云账号",
              vipType: a.vipType ?? 0,
            },
          }
        : {}),
      ...(a?.checkedAt ? { checkedAt: a.checkedAt } : {}),
      ...(!configured
        ? { reason: missingReason }
        : reason || a?.reason
          ? { reason: reason ?? a?.reason }
          : {}),
    };
  }
  app.get("/api/v1/coc7/music/account", async (req) => {
    const owner = await keeper(req);
    let reason: string | undefined;
    try {
      await credential(owner);
    } catch (error) {
      if (error instanceof ApiError && error.status === 503)
        reason = "音乐服务暂时不可用，已保留登录信息。";
      else if (!(error instanceof ApiError && [401, 409].includes(error.status))) throw error;
    }
    return { data: status(await load(owner), reason) };
  });
  app.put(
    "/api/v1/coc7/music/account",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (req) => {
      const owner = await keeper(req);
      if (!configured) throw new ApiError(503, "COC_MUSIC_LOGIN_CONFIG", missingReason);
      const b = z
          .object({
            cookie: z
              .string()
              .trim()
              .min(1)
              .max(16000)
              .refine(
                (v) =>
                  !/[\x00-\x1f\x7f]/.test(v) && /^[^=;\s]+=[^;]*(?:;\s*[^=;\s]+=[^;]*)*;?$/.test(v),
                "请输入浏览器中的完整Cookie字符串",
              ),
          })
          .strict()
          .parse(req.body),
        before = await ensure(owner);
      let identity;
      try {
        identity = await validate(b.cookie);
      } catch (error) {
        if (error instanceof ApiError && error.status === 401)
          throw new ApiError(400, error.code, error.message);
        throw error;
      }
      const saved = await accounts.findOneAndUpdate(
        { _id: owner, revision: before.revision },
        {
          $set: {
            ...identity,
            encrypted: encrypt(owner, b.cookie),
            revision: randomUUID(),
            checkedAt: new Date(),
          },
          $unset: { reason: "" },
        },
        { returnDocument: "after" },
      );
      if (!saved)
        throw new ApiError(
          409,
          "COC_MUSIC_ACCOUNT_CHANGED",
          "登录信息已变化，请重新确认后再登录。",
        );
      return { data: status(saved) };
    },
  );
  function clear(owner: string) {
    return accounts.findOneAndUpdate(
      { _id: owner },
      {
        $set: {
          revision: randomUUID(),
          checkedAt: new Date(),
          reason: "已退出网易云登录，当前使用匿名音源。",
        },
        $unset: { encrypted: "", nickname: "", vipType: "" },
      },
      { upsert: true, returnDocument: "after" },
    );
  }
  app.delete("/api/v1/coc7/music/account", async (req) => {
    return { data: status(await clear(await keeper(req))) };
  });
  // The compatibility route receives only a checked result, never a credential or raw reply.
  async function legacySource(owner: string, songId: string, recheck: () => Promise<void>) {
    if (!source.configured) return `https://music.163.com/song/media/outer/url?id=${songId}.mp3`;
    let login;
    try {
      login = await credential(owner);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401)
        throw new ApiError(409, error.code, error.message);
      throw error;
    }
    const result = await source.request(
      "/song/url/v1",
      {
        id: songId,
        level: "standard",
      },
      login?.cookie,
    );
    if (login && explicitMusicLoginFailure(result)) {
      await invalidate(owner, login.revision);
      throw new ApiError(409, "COC_MUSIC_LOGIN_EXPIRED", "守密人的网易云登录已失效，请重新登录。");
    }
    await recheck();
    if (login && !(await current(owner, login.revision)))
      throw new ApiError(409, "COC_MUSIC_ACCOUNT_CHANGED", "网易云登录已变化，请重新连接音源。");
    const entry = Array.isArray(result?.data)
        ? result.data.find((v: any) => v && String(v.id) === songId)
        : null,
      url = allowedMusicSource(String(entry?.url ?? ""));
    if (
      !url ||
      (login && musicCredentialEcho(url, login.cookie)) ||
      entry?.code !== 200 ||
      entry?.freeTrialInfo ||
      (!login && entry?.payed === 1)
    )
      throw new ApiError(
        503,
        "COC_MUSIC_UNAVAILABLE",
        login
          ? "该账号当前无权完整播放此曲目，或音源暂不可用。"
          : "该歌曲无法匿名完整播放，请守密人登录有权限的网易云账号，或更换公开曲目。",
      );
    return url;
  }
  return {
    // The candidate API can remove an old login, but never obtain it, bind it or check it
    // online. Even a former keeper without any current hosting rights can clean up.
    cleanup: {
      provider: "netease",
      async inspect(owner: string) {
        const stored = await accounts.findOne(
          { _id: owner, encrypted: { $exists: true } },
          { projection: { _id: 1 } },
        );
        return { status: stored ? ("cleanup-only" as const) : ("unconfigured" as const) };
      },
      async remove(owner: string) {
        await clear(owner);
      },
    },
    revision,
    legacySource,
    catalog: source.catalog,
    provider: source.provider,
    providerConfigured: source.configured,
  };
}
