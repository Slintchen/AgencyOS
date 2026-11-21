import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";
import { fileURLToPath } from "node:url";
export default defineConfig(({ mode }) => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
  const env = { ...loadEnv(mode, root, ""), ...process.env };
  const target = env.API_TARGET || `http://127.0.0.1:${env.PORT || "3001"}`;
  return {
    plugins: [react()],
    server: {
      port: 5173,
      strictPort: true,
      // Workspace discovery must not expose the rulebook, GM knowledge, secrets or Mongo files via /@fs/.
      fs: {
        allow: [fileURLToPath(new URL(".", import.meta.url)), path.join(root, "node_modules")],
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
