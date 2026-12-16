import type {
  HomeSection,
  PlatformThemeInfo,
  ThemeCatalog,
  ThemeHall,
  ThemeHome,
  ThemeSurface,
} from "./types";

// Which theme each surface shows. A user picks themes per browser; picking one changes the
// surfaces it provides and leaves the others as they were. Layouts and sections this client does
// not know are treated as absent, so a newer server's themes never break the page.

export const STANDARD_THEME_ID = "standard";

// Built-in fallbacks also cover a cold start without a cached theme catalog.
export const agencyTheme: PlatformThemeInfo = {
  bundled: true,
  id: "agencyos",
  name: "AgencyOS风格",
  version: "1.0.0",
  description: "纸白与墨黑，斜切标题。卡片分栏排列，保留各模块的风格。",
  home: { layout: "platform" },
  hall: {
    layout: "grid",
    title: "模块大厅",
    palette: {
      background: "#F3F2EE",
      surface: "#F3F2EE",
      ink: "#0B0B0C",
      muted: "#494948",
      line: "#B9B8B2",
      accent: "#0D194A",
    },
    darkPalette: {
      background: "#0B0B0C",
      surface: "#0B0B0C",
      ink: "#F3F2EE",
      muted: "#C6C6C4",
      line: "#555553",
      accent: "#AABFFA",
    },
  },
};
export const isAgencyTheme = (theme: PlatformThemeInfo | null | undefined) =>
  theme?.bundled === true && theme.id === agencyTheme.id && theme.hall?.layout === "grid";
export const standardTheme: PlatformThemeInfo = {
  id: STANDARD_THEME_ID,
  name: "标准",
  version: "2.0.0",
  description: "经典档案袋大厅，每个模块装在一个文件夹里。",
  bundled: true,
  home: { layout: "platform" },
  hall: {
    layout: "dossier",
    title: "模块大厅",
    kicker: "AGENCYOS · 规则模块档案室",
    steps: ["选择模块", "浏览桌列表", "带卡入座", "开始跑团"],
    palette: {
      background: "#e6eaf2",
      surface: "#ffffff",
      ink: "#13204a",
      muted: "#4a5470",
      line: "#b9c2d3",
    },
    darkPalette: {
      background: "#0a1020",
      surface: "#111827",
      ink: "#f1f5f9",
      muted: "#cbd5e1",
      line: "#334155",
    },
    shell: {
      palette: {
        background: "#e6eaf2",
        surface: "#f7f8fb",
        ink: "#13204a",
        muted: "#4a5470",
        accent: "#1d4fcf",
        line: "#c3cee4",
      },
      darkPalette: {
        background: "#0a1020",
        surface: "#172033",
        ink: "#e2e8f0",
        muted: "#94a3b8",
        accent: "#7aa2f7",
        line: "#243049",
      },
      typography: { heading: "mono" },
    },
  },
};

export const fallbackCatalog: ThemeCatalog = {
  format: 1,
  default: agencyTheme.id,
  themes: [agencyTheme, standardTheme],
};

const homeLayouts = new Set(["platform", "agency", "sections"]);
const hallLayouts = new Set(["grid", "dossier", "board"]);
const sectionTypes = new Set(["hero", "features", "quote", "text", "callout"]);

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

function knownHome(value: unknown): ThemeHome | undefined {
  if (!isObject(value) || !homeLayouts.has(value.layout as string)) return undefined;
  if (value.layout === "platform") return { layout: "platform" };
  if (value.layout === "agency") return { layout: "agency" };
  const sections = Array.isArray(value.sections)
    ? (value.sections.filter(
        (s) => isObject(s) && sectionTypes.has(s.type as string),
      ) as HomeSection[])
    : [];
  return sections.length ? ({ ...value, sections } as ThemeHome) : undefined;
}

function knownHall(value: unknown): ThemeHall | undefined {
  return isObject(value) && hallLayouts.has(value.layout as string)
    ? (value as ThemeHall)
    : undefined;
}

/**
 * The served catalog with what this client can draw: themes without an id or name are dropped,
 * unknown layouts and sections removed, and the built-in fallbacks are always there.
 */
export function normalizeCatalog(value: unknown): ThemeCatalog {
  if (!isObject(value) || !Array.isArray(value.themes)) return fallbackCatalog;
  const themes: PlatformThemeInfo[] = [];
  for (const raw of value.themes) {
    if (!isObject(raw) || typeof raw.id !== "string" || typeof raw.name !== "string") continue;
    if (themes.some((t) => t.id === raw.id)) continue;
    const home = knownHome(raw.home);
    const hall = knownHall(raw.hall);
    if (!home && !hall) continue;
    themes.push({
      ...(raw as unknown as PlatformThemeInfo),
      bundled: raw.bundled === true,
      home,
      hall,
    });
  }
  if (!themes.some((t) => t.id === STANDARD_THEME_ID)) themes.unshift(standardTheme);
  if (!themes.some((t) => t.id === agencyTheme.id)) themes.unshift(agencyTheme);
  return {
    format: typeof value.format === "number" ? value.format : 1,
    default: typeof value.default === "string" ? value.default : agencyTheme.id,
    themes,
  };
}

export const provides = (theme: PlatformThemeInfo, surface: ThemeSurface) => !!theme[surface];

export type ThemeSelection = Record<ThemeSurface, string | null>;

/**
 * The theme a surface shows: the user's pick for it, else the server's default, else AgencyOS,
 * each only when that theme is installed and provides the surface.
 */
export function surfaceTheme(
  catalog: ThemeCatalog,
  selection: ThemeSelection,
  surface: ThemeSurface,
): PlatformThemeInfo {
  for (const id of [selection[surface], catalog.default, agencyTheme.id, STANDARD_THEME_ID]) {
    const theme = catalog.themes.find((t) => t.id === id);
    if (theme && provides(theme, surface)) return theme;
  }
  return agencyTheme;
}

/** The selection after picking `theme`: each surface it provides now shows it. */
export function pickTheme(selection: ThemeSelection, theme: PlatformThemeInfo): ThemeSelection {
  return {
    home: provides(theme, "home") ? theme.id : selection.home,
    hall: provides(theme, "hall") ? theme.id : selection.hall,
  };
}

/** Where a theme button leads; null hides it (sign-in buttons once signed in). */
export function actionTarget(to: string, signedIn: boolean): string | null {
  switch (to) {
    case "start":
      return signedIn ? "/workspace" : "/register";
    case "login":
      return signedIn ? null : "/login";
    case "gm-login":
      return signedIn ? null : "/login/gm";
    case "hall":
      return "/workspace";
    case "about":
      return "/about";
    default:
      return null;
  }
}
