import { useCallback, useEffect, useState } from "react";

// The hall theme only changes the frame around the module cards. Each card keeps the look its
// module declares (material, accent, images) in every theme.
export const HALL_THEMES = [
  { id: "standard", label: "标准", description: "简洁的卡片网格。" },
  {
    id: "dossier",
    label: "档案袋",
    description: "回形针夹起的文件堆，每个模块装在一个档案袋里。",
  },
] as const;

export type HallTheme = (typeof HALL_THEMES)[number]["id"];

export const DEFAULT_HALL_THEME: HallTheme = "standard";
export const HALL_THEME_STORAGE_KEY = "agencyos.platform.hallTheme";

export function parseHallTheme(value: unknown): HallTheme {
  return HALL_THEMES.find((theme) => theme.id === value)?.id ?? DEFAULT_HALL_THEME;
}

function readHallTheme(): HallTheme {
  try {
    return parseHallTheme(window.localStorage.getItem(HALL_THEME_STORAGE_KEY));
  } catch {
    return DEFAULT_HALL_THEME;
  }
}

/** The hall theme this browser chose. Other open tabs follow a change. */
export function useHallTheme() {
  const [hallTheme, setTheme] = useState<HallTheme>(readHallTheme);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === HALL_THEME_STORAGE_KEY) setTheme(readHallTheme());
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const setHallTheme = useCallback((next: HallTheme) => {
    setTheme(next);
    try {
      window.localStorage.setItem(HALL_THEME_STORAGE_KEY, next);
    } catch {
      // Ignore storage restrictions; the choice then lasts for this page only.
    }
  }, []);

  return { hallTheme, setHallTheme };
}

/** Short archive code for a folder tab: the module id in capitals, without separators. */
export function dossierCode(moduleId: string | null, index: number) {
  const code = moduleId?.replace(/[^a-z0-9]+/gi, "").toUpperCase();
  return code ? code.slice(0, 10) : `#${index + 1}`;
}
