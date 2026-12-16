import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const webRoot = resolve(import.meta.dirname, "..");
const distAssets = join(webRoot, "dist", "assets");
const srcRoot = join(webRoot, "src");

function walkFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, out);
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

test("R6 bundle & CSS isolation: entry bundle does not inline TA or CoC7 dedicated modules", (t) => {
  if (!existsSync(distAssets)) {
    t.skip(
      "apps/web/dist/assets not found; run `npm run build --workspace @triangle-agency/web` first",
    );
    return;
  }
  const files = readdirSync(distAssets);
  const entryCss = files.filter((f) => /^index-.*\.css$/.test(f));
  const taCss = files.filter((f) => /^taEntry-.*\.css$/.test(f));
  const cocCss = files.filter((f) => /^cocEntry-.*\.css$/.test(f));
  const entryJs = files.filter((f) => /^index-.*\.js$/.test(f));

  assert.equal(entryCss.length, 1, "Expected single neutral entry CSS chunk");
  assert.ok(taCss.length >= 1, "Expected dedicated lazy TA CSS chunk");
  assert.ok(cocCss.length >= 1, "Expected dedicated lazy CoC7 CSS chunk");
  assert.ok(entryJs.length >= 1, "Expected entry JS chunk(s)");

  const cssContent = readFileSync(join(distAssets, entryCss[0]), "utf8");
  // platform.css is in the entry. Since the theme SDK it also draws the workspace frame and the
  // page sheet of the default (standard) theme, so it is needed on the first paint.
  assert.ok(
    cssContent.length < 44_000,
    `Entry CSS grew unexpectedly large (${cssContent.length} bytes)`,
  );
  assert.doesNotMatch(cssContent, /\.abyss-app\b/, "Entry CSS leaked CoC7 .abyss-app styles");
  assert.doesNotMatch(
    cssContent,
    /\.dashboard-summary\b|\.mission-card\b|\.a1-sheet\b/,
    "Entry CSS leaked TA workspace styles",
  );

  const allEntryJs = entryJs.map((f) => readFileSync(join(distAssets, f), "utf8")).join("\n");
  assert.doesNotMatch(allEntryJs, /直面深渊/, "Entry JS leaked CoC7 module code");
  assert.doesNotMatch(allEntryJs, /发布外勤任务/, "Entry JS leaked TA dedicated dashboard code");
});

test("Rulebooks: pdf.js and the Markdown renderer stay out of the entry bundle", (t) => {
  if (!existsSync(distAssets)) {
    t.skip(
      "apps/web/dist/assets not found; run `npm run build --workspace @triangle-agency/web` first",
    );
    return;
  }
  const html = readFileSync(join(webRoot, "dist", "index.html"), "utf8");
  const entry = html.match(/<script[^>]+src="\/assets\/([^"]+\.js)"/)?.[1];
  assert.ok(entry, "Expected the entry script in dist/index.html");
  const entryJs = readFileSync(join(distAssets, entry), "utf8");
  assert.doesNotMatch(entryJs, /GlobalWorkerOptions/, "Entry JS inlined pdf.js");
  assert.doesNotMatch(entryJs, /micromark/, "Entry JS inlined the Markdown parser");
  const files = readdirSync(distAssets);
  assert.ok(
    files.some((f) => /^PdfViewer-.*\.js$/.test(f)),
    "Expected a lazy PdfViewer chunk",
  );
  assert.ok(
    files.some((f) => /^pdf\.worker.*\.js$/.test(f)),
    "Expected the pdf.js worker as a .js asset (served as JavaScript everywhere)",
  );
  for (const folder of ["cmaps", "standard_fonts", "wasm"])
    assert.ok(
      existsSync(join(webRoot, "dist", "pdfjs", folder)),
      `Expected pdf.js ${folder} under dist/pdfjs`,
    );
});

test("Clue board: the board and perfect-freehand stay out of the entry bundle", (t) => {
  if (!existsSync(distAssets)) {
    t.skip(
      "apps/web/dist/assets not found; run `npm run build --workspace @triangle-agency/web` first",
    );
    return;
  }
  const html = readFileSync(join(webRoot, "dist", "index.html"), "utf8");
  const entry = html.match(/<script[^>]+src="\/assets\/([^"]+\.js)"/)?.[1];
  assert.ok(entry, "Expected the entry script in dist/index.html");
  const entryJs = readFileSync(join(distAssets, entry), "utf8");
  // perfect-freehand's option names, and the board's own wording.
  assert.doesNotMatch(entryJs, /simulatePressure/, "Entry JS inlined perfect-freehand");
  assert.doesNotMatch(entryJs, /红线连接两张线索卡/, "Entry JS inlined the clue board");
  const chunk = readdirSync(distAssets).find((f) => /^ClueBoard-.*\.js$/.test(f));
  assert.ok(chunk, "Expected a lazy ClueBoard chunk");
  assert.match(readFileSync(join(distAssets, chunk), "utf8"), /simulatePressure/);
});

test("Map editor and token catalog: workspace pages load as their own chunks", (t) => {
  if (!existsSync(distAssets)) {
    t.skip(
      "apps/web/dist/assets not found; run `npm run build --workspace @triangle-agency/web` first",
    );
    return;
  }
  const html = readFileSync(join(webRoot, "dist", "index.html"), "utf8");
  const entry = html.match(/<script[^>]+src="\/assets\/([^"]+\.js)"/)?.[1];
  assert.ok(entry, "Expected the entry script in dist/index.html");
  const entryJs = readFileSync(join(distAssets, entry), "utf8");
  assert.doesNotMatch(entryJs, /导入整图/, "Entry JS inlined the map editor");
  assert.doesNotMatch(entryJs, /还没有自己的棋子/, "Entry JS inlined the token catalog");
  const files = readdirSync(distAssets);
  assert.ok(
    files.some((f) => /^MapEditorPage-.*\.js$/.test(f)),
    "Expected a lazy MapEditorPage chunk",
  );
  assert.ok(
    files.some((f) => /^TokenCatalogPage-.*\.js$/.test(f)),
    "Expected a lazy TokenCatalogPage chunk",
  );
});

test("Character art: the build brings the built-in pack, and only a map that needs it loads it", (t) => {
  if (!existsSync(distAssets)) {
    t.skip(
      "apps/web/dist/assets not found; run `npm run build --workspace @triangle-agency/web` first",
    );
    return;
  }
  const address = "/character-packs/agencyos-64px.zip";
  assert.ok(
    existsSync(join(webRoot, "dist", address)),
    "Expected the built-in character pack under dist/character-packs",
  );
  const loaders = readdirSync(distAssets).filter(
    (f) => f.endsWith(".js") && readFileSync(join(distAssets, f), "utf8").includes(address),
  );
  assert.equal(loaders.length, 1, "Expected one chunk that fetches the pack");
  const importers = readdirSync(distAssets).filter(
    (f) =>
      f.endsWith(".js") &&
      new RegExp(`(?:from|import)\\s*"\\./${loaders[0].replace(/[.$]/g, "\\$&")}"`).test(
        readFileSync(join(distAssets, f), "utf8"),
      ),
  );
  assert.deepEqual(importers, [], "The pack's chunk must only be imported when it is needed");
});

test("WP 5 API migration: apps/web/src contains zero unprefixed legacy TA HTTP calls", () => {
  const legacyPattern =
    /\b(?:api|post|patch|put|del|download|useResource)\s*(?:<[^>]*>)?\s*\(\s*["'`]\/(?:missions|rooms|characters|gm\/characters|catalog|dashboard|archives|documents|media)\b/;
  const offenders: string[] = [];
  for (const file of walkFiles(srcRoot)) {
    const text = readFileSync(file, "utf8");
    const lines = text.split(/\r?\n/);
    lines.forEach((line, idx) => {
      if (legacyPattern.test(line)) {
        offenders.push(`${file}:${idx + 1}: ${line.trim()}`);
      }
    });
  }
  assert.deepEqual(offenders, [], `Found legacy unprefixed TA calls:\n${offenders.join("\n")}`);
});

test("serve-web SPA routes include /workspace", () => {
  const serveWeb = readFileSync(resolve(webRoot, "..", "..", "scripts", "serve-web.mjs"), "utf8");
  const match = serveWeb.match(/const spaRoute = (\/.*\/);/);
  assert.ok(match, "Expected spaRoute regex in scripts/serve-web.mjs");
  const regex = new RegExp(match[1].slice(1, -1));
  assert.equal(regex.test("/workspace"), true);
  assert.equal(regex.test("/workspace/modules/dice-chat/tables"), true);
  assert.equal(regex.test("/workspace/sheets/abc-123"), true);
  assert.equal(regex.test("/workspace/grants"), true);
});

test("GitHub CI workflow runs web tests after production build", () => {
  const workflow = readFileSync(
    resolve(webRoot, "..", "..", ".github", "workflows", "public-contract.yml"),
    "utf8",
  );
  const buildIdx = workflow.indexOf("npm run build");
  const webTestIdx = workflow.indexOf("npm run test:web");
  assert.ok(buildIdx >= 0, "Expected npm run build step in CI workflow");
  assert.ok(webTestIdx > buildIdx, "Expected npm run test:web step after npm run build in CI");
});
