import { createContext, useEffect, useState } from "react";

// Portals (including a detached map window) inherit React context, not the shell's CSS.
export const TableTextureContext = createContext<"off" | undefined>(undefined);
export const TableNightContext = createContext(false);

const THEME_STORAGE_KEY = "agencyos.platform.theme";

export type PlatformTheme = "light" | "dark";

function readInitialTheme(): PlatformTheme {
  try {
    return window.localStorage.getItem(THEME_STORAGE_KEY) === "dark" ? "dark" : "light";
  } catch {
    return "light";
  }
}

// Every component reading day or night mode follows a toggle anywhere on the page (the sidebar
// switch drives the hall's themed colours) and in other tabs.
const listeners = new Set<(theme: PlatformTheme) => void>();

export function usePlatformTheme() {
  const [theme, setTheme] = useState<PlatformTheme>(readInitialTheme);

  useEffect(() => {
    listeners.add(setTheme);
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === THEME_STORAGE_KEY) setTheme(readInitialTheme());
    };
    window.addEventListener("storage", onStorage);
    return () => {
      listeners.delete(setTheme);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  function toggleTheme() {
    const next: PlatformTheme = theme === "dark" ? "light" : "dark";
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Ignore storage restrictions; the mode then lasts for this page only.
    }
    for (const listener of listeners) listener(next);
    setTheme(next);
  }

  return { theme, isDark: theme === "dark", toggleTheme };
}
