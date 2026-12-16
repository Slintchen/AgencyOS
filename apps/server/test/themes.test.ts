import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildApp } from "../src/app.js";
import { defaultThemeOf, loadThemes, themeList } from "../src/platform/themes.js";
import { serveTheme, themeFiles, themeManifest } from "../src/sdk/theme.js";
import { bundledThemes } from "../src/themes.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const example = "./examples/themes/coc7-clue-board";

const minimal = (extra: Record<string, unknown> = {}) => ({
  format: 1,
  id: "plain-grid",
  name: "素色",
  version: "0.1.0",
  hall: { layout: "grid", palette: { background: "#101010" } },
  ...extra,
});

async function themeFolder(files: Record<string, string>) {
  const folder = await mkdtemp(path.join(os.tmpdir(), "agencyos-theme-"));
  for (const [name, content] of Object.entries(files))
    await writeFile(path.join(folder, name), content);
  return folder;
}

test("主题清单：内置主题和示例主题都符合 SDK 的格式", async () => {
  for (const theme of bundledThemes) assert.ok(themeManifest.safeParse(theme).success, theme.id);
  assert.equal(bundledThemes[0].id, "agencyos");
  const { themes, refused } = await loadThemes(bundledThemes, [example], root);
  assert.deepEqual(refused, []);
  const coc = themes.find((t) => t.manifest.id === "coc7-clue-board")!;
  assert.equal(coc.bundled, false);
  assert.deepEqual(themeFiles(coc.manifest).sort(), ["seal.svg", "theme.css"]);
  // Files the stylesheet uses without the manifest naming them are served too.
  assert.ok(coc.files.has("rule.svg"));
  assert.ok(!coc.files.has("theme.json"));
  assert.equal(coc.manifest.home?.layout, "sections");
  assert.equal(coc.manifest.hall?.layout, "board");
});

test("主题清单：拒绝格式不符、缺文件、重复 id 的主题，其他主题照常加载", async () => {
  const folders: string[] = [];
  const make = async (files: Record<string, string>) => {
    const folder = await themeFolder(files);
    folders.push(folder);
    return folder;
  };
  try {
    const good = await make({ "theme.json": JSON.stringify(minimal()) });
    const notJson = await make({ "theme.json": "{" });
    const newer = await make({ "theme.json": JSON.stringify(minimal({ format: 2 })) });
    const unknownKey = await make({ "theme.json": JSON.stringify(minimal({ script: "x.js" })) });
    const noSurface = await make({
      "theme.json": JSON.stringify({ format: 1, id: "empty", name: "空", version: "1.0.0" }),
    });
    const missingFile = await make({
      "theme.json": JSON.stringify(minimal({ id: "missing-css", stylesheet: "theme.css" })),
    });
    const taken = await make({ "theme.json": JSON.stringify(minimal({ id: "simple" })) });
    const { themes, refused } = await loadThemes(
      bundledThemes,
      [good, notJson, newer, unknownKey, noSurface, missingFile, taken, good, "./nowhere"],
      root,
    );
    assert.deepEqual(
      themes.map((t) => t.manifest.id),
      ["agencyos", "standard", "simple", "triangle-agency", "plain-grid"],
    );
    const reasons = refused.map((r) => r.message);
    assert.equal(refused.length, 8);
    assert.match(reasons[0], /not JSON/);
    assert.match(reasons[1], /format 2/);
    assert.match(reasons[2], /invalid/);
    assert.match(reasons[3], /home page, the module hall or both/);
    assert.match(reasons[4], /lacks: theme\.css/);
    assert.match(reasons[5], /simple is already taken/);
    assert.match(reasons[6], /plain-grid is already taken/);
    assert.match(reasons[7], /ENOENT/);
    // An entry may also name its theme.json.
    const direct = await loadThemes([], [path.join(good, "theme.json")], root);
    assert.equal(direct.themes[0].manifest.id, "plain-grid");
  } finally {
    await Promise.all(folders.map((folder) => rm(folder, { recursive: true, force: true })));
  }
});

test("主题清单：字段校验（颜色、文件名、单行文字、版式参数）", () => {
  const bad = [
    minimal({ hall: { layout: "grid", palette: { background: "red" } } }),
    minimal({ stylesheet: "../theme.css" }),
    minimal({ stylesheet: "styles/theme.css" }),
    minimal({ name: "两行\n名字" }),
    minimal({ id: "Upper" }),
    minimal({ version: "1.0" }),
    minimal({ hall: { layout: "board", tilt: 12 } }),
    minimal({ hall: { layout: "board", pins: [] } }),
    minimal({ hall: { layout: "carousel" } }),
    minimal({ home: { layout: "sections", sections: [] } }),
    minimal({ home: { layout: "sections", sections: [{ type: "video", url: "x" }] } }),
    minimal({
      home: {
        layout: "sections",
        sections: [{ type: "hero", title: "x", actions: [{ label: "去", to: "/admin" }] }],
      },
    }),
    minimal({ home: { layout: "sections", sections: [{ type: "hero", title: "a\u0007" }] } }),
  ];
  for (const manifest of bad)
    assert.equal(themeManifest.safeParse(manifest).success, false, JSON.stringify(manifest));
  const good = minimal({
    $schema: "../../../contracts/theme-v1.schema.json",
    hall: { layout: "board", tilt: 0, notes: [{ text: "两行\n线索" }], string: "#aa0000" },
    home: {
      layout: "sections",
      sections: [{ type: "quote", text: "可以\n换行" }],
    },
  });
  assert.ok(themeManifest.safeParse(good).success);
});

test("主题清单：大厅主题可以给工作区外框（侧边栏、顶栏）单独配色", () => {
  const manifest = themeManifest.parse(
    minimal({
      hall: {
        layout: "board",
        shell: {
          palette: { background: "#211b15", ink: "#e8dfc5" },
          darkPalette: { background: "#15110d" },
          typography: { heading: "oldstyle" },
          background: "wood.png",
        },
      },
    }),
  );
  assert.deepEqual(themeFiles(manifest), ["wood.png"]);
  const served = serveTheme(manifest, false, (name) => `/files/${name}`);
  assert.equal(served.hall?.shell?.background, "/files/wood.png");
  assert.equal(served.hall?.shell?.palette?.ink, "#e8dfc5");
  for (const shell of [
    { palette: { background: "red" } },
    { title: "外框" },
    { background: "../x.png" },
  ])
    assert.equal(
      themeManifest.safeParse(minimal({ hall: { layout: "grid", shell } })).success,
      false,
      JSON.stringify(shell),
    );
  const standard = bundledThemes.find((t) => t.id === "standard")!;
  assert.ok(standard.hall?.shell?.palette?.background);
});

test("GET /themes：默认主题、文件 URL；内置主题没有文件", async () => {
  const { themes } = await loadThemes(bundledThemes, [example], root);
  assert.equal(defaultThemeOf(themes, "coc7-clue-board"), "coc7-clue-board");
  assert.equal(defaultThemeOf(themes, "nope"), "agencyos");
  assert.equal(defaultThemeOf(themes, undefined), "agencyos");
  assert.equal(defaultThemeOf(themes, "standard"), "standard");
  const list = themeList(themes, "agencyos");
  assert.equal(list.themes[0].name, "AgencyOS风格");
  assert.equal(list.themes[0].hall?.layout, "grid");
  assert.equal(list.format, 1);
  const coc = list.themes.find((t) => t.id === "coc7-clue-board")!;
  assert.equal(coc.stylesheet, `/api/v1/themes/coc7-clue-board/files/theme.css?v=${coc.version}`);
  const hero = coc.home?.layout === "sections" ? coc.home.sections[0] : undefined;
  assert.equal(
    hero?.type === "hero" && hero.image,
    `/api/v1/themes/coc7-clue-board/files/seal.svg?v=${coc.version}`,
  );
  assert.ok(!("format" in coc) && !("$schema" in coc));
  // The standard look: the platform's home page and the dossier hall. 简洁 keeps the grid.
  const standard = list.themes[1];
  assert.equal(standard.id, "standard");
  assert.equal(standard.name, "标准");
  assert.deepEqual(standard.home, { layout: "platform" });
  assert.equal(standard.hall?.layout, "dossier");
  assert.equal(standard.bundled, true);
  assert.ok(!("stylesheet" in standard));
  assert.deepEqual(list.themes[2], {
    id: "simple",
    name: "简洁",
    version: "1.0.0",
    description: bundledThemes[2].description,
    home: { layout: "platform" },
    hall: { layout: "grid" },
    bundled: true,
  });
});

test("主题接口：公开读取，文件按类型返回并禁止脚本，坏路径 404", { timeout: 60000 }, async () => {
  const extra = await themeFolder({
    "theme.json": JSON.stringify(minimal({ id: "extra-grid" })),
  });
  await mkdir(path.join(extra, "sub"));
  await writeFile(path.join(extra, "sub", "inside.css"), "a{}");
  const dbName = `triangle_themes_test_${randomUUID().replaceAll("-", "")}`;
  const { app, db } = await buildApp({
    mongoUri: process.env.TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27017",
    dbName,
    logger: false,
    themes: [example, extra, "./examples/themes/nowhere"],
    defaultTheme: "coc7-clue-board",
  });
  try {
    const list = await app.inject({ method: "GET", url: "/api/v1/themes" });
    assert.equal(list.statusCode, 200, list.body);
    assert.match(list.headers["cache-control"] as string, /public/);
    const data = list.json().data;
    assert.equal(data.default, "coc7-clue-board");
    assert.deepEqual(
      data.themes.map((t: { id: string }) => t.id),
      ["agencyos", "standard", "simple", "triangle-agency", "coc7-clue-board", "extra-grid"],
    );

    const css = await app.inject({
      method: "GET",
      url: "/api/v1/themes/coc7-clue-board/files/theme.css?v=1.0.0",
    });
    assert.equal(css.statusCode, 200);
    assert.equal(css.headers["content-type"], "text/css; charset=utf-8");
    assert.equal(css.headers["x-content-type-options"], "nosniff");
    assert.match(css.headers["content-security-policy"] as string, /default-src 'none'.*sandbox/);
    assert.match(css.body, /data-theme="coc7-clue-board"/);

    const svg = await app.inject({
      method: "GET",
      url: "/api/v1/themes/coc7-clue-board/files/seal.svg",
    });
    assert.equal(svg.statusCode, 200);
    assert.equal(svg.headers["content-type"], "image/svg+xml");

    for (const url of [
      "/api/v1/themes/coc7-clue-board/files/theme.json",
      "/api/v1/themes/coc7-clue-board/files/missing.css",
      "/api/v1/themes/coc7-clue-board/files/..%2Ftheme.json",
      "/api/v1/themes/coc7-clue-board/files/..%2F..%2F..%2Fpackage.json",
      "/api/v1/themes/extra-grid/files/sub%2Finside.css",
      "/api/v1/themes/standard/files/theme.css",
      "/api/v1/themes/nowhere/files/theme.css",
    ]) {
      const response = await app.inject({ method: "GET", url });
      assert.equal(response.statusCode, 404, url);
      assert.equal(response.json().error.code, "THEME_FILE_NOT_FOUND", url);
    }

    const protocol = (await app.inject({ method: "GET", url: "/api/v1/protocol" })).json().data;
    assert.ok(protocol.capabilities.includes("themes.v1"));
  } finally {
    assert.equal(db.databaseName, dbName);
    await db.dropDatabase();
    await app.close();
    await rm(extra, { recursive: true, force: true });
  }
});
