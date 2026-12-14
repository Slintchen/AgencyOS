import type { Point, Scene } from "./model";

type Spawns = NonNullable<Scene["spawns"]>;

/** Rally point group colours. The first one is the original marker blue. */
export const spawnPalette = [
  "#87c7ff",
  "#ffb35c",
  "#c49bff",
  "#7fe08f",
  "#ff8fb3",
  "#f2dc5d",
  "#5fdbd8",
  "#ff9078",
];

export type SpawnGroup = { name: string; count: number };

/** Groups in the order they first appear on the map. A group with no points yet (`pending`) goes last. */
export function spawnGroups(spawns: Scene["spawns"], pending?: string): SpawnGroup[] {
  const counts = new Map<string, number>();
  for (const p of spawns ?? []) counts.set(p.group, (counts.get(p.group) ?? 0) + 1);
  if (pending && !counts.has(pending)) counts.set(pending, 0);
  return [...counts].map(([name, count]) => ({ name, count }));
}

/**
 * Hands out group colours and remembers them, so a group keeps its colour while points
 * are added, moved to another group or removed. A group that is gone frees its colour.
 * Freed colours are handed out again lowest first, so a renamed group keeps its colour
 * and a group brought back by undo usually gets its old one. The map lists groups in
 * the order of their colours.
 */
export function spawnColorBook() {
  const book = new Map<string, number>();
  return (names: string[]): ReadonlyMap<string, string> => {
    for (const name of [...book.keys()]) if (!names.includes(name)) book.delete(name);
    for (const name of names) {
      if (book.has(name)) continue;
      const used = new Set(book.values());
      let i = 0;
      while (used.has(i)) i++;
      book.set(name, i);
    }
    // In the order colours were handed out, so a list built from this does not jump around.
    return new Map(
      names
        .slice()
        .sort((a, b) => book.get(a)! - book.get(b)!)
        .map((n) => [n, spawnPalette[book.get(n)! % spawnPalette.length]]),
    );
  };
}

/** Sorts groups by the order of their colours, which stays put while points move between groups. */
export function byColor(groups: SpawnGroup[], colors: ReadonlyMap<string, string>) {
  const order = [...colors.keys()];
  return groups.sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name));
}

/**
 * One colour book per scene. Each scene's groups keep their colours while the page stays
 * open, and a scene opened afresh colours its groups in first-seen order, so the map
 * editor and the table room show a scene in the same colours.
 */
export function sceneSpawnColors() {
  const books = new Map<string, ReturnType<typeof spawnColorBook>>();
  return (scene: string, spawns: Scene["spawns"], pending?: string) => {
    let book = books.get(scene);
    if (!book) books.set(scene, (book = spawnColorBook()));
    return book(spawnGroups(spawns, pending).map((g) => g.name));
  };
}

/**
 * Puts a rally point of `group` on a cell, or removes the point there. A point that is
 * already on the cell keeps its place in the list and only changes group, so the other
 * groups keep their colours. Returns null when nothing would change.
 */
export function placeSpawn(
  spawns: Scene["spawns"],
  p: Point,
  group: string,
  remove: boolean,
): Spawns | null {
  const list = spawns ?? [];
  const hit = list.findIndex((l) => l.x === p.x && l.y === p.y);
  if (remove) return hit < 0 ? null : list.filter((_, i) => i !== hit);
  if (hit >= 0)
    return list[hit].group === group ? null : list.map((l, i) => (i === hit ? { ...l, group } : l));
  return [...list, { x: p.x, y: p.y, group }];
}
