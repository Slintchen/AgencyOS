import {
  at,
  emptyScene,
  inside,
  point,
  same,
  surfaces,
  wallMask,
  type Scene,
  type Layer,
  type Point,
  type Portal,
  type Pawn,
  type LayerFlags,
} from "./model";
import { activeRoom, type Project } from "./scenes";

export type Box = Point & { width: number; height: number };
export const channels = [
  ...surfaces,
  "blocked",
  "pawns",
  "portals",
  "opaque",
  "secrets",
  "lights",
  "spawns",
] as const;
export type Channel = (typeof channels)[number];
export const channelNames: Record<Channel, string> = {
  ground: "地面",
  rugs: "铺饰",
  objects: "物件",
  props: "摆件",
  blocked: "阻挡",
  pawns: "棋子",
  portals: "传送点",
  opaque: "遮挡视线",
  secrets: "隐藏物件",
  lights: "光源",
  spawns: "集结点",
};
export function editable(c: Channel, locked: LayerFlags, hidden: LayerFlags) {
  return (
    !(surfaces as readonly string[]).includes(c) ||
    (!locked[c as keyof LayerFlags] && !hidden[c as keyof LayerFlags])
  );
}
export const bounds = (a: Point, b: Point): Box => ({
  x: Math.min(a.x, b.x),
  y: Math.min(a.y, b.y),
  width: Math.abs(a.x - b.x) + 1,
  height: Math.abs(a.y - b.y) + 1,
});
export const contains = (r: Box, p: Point) =>
  p.x >= r.x && p.y >= r.y && p.x < r.x + r.width && p.y < r.y + r.height;
export const fits = (m: Scene, r: Box) =>
  inside(m, r) && inside(m, { x: r.x + r.width - 1, y: r.y + r.height - 1 });
const shift = <T extends Point>(p: T, dx: number, dy: number): T => ({
  ...p,
  x: p.x + dx,
  y: p.y + dy,
});
export type Clip = {
  width: number;
  height: number;
  layers: Channel[];
  cells: Partial<Record<Layer | "opaque", number[]>>;
  autoWalls: boolean;
  secrets: Point[];
  lights: NonNullable<Scene["lights"]>;
  spawns: NonNullable<Scene["spawns"]>;
  pawns: Pawn[];
  portals: Portal[];
};
export function capture(m: Scene, r: Box, layers: Channel[]): Clip {
  if (!fits(m, r) || !layers.length) throw Error("请框选区域并勾选图层");
  const cells: Clip["cells"] = {};
  for (const layer of layers) {
    if (
      layer === "pawns" ||
      layer === "portals" ||
      layer === "secrets" ||
      layer === "lights" ||
      layer === "spawns"
    )
      continue;
    const source = m[layer] ?? wallMask(m);
    cells[layer] = Array.from(
      { length: r.width * r.height },
      (_, i) => source[at(m, r) + Math.floor(i / r.width) * m.width + (i % r.width)],
    );
  }
  const select = <T extends Point>(items: T[]) =>
    items.filter((p) => contains(r, p)).map((p) => shift(p, -r.x, -r.y));
  return {
    width: r.width,
    height: r.height,
    layers,
    cells,
    autoWalls: !m.opaque && layers.includes("objects"),
    secrets: layers.includes("secrets") ? select((m.secrets ?? []).map((i) => point(m, i))) : [],
    lights: layers.includes("lights") ? select(m.lights ?? []) : [],
    spawns: layers.includes("spawns") ? select(m.spawns ?? []) : [],
    pawns: layers.includes("pawns") ? select(m.pawns.filter((p) => !p.locked)) : [],
    portals: layers.includes("portals") ? select(m.portals ?? []) : [],
  };
}
export function eraseArea(m: Scene, r: Box, layers: Channel[]) {
  const result = { ...m };
  for (const layer of layers) {
    if (layer === "pawns") result.pawns = m.pawns.filter((p) => p.locked || !contains(r, p));
    else if (layer === "portals") result.portals = (m.portals ?? []).filter((p) => !contains(r, p));
    else if (layer === "lights") result.lights = m.lights?.filter((p) => !contains(r, p));
    else if (layer === "spawns") result.spawns = m.spawns?.filter((p) => !contains(r, p));
    else if (layer === "secrets")
      result.secrets = m.secrets?.filter((i) => !contains(r, point(m, i)));
    else if (layer === "opaque") {
      if (m.opaque || !layers.includes("objects"))
        result.opaque = (m.opaque ?? wallMask(m)).map((v, i) => (contains(r, point(m, i)) ? 0 : v));
    } else result[layer] = m[layer].map((value, i) => (contains(r, point(m, i)) ? 0 : value));
  }
  return result;
}
export function place(m: Scene, clip: Clip, to: Point, opaque: boolean, moving = false) {
  const r = { ...to, width: clip.width, height: clip.height };
  if (!fits(m, r)) throw Error("选区超出画布，请换个位置");
  const result = { ...m };
  for (const layer of [...surfaces, "blocked", "opaque"] as const) {
    if (layer === "opaque" && clip.autoWalls && !m.opaque) continue;
    const values = clip.cells[layer];
    if (!values) continue;
    const target = m[layer]?.slice() ?? wallMask(m);
    values.forEach((v, i) => {
      if (v || opaque) target[at(m, to) + Math.floor(i / r.width) * m.width + (i % r.width)] = v;
    });
    result[layer] = target;
  }
  const merge = <P extends Point>(old: P[], incoming: P[], max: number, label: string) => {
    const moved = incoming.map((p) => shift(p, to.x, to.y));
    const keep = old.filter((p) => (opaque ? !contains(r, p) : !moved.some((q) => same(q, p))));
    if (keep.length + moved.length > max) throw Error(`${label}超过场景上限 ${max}`);
    return [...keep, ...moved];
  };
  if (clip.layers.includes("lights") && (m.lights || clip.lights.length))
    result.lights = merge(m.lights ?? [], clip.lights, 64, "光源");
  if (clip.layers.includes("spawns") && (m.spawns || clip.spawns.length))
    result.spawns = merge(m.spawns ?? [], clip.spawns, 128, "集结点");
  if (clip.layers.includes("secrets") && (m.secrets || clip.secrets.length)) {
    const keep = (m.secrets ?? []).filter((i) => !opaque || !contains(r, point(m, i)));
    result.secrets = [
      ...new Set([...keep, ...clip.secrets.map((p) => at(m, shift(p, to.x, to.y)))]),
    ];
  }
  const pawns = clip.pawns.map((p) => shift(p, to.x, to.y));
  if (pawns.some((p) => m.pawns.some((q) => same(p, q)))) throw Error("落点已有棋子");
  if (pawns.length)
    result.pawns = m.pawns.concat(
      pawns.map((p) => (moving ? p : { ...p, id: crypto.randomUUID() })),
    );
  const portals = clip.portals.map((p) => shift(p, to.x, to.y));
  if (portals.some((p) => m.portals?.some((q) => same(p, q)))) throw Error("落点已有传送点");
  if (portals.length) result.portals = (m.portals ?? []).concat(portals);
  return result;
}
export function resizeScene(m: Scene, width: number, height: number, anchor: number) {
  const base = emptyScene(m.name, width, height);
  if (m.opaque) base.opaque = Array(width * height).fill(0);
  const dx = Math.trunc(((width - m.width) * (anchor % 3)) / 2),
    dy = Math.trunc(((height - m.height) * Math.floor(anchor / 3)) / 2);
  for (let i = 0; i < m.ground.length; i++) {
    const next = shift(point(m, i), dx, dy);
    if (!inside(base, next)) continue;
    if (base.opaque && m.opaque) base.opaque[at(base, next)] = m.opaque[i];
    for (const layer of [...surfaces, "blocked"] as const)
      base[layer][at(base, next)] = m[layer][i];
  }
  const rebase = <T extends Point>(a: T[]) =>
    a.map((p) => shift(p, dx, dy)).filter((p) => inside(base, p));
  return {
    ...m,
    ...base,
    origin: shift(m.origin ?? { x: 0, y: 0 }, dx, dy),
    pawns: rebase(m.pawns),
    portals: rebase(m.portals ?? []),
    ...(m.spawns ? { spawns: rebase(m.spawns) } : {}),
    ...(m.lights ? { lights: rebase(m.lights) } : {}),
    ...(m.secrets
      ? { secrets: rebase(m.secrets.map((i) => point(m, i))).map((p) => at(base, p)) }
      : {}),
  };
}
// Target coordinates stay relative to the original canvas even after expanding its top or left.
export const destination = (m: Scene, p: Point) => shift(p, m.origin?.x ?? 0, m.origin?.y ?? 0);
export const world = (m: Scene, p: Point) => shift(p, -(m.origin?.x ?? 0), -(m.origin?.y ?? 0));
export function brokenLanding(project: Project) {
  const scenes = new Map(project.rooms.map((r) => [r.id, r.history.scene]));
  for (const {
    history: { scene },
  } of project.rooms) {
    for (const link of scene.portals ?? []) {
      const target = scenes.get(link.target);
      if (!target || !inside(target, destination(target, link.to)))
        return scene.name + " · " + link.name;
    }
  }
}
export function travel(project: Project, portal: Portal, id: string) {
  const src = activeRoom(project),
    target = project.rooms.find((r) => r.id === portal.target);
  if (!target) throw Error("目标场景不存在");
  const from = src.run ?? src.history.scene;
  const pawn = from.pawns.find((p) => p.id === id);
  if (!pawn || pawn.locked || !same(pawn, portal)) throw Error("请将可移动的棋子放在入口上");
  const rest = { ...from, pawns: from.pawns.filter((p) => p.id !== id) };
  const scene = target === src ? rest : (target.run ?? target.history.scene);
  const pos = destination(scene, portal.to);
  if (
    !inside(scene, pos) ||
    (!target.free &&
      (scene.blocked[at(scene, pos)] || scene.pawns.some((p) => !p.hidden && same(p, pos))))
  )
    throw Error("出口在画布外、受阻或已被占用");
  const moved = {
    ...pawn,
    ...pos,
    id: scene.pawns.some((p) => p.id === id) ? crypto.randomUUID() : id,
    offset: undefined,
  };
  const arrival = { ...scene, pawns: [...scene.pawns, moved] };
  return {
    id: moved.id,
    project: {
      ...project,
      active: target.id,
      rooms: project.rooms.map((r) =>
        r === target ? { ...r, run: arrival } : r === src ? { ...r, run: rest } : r,
      ),
    },
  };
}
