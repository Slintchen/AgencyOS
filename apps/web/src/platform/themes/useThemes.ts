import { useCallback, useEffect, useState } from "react";
import { api } from "../../api";
import {
  fallbackCatalog,
  normalizeCatalog,
  pickTheme,
  STANDARD_THEME_ID,
  standardTheme,
  agencyTheme,
  surfaceTheme,
  type ThemeSelection,
} from "./resolve";
import type { PlatformThemeInfo, ThemeCatalog, ThemeSurface } from "./types";

// The installed themes (read once per page load) and the themes this browser picked. The pick
// is kept per surface in localStorage, so other tabs follow it; it is not part of the account.

let loading: Promise<ThemeCatalog> | null = null;
let loaded: ThemeCatalog | null = null;

/**
 * The catalog this browser read last time, shown while the page reads it again, so a picked
 * theme (and the frame around the hall) does not flash the standard look on every page load.
 */
const CATALOG_CACHE_KEY = "agencyos.platform.theme.catalog.v3";

function cachedCatalog(): ThemeCatalog | null {
  try {
    const raw = window.localStorage.getItem(CATALOG_CACHE_KEY);
    return raw ? normalizeCatalog(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

/** GET /themes, once. A server without themes (or an error) gives the built-in fallbacks. */
export function loadThemeCatalog(): Promise<ThemeCatalog> {
  loading ??= api<unknown>("/themes", { cache: "no-cache" })
    .then((raw) => {
      try {
        window.localStorage.setItem(CATALOG_CACHE_KEY, JSON.stringify(raw));
      } catch {
        // Storage refused: the next page load waits for the catalog again.
      }
      return normalizeCatalog(raw);
    })
    .catch(() => {
      // Try again on the next page that asks; this one shows the default look.
      loading = null;
      return fallbackCatalog;
    })
    .then((catalog) => (loaded = catalog));
  return loading;
}

/** The catalog, or null while it loads. */
export function useThemeCatalog() {
  const [catalog, setCatalog] = useState<ThemeCatalog | null>(() => loaded ?? cachedCatalog());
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

/**
 * The hall's theme: the one this browser picked for the hall (or the server's default), once
 * the installed themes are known. Until then the default theme shows, unless another theme
 * was picked: then `theme` is null and `ready` false, so a picked theme never flashes another
 * look first. The workspace's frame and other pages follow it too.
 */
export function useHallTheme() {
  const catalog = useThemeCatalog();
  const { selection } = useThemeSelection();
  if (catalog) return { theme: surfaceTheme(catalog, selection, "hall"), ready: true };
  if (!selection.hall || selection.hall === agencyTheme.id)
    return { theme: agencyTheme, ready: true };
  if (selection.hall === STANDARD_THEME_ID) return { theme: standardTheme, ready: true };
  return { theme: null, ready: false };
}
