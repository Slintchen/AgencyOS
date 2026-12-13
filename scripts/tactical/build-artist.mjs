// Run from the repository root: node scripts/tactical/build-artist.mjs
import { build } from "vite";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mkdir, readFile, writeFile } from "node:fs/promises";

const root = fileURLToPath(new URL("../../", import.meta.url));
const web = path.join(root, "apps/web");
const [{ output }] = await build({
  configFile: false,
  root: web,
  publicDir: false,
  logLevel: "warn",
  plugins: [
    {
      name: "inline-costume-png",
      enforce: "pre",
      transform(code, id) {
        if (id.endsWith("/tactical-map/costume.ts"))
          return code.replace("?url&no-inline", "?url&inline");
      },
    },
  ],
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  build: {
    write: false,
    lib: {
      entry: path.join(web, "src/platform/tactical-map/artist/main.tsx"),
      formats: ["iife"],
      name: "AgencyOSArtist",
    },
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
});
const css = output.find((a) => a.fileName.endsWith(".css"))?.source;
const js = output.find((a) => a.type === "chunk")?.code;
if (!js || !css || output.length !== 2 || !js.includes("data:image/png;base64,"))
  throw Error("Expected one script, one stylesheet and embedded PNGs.");
const licenses = await Promise.all(
  ["react", "react-dom", "scheduler", "lucide-react"].map(
    async (lib) =>
      lib + "\n" + (await readFile(path.join(root, "node_modules", lib, "LICENSE"), "utf8")),
  ),
);
const template = await readFile(path.join(web, "character-artist.html"), "utf8");
const html = template
  .replace(
    /<script type="module"[^>]*><\/script>/,
    () => `<script>${js.replace(/<\/script/gi, "<\\/script")}</script>`,
  )
  .replace(
    "</head>",
    () =>
      `<style>${css}</style>\n<!-- ${licenses.join("\n").replaceAll("-->", "-- >")} -->\n</head>`,
  );
const folder = path.join(root, ".runtime");
await mkdir(folder, { recursive: true });
const target = path.join(folder, "AgencyOS-画师工作台.html");
await writeFile(target, html);
console.log(target, Math.round(Buffer.byteLength(html) / 1024), "KiB");

// Dedicated static folder. Never register a worker at the AgencyOS application root.
const site = path.join(folder, "artist-site");
await mkdir(site, { recursive: true });
const standalone = html
  .replace(
    "</head>",
    `<link rel="manifest" href="./manifest.webmanifest"><link rel="apple-touch-icon" href="./icon-192.png"></head>`,
  )
  .replace(
    "</body>",
    `<script>
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./worker.js').catch(()=>console.warn('离线缓存不可用'));
</script></body>`,
  );
const manifest = {
  name: "AgencyOS 画师工作台",
  short_name: "画师工作台",
  start_url: "./index.html",
  scope: "./",
  display: "standalone",
  theme_color: "#1c232e",
  background_color: "#10141b",
  icons: [192, 512].map((n) => ({ src: `./icon-${n}.png`, sizes: `${n}x${n}`, type: "image/png" })),
};
const version = createHash("sha256")
  .update(standalone)
  .update(JSON.stringify(manifest))
  .digest("hex")
  .slice(0, 16);
await writeFile(path.join(site, "index.html"), standalone);
await writeFile(path.join(site, "manifest.webmanifest"), JSON.stringify(manifest));
await writeFile(
  path.join(site, "worker.js"),
  `const scope = self.registration.scope;
const prefix = 'agencyos-artist-' + scope + '@';
const cache = prefix + '${version}';
const assets = ['index.html','manifest.webmanifest','icon-192.png','icon-512.png'];
self.addEventListener('install',event=>event.waitUntil((async()=>{
  const store=await caches.open(cache);
  await store.addAll(assets.map(name=>new Request(scope+name,{cache:'reload'})));
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  for(const key of await caches.keys()) if(key.startsWith(prefix)&&key!==cache) await caches.delete(key);
  await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{
  const url=new URL(event.request.url);
  url.search='';
  if(event.request.method!=='GET'||!url.href.startsWith(scope))return;
  const name=url.href.slice(scope.length)||'index.html';
  if(!assets.includes(name))return;
  event.respondWith(caches.open(cache).then(async store=>await store.match(scope+name)||fetch(event.request)));
});`,
);
