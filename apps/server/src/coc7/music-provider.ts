import { ApiError, type MusicCatalog } from "../sdk/index.js";

export function neteaseSongId(value: string) {
  const input = value.trim();
  if (/^\d{1,18}$/.test(input)) return input;
  try {
    const u = new URL(input);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    if (!["music.163.com", "y.music.163.com"].includes(u.hostname) || u.username || u.password)
      return null;
    const url = u.hash.startsWith("#/") ? new URL(u.hash.slice(1), "https://music.163.com") : u;
    const id = url.searchParams.get("id");
    return /\/song(?:\/|$)/.test(url.pathname) && id && /^\d{1,18}$/.test(id) ? id : null;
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

export function musicProvider(options: { apiUrl?: string; fetcher?: typeof fetch }) {
  const fetcher = options.fetcher ?? fetch;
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
    path: "/login/status" | "/song/detail" | "/song/url/v1",
    params: Record<string, string>,
    cookie?: string,
  ) {
    if (!base) throw new ApiError(503, "COC_MUSIC_PROVIDER", "开源音乐 API 尚未配置。");
    const url = new URL(base);
    url.pathname = url.pathname.replace(/\/$/, "") + path;
    if (cookie && !secureCookieTransport)
      throw new ApiError(503, "COC_MUSIC_LOGIN_CONFIG", "Cookie登录需要HTTPS或本机音乐服务。");
    if (!cookie) Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));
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
      throw new ApiError(503, "COC_MUSIC_PROVIDER", "音乐服务暂时不可用，请稍后重试。");
    }
  }
  const catalog: MusicCatalog = {
    parse(input) {
      const ref = neteaseSongId(input);
      return ref ? { provider: "netease", ref } : null;
    },
    async describe({ ref: songId }) {
      let title = "网易云歌曲 " + songId;
      if (base) {
        try {
          const detail = await request("/song/detail", { ids: songId });
          title = String(detail.songs?.[0]?.name || title).slice(0, 100);
        } catch {
          /* Manual labels and IDs remain usable while metadata is unavailable. */
        }
      }
      return { title };
    },
  };
  return { catalog, provider, configured: !!base, secureCookieTransport, request };
}
