import type { FastifyInstance } from "fastify";
import { extname } from "node:path";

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
  files: (id: string) => Map<string, Buffer> | undefined,
) {
  app.get<{ Params: { id: string; "*": string } }>(
    webRoute,
    {
      config: { rateLimit: false }, // static fan-out still goes through the global address limit
    },
    async (req, reply) => {
      const name = req.params["*"] || "index.html";
      const type = webType(name);
      const file = files(req.params.id)?.get(name);
      reply.header("X-Content-Type-Options", "nosniff").header("Cache-Control", "no-cache");
      if (!file || !type) return reply.code(404).send();
      reply
        .header("Referrer-Policy", "no-referrer")
        .header(
          "Content-Security-Policy",
          type === "image/svg+xml"
            ? "sandbox; default-src 'none'; style-src 'unsafe-inline'"
            : "base-uri 'none'; object-src 'none'; frame-ancestors 'self'; script-src 'self' 'unsafe-inline' blob:; worker-src 'self' blob:",
        );
      return reply.type(type).send(file);
    },
  );
}
