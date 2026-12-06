import { useEffect } from "react";
import type { CSSProperties } from "react";
import type { PlatformThemeInfo, ThemeFont, ThemeHall, ThemeLook, ThemePalette } from "./types";

// A theme's colours and type become CSS custom properties on the themed surface
// (--theme-background, --theme-font-heading, ...). Each layout's stylesheet falls back to its own
// values for the ones a theme leaves out.

export const fontStacks: Record<ThemeFont, string> = {
  sans: '"HarmonyOS Sans SC", -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif',
  serif: '"Noto Serif SC", "Songti SC", "SimSun", serif',
  mono: '"Cascadia Mono", "Consolas", "SFMono-Regular", ui-monospace, monospace',
  typewriter: '"Special Elite", "Noto Serif SC", "Courier New", monospace',
  oldstyle: '"IM Fell English", "Noto Serif SC", "Songti SC", serif',
};

const cssUrl = (url: string) => `url("${url.replace(/["\\\n\r]/g, (c) => "\\" + c)}")`;

const hex = (value: unknown): value is string =>
  typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);

/** The surface's custom properties: `palette`, then `darkPalette` over it at night. */
export function lookStyle(look: ThemeLook | undefined, dark: boolean): CSSProperties {
  const style: Record<string, string> = {};
  if (!look) return style;
  const colours = { ...look.palette, ...(dark ? look.darkPalette : undefined) };
  for (const [name, value] of Object.entries(colours))
    if (hex(value)) style[`--theme-${name}`] = value;
  const { heading, body } = look.typography ?? {};
  if (heading && fontStacks[heading]) style["--theme-font-heading"] = fontStacks[heading];
  if (body && fontStacks[body]) style["--theme-font-body"] = fontStacks[body];
  if (look.background) style["--theme-background-image"] = cssUrl(look.background);
  return style as CSSProperties;
}

/** Relative luminance of a #RRGGBB colour, 0 (black) to 1 (white). */
export function luminance(color: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(color.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * The look of the workspace's frame (sidebar and top bar) for a hall theme: its `shell`, or,
 * without one, the hall's own: its `surface` as the frame's background, with its ink, muted,
 * accent and line colours and its type. Undefined when the hall sets none of these.
 */
export function shellLook(hall: ThemeHall | undefined): ThemeLook | undefined {
  if (!hall) return undefined;
  if (hall.shell) return hall.shell;
  const frame = (palette: ThemePalette | undefined) => {
    if (!palette) return undefined;
    const { surface: background, ink, muted, accent, line } = palette;
    const colours = Object.entries({ background, ink, muted, accent, line }).filter(([, v]) => v);
    return colours.length ? (Object.fromEntries(colours) as ThemePalette) : undefined;
  };
  const look: ThemeLook = {
    palette: frame(hall.palette),
    darkPalette: frame(hall.darkPalette),
    typography: hall.typography,
  };
  return look.palette || look.darkPalette || look.typography ? look : undefined;
}

export type ShellStyle = { style: CSSProperties; tone?: "light" | "dark" };

/**
 * The frame's style: the platform's own colour tokens (--p-*) set from the look, so the sidebar,
 * top bar and everything in them follow it. Tokens the look leaves out keep the platform's
 * values. `tone` says whether the frame's background is dark, for the logo's backing.
 */
export function shellStyle(look: ThemeLook | undefined, dark: boolean): ShellStyle {
  const style: Record<string, string> = {};
  if (!look) return { style };
  const c: ThemePalette = {};
  for (const [name, value] of Object.entries({
    ...look.palette,
    ...(dark ? look.darkPalette : undefined),
  }))
    if (hex(value)) c[name as keyof ThemePalette] = value;
  const tone = c.background ? (luminance(c.background) < 0.18 ? "dark" : "light") : undefined;
  if (c.background) style["--p-surface"] = c.background;
  if (c.surface) style["--p-surface-alt"] = c.surface;
  else if (c.background)
    style["--p-surface-alt"] =
      `color-mix(in srgb, ${c.background} 90%, ${tone === "dark" ? "#ffffff" : "#000000"})`;
  if (c.ink) style["--p-ink"] = c.ink;
  if (c.muted) {
    style["--p-muted"] = c.muted;
    style["--p-subtle"] = c.muted;
  }
  if (c.accent) {
    style["--p-accent"] = c.accent;
    style["--p-accent-dark"] = c.accent;
    style["--p-accent-btn"] = c.accent;
    style["--p-accent-btn-hover"] = c.accent;
    style["--p-accent-tint"] = `color-mix(in srgb, ${c.accent} 16%, transparent)`;
    style["--p-accent-line"] = `color-mix(in srgb, ${c.accent} 40%, transparent)`;
  }
  if (c.line) {
    style["--p-line"] = c.line;
    style["--p-line-strong"] = c.line;
    style["--p-line-hover"] = `color-mix(in srgb, ${c.line} 55%, var(--p-muted))`;
  }
  const { heading, body } = look.typography ?? {};
  if (heading && fontStacks[heading]) style["--shell-font-heading"] = fontStacks[heading];
  if (body && fontStacks[body]) style.fontFamily = fontStacks[body];
  if (look.background) style.backgroundImage = cssUrl(look.background);
  return { style: style as CSSProperties, tone };
}

const sheets = new Map<string, { link: HTMLLinkElement; users: number }>();

/** Adds the theme's stylesheet to the page while a component showing the theme is mounted. */
export function useThemeStylesheet(theme: PlatformThemeInfo | null | undefined) {
  const href = theme?.stylesheet;
  const id = theme?.id;
  useEffect(() => {
    if (!href || !id) return;
    let sheet = sheets.get(href);
    if (!sheet) {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = href;
      link.dataset.agencyosTheme = id;
      document.head.appendChild(link);
      sheet = { link, users: 0 };
      sheets.set(href, sheet);
    }
    sheet.users++;
    return () => {
      const current = sheets.get(href);
      if (!current || --current.users > 0) return;
      current.link.remove();
      sheets.delete(href);
    };
  }, [href, id]);
}
