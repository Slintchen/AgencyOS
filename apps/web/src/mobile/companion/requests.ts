import { getToken, onSessionChange } from "../../api";
import { preferMobileRoom } from "../roomMode";
import { clearCompanions } from "./restore";
import type { Mode } from "./types";

// A confirmed link only selects a view after the normal room route admits the user.
let pending: { path: string; mode: Mode; expires: number } | undefined;
const listeners = new Set<() => void>();
onSessionChange(() => {
  pending = undefined;
  if (!getToken()) clearCompanions();
});

export function requestCompanion(path: string, mode: Mode) {
  preferMobileRoom(true);
  pending = { path, mode, expires: Date.now() + 30_000 };
  for (const listener of listeners) listener();
}

export function watchRequests(path: string, tableId: string, receive: (mode: Mode) => void) {
  function check() {
    if (
      !pending ||
      pending.path !== path ||
      location.pathname !== path ||
      !path.endsWith(`/${tableId}`)
    )
      return;
    const request = pending;
    pending = undefined;
    if (request.expires > Date.now()) receive(request.mode);
  }
  listeners.add(check);
  check();
  return () => void listeners.delete(check);
}
