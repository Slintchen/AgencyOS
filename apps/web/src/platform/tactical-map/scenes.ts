import {
  change,
  restoreScene,
  startHistory,
  type LayerFlags,
  type Scene,
  type Timeline,
} from "./model";
import type { Book } from "./events/types";
import { parseBook, sceneInUse } from "./events/validation";
import { gridLayout } from "./background";

export type Room = {
  id: string;
  history: Timeline;
  run: Scene | null;
  free: boolean;
  locked: LayerFlags;
  hidden: LayerFlags;
};
export type Project = { active: string; rooms: Room[]; book?: Book };
export const makeRoom = (scene: Scene, id: string): Room => ({
  id,
  history: startHistory(scene),
  run: null,
  free: false,
  hidden: {},
  locked: {},
});
export function activeRoom(project: Project) {
  return project.rooms.find((r) => r.id === project.active)!;
}
export function updateRoom(project: Project, id: string, patch: (room: Room) => Room): Project {
  return { ...project, rooms: project.rooms.map((r) => (r.id === id ? patch(r) : r)) };
}
export function editRoom(project: Project, id: string, next: Scene | "undo" | "redo") {
  return updateRoom(project, id, (r) => {
    const history = change(r.history, next);
    return history === r.history ? r : { ...r, history, run: null };
  });
}
export function addRoom(project: Project, scene: Scene, id: string): Project {
  const names = new Set(project.rooms.map((r) => r.history.scene.name));
  let name = scene.name;
  for (let i = 2; names.has(name); i++) name = `${scene.name.slice(0, 16)} ${i}`;
  return { ...project, active: id, rooms: [...project.rooms, makeRoom({ ...scene, name }, id)] };
}
export function removeCurrent(project: Project): Project {
  if (project.rooms.length <= 1) return project;
  if (project.book && sceneInUse(project.book, project.active, project)) return project;
  const index = project.rooms.findIndex((r) => r.id === project.active);
  const clean = (m: Scene): Scene =>
    m.portals?.some((p) => p.target === project.active)
      ? { ...m, portals: m.portals.filter((p) => p.target !== project.active) }
      : m;
  const rooms = project.rooms
    .filter((r) => r.id !== project.active)
    .map((r) => ({
      ...r,
      run: null,
      history: {
        scene: clean(r.history.scene),
        past: r.history.past.map(clean),
        future: r.history.future.map(clean),
      },
    }));
  return { ...project, active: rooms[Math.max(0, index - 1)].id, rooms };
}
// A missing owner makes an event unreachable in the editor. Other scene references
// can be repaired in the inspector, so do not reject unfinished work on reload.
function storedBook(raw: unknown, rooms: Room[]) {
  if (raw === undefined) return {};
  const book = parseBook(raw);
  const ids = new Set(rooms.map((room) => room.id));
  if (book.events.some((event) => !ids.has(event.home))) throw Error("事件所属场景不存在");
  return { book };
}
// Never persist rehearsal positions, transient layer visibility or undo stacks.
export function serializeProject({ active, rooms, book }: Project) {
  return {
    active,
    ...storedBook(book, rooms),
    scenes: rooms.map(({ id, history, locked, free }) => ({
      id,
      scene: history.scene,
      locked,
      free,
    })),
  };
}
function loadScene(scene: Scene) {
  const bg = scene.background;
  if (bg !== undefined) {
    if (!bg || !Number.isFinite(bg.zoom) || bg.zoom <= 0 || bg.zoom > 10)
      throw Error("底图缩放无效");
    gridLayout(bg);
  }
  return restoreScene(scene);
}

export function restoreProject(data: {
  active?: string;
  scenes?: { id: string; scene: Scene; locked?: LayerFlags; free?: boolean }[];
  scene?: Scene;
  book?: unknown;
}): Project {
  if (!data.scenes?.length) {
    if (!data.scene) throw Error("草稿缺少场景");
    const rooms = [makeRoom(loadScene(data.scene), "first")];
    return { active: "first", rooms, ...storedBook(data.book, rooms) };
  }
  const rooms = data.scenes.map(({ id, scene, locked, free }) => ({
    ...makeRoom(loadScene(scene), id),
    free: free === true,
    locked: locked ?? {},
  }));
  if (new Set(rooms.map((r) => r.id)).size !== rooms.length) throw Error("重复场景");
  return {
    active: rooms.find((r) => r.id === data.active)?.id ?? rooms[0].id,
    rooms,
    ...storedBook(data.book, rooms),
  };
}
