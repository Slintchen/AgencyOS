import { contains, fits, type Box } from "../../editor";
import { inside, pawnPosition, same, type Point, type Scene } from "../../model";
import { activeRoom, type Project } from "../../scenes";
import { newId, variableRef, type Book, type Editor, type Script, type Trigger } from "../types";

type Zone = Extract<Trigger, { type: "enter_zone" }>;
const zone = (trigger: Trigger): trigger is Zone => trigger.type === "enter_zone";
const xy = ({ x, y }: Point) => ({ x, y });
export const singleCell = (point: Point): Box => ({ ...xy(point), width: 1, height: 1 });
export const eventCode = (index: number) => `E${String(index + 1).padStart(2, "0")}`;

// A pawn binding owns the pawn's current cell, not the position saved when it was created.
// A missing pawn is a broken reference, not an interaction left at its old location.
export function interaction(event: Script, map?: Scene, free = false) {
  const binding = event.binding;
  if (binding?.kind !== "interact") return;
  if (!binding.pawnId) return binding.point;
  const pawn = map?.pawns.find((p) => p.id === binding.pawnId);
  return pawn && pawnPosition(pawn, free);
}

export function eventsAt(book: Book, scene: string, map: Scene, point: Point) {
  return book.events.filter((event) => {
    const target = event.home === scene && interaction(event, map);
    return (
      (target && same(target, point)) ||
      event.triggers.some((t) => zone(t) && t.scene === scene && same(t, point))
    );
  });
}

function targetOf(event: Script, project: Project) {
  return interaction(event, project.rooms.find((r) => r.id === event.home)?.history.scene);
}

// Unbind only the matching cells. Keep steps, unrelated triggers, graph positions and ids intact.
function unbind(event: Script, project: Project, remove: (scene: string, p: Point) => boolean) {
  const triggers = event.triggers.filter((t) => !zone(t) || !remove(t.scene, t));
  const point = targetOf(event, project);
  const detach = point && remove(event.home, point);
  if (!detach && triggers.length === event.triggers.length) return event;
  if (!triggers.length) triggers.push({ id: event.triggers[0]?.id ?? newId(), type: "manual" });
  const next = { ...event, triggers };
  if (detach) delete next.binding;
  return next;
}

/** Shared by map tools and numeric/pawn fields in the inspector. A replacement is one undo. */
export function resolveBindings(
  book: Book,
  event: Script,
  project: Project,
  confirm = (message: string) => window.confirm(message),
): Book | undefined {
  const keys = new Set<string>();
  const key = (scene: string, p: Point) => `${scene}/${p.x},${p.y}`;
  const target = targetOf(event, project);
  if (target) keys.add(key(event.home, target));
  for (const t of event.triggers) if (zone(t)) keys.add(key(t.scene, t));
  const conflicts = new Set<string>();
  const events = book.events.map((other) => {
    if (other.id === event.id) return event;
    if (!keys.size) return other;
    return unbind(other, project, (scene, p) => {
      const cell = key(scene, p);
      if (!keys.has(cell)) return false;
      conflicts.add(cell);
      return true;
    });
  });
  if (
    conflicts.size &&
    !confirm(
      `将替换 ${conflicts.size} 个已有事件格的绑定，原事件蓝图会保留。失去全部触发格的事件将改为手动。是否替换？`,
    )
  )
    return;
  if (!events.includes(event)) events.push(event);
  return { ...book, events };
}

export function eraseCells(book: Book, project: Project, box: Box) {
  const events = book.events.map((event) =>
    unbind(event, project, (scene, p) => project.active === scene && contains(box, p)),
  );
  return events.some((event, i) => event !== book.events[i]) ? { ...book, events } : book;
}

export function paintable(event?: Script): event is Script {
  return (
    !!event &&
    (event.binding?.kind === "interact" ||
      (!event.binding &&
        (!event.triggers.length ||
          event.triggers.some(zone) ||
          (event.triggers.length === 1 && event.triggers[0].type === "manual"))))
  );
}

/** The trigger limit applies to the whole definition, including other scenes and trigger types. */
export function paintCells(event: Script, project: Project, box: Box): Script {
  const {
    id: scene,
    history: { scene: map },
  } = activeRoom(project);
  if (box.width < 1 || box.height < 1 || !fits(map, box)) throw Error("请在地图内绘制事件格");
  if (event.binding?.kind === "interact") {
    if (event.home !== scene || box.width * box.height !== 1)
      throw Error("交互事件只能绑定本场景的一个格子或棋子");
    const pawn = map.pawns.find((p) => same(p, box));
    return {
      ...event,
      binding: {
        kind: "interact",
        range: event.binding.range,
        point: xy(box),
        ...(pawn && { pawnId: pawn.id }),
      },
    };
  }
  if (!paintable(event)) throw Error("请选择踏入或交互事件后再绘制");
  const triggers =
    event.triggers.length === 1 && event.triggers[0].type === "manual" ? [] : [...event.triggers];
  for (let y = box.y; y < box.y + box.height; y++) {
    for (let x = box.x; x < box.x + box.width; x++) {
      if (triggers.some((t) => zone(t) && t.scene === scene && same(t, { x, y }))) continue;
      if (triggers.length >= 32) throw Error("每个事件最多 32 个触发器，请缩小选区");
      triggers.push({ type: "enter_zone", id: newId(), scene, x, y, radius: 0 });
    }
  }
  return triggers.length === event.triggers.length && triggers[0] === event.triggers[0]
    ? event
    : { ...event, triggers };
}

export function locate(editor: Editor, event: Script, paint = false) {
  editor.enter();
  editor.select({ eventId: event.id }, !paint);
  editor.setTool(paint ? "paint" : "select");
}

export function applyCells(editor: Editor, box: Box, event?: Script) {
  const { book, project } = editor;
  if (!event) {
    const next = eraseCells(book, project, box);
    if (next === book) return editor.notify("选区内没有事件格");
    editor.change(next);
    const manual = next.events.some(
      (item, i) =>
        item !== book.events[i] &&
        !item.binding &&
        item.triggers.length === 1 &&
        item.triggers[0].type === "manual",
    );
    editor.notify(manual ? "已擦除绑定，未绑定的事件已转为手动触发" : "已擦除事件格，保留原蓝图");
    return;
  }
  let updated: Script;
  try {
    updated = paintCells(event, project, box);
  } catch (error) {
    return editor.notify((error as Error).message);
  }
  if (updated === event) return;
  const next = resolveBindings(book, updated, project);
  if (next) editor.change(next, { eventId: event.id });
}

export const eventKinds = {
  enter_zone: "踏入事件格",
  interact: "主动交互",
  watch: "场外变量监听",
  manual: "手动触发",
  enter_scene: "进入场景",
  teleport: "传送",
  round: "指定回合",
} as const;
export type EventKind = keyof typeof eventKinds;

export function createEvent(
  editor: Editor,
  kind: EventKind,
  box?: Box,
  shortcut?: "area" | { pawnId: string },
) {
  const { book, project } = editor;
  if (book.events.length >= 128) return editor.notify("工程最多可添加 128 个事件");
  const home = project.active;
  if (kind === "interact" && !box) {
    editor.enter();
    editor.pick(home, (point) => createEvent(editor, kind, singleCell(point)));
    return;
  }
  const id = newId();
  const name =
    kind === "enter_zone" ? "踏入事件" : kind === "interact" ? "交互事件" : eventKinds[kind];
  let event: Script = {
    id: newId(),
    home,
    title: `${name} ${String(book.events.length + 1).padStart(2, "0")}`,
    audience: { kind: "scene", scene: home },
    once: kind !== "interact",
    steps: [],
    triggers: [],
  };
  switch (kind) {
    case "watch": {
      const variable =
        book.variables.find((v) => v.scene === home) ??
        book.variables.find((v) => v.scope === "global");
      if (!variable) {
        editor.notify("请先创建本场景或全局变量，再添加监听");
        editor.variables();
        return;
      }
      event.binding = {
        kind,
        condition: {
          op: "compare",
          comparator: "eq",
          ...variableRef(variable),
          value: variable.type === "boolean" ? !variable.initialValue : variable.initialValue,
        },
      };
      event.triggers.push({ id, type: "manual" });
      break;
    }
    case "interact":
    case "enter_zone":
      if (box) {
        if (kind === "interact") {
          event.binding = { kind, range: 1, point: xy(box) };
          event.triggers.push({ id, type: "manual" });
          const pawn = activeRoom(project).history.scene.pawns.find((p) =>
            typeof shortcut === "object" ? p.id === shortcut.pawnId : same(p, box),
          );
          if (pawn) event.binding.pawnId = pawn.id;
          if (pawn?.name) event.title = pawn.name;
        } else {
          try {
            event = paintCells(event, project, box);
          } catch (error) {
            return editor.notify((error as Error).message);
          }
        }
      }
      break;
    case "enter_scene":
      event.triggers.push({ id, type: kind, scene: home });
      break;
    case "round":
      event.triggers.push({ id, type: kind, round: 1 });
      break;
    default:
      event.triggers.push({ id, type: kind });
  }
  const next = resolveBindings(book, event, project);
  if (!next) return;
  if (shortcut) return editor.change(next, { eventId: event.id }, true);
  const painting = kind === "enter_zone" && !box;
  editor.enter();
  editor.change(next, { eventId: event.id });
  editor.setTool(painting ? "paint" : "select");
  if (painting) editor.notify("在地图上拖选事件格，每个事件最多 32 格");
}

export function bindArea(editor: Editor, box: Box): void {
  const { project, book } = editor;
  const map = activeRoom(project).history.scene;
  if (!fits(map, box) || box.width < 1 || box.height < 1) return editor.notify("请先框选地图区域");
  const bound = book.events.find((event) => {
    const points = event.triggers
      .filter(zone)
      .filter((t) => t.scene === project.active && contains(box, t));
    return new Set(points.map((p) => `${p.x},${p.y}`)).size === box.width * box.height;
  });
  if (bound) editor.select({ eventId: bound.id }, true);
  else createEvent(editor, "enter_zone", box, "area");
}

export function bindPawn(editor: Editor, id: string): void {
  const { project, book } = editor;
  const map = activeRoom(project).history.scene;
  const pawn = map.pawns.find((p) => p.id === id);
  if (!pawn || !inside(map, pawn)) return editor.notify("请先选择当前场景的棋子");
  const bound = book.events.find(
    (event) =>
      event.home === project.active &&
      event.binding?.kind === "interact" &&
      event.binding.pawnId === id,
  );
  if (bound) editor.select({ eventId: bound.id }, true);
  else createEvent(editor, "interact", singleCell(pawn), { pawnId: id });
}
