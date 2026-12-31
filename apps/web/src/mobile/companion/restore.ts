import { modes } from "./types";
import type { Mode } from "./types";

const prefix = "agencyos.mobile.companion.v1.";
const lifetime = 24 * 60 * 60 * 1000;

function keyFor(me: string, tableId: string) {
  if (typeof me !== "string" || !me.trim() || typeof tableId !== "string" || !tableId.trim())
    return null;
  return prefix + JSON.stringify([me, tableId]);
}

function decode(raw: string): Mode | null {
  try {
    const record = JSON.parse(raw);
    const age = Date.now() - record.savedAt;
    if (
      Number.isSafeInteger(record.savedAt) &&
      age >= 0 &&
      age < lifetime &&
      modes.includes(record.mode) &&
      Object.keys(record).length === 2
    )
      return record.mode;
  } catch {
    // Treat malformed storage as expired.
  }
  return null;
}

// A preference, never an unlock or a grant. Re-enter locked and recheck keeper access.
export function readCompanion(me: string, tableId: string): Mode | null {
  const key = keyFor(me, tableId);
  if (!key) return null;
  try {
    const store = window.localStorage;
    const raw = store.getItem(key);
    if (raw === null) return null;
    const mode = decode(raw);
    if (!mode) store.removeItem(key);
    return mode;
  } catch {
    return null;
  }
}

function sweep(store: Storage, all: boolean) {
  for (let i = store.length - 1; i >= 0; i--) {
    const key = store.key(i);
    if (key?.startsWith(prefix) && (all || !decode(store.getItem(key) ?? "")))
      store.removeItem(key);
  }
}

export function rememberCompanion(me: string, tableId: string, mode: Mode): void {
  const key = keyFor(me, tableId);
  if (!key || !modes.includes(mode)) return;
  try {
    const store = window.localStorage;
    sweep(store, false);
    store.setItem(key, JSON.stringify({ mode, savedAt: Date.now() }));
  } catch {
    // Private browsing or a full disk must not prevent manual use.
  }
}

export function forgetCompanion(me: string, tableId: string): void {
  const key = keyFor(me, tableId);
  if (!key) return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Exiting companion mode must work without storage.
  }
}

export function clearCompanions(): void {
  try {
    sweep(window.localStorage, true);
  } catch {
    // Never block logout if storage is unavailable.
  }
}
