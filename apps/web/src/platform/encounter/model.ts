export type Seat = { id: string; name: string; npc: boolean };
export type Mode = "manual" | "npc";
export type Kind = "scene" | "intent" | "result";
type Placement = { id: string; x: number; y: number };
type Participant = Placement & { faction: string; surprised: boolean };
export type Fighter = Seat &
  Participant & {
    initiative: number;
    hp?: number;
    dead: boolean;
    disabled: boolean;
  };
export type Snapshot = {
  version: number;
  mode: Mode;
  round: number;
  current: string;
  reason: string;
  log: string[];
  fighters: Fighter[];
  roster: Seat[];
};
export type Command =
  | { op: "start"; mode: Mode; fighters: Participant[] }
  | { op: "next" | "exit" }
  | { op: "mode"; mode: Mode }
  | ({ op: "position" } & Placement)
  | { op: "narrate"; kind: Kind; text: string };
export type Send = (command: Command) => Promise<boolean>;
export type Cell = { x: string; y: string };
export type Row = Seat & Cell & { selected: boolean; faction: string; surprised: boolean };

// Keep the DM's tie-break order and partially typed coordinates, but only for current seats.
export function mergeRoster(roster: Seat[], previous: Row[]): Row[] {
  const seats = new Map(roster.map((seat) => [seat.id, seat]));
  const rows: Row[] = [];
  for (const row of previous) {
    const seat = seats.get(row.id);
    if (seat && seat.npc === row.npc) {
      rows.push({ ...row, ...seat });
      seats.delete(row.id);
    }
  }
  const taken = new Set(rows.map(({ x, y }) => `${Number(x)},${Number(y)}`));
  for (const seat of seats.values()) {
    const x = seat.npc ? "6" : "0";
    let y = 0;
    while (taken.has(`${x},${y}`) && y < 255) y++;
    taken.add(`${x},${y}`);
    rows.push({
      ...seat,
      selected: true,
      surprised: false,
      faction: seat.npc ? "敌方" : "冒险者",
      x,
      y: String(y),
    });
  }
  return rows;
}

export function position(cell: Cell, occupied: Placement[]) {
  const x = Number(cell.x);
  const y = Number(cell.y);
  if (![cell.x, cell.y].every((v) => /^\d{1,3}$/.test(v) && Number(v) <= 255))
    return "坐标须为 0–255 的整数";
  if (occupied.some((p) => p.x === x && p.y === y)) return `位置 (${x}, ${y}) 已被占用`;
  return { x, y };
}

export function participants(rows: Row[]): string | Participant[] {
  const selected = rows.filter((r) => r.selected);
  if (!selected.some((r) => !r.npc)) return "至少选择一名玩家参战。";
  if (selected.length > 40) return "最多可选 40 名参战者。";
  const fighters: Participant[] = [];
  for (const row of selected) {
    const faction = row.faction.trim();
    if (!faction || faction.length > 16) return `${row.name} 的阵营名称须为 1–16 字。`;
    const point = position(row, fighters);
    if (typeof point === "string") return `${row.name}：${point}。`;
    fighters.push({ id: row.id, faction, ...point, surprised: row.surprised });
  }
  if (new Set(fighters.map((f) => f.faction)).size < 2) return "请设置至少两个阵营。";
  return fighters;
}
