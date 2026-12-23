import type { Project } from "../../scenes";
import type { Book } from "../types";
import { walkTree } from "./tree";

// A pawn ID is unique per room, not per project. Prefer the explicitly specified
// room for moves, then the event's home, then a single unambiguous match.
export function indexProject(project: Project) {
  const rooms = new Map(project.rooms.map((room) => [room.id, room]));
  const owners = new Map<string, Set<string>>();
  // An arrival group follows players across rooms, with no home-room preference.
  const playerIds = new Set<string>();
  for (const room of rooms.values()) {
    for (const pawn of room.history.scene.pawns) {
      const ids = owners.get(pawn.id) ?? new Set<string>();
      if (pawn.player && !ids.size) playerIds.add(pawn.id);
      else playerIds.delete(pawn.id);
      ids.add(room.id);
      owners.set(pawn.id, ids);
    }
  }
  function owner(home: string, pawn: string, scene?: string) {
    const ids = owners.get(pawn);
    if (scene !== undefined && ids?.has(scene)) return scene;
    if (ids?.has(home)) return home;
    if (ids && ids.size > 1) return null;
    return ids?.values().next().value;
  }
  return { rooms, owner, playerIds };
}

export function sceneInUse(book: Book, scene: string, project?: Project): boolean {
  if (book.variables.some((v) => v.scene === scene)) return true;
  const index = project && indexProject(project);
  return book.events.some((event) => {
    const fromScene = (id: string) => index?.owner(event.home, id) === scene;
    if (
      event.home === scene ||
      ("scene" in event.audience && event.audience.scene === scene) ||
      event.triggers.some(
        (t) =>
          ("scene" in t && t.scene === scene) ||
          (t.type === "enter_scene" && t.ids?.some(fromScene)),
      ) ||
      (event.binding?.kind === "watch" && event.binding.condition.scene === scene)
    )
      return true;
    let used = false;
    walkTree(event, "", () => {}, {
      condition(c) {
        if ("scene" in c && c.scene === scene) used = true;
      },
      step(step) {
        if (step.kind === "variable" && step.scene === scene) used = true;
        if (step.kind !== "tactical_action") return;
        const a = step.action;
        if (
          ("scene" in a && a.scene === scene) ||
          ("id" in a &&
            index?.owner(event.home, a.id, a.op === "move" ? a.scene : undefined) === scene) ||
          (a.op === "transfer" && a.ids.some(fromScene))
        )
          used = true;
      },
    });
    return used;
  });
}
