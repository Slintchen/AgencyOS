import { at, type Point } from "./model";
import type { LiveScene } from "./live";
import { byColor, spawnGroups } from "./spawnGroups";

/** One line of a menu: an action or a submenu. */
export type MenuEntry = {
  label: string;
  /** Runs it. The menu closes first. */
  run?: () => void;
  /** Opens a submenu instead. */
  items?: MenuItem[];
  disabled?: boolean;
  /** Marks what the cell has now. */
  checked?: boolean;
  /** A colour square before the label. */
  swatch?: string;
  /** Quiet text at the end of the line. */
  hint?: string;
};
/** "-" is a separator. */
export type MenuItem = MenuEntry | "-";

type Box = { left: number; top: number; right: number; bottom: number };
type Size = { width: number; height: number };

/**
 * Where a menu of `size` goes beside `anchor`: right of it and down from its top, flipped to
 * the left or upwards where `view` has no room, and never past the view's edges.
 */
export function place(anchor: Box, size: Size, view: Size, margin = 4) {
  const left =
    anchor.right + size.width <= view.width - margin ? anchor.right : anchor.left - size.width;
  const top =
    anchor.top + size.height <= view.height - margin ? anchor.top : anchor.bottom - size.height;
  return {
    left: Math.max(margin, Math.min(left, view.width - margin - size.width)),
    top: Math.max(margin, Math.min(top, view.height - margin - size.height)),
  };
}

/** The next line to focus from `from`, going `by`, past separators and disabled lines. -1 if none. */
export function step(items: MenuItem[], from: number, by: 1 | -1) {
  const n = items.length;
  for (let k = 1; k <= n; k++) {
    const i = (((from + by * k) % n) + n) % n;
    const item = items[i];
    if (item !== "-" && !item.disabled) return i;
  }
  return -1;
}

/** Props a host can put on a cell for the moment, by tile. */
export const cellProps = [
  [20, "宝箱"],
  [19, "木桶"],
  [21, "盆栽"],
  [24, "台灯"],
  [38, "木箱"],
  [50, "风景画"],
] as const;
const radii = [2, 4, 6, 9, 12];

export type CellField = "light" | "group";
export type CellAction = (kind: string, patch?: Record<string, unknown>) => void;

/** What a host has set on one cell. */
export function cellState(scene: LiveScene, p: Point) {
  const i = at(scene, p);
  const here = (q: Point) => q.x === p.x && q.y === p.y;
  return {
    hidden: !!scene.secrets?.includes(i),
    wall: !!scene.opaque?.[i],
    lamp: scene.lights?.find(here),
    spawn: scene.spawns?.find(here),
    shown: scene.privateItems?.find((v) => v.i === i)?.users ?? [],
  };
}

/**
 * The host's right-click menu for a cell. `cell` sends a cell action, `more` opens the cell's
 * full settings (with the field to start in), and `current` is the rally group to offer when the
 * scene does not have it yet.
 */
export function cellMenu({
  scene,
  point,
  players,
  colors,
  current,
  cell,
  remember,
  more,
}: {
  scene: LiveScene;
  point: Point;
  players: { id: string; displayName: string }[];
  colors?: ReadonlyMap<string, string>;
  current: string;
  cell: CellAction;
  remember: (group: string) => void;
  more: (field?: CellField) => void;
}): MenuItem[] {
  const { hidden, wall, lamp, spawn, shown } = cellState(scene, point);
  const groups = byColor(spawnGroups(scene.spawns), colors ?? new Map());
  if (current && !groups.some((g) => g.name === current)) groups.push({ name: current, count: 0 });
  return [
    {
      label: hidden ? "向全员揭示物件" : "隐藏物件和摆件",
      run: () => cell(hidden ? "reveal" : "hide"),
    },
    {
      label: "仅向某位玩家揭示",
      disabled: !players.length,
      items: players.map((u) => ({
        label: u.displayName,
        checked: shown.includes(u.id),
        disabled: shown.includes(u.id),
        run: () => cell("private", { user: u.id }),
      })),
    },
    { label: wall ? "允许视线穿过" : "遮挡视线", run: () => cell(wall ? "passage" : "wall") },
    "-",
    {
      label: "临时摆放",
      items: [
        ...cellProps.map(([tile, label]) => ({ label, run: () => cell("prop", { tile }) })),
        "-",
        { label: "移除摆件", run: () => cell("prop", { tile: 0 }) },
      ],
    },
    {
      label: "光源",
      hint: lamp && `${lamp.range} 格`,
      items: [
        ...radii.map((range) => ({
          label: `半径 ${range} 格`,
          checked: lamp?.range === range,
          disabled: lamp?.range === range,
          run: () => cell("light", { range }),
        })),
        { label: "其他半径…", run: () => more("light") },
        ...(lamp ? ["-" as const, { label: "移除光源", run: () => cell("removeLight") }] : []),
      ],
    },
    "-",
    {
      label: "集结点",
      hint: spawn?.group,
      items: [
        ...groups.map((g) => ({
          label: g.name,
          swatch: colors?.get(g.name),
          hint: g.count ? `${g.count} 个` : "新",
          checked: spawn?.group === g.name,
          disabled: spawn?.group === g.name,
          run: () => {
            remember(g.name);
            cell("spawn", { group: g.name });
          },
        })),
        { label: "新分组…", run: () => more("group") },
        ...(spawn ? ["-" as const, { label: "移除集结点", run: () => cell("removeSpawn") }] : []),
      ],
    },
    "-",
    { label: "场景格设置…", run: () => more() },
  ];
}
