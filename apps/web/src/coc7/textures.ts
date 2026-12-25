import { useEffect, useState } from "react";

const textures = "agencyos.coc7.textures";
const night = "agencyos.coc7.night";

function read(key: string, fallback: boolean) {
  try {
    const value = window.localStorage.getItem(key);
    return value === "on" || (value !== "off" && fallback);
  } catch {
    return fallback;
  }
}

function save(key: string, enabled: boolean) {
  try {
    window.localStorage.setItem(key, enabled ? "on" : "off");
  } catch {
    // Restricted storage only limits persistence, never the switch itself.
  }
}

export const readTextures = () => read(textures, true);
export const saveTextures = (enabled: boolean) => save(textures, enabled);
export const readNight = () => read(night, false);
export const saveNight = (enabled: boolean) => save(night, enabled);

function useSwitch(key: string, get: () => boolean, set: (enabled: boolean) => void) {
  const [enabled, setEnabled] = useState(get);
  useEffect(() => {
    function sync(event: StorageEvent) {
      if (event.key === key || event.key === null) setEnabled(get());
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [key, get]);
  return {
    enabled,
    toggle() {
      setEnabled(!enabled);
      set(!enabled);
    },
  };
}

export const useTextures = () => useSwitch(textures, readTextures, saveTextures);
export const useNight = () => useSwitch(night, readNight, saveNight);
