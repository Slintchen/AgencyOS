import { useState, useSyncExternalStore } from "react";
import type { Dispatch, SetStateAction } from "react";

/*
 * Unsent dialog contents, kept in memory only: closing a dialog keeps them, while a page
 * reload or sign-out drops them. A scope is one form ("mail:new"); values equal to the
 * form's starting value are not stored, so an untouched form leaves no draft behind.
 */
const drafts = new Map<string, Record<string, unknown>>();
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function write(scope: string, next: Record<string, unknown>) {
  if (Object.keys(next).length) drafts.set(scope, next);
  else drafts.delete(scope);
  listeners.forEach((listener) => listener());
}

export function setDraft(scope: string, values: Record<string, unknown>) {
  write(scope, values);
}
export function clearDraft(scope: string) {
  if (drafts.has(scope)) write(scope, {});
}
export function clearAllDrafts() {
  drafts.clear();
  listeners.forEach((listener) => listener());
}

/** `useState` whose value outlives the dialog. The scope must not change while mounted. */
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
  const set: Dispatch<SetStateAction<T>> = (action) => {
    const next = typeof action === "function" ? (action as (previous: T) => T)(read()) : action;
    const { [field]: _, ...rest } = drafts.get(scope) ?? {};
    write(scope, Object.is(next, start) ? rest : { ...rest, [field]: next });
  };
  return [value, set];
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
      const { [field]: _, ...rest } = drafts.get(scope) ?? {};
      write(scope, Object.is(value, start) ? rest : { ...rest, [field]: value });
    },
  };
}

/** Whether the form opened on an earlier draft that is still there. */
export function useRestoredDraft(scope: string) {
  const [found] = useState(() => drafts.has(scope));
  const present = useSyncExternalStore(subscribe, () => drafts.has(scope));
  return found && present;
}
