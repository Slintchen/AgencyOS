import { useState } from "react";

const THEME_STORAGE_KEY = "agencyos.platform.theme";

export type PlatformTheme = "light" | "dark";

function readInitialTheme(): PlatformTheme {
  try {
    return window.localStorage.getItem(THEME_STORAGE_KEY) === "dark" ? "dark" : "light";
  } catch {
    return "light";
  }
}

export function usePlatformTheme() {
  const [theme, setTheme] = useState<PlatformTheme>(readInitialTheme);

  function toggleTheme() {
    setTheme((prev) => {
      const next: PlatformTheme = prev === "dark" ? "light" : "dark";
      try {
        window.localStorage.setItem(THEME_STORAGE_KEY, next);
      } catch {
        // Ignore storage restrictions.
      }
      return next;
    });
  }

  return { theme, isDark: theme === "dark", toggleTheme };
}
