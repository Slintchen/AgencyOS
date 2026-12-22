import { activeRoom, editRoom, removeCurrent, type Project } from "../scenes";
import type { Point, Scene } from "../model";
import type { Book, Step } from "./types";
import { sceneInUse } from "./validation";

// Keep the native room timelines (also consulted by the asset manager). A small project-wide
// journal records their order relative to edits to the shared event and variable definitions.
type Entry = { room: string; map: boolean; before?: Book; after?: Book };
export type Journal = { project: Project; past: Entry[]; future: Entry[] };
export function startJournal(project: Project): Journal {
  return { project, past: [], future: [] };
}

// Native timelines also keep sheets alive. Trim only entries that can no longer be
// reached through the global journal, including edits discarded by a new branch.
function alignTimelines({ project, past, future }: Journal): Journal {
  const count = (entries: Entry[]) => {
    const sizes = new Map<string, number>();
    for (const { room, map } of entries) if (map) sizes.set(room, (sizes.get(room) ?? 0) + 1);
    return sizes;
  };
  const before = count(past),
    after = count(future);
  const rooms = project.rooms.map((room) => {
    const { history } = room;
    const start = history.past.length - (before.get(room.id) ?? 0);
    const end = after.get(room.id) ?? 0;
    if (!start && end === history.future.length) return room;
    return {
      ...room,
      history: {
        ...history,
        past: history.past.slice(start),
        future: history.future.slice(0, end),
      },
    };
  });
  return { project: { ...project, rooms }, past, future };
}

export function deleteActiveRoom(journal: Journal): Journal {
  const { project, past, future } = journal;
  const next = removeCurrent(project);
  if (next === project) return journal;
  const removed = project.active;
  // Do not let undo restore an orphaned event, variable, or cross-room reference.
  // A formerly linked book is a boundary; edits to an unrelated room are not.
  const checked = new Map<Book, boolean>();
  function usesRemoved(book?: Book) {
    if (!book) return false;
    if (!checked.has(book)) checked.set(book, sceneInUse(book, removed, project));
    return checked.get(book);
  }
  const keep = (entries: Entry[]) =>
    entries.flatMap((entry) => {
      if (entry.room !== removed) return [entry];
      return entry.map ? [] : [{ ...entry, room: next.active }];
    });
  let start = past.length;
  while (start && !usesRemoved(past[start - 1].before)) start--;
  const end = future.findIndex((entry) => usesRemoved(entry.after));
  return alignTimelines({
    project: next,
    past: keep(past.slice(start)),
    future: keep(end < 0 ? future : future.slice(0, end)),
  });
}

// A resize anchored on the right/bottom moves tiles, including targets in other scripts. Keep
// cropped positions as diagnostics, never silently move an event onto a different valid tile.
function rebase(book: Book, room: string, from: Scene, to: Scene): Book {
  const dx = (to.origin?.x ?? 0) - (from.origin?.x ?? 0);
  const dy = (to.origin?.y ?? 0) - (from.origin?.y ?? 0);
  if (!dx && !dy) return book;
  const shift = <T extends Point>(p: T) => ({ ...p, x: p.x + dx, y: p.y + dy });
  function step(s: Step): Step {
    if (s.kind === "condition") {
      return {
        ...s,
        branches: s.branches.map((b) => ({ ...b, steps: b.steps.map(step) })),
        ...(s.else && { else: { ...s.else, steps: s.else.steps.map(step) } }),
      };
    }
    if (s.kind !== "tactical_action") return s;
    const a = s.action;
    return (a.op === "cell" || a.op === "move") && a.scene === room
      ? { ...s, action: shift(a) }
      : s;
  }
  return {
    ...book,
    events: book.events.map((e) => ({
      ...e,
      ...(e.binding?.kind === "interact" &&
        e.home === room && {
          binding: { ...e.binding, point: shift(e.binding.point) },
        }),
      audience:
        e.audience.kind === "witnesses" && e.audience.scene === room
          ? shift(e.audience)
          : e.audience,
      triggers: e.triggers.map((t) => (t.type === "enter_zone" && t.scene === room ? shift(t) : t)),
      steps: e.steps.map(step),
    })),
  };
}

export function record(journal: Journal, change: Scene | Book): Journal {
  const { project, past, future } = journal;
  const room = activeRoom(project);
  const map = "ground" in change;
  if (change === (map ? room.history.scene : project.book)) return journal;
  const next = map ? editRoom(project, room.id, change) : { ...project, book: change };
  if (map && project.book) next.book = rebase(project.book, room.id, room.history.scene, change);
  const entry = { room: room.id, map, before: project.book, after: next.book };
  const updated = { project: next, past: [...past.slice(-59), entry], future: [] };
  return future.length || past.length >= 60 ? alignTimelines(updated) : updated;
}

export function stepHistory(journal: Journal, direction: "undo" | "redo"): Journal {
  const { project, past, future } = journal;
  const undo = direction === "undo";
  const entry = undo ? past.at(-1) : future[0];
  if (!entry) return journal;
  const next = entry.map ? editRoom(project, entry.room, direction) : project;
  return {
    project: { ...next, active: entry.room, book: undo ? entry.before : entry.after },
    past: undo ? past.slice(0, -1) : [...past, entry],
    future: undo ? [entry, ...future] : future.slice(1),
  };
}
