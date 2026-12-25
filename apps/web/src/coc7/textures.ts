import { useEffect, useState } from "react";

const key = "agencyos.coc7.textures";

export function readTextures() {
  try {
    return window.localStorage.getItem(key) !== "off";
  } catch {
    return true;
  }
}

export function saveTextures(enabled: boolean) {
  try {
    window.localStorage.setItem(key, enabled ? "on" : "off");
  } catch {
    // Restricted storage only limits persistence, never the switch itself.
  }
}

export function useTextures() {
  const [enabled, setEnabled] = useState(readTextures);
  useEffect(() => {
    function sync(event: StorageEvent) {
      if (event.key === key || event.key === null) setEnabled(readTextures());
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  return {
    enabled,
    toggle() {
      setEnabled(!enabled);
      saveTextures(!enabled);
    },
  };
}
