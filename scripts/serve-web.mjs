import { createServer } from "node:http";
import { createReadStream } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pipeline } from "node:stream/promises";

const defaultRoot = fileURLToPath(new URL("../apps/web/dist/", import.meta.url));
const types = {
  ".webmanifest": "application/manifest+json",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".txt": "text/plain; charset=utf-8",
  ".mp3": "audio/mpeg",
  ".mp4": "video/mp4",
  ".mjs": "text/javascript; charset=utf-8",
  ".wasm": "application/wasm",
};
const spaRoute = /^\/(?:about|register|login|workspace|app|gm|field|coc)(?:\/[^.]*)?\/?$/;

/** Static production build only. API and WebSocket routing belongs to the front proxy. */
export async function createWebServer({ root = defaultRoot } = {}) {
  const publicRoot = await realpath(root);
  const indexPath = path.join(publicRoot, "index.html");
  if (!(await stat(indexPath)).isFile()) throw new Error("Web build is missing index.html.");
  const inside = (target) => target === publicRoot || target.startsWith(publicRoot + path.sep);

  return createServer(async (request, response) => {
    response.setHeader("X-Content-Type-Options", "nosniff");
    const fail = (status, message) => {
      response.writeHead(status, {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
      });
      response.end(request.method === "HEAD" ? undefined : message);
    };
    if (!["GET", "HEAD"].includes(request.method)) {
      response.setHeader("Allow", "GET, HEAD");
      return fail(405, "Method not allowed");
    }
    let pathname;
    try {
      pathname = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
    } catch {
      return fail(400, "Invalid path");
    }
    const segments = pathname.split("/");
    if (
      pathname.includes("\\") ||
      /[\x00-\x1f\x7f]/.test(pathname) ||
      segments.some((part) => part.startsWith(".")) ||
      /^\/(?:api|socket\.io)(?:\/|$)/.test(pathname)
    ) {
      return fail(404, "Not found");
    }
    try {
      let file = path.resolve(publicRoot, "." + pathname);
      if (!inside(file)) return fail(404, "Not found");
      let details;
      try {
        file = await realpath(file);
        if (!inside(file)) return fail(404, "Not found");
        details = await stat(file);
        if (!details.isFile()) details = null;
      } catch (error) {
        if (!["ENOENT", "ENOTDIR"].includes(error.code)) throw error;
      }
      if (!details) {
        if (pathname !== "/" && !spaRoute.test(pathname)) return fail(404, "Not found");
        file = await realpath(indexPath);
        if (!inside(file)) return fail(404, "Not found");
        details = await stat(file);
      }
      const etag = `W/"${details.size.toString(16)}-${Math.trunc(details.mtimeMs).toString(16)}"`;
      response.setHeader("ETag", etag);
      response.setHeader(
        "Cache-Control",
        path.extname(file) === ".html"
          ? "no-store"
          : /^\/assets\/[^/]+-[\w-]{8,}\.[\w]+$/.test(pathname)
            ? "public, max-age=31536000, immutable"
            : "public, max-age=3600",
      );
      if (request.headers["if-none-match"] === etag) {
        response.writeHead(304);
        return response.end();
      }
      response.writeHead(200, {
        "Content-Type": types[path.extname(file).toLowerCase()] ?? "application/octet-stream",
        "Content-Length": details.size,
      });
      if (request.method === "HEAD") return response.end();
      await pipeline(createReadStream(file), response);
    } catch {
      if (!response.headersSent) fail(500, "Unable to serve web build");
      else response.destroy();
    }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const host = process.env.WEB_HOST || "127.0.0.1";
    const port = Number(process.env.WEB_PORT || 8080);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid WEB_PORT.");
    const server = await createWebServer();
    server.on("error", (error) => {
      console.error("Web service failed:", error.message);
      process.exitCode = 1;
    });
    server.listen(port, host, () => console.log(`Web build listening on http://${host}:${port}`));
    for (const signal of ["SIGINT", "SIGTERM"])
      process.once(signal, () => {
        server.close(() => process.exit(0));
        server.closeIdleConnections();
        setTimeout(() => process.exit(0), 10000).unref();
      });
  } catch (error) {
    console.error("Web service failed:", error.message);
    process.exitCode = 1;
  }
}
