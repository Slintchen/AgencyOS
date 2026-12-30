import type { FastifyInstance } from "fastify";
import { extname } from "node:path";
import { createHash } from "node:crypto";
import { encodeStatic, selectEncoding } from "./sdk-encoding.js";

const types = new Map([
  [".html", "text/html; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".mjs", "text/javascript; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".txt", "text/plain; charset=utf-8"],
  [".md", "text/plain; charset=utf-8"],
  [".png", "image/png"],
  [".svg", "image/svg+xml"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".webp", "image/webp"],
  [".gif", "image/gif"],
  [".ico", "image/x-icon"],
  [".woff2", "font/woff2"],
]);
export const webType = (name: string) => types.get(extname(name).toLowerCase());
export const webRoute = "/api/module-web/:id/*";

// Static documents, not an API credential exchange. Only exact keys from an opted-in,
// verified archive are readable; never interpret a request as a server filesystem path.
export function registerSdkWeb(
  app: FastifyInstance,
  lookup: (id: string) => { sha256: string; files: Map<string, Buffer> } | undefined,
) {
  app.get<{ Params: { id: string; "*": string } }>(
    webRoute,
    {
      config: { rateLimit: false }, // static fan-out still goes through the global address limit
    },
    async (req, reply) => {
      const pack = lookup(req.params.id);
      reply.header("X-Content-Type-Options", "nosniff").header("Cache-Control", "no-store");
      if (!pack) return reply.code(404).send();
      const path = req.params["*"];
      // Archive names cannot contain dot-prefixed segments. Relative imports in
      // embedded pages stay pinned, including workers and later dynamic imports.
      const prefix = `.v/${pack.sha256}/`;
      const pinned = path.startsWith(prefix);
      const name = (pinned ? path.slice(prefix.length) : path) || "index.html";
      const type = webType(name);
      const file = pack.files.get(name);
      if (!file || !type) return reply.code(404).send();
      if (!path && req.headers["sec-fetch-dest"] === "iframe" && !req.url.includes("?")) {
        return reply
          .header("Vary", "Sec-Fetch-Dest")
          .redirect(`/api/module-web/${encodeURIComponent(req.params.id)}/${prefix}`);
      }
      reply
        .header("Referrer-Policy", "no-referrer")
        .header(
          "Content-Security-Policy",
          type === "image/svg+xml"
            ? "sandbox; default-src 'none'; style-src 'unsafe-inline'"
            : "base-uri 'none'; object-src 'none'; frame-ancestors 'self'; script-src 'self' 'unsafe-inline' blob:; worker-src 'self' blob:",
        );
      reply.header("Vary", !path ? "Accept-Encoding, Sec-Fetch-Dest" : "Accept-Encoding");
      const encoding = selectEncoding(req.headers["accept-encoding"], type, file.length);
      if (!encoding) return reply.code(406).send();
      // The weak validator identifies the source across equivalent representations.
      const tag = `"${pack.sha256}-${createHash("sha256").update(name).digest("hex")}"`;
      reply
        .header(
          "Cache-Control",
          pinned && !type.startsWith("text/html")
            ? "public, max-age=31536000, immutable"
            : "no-cache",
        )
        .header("ETag", `W/${tag}`);
      if (
        req.headers["if-none-match"]?.split(",").some((raw) => {
          const value = raw.trim();
          return value === "*" || value === tag || value === `W/${tag}`;
        })
      )
        return reply.code(304).send();
      const body = await encodeStatic(file, encoding);
      if (encoding !== "identity") reply.header("Content-Encoding", encoding);
      return reply.type(type).send(body);
    },
  );
}
