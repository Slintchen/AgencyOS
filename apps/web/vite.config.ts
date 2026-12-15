import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { createReadStream, readdirSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Keep the bookmarked Q-style workshop URL without publishing any local planning files.
function characterLabAlias(): Plugin {
  const legacy = "plans/character-lab.html";
  return {
    name: "agencyos-character-lab-alias",
    enforce: "post",
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        if (req.url?.split("?")[0] === `/${legacy}`)
          req.url = req.url.replace(`/${legacy}`, "/character-lab.html");
        next();
      });
    },
    generateBundle(_options, bundle) {
      const lab = bundle["character-lab.html"];
      if (lab?.type === "asset")
        this.emitFile({ type: "asset", fileName: legacy, source: lab.source });
    },
  };
}

/**
 * pdf.js's data files (character maps for CJK text, the standard fonts, its image decoders and
 * colour profiles), served at /pdfjs/<folder>/ in development and copied there by the build.
 * The rulebook reader loads them only for a PDF that needs them.
 */
function pdfjsAssets(): Plugin {
  const root = path.dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"));
  const folders = ["cmaps", "standard_fonts", "wasm", "iccs"];
  return {
    name: "agencyos-pdfjs-assets",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const match = /^\/pdfjs\/([a-z_]+)\/([A-Za-z0-9._-]+)$/.exec((req.url ?? "").split("?")[0]);
        if (!match || !folders.includes(match[1])) return next();
        const file = path.join(root, match[1], match[2]);
        if (!statSync(file, { throwIfNoEntry: false })?.isFile()) return next();
        if (file.endsWith(".wasm")) res.setHeader("Content-Type", "application/wasm");
        createReadStream(file).pipe(res);
      });
    },
    async generateBundle() {
      for (const folder of folders)
        for (const name of readdirSync(path.join(root, folder))) {
          this.emitFile({
            type: "asset",
            fileName: `pdfjs/${folder}/${name}`,
            source: await readFile(path.join(root, folder, name)),
          });
        }
    },
  };
}
export default defineConfig(({ mode }) => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
  const env = { ...loadEnv(mode, root, ""), ...process.env };
  const target = env.API_TARGET || `http://127.0.0.1:${env.PORT || "3001"}`;
  return {
    plugins: [react(), pdfjsAssets(), characterLabAlias()],
    build: {
      rollupOptions: {
        input: {
          index: path.join(root, "apps/web/index.html"),
          lab: path.join(root, "apps/web/character-lab.html"),
          tactical: path.join(root, "apps/web/tactical-map.html"),
          artist: path.join(root, "apps/web/character-artist.html"),
        },
      },
    },
    // Module workers (the PDF reader's), bundled as ES modules.
    worker: { format: "es" },
    server: {
      port: 5173,
      strictPort: true,
      // Workspace discovery must not expose the rulebook, GM knowledge, secrets or Mongo files via /@fs/.
      fs: {
        allow: [
          fileURLToPath(new URL(".", import.meta.url)),
          path.join(root, "node_modules"),
          path.join(root, "packages/character-pack-format"),
        ],
        deny: [
          ".env",
          ".env.*",
          "*.{crt,pem}",
          "**/.git/**",
          "**/sources/**",
          "**/knowledge-base/**",
          "**/.runtime/**",
          "**/var/**",
          "**/.tools/**",
          "**/apps/server/**",
          "**/@triangle/server/**",
        ],
      },
      proxy: { "/api": target, "/socket.io": { target, ws: true } },
    },
  };
});
