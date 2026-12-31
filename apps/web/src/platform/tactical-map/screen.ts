import { useCallback, useEffect, useState } from "react";

// The map over the whole window. On a phone that is the whole screen, held sideways. The page
// itself goes full screen and not the map's frame, so dialogs and the clue board opened from the
// map are still there.

/** A touch screen too small for the map to share it with the page. */
export const onPhone = () =>
  matchMedia("(pointer: coarse)").matches && Math.min(screen.width, screen.height) < 600;

/** TypeScript leaves `lock` out, because not every browser has it. */
type Turnable = ScreenOrientation & { lock(to: "landscape"): Promise<void> };
// The browser's answer to one tap can come after the next one.
let wanted = false;
/** Gives the page the whole screen, turned sideways, or gives the screen back. */
export async function takeScreen(on: boolean) {
  wanted = on;
  const page = document.documentElement;
  try {
    if (on) {
      await page.requestFullscreen({ navigationUI: "hide" });
      // Only a page in full screen may turn the screen.
      if (wanted && onPhone()) await (screen.orientation as Turnable).lock("landscape");
    }
    if (!wanted && document.fullscreenElement === page) await document.exitFullscreen();
  } catch {
    // Not every browser can, an iPhone's does neither. The map fills the window there.
  }
}

const key = "agencyos:tactical-fullscreen";
function turnedOff() {
  try {
    return localStorage.getItem(key) === "off";
  } catch {
    return false;
  }
}
function remember(full: boolean) {
  try {
    if (full) localStorage.removeItem(key);
    else localStorage.setItem(key, "off");
  } catch {
    /* Private browsing. */
  }
}

/** `shown`: the map, or the clue board in its place, is in front of the page. */
export function useFullMap(shown: boolean) {
  const [full, setFull] = useState(false);
  // Called from a tap: a browser gives the screen to nothing else.
  const fill = useCallback((on: boolean) => {
    setFull(on);
    // On larger Android displays an explicit tap should still hide the system bars.
    // Only phones auto-enter (below) and request landscape.
    const classes = document.documentElement.classList;
    const android = classes.contains("agency-android") && !classes.contains("agency-harmony");
    void takeScreen(on && (onPhone() || android));
  }, []);
  useEffect(() => {
    const changed = (e: Event) => {
      // Left with the phone's own gesture. Another element's full screen is not the map's.
      if (e.target === document.documentElement && !document.fullscreenElement) fill(false);
    };
    document.addEventListener("fullscreenchange", changed);
    return () => document.removeEventListener("fullscreenchange", changed);
  }, [fill]);
  useEffect(() => {
    if (shown) return () => fill(false);
  }, [shown, fill]);
  return {
    full,
    /** With the tap that opens the map: a phone gives it the screen, unless that was turned off. */
    enter() {
      if (onPhone() && !turnedOff()) fill(true);
    },
    /** The button on the map. A phone remembers it for the next time. */
    toggle() {
      fill(!full);
      if (onPhone()) remember(!full);
    },
  };
}
