import type { FastifyReply, FastifyRequest } from "fastify";

export const browserSessionCookie = "agencyos_browser_session";

export function readBrowserSession(req: FastifyRequest): string | undefined {
  const entries = req.headers.cookie?.split(";") ?? [];
  const value = entries.find((entry) => entry.trimStart().startsWith(browserSessionCookie + "="));
  const token = value?.slice(value.indexOf("=") + 1).trim();
  return token && /^[A-Za-z0-9_-]{43}$/.test(token) ? token : undefined;
}

// Keep this credential on the auth routes. Business requests still use Bearer tokens.
export function setBrowserSession(reply: FastifyReply, token = "", expiresAt?: Date) {
  const localHost = /^(?:localhost|127\.0\.0\.1|\[?::1\]?)$/i.test(reply.request.hostname);
  const secure = reply.request.protocol === "https" || !localHost ? "; Secure" : "";
  const age = expiresAt ? Math.max(0, Math.floor((expiresAt.getTime() - Date.now()) / 1000)) : 0;
  reply.header(
    "Set-Cookie",
    `${browserSessionCookie}=${token}; Path=/api/v1/auth; HttpOnly; SameSite=Strict; Max-Age=${age}${secure}`,
  );
}
