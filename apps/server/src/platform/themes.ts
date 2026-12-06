import type { FastifyInstance } from "fastify";
import { createReadStream } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import {
  serveTheme,
  themeFileName,
  themeFiles,
  themeFormat,
  themeManifest,
  type ServedTheme,
  type ThemeManifest,
} from "../sdk/theme.js";
import { ApiError } from "./errors.js";
import { platformRoot } from "./modules.js";

// Themes the deployer installs besides the bundled ones (AGENCY_THEMES), and the two public
// routes that serve them. A theme is data: its manifest is checked against the SDK's schema and
// its files are served as they are, so installing one runs no code on the server. Its
// stylesheet does run in browsers, so a deployer installs only themes they trust.

/** The entries of `AGENCY_THEMES`: theme folders, comma separated. */
export const themesFromEnvironment = (value = process.env.AGENCY_THEMES ?? "") =>
  value
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);

const manifestLimit = 256 * 1024;
const fileLimit = 4 * 1024 * 1024;

const mediaTypes: Record<string, string> = {
  avif: "image/avif",
  css: "text/css; charset=utf-8",
  gif: "image/gif",
  jpeg: "image/jpeg",
  jpg: "image/jpeg",
  png: "image/png",
  svg: "image/svg+xml",
  webp: "image/webp",
  woff: "font/woff",
  woff2: "font/woff2",
};
export const themeMediaTypes = [...new Set(Object.values(mediaTypes))];

type ThemeFile = { path: string; type: string };
export type LoadedTheme = {
  manifest: ThemeManifest;
  bundled: boolean;
  /** The files in the theme's folder, by name. */
  files: ReadonlyMap<string, ThemeFile>;
};
export type RefusedTheme = { entry: string; message: string };

/** Where a theme entry is: a folder (relative to the platform root) or its theme.json. */
function folderOf(entry: string, root: string) {
  const resolved = path.resolve(root, entry);
  return path.basename(resolved).toLowerCase() === "theme.json" ? path.dirname(resolved) : resolved;
}

async function loadTheme(entry: string, root: string): Promise<LoadedTheme> {
  const folder = folderOf(entry, root);
  const manifestPath = path.join(folder, "theme.json");
  const size = (await stat(manifestPath)).size;
  if (size > manifestLimit) throw new Error(`theme.json is larger than ${manifestLimit} bytes`);
  let json: unknown;
  try {
    json = JSON.parse(await readFile(manifestPath, "utf8"));
  } catch (error) {
    throw new Error(`theme.json is not JSON: ${error instanceof Error ? error.message : error}`, {
      cause: error,
    });
  }
  const format = (json as { format?: unknown } | null)?.format;
  if (format !== themeFormat)
    throw new Error(`theme.json has format ${JSON.stringify(format)}; this server reads 1`);
  const parsed = themeManifest.safeParse(json);
  if (!parsed.success)
    throw new Error(
      "theme.json is invalid: " +
        parsed.error.issues
          .slice(0, 5)
          .map((issue) => `${issue.path.join(".") || "(manifest)"} ${issue.message}`)
          .join("; "),
    );
  const files = new Map<string, ThemeFile>();
  for (const item of await readdir(folder, { withFileTypes: true })) {
    if (!item.isFile() || !themeFileName.test(item.name)) continue;
    const filePath = path.join(folder, item.name);
    if ((await stat(filePath)).size > fileLimit)
      throw new Error(`${item.name} is larger than ${fileLimit} bytes`);
    const extension = item.name.split(".").pop()!.toLowerCase();
    files.set(item.name, { path: filePath, type: mediaTypes[extension] });
  }
  const missing = themeFiles(parsed.data).filter((name) => !files.has(name));
  if (missing.length) throw new Error(`theme.json names files the folder lacks: ${missing}`);
  return { manifest: parsed.data, bundled: false, files };
}

/**
 * The bundled themes, then each installed one that loads and whose id is still free. An entry
 * that cannot be read, fails the schema, names a missing file or reuses an id is refused with
 * the reason, and never stops the others.
 */
export async function loadThemes(
  bundled: readonly ThemeManifest[],
  entries: readonly string[],
  root = platformRoot,
) {
  const themes: LoadedTheme[] = bundled.map((manifest) => ({
    manifest: themeManifest.parse(manifest),
    bundled: true,
    files: new Map(),
  }));
  const refused: RefusedTheme[] = [];
  for (const entry of entries) {
    try {
      const theme = await loadTheme(entry, root);
      if (themes.some((t) => t.manifest.id === theme.manifest.id))
        throw new Error(`theme id ${theme.manifest.id} is already taken`);
      themes.push(theme);
    } catch (error) {
      refused.push({ entry, message: error instanceof Error ? error.message : String(error) });
    }
  }
  return { themes, refused };
}

const fileUrl = (theme: LoadedTheme, name: string) =>
  `/api/v1/themes/${theme.manifest.id}/files/${encodeURIComponent(name)}?v=${encodeURIComponent(
    theme.manifest.version,
  )}`;

/** `GET /themes`: the default theme's id and every theme, bundled ones first. */
export function themeList(themes: readonly LoadedTheme[], defaultTheme: string) {
  return {
    format: themeFormat,
    default: defaultTheme,
    themes: themes.map((theme): ServedTheme =>
      serveTheme(theme.manifest, theme.bundled, (name) => fileUrl(theme, name)),
    ),
  };
}

/** The default theme: `wanted` when a theme has that id, otherwise the first bundled one. */
export function defaultThemeOf(themes: readonly LoadedTheme[], wanted: string | undefined) {
  return themes.find((t) => t.manifest.id === wanted)?.manifest.id ?? themes[0].manifest.id;
}

export function registerThemes(
  app: FastifyInstance,
  themes: readonly LoadedTheme[],
  defaultTheme: string,
) {
  const list = themeList(themes, defaultTheme);
  app.get("/api/v1/themes", async (_req, reply) => {
    reply.header("Cache-Control", "public, max-age=300");
    return { data: list };
  });
  app.get("/api/v1/themes/:id/files/:name", async (req, reply) => {
    const { id, name } = req.params as { id: string; name: string };
    const file = themes.find((t) => t.manifest.id === id)?.files.get(name);
    if (!file) throw new ApiError(404, "THEME_FILE_NOT_FOUND", "没有这个主题文件。");
    // A theme's files are pictures, type and styles, never pages: opened on their own (an SVG,
    // say) they run no script and load nothing from elsewhere.
    reply
      .header("Content-Type", file.type)
      .header("Cache-Control", "public, max-age=86400")
      .header("X-Content-Type-Options", "nosniff")
      .header(
        "Content-Security-Policy",
        "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; font-src 'self'; sandbox",
      );
    return reply.send(createReadStream(file.path));
  });
}
