import { api, isCurrentSession, onSessionChange, sessionGeneration } from "../../api";
import type { SocialState } from "./api";

// Keep only counts and expiry times across page changes, never codes or people.
let incoming = 0;
let expires: number[] = [];
let revision = 0;
let expiryTimer: number | undefined;
const listeners = new Set<() => void>();

export function badgeCount() {
  const now = Date.now();
  return incoming + expires.filter((time) => time > now).length;
}

function scheduleExpiry() {
  if (expiryTimer !== undefined) window.clearTimeout(expiryTimer);
  expiryTimer = undefined;
  const now = Date.now();
  expires = expires.filter((time) => time > now);
  if (listeners.size && expires.length) {
    expiryTimer = window.setTimeout(notify, Math.min(...expires) - now);
  }
}

function notify() {
  scheduleExpiry();
  listeners.forEach((listener) => listener());
}

export function subscribeBadge(listener: () => void) {
  listeners.add(listener);
  scheduleExpiry();
  return () => {
    listeners.delete(listener);
    if (!listeners.size) scheduleExpiry();
  };
}

onSessionChange(() => {
  incoming = 0;
  expires = [];
  notify();
});

export async function socialState() {
  const session = sessionGeneration();
  const request = ++revision;
  const state = await api<SocialState>("/social", { cache: "no-store" });
  if (isCurrentSession(session) && request === revision) {
    incoming = state.incoming.length;
    expires = state.received.map((item) => Date.parse(item.expiresAt));
    notify();
  }
  return state;
}
