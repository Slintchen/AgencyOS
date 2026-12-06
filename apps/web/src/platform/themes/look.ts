import { useEffect } from "react";
import type { CSSProperties } from "react";
import type { PlatformThemeInfo, ThemeFont, ThemeLook } from "./types";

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

/** The surface's custom properties: `palette`, then `darkPalette` over it at night. */
export function lookStyle(look: ThemeLook | undefined, dark: boolean): CSSProperties {
  const style: Record<string, string> = {};
  if (!look) return style;
  const colours = { ...look.palette, ...(dark ? look.darkPalette : undefined) };
  for (const [name, value] of Object.entries(colours))
    if (typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value))
      style[`--theme-${name}`] = value;
  const { heading, body } = look.typography ?? {};
  if (heading && fontStacks[heading]) style["--theme-font-heading"] = fontStacks[heading];
  if (body && fontStacks[body]) style["--theme-font-body"] = fontStacks[body];
  if (look.background) style["--theme-background-image"] = cssUrl(look.background);
  return style as CSSProperties;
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
