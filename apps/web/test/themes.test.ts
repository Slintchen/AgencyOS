import test from "node:test";
import assert from "node:assert/strict";
import {
  boardItems,
  columnsOf,
  DEFAULT_PINS,
  pinColor,
  pinnedTilt,
  pinSpot,
  stringLinks,
  stringPath,
} from "../src/platform/board.ts";
import { dossierCode } from "../src/platform/dossier.ts";
import {
  fontStacks,
  lookStyle,
  luminance,
  pageStyle,
  shellLook,
  shellStyle,
} from "../src/platform/themes/look.ts";
import {
  actionTarget,
  fallbackCatalog,
  normalizeCatalog,
  pickTheme,
  standardTheme,
  agencyTheme,
  isAgencyTheme,
  surfaceTheme,
} from "../src/platform/themes/resolve.ts";
import type { PlatformThemeInfo } from "../src/platform/themes/types.ts";
import { bundledThemes } from "../../server/src/themes.ts";

/** A third-party theme that changes only the hall. */
const paper: PlatformThemeInfo = {
  id: "paper-hall",
  name: "纸堆",
  version: "1.0.0",
  bundled: false,
  hall: { layout: "dossier", steps: ["选择模块"] },
};
const coc: PlatformThemeInfo = {
  id: "coc7-clue-board",
  name: "深渊线索板",
  version: "1.0.0",
  bundled: false,
  home: { layout: "sections", sections: [{ type: "quote", text: "记下来" }] },
  hall: { layout: "board", tilt: 4 },
};
const homeOnly: PlatformThemeInfo = {
  id: "home-only",
  name: "只改首页",
  version: "1.0.0",
  bundled: false,
  home: { layout: "sections", sections: [{ type: "text", paragraphs: ["你好"] }] },
};

test("themes: the served catalog keeps what this client can draw", () => {
  const catalog = normalizeCatalog({
    format: 1,
    default: "coc7-clue-board",
    themes: [
      paper,
      coc,
      { id: "future", name: "未来", hall: { layout: "carousel" } },
      { id: "half", name: "一半", hall: { layout: "carousel" }, home: coc.home },
      {
        id: "sections",
        name: "区块",
        home: { layout: "sections", sections: [{ type: "video" }, { type: "quote", text: "x" }] },
      },
      { id: "only-unknown", name: "全不认识", home: { layout: "sections", sections: [{}] } },
      { name: "没有 id", hall: { layout: "grid" } },
      { ...paper, name: "重复" },
    ],
  });
  // Missing built-in fallbacks are added first.
  assert.deepEqual(
    catalog.themes.map((t) => t.id),
    ["agencyos", "standard", "paper-hall", "coc7-clue-board", "half", "sections"],
  );
  assert.equal(catalog.default, "coc7-clue-board");
  assert.equal(catalog.themes.find((t) => t.id === "half")?.hall, undefined);
  const sections = catalog.themes.find((t) => t.id === "sections")?.home;
  assert.deepEqual(sections?.layout === "sections" && sections.sections, [
    { type: "quote", text: "x" },
  ]);
  assert.deepEqual(normalizeCatalog(null), fallbackCatalog);
  assert.deepEqual(normalizeCatalog({ themes: "x" }), fallbackCatalog);
});

test("themes: each surface shows the pick, else the server's default, else standard", () => {
  const catalog = normalizeCatalog({ default: "standard", themes: [paper, coc, homeOnly] });
  const none = { home: null, hall: null };
  assert.equal(surfaceTheme(catalog, none, "home").id, "standard");
  assert.equal(surfaceTheme(catalog, none, "hall").id, "standard");
  // A pick of a theme without that surface falls through.
  const picked = { home: "paper-hall", hall: "paper-hall" };
  assert.equal(surfaceTheme(catalog, picked, "hall").id, "paper-hall");
  assert.equal(surfaceTheme(catalog, picked, "home").id, "standard");
  // The 档案袋 theme of earlier builds is the standard look now: its pick falls back to it.
  assert.equal(surfaceTheme(catalog, { home: null, hall: "dossier" }, "hall").id, "standard");
  // A theme that is gone (uninstalled) falls back to the default.
  const cocDefault = { ...catalog, default: "coc7-clue-board" };
  assert.equal(
    surfaceTheme(cocDefault, { home: "gone", hall: "gone" }, "hall").id,
    "coc7-clue-board",
  );
  assert.equal(surfaceTheme(cocDefault, none, "home").id, "coc7-clue-board");
  assert.equal(surfaceTheme(cocDefault, { home: "standard", hall: null }, "home").id, "standard");
});

test("themes: picking a theme changes only the surfaces it provides", () => {
  let selection = { home: null, hall: null } as { home: string | null; hall: string | null };
  selection = pickTheme(selection, coc);
  assert.deepEqual(selection, { home: "coc7-clue-board", hall: "coc7-clue-board" });
  selection = pickTheme(selection, paper);
  assert.deepEqual(selection, { home: "coc7-clue-board", hall: "paper-hall" });
  selection = pickTheme(selection, homeOnly);
  assert.deepEqual(selection, { home: "home-only", hall: "paper-hall" });
  selection = pickTheme(selection, fallbackCatalog.themes[0]);
  assert.deepEqual(selection, { home: "agencyos", hall: "agencyos" });
});

test("themes: buttons lead to platform pages; sign-in buttons hide once signed in", () => {
  assert.equal(actionTarget("start", false), "/register");
  assert.equal(actionTarget("start", true), "/workspace");
  assert.equal(actionTarget("login", false), "/login");
  assert.equal(actionTarget("login", true), null);
  assert.equal(actionTarget("gm-login", false), "/login/gm");
  assert.equal(actionTarget("gm-login", true), null);
  assert.equal(actionTarget("hall", false), "/workspace");
  assert.equal(actionTarget("about", true), "/about");
  assert.equal(actionTarget("https://example.com", false), null);
});

test("themes: colours, type and background become custom properties", () => {
  const look = {
    palette: { background: "#e8dfc5", ink: "#302b24", accent: "javascript:x" },
    darkPalette: { background: "#1b1814" },
    typography: { heading: "oldstyle" as const, body: "serif" as const },
    background: '/api/v1/themes/x/files/a".png',
  };
  const day = lookStyle(look, false) as Record<string, string>;
  assert.equal(day["--theme-background"], "#e8dfc5");
  assert.equal(day["--theme-ink"], "#302b24");
  assert.equal(day["--theme-accent"], undefined);
  assert.equal(day["--theme-font-heading"], fontStacks.oldstyle);
  assert.equal(day["--theme-font-body"], fontStacks.serif);
  assert.equal(day["--theme-background-image"], 'url("/api/v1/themes/x/files/a\\".png")');
  const night = lookStyle(look, true) as Record<string, string>;
  assert.equal(night["--theme-background"], "#1b1814");
  assert.equal(night["--theme-ink"], "#302b24");
  assert.deepEqual(lookStyle(undefined, true), {});
});

test("board: some cards pinned crooked, some straight, within the theme's tilt", () => {
  const tilts = Array.from({ length: 10 }, (_, i) => pinnedTilt(i, 4));
  assert.ok(tilts.some((t) => t === 0));
  assert.ok(tilts.some((t) => t > 0) && tilts.some((t) => t < 0));
  assert.ok(tilts.every((t) => Math.abs(t) <= 4));
  assert.deepEqual(
    Array.from({ length: 10 }, (_, i) => pinnedTilt(i, 0)),
    Array(10).fill(0),
  );
  assert.ok(Array.from({ length: 10 }, (_, i) => pinnedTilt(i, 99)).every((t) => Math.abs(t) <= 8));
  assert.equal(pinnedTilt(3, Number.NaN), 0);
  assert.ok(pinSpot(4) >= 35 && pinSpot(4) <= 65);
  assert.equal(pinColor(0, undefined), DEFAULT_PINS[0]);
  assert.equal(pinColor(3, ["#111111", "#222222"]), "#222222");
});

test("board: notes go among the cards, and the string joins neighbours and rows", () => {
  const items = boardItems(["ta", "coc7", "dice", "x"], ["n1", "n2", "n3", "n4"]);
  assert.deepEqual(
    items.map((item) => (item.kind === "card" ? item.card : item.note)),
    ["ta", "n1", "coc7", "dice", "n2", "x", "n3", "n4"],
  );
  assert.deepEqual(
    items.map((item) => item.index),
    [0, 1, 2, 3, 4, 5, 6, 7],
  );
  assert.deepEqual(boardItems(["a"], []).length, 1);

  const points = [
    { x: 100, y: 10 },
    { x: 400, y: 22 },
    { x: 700, y: 4 },
    { x: 100, y: 410 },
    { x: 400, y: 400 },
  ];
  assert.equal(columnsOf(points), 3);
  assert.equal(columnsOf([]), 0);
  assert.deepEqual(stringLinks(5, 3), [
    [0, 1],
    [1, 2],
    [2, 3],
    [3, 4],
    [0, 3],
  ]);
  // One column (a phone): the chain only.
  assert.deepEqual(stringLinks(3, 1), [
    [0, 1],
    [1, 2],
  ]);
  assert.match(stringPath({ x: 0, y: 0 }, { x: 300, y: 0 }), /^M0 0Q150 18 300 0$/);
  assert.match(stringPath({ x: 0, y: 0 }, { x: 1000, y: 0 }), /Q500 26 /);
});

test("dossier: folder codes from module ids", () => {
  assert.equal(dossierCode("ta", 0), "TA");
  assert.equal(dossierCode("coc7", 1), "COC7");
  assert.equal(dossierCode("dice-chat", 2), "DICECHAT");
  assert.equal(dossierCode("a-very-long-module", 3), "AVERYLONGM");
  assert.equal(dossierCode(null, 4), "#5");
  assert.equal(dossierCode("---", 5), "#6");
});

test("工作区外框：大厅主题的 shell 配色写到平台的颜色变量上", () => {
  assert.ok(luminance("#000000") === 0 && Math.abs(luminance("#ffffff") - 1) < 1e-9);
  const shell = {
    palette: { background: "#1f1914", ink: "#e8dfc5", accent: "#c9a25a", line: "#3f3327" },
    darkPalette: { background: "#14100c" },
    typography: { heading: "oldstyle" as const, body: "serif" as const },
  };
  assert.equal(shellLook({ layout: "board", shell }), shell);
  const day = shellStyle(shell, false);
  const style = day.style as Record<string, string>;
  assert.equal(day.tone, "dark");
  assert.equal(style["--p-surface"], "#1f1914");
  assert.match(style["--p-surface-alt"], /color-mix\(in srgb, #1f1914 90%, #ffffff\)/);
  assert.equal(style["--p-ink"], "#e8dfc5");
  assert.equal(style["--p-accent"], "#c9a25a");
  assert.match(style["--p-accent-tint"], /#c9a25a 16%/);
  assert.equal(style["--p-line"], "#3f3327");
  assert.equal(style["--shell-font-heading"], fontStacks.oldstyle);
  assert.equal(style.fontFamily, fontStacks.serif);
  assert.ok(!("--p-muted" in style), "colours the theme leaves out keep the platform's");
  assert.equal((shellStyle(shell, true).style as Record<string, string>)["--p-surface"], "#14100c");

  // Without a shell the frame takes the hall's paper and ink; the wall stays the hall's.
  const derived = shellLook({
    layout: "grid",
    palette: { background: "#231d17", surface: "#efe6cf", ink: "#2a2119" },
  });
  assert.deepEqual(derived?.palette, { background: "#efe6cf", ink: "#2a2119" });
  assert.equal(shellStyle(derived, false).tone, "light");
  assert.equal(shellLook({ layout: "grid" }), undefined);
  assert.deepEqual(shellStyle(undefined, false), { style: {} });
  // Only #RRGGBB reaches the page.
  const bad = shellStyle({ palette: { background: "red;}" as string } }, false);
  assert.deepEqual(bad, { style: {}, tone: undefined });
});

test("工作区其他页面：大厅的墙面围着一张大厅纸张颜色的纸", () => {
  const hall = {
    layout: "board" as const,
    palette: {
      background: "#231d17",
      surface: "#efe6cf",
      ink: "#2a2119",
      accent: "#8b302c",
      line: "#5a3a1e",
    },
    darkPalette: { background: "#110e0b", surface: "#d6c9a8" },
    typography: { heading: "oldstyle" as const, body: "serif" as const },
    background: "/files/wall.png",
  };
  const day = pageStyle(hall, false);
  const wall = day.wall as Record<string, string>;
  const paper = day.paper as Record<string, string>;
  assert.equal(wall.backgroundColor, "#231d17");
  assert.equal(wall.backgroundImage, 'url("/files/wall.png")');
  assert.equal(day.tone, "light");
  assert.equal(paper["--p-surface"], "#efe6cf");
  assert.match(paper["--p-bg"], /color-mix\(in srgb, #efe6cf 94%, #2a2119\)/);
  assert.equal(paper["--p-ink"], "#2a2119");
  assert.equal(paper["--p-accent-btn"], "#8b302c");
  assert.equal(paper["--p-line-strong"], "#5a3a1e");
  assert.equal(paper["--page-font-heading"], fontStacks.oldstyle);
  assert.equal(paper.fontFamily, fontStacks.serif);
  assert.ok(!("--p-muted" in paper), "colours the hall leaves out keep the platform's");

  const night = pageStyle(hall, true);
  assert.equal((night.wall as Record<string, string>).backgroundColor, "#110e0b");
  assert.equal((night.paper as Record<string, string>)["--p-surface"], "#d6c9a8");
  assert.equal(night.tone, "light");

  const darkPaper = pageStyle({ layout: "grid", palette: { surface: "#111827" } }, false);
  assert.equal(darkPaper.tone, "dark");
  assert.match((darkPaper.paper as Record<string, string>)["--p-bg"], /70%, #000000/);
  assert.deepEqual(pageStyle({ layout: "grid" }, false), { wall: {}, paper: {}, tone: undefined });
  assert.deepEqual(pageStyle(undefined, false), { wall: {}, paper: {} });
});

test("themes: the client's own standard theme is the server's bundled one", () => {
  const { format: _format, ...served } = bundledThemes[1];
  assert.equal(served.id, "standard");
  assert.deepEqual(standardTheme, { ...served, bundled: true });
  assert.equal(standardTheme.hall?.layout, "dossier");
  assert.deepEqual(standardTheme.home, { layout: "platform" });
});

test("AgencyOS is the initial hall, preserving explicit choices, home-only themes and deployment overrides", () => {
  const { format: _format, ...served } = bundledThemes[0];
  assert.deepEqual(agencyTheme, { ...served, bundled: true });
  const catalog = normalizeCatalog({
    themes: [agencyTheme, standardTheme, homeOnly, coc],
    default: "agencyos",
  });
  const none = { home: null, hall: null };
  assert.ok(isAgencyTheme(surfaceTheme(catalog, none, "hall")));
  assert.equal(
    surfaceTheme(catalog, { ...none, hall: "standard" }, "hall").hall?.layout,
    "dossier",
  );
  assert.equal(surfaceTheme({ ...catalog, default: coc.id }, none, "hall").id, coc.id);
  assert.equal(surfaceTheme({ ...catalog, default: homeOnly.id }, none, "hall").id, "agencyos");
  assert.equal(surfaceTheme(catalog, { ...none, hall: "removed" }, "hall").id, "agencyos");
  assert.equal(isAgencyTheme({ ...agencyTheme, bundled: false }), false);
});
