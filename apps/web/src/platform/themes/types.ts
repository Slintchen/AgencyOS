// Platform themes as GET /themes serves them (contract 1.16.0, capability themes.v1). The
// manifest format is in docs/themes.md; the server's schema is apps/server/src/sdk/theme.ts.

export type ThemeFont = "sans" | "serif" | "mono" | "typewriter" | "oldstyle";
export type ThemeColor = "background" | "surface" | "ink" | "muted" | "accent" | "line";
export type ThemePalette = Partial<Record<ThemeColor, string>>;

/** Colours, type and a background image: what every themed surface may set. */
export type ThemeLook = {
  palette?: ThemePalette;
  /** Over `palette` in night mode. */
  darkPalette?: ThemePalette;
  typography?: { heading?: ThemeFont; body?: ThemeFont };
  /** A URL. */
  background?: string;
};

export type ThemeAction = {
  label: string;
  to: "start" | "login" | "gm-login" | "hall" | "about";
  style?: "primary" | "secondary";
};

export type HomeSection =
  | {
      type: "hero";
      kicker?: string;
      title: string;
      subtitle?: string;
      body?: string;
      image?: string;
      actions?: ThemeAction[];
    }
  | {
      type: "features";
      title?: string;
      intro?: string;
      items: { title: string; text: string; icon?: string }[];
    }
  | { type: "quote"; text: string; source?: string }
  | { type: "text"; title?: string; paragraphs: string[] }
  | { type: "callout"; title: string; text?: string; actions: ThemeAction[] };

export type SectionsHome = ThemeLook & {
  layout: "sections";
  brand?: string;
  sections: HomeSection[];
};
export type ThemeHome = { layout: "platform" } | { layout: "agency" } | SectionsHome;

export type HallWords = {
  title?: string;
  kicker?: string;
  intro?: string;
  /** The workspace's sidebar and top bar while this hall theme is picked. */
  shell?: ThemeLook;
};
export type GridHall = HallWords & ThemeLook & { layout: "grid" };
export type DossierHall = HallWords &
  ThemeLook & {
    layout: "dossier";
    steps?: string[];
    folder?: string;
  };
export type BoardHall = HallWords &
  ThemeLook & {
    layout: "board";
    surface?: "cork" | "felt";
    pins?: string[];
    string?: string;
    tilt?: number;
    notes?: { text: string }[];
  };
export type ThemeHall = GridHall | DossierHall | BoardHall;

export type PlatformThemeInfo = {
  id: string;
  name: string;
  version: string;
  description?: string;
  author?: string;
  bundled: boolean;
  /** A stylesheet URL, for this client only. */
  stylesheet?: string;
  home?: ThemeHome;
  hall?: ThemeHall;
};

export type ThemeCatalog = { format: number; default: string; themes: PlatformThemeInfo[] };

export type ThemeSurface = "home" | "hall";
