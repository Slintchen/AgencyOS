import { useState, useSyncExternalStore } from "react";
import type { Dispatch, SetStateAction } from "react";
import { watchChatDrafts } from "./mobile/chatDrafts";

if (typeof window !== "undefined" && typeof window.addEventListener === "function")
  watchChatDrafts();

/*
 * Unsent dialog contents, kept in memory only: closing a dialog keeps them, while a page
 * reload, sign-in or sign-out drops them. A scope is one form; values equal to the form's
 * starting value are not stored, so an untouched form leaves no draft behind.
 *
 * Scopes come from useDraftScope and carry the account session they were opened in. A request
 * that answers after the account changed still holds the old scope, so it can neither write
 * into nor clear the next account's drafts.
 */
let session = 0;
const drafts = new Map<string, Record<string, unknown>>();
const sending = new Set<string>();
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function notify() {
  listeners.forEach((listener) => listener());
}
function write(scope: string, next: Record<string, unknown>) {
  if (!scope.startsWith(`${session}/`)) return;
  if (Object.keys(next).length) drafts.set(scope, next);
  else drafts.delete(scope);
  notify();
}
function set(scope: string, field: string, value: unknown, unchanged: boolean) {
  const { [field]: _, ...rest } = drafts.get(scope) ?? {};
  write(scope, unchanged ? rest : { ...rest, [field]: value });
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function useDraftScope(name: string) {
  const [owner] = useState(() => session);
  return `${owner}/${name}`;
}
export function clearDraft(scope: string) {
  if (drafts.has(scope)) write(scope, {});
}
/** Call whenever the signed-in account changes. */
export function startDraftSession() {
  session++;
  drafts.clear();
  sending.clear();
  notify();
}

/** `useState` whose value outlives the dialog. */
export function useDraftState<T>(
  scope: string,
  field: string,
  initial: T | (() => T),
): [T, Dispatch<SetStateAction<T>>] {
  const [start] = useState(initial);
  const read = () => {
    const draft = drafts.get(scope);
    return draft && field in draft ? (draft[field] as T) : start;
  };
  const value = useSyncExternalStore(subscribe, read);
  return [
    value,
    (action) => {
      const next = typeof action === "function" ? (action as (previous: T) => T)(read()) : action;
      set(scope, field, next, Object.is(next, start));
    },
  ];
}

/** `useRef` that outlives the dialog, for keeping a retry's operation id with its draft. */
export function useDraftRef<T>(scope: string, field: string, initial: T): { current: T } {
  const [start] = useState(initial);
  return {
    get current() {
      const draft = drafts.get(scope);
      return draft && field in draft ? (draft[field] as T) : start;
    },
    set current(value: T) {
      set(scope, field, value, Object.is(value, start));
    },
  };
}

/**
 * Whether a scope's request is on its way. Kept here rather than in the dialog, so that one
 * closed (or left with its page) and reopened meanwhile cannot send its draft a second time.
 */
export function useDraftBusy(scope: string): [boolean, (busy: boolean) => void] {
  const busy = useSyncExternalStore(subscribe, () => sending.has(scope));
  return [
    busy,
    (next) => {
      if (next) sending.add(scope);
      else sending.delete(scope);
      notify();
    },
  ];
}

type Edit = { from: unknown; value: unknown };
/**
 * Draft for a form over a record others can change. Each edited field remembers the value it
 * replaced.
 * - On opening, a field whose record value has moved on keeps the newer value (`outdated`).
 * - While open, such a field keeps what is typed but is listed in `conflicts`; the form must
 *   not be submitted until the person has chosen with keepMine or takeLatest.
 */
export function useDraftEdits<T extends object>(scope: string, base: T) {
  const current = base as Record<string, unknown>;
  const edits = useSyncExternalStore(subscribe, () => drafts.get(scope)) as
    Record<string, Edit> | undefined;
  const entries = Object.entries(edits ?? {});
  const moved = ([field, edit]: [string, Edit]) => !same(edit.from, current[field]);
  const [stale] = useState(() => new Map(entries.filter(moved)));
  const isStale = ([field, edit]: [string, Edit]) => stale.get(field) === edit;
  const live = entries.filter((entry) => !isStale(entry));
  const conflicts = live.filter(moved).map(([field]) => field);
  return {
    value: {
      ...base,
      ...Object.fromEntries(live.map(([field, edit]) => [field, edit.value])),
    } as T,
    edit: (field: string, value: unknown) => {
      const earlier = live.find(([name]) => name === field)?.[1];
      const from = earlier ? earlier.from : current[field];
      set(scope, field, { from, value }, same(value, from) || same(value, current[field]));
    },
    outdated: entries.filter(isStale).map(([field]) => field),
    conflicts,
    keepMine: () =>
      conflicts.forEach((field) =>
        set(scope, field, { from: current[field], value: edits![field].value }, false),
      ),
    takeLatest: () => conflicts.forEach((field) => set(scope, field, null, true)),
  };
}
/** Replace a form's draft with a whole set of values, as if each had been typed over `base`. */
export function fillDraftEdits<T extends object>(scope: string, base: T, values: T) {
  const from = base as Record<string, unknown>;
  write(
    scope,
    Object.fromEntries(
      Object.entries(values)
        .filter(([field, value]) => !same(value, from[field]))
        .map(([field, value]) => [field, { from: from[field], value }]),
    ),
  );
}

/** Whether the form opened on an earlier draft that is still there. */
export function useRestoredDraft(scope: string) {
  const [found] = useState(() => drafts.has(scope));
  const present = useSyncExternalStore(subscribe, () => drafts.has(scope));
  return found && present;
}
