import { useCallback, useEffect, useState } from "react";
import { api } from "../../api";
import { fallbackCatalog, normalizeCatalog, pickTheme, type ThemeSelection } from "./resolve";
import type { PlatformThemeInfo, ThemeCatalog, ThemeSurface } from "./types";

// The installed themes (read once per page load) and the themes this browser picked. The pick
// is kept per surface in localStorage, so other tabs follow it; it is not part of the account.

let loading: Promise<ThemeCatalog> | null = null;
let loaded: ThemeCatalog | null = null;

/** GET /themes, once. A server without themes (or an error) gives the standard theme only. */
export function loadThemeCatalog(): Promise<ThemeCatalog> {
  loading ??= api<unknown>("/themes")
    .then(normalizeCatalog)
    .catch(() => {
      // Try again on the next page that asks; this one shows the standard look.
      loading = null;
      return fallbackCatalog;
    })
    .then((catalog) => (loaded = catalog));
  return loading;
}

/** The catalog, or null while it loads. */
export function useThemeCatalog() {
  const [catalog, setCatalog] = useState<ThemeCatalog | null>(loaded);
  useEffect(() => {
    let live = true;
    void loadThemeCatalog().then((next) => live && setCatalog(next));
    return () => {
      live = false;
    };
  }, []);
  return catalog;
}

export const THEME_STORAGE_KEYS: Record<ThemeSurface, string> = {
  home: "agencyos.platform.theme.home",
  hall: "agencyos.platform.theme.hall",
};
/** Where the hall's theme was kept before themes covered the home page too. */
export const LEGACY_HALL_THEME_KEY = "agencyos.platform.hallTheme";

function read(key: string) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function readThemeSelection(): ThemeSelection {
  return {
    home: read(THEME_STORAGE_KEYS.home),
    hall: read(THEME_STORAGE_KEYS.hall) ?? read(LEGACY_HALL_THEME_KEY),
  };
}

const listeners = new Set<(selection: ThemeSelection) => void>();

/** The themes this browser picked, and `choose` to pick one. Other tabs follow a pick. */
export function useThemeSelection() {
  const [selection, setSelection] = useState<ThemeSelection>(readThemeSelection);

  useEffect(() => {
    listeners.add(setSelection);
    const onStorage = (event: StorageEvent) => {
      if (
        event.key === null ||
        event.key === LEGACY_HALL_THEME_KEY ||
        Object.values(THEME_STORAGE_KEYS).includes(event.key)
      )
        setSelection(readThemeSelection());
    };
    window.addEventListener("storage", onStorage);
    return () => {
      listeners.delete(setSelection);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const choose = useCallback((theme: PlatformThemeInfo) => {
    const next = pickTheme(readThemeSelection(), theme);
    try {
      for (const surface of ["home", "hall"] as const) {
        const id = next[surface];
        if (id) window.localStorage.setItem(THEME_STORAGE_KEYS[surface], id);
      }
      window.localStorage.removeItem(LEGACY_HALL_THEME_KEY);
    } catch {
      // Storage refused: the pick lasts for this page only.
    }
    for (const listener of listeners) listener(next);
  }, []);

  return { selection, choose };
}
