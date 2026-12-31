import { useSyncExternalStore } from "react";

// Audio follows this document only; never propagate a mute to another device or tab.
const listeners = new Set<() => void>();
let active = false;
export function isCompanionActive() {
  return active;
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
export function useCompanionActive() {
  return useSyncExternalStore(subscribe, isCompanionActive, () => false);
}
export function setCompanionActive(next: boolean) {
  if (active === next) return;
  active = next;
  document.documentElement.toggleAttribute("data-companion-active", active);
  for (const listener of listeners) listener();
}
