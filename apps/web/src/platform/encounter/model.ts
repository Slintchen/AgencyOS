import type { Point } from "../tactical-map/model";
import type { Advanced, AdvancedCommand } from "./advanced/model";
import type { DmCommand, RulingRecord, RulingTarget } from "./dm/model";

type Token = Point & { scene: string; hidden: boolean };
export type Seat = { id: string; name: string; npc: boolean; token?: Token; cardVersion?: number };
export type Mode = "manual" | "npc";
export type Kind = "scene" | "intent" | "result";
type Placement = { id: string } & Point;
type Participant = { id: string; faction: string; surprised: boolean } & Partial<Point>;
export type Fighter = Seat &
  Participant & {
    initiative: number;
    firstRound?: number;
    rulingTarget?: RulingTarget;
    hp?: number;
    dead: boolean;
    disabled: boolean;
  };
export type SpellOption = {
  index: number;
  name: string;
  level: number;
  range: number;
  radius: number;
  shape?: "radius" | "cone" | "line" | "cube";
  area?: {
    damaging: boolean;
    previews: { target: string; affected: number[]; friendly: number[] }[];
  };
  rounds: number;
  target: "enemy" | "ally" | "self" | "any";
  timing: "action" | "bonus" | "reaction" | "free";
  description: string;
};
export type MonsterAction = {
  id: "multiattack" | "flame";
  name: string;
  range: number;
  available: boolean;
  description: string;
};
export type Turn = {
  actor: string;
  cardVersion: number;
  action: boolean;
  attack: boolean;
  bonus: boolean;
  reaction: boolean;
  weapon: { name: string; range: number };
  monsterActions?: MonsterAction[];
  targets: { id: string; feet: number }[];
  spells: SpellOption[];
  talents: { id: string; name: string; description: string; available: boolean }[];
  passives: string[];
  effects: string[];
};
export type Snapshot = {
  version: number;
  turn?: Turn;
  advanced?: Advanced;
  rulings?: RulingRecord[];
  rulingPending?: boolean;
  pendingTurn?: "next" | "round";
  board?: boolean;
  boardVersion?: number;
  boardIssue?: string;
  paused?: boolean;
  mode: Mode;
  round: number;
  current: string;
  reason: string;
  log: string[];
  fighters: Fighter[];
  roster: Seat[];
};
export type TurnCommand =
  | { op: "strike"; target: string }
  | { op: "monster"; ability: MonsterAction["id"]; target: string }
  | { op: "cast"; target: string; spell: number; slot: number }
  | { op: "talent"; talent: string };
export type Command =
  | TurnCommand
  | DmCommand
  | AdvancedCommand
  | { op: "start"; mode: Mode; fighters: Participant[] }
  | { op: "next" | "exit" }
  | { op: "mode"; mode: Mode }
  | { op: "pause"; paused: boolean; mode?: Mode }
  | ({ op: "position" } & Placement)
  | { op: "narrate"; kind: Kind; text: string };
export type Send = (command: Command) => Promise<boolean>;
export type Cell = { x: string; y: string };
export type Row = Seat & Cell & { selected: boolean; faction: string; surprised: boolean };

export function commandBody(snapshot: Snapshot, command: Command) {
  // A host POST is required to settle a pending patch. Re-pausing never resumes a turn.
  if (snapshot.rulingPending && !(command.op === "pause" && command.paused))
    throw new Error("裁定正在同步，请核对最新记录后再操作。");
  if (
    command.op === "strike" ||
    command.op === "cast" ||
    command.op === "talent" ||
    command.op === "monster"
  ) {
    const { turn, current, version, board, boardVersion } = snapshot;
    if (
      !turn ||
      !current ||
      turn.actor !== current ||
      snapshot.paused ||
      snapshot.pendingTurn ||
      snapshot.boardIssue ||
      (board && boardVersion == null)
    )
      throw new Error("回合已变化，请同步后再行动。");
    if (
      command.op === "monster" &&
      (snapshot.mode !== "manual" ||
        !snapshot.fighters.some((f) => f.id === current && f.npc) ||
        !turn.monsterActions?.some((item) => item.id === command.ability && item.available))
    )
      throw new Error("怪物动作已不可用，请重新选择。");
    return {
      ...command,
      version,
      actor: current,
      cardVersion: turn.cardVersion,
      ...(board && { boardVersion }),
    };
  }
  // Strict legacy endpoints reject extra fields. All new host decisions bind the board.
  const body = { ...command, version: snapshot.version };
  if (
    command.op === "exit" ||
    command.op === "position" ||
    command.op === "narrate" ||
    (command.op === "pause" && command.paused)
  )
    return body;
  if (
    !snapshot.board &&
    (command.op === "start" ||
      command.op === "next" ||
      command.op === "mode" ||
      command.op === "pause")
  )
    return body;
  if (snapshot.board && snapshot.boardVersion == null)
    throw new Error("沙盘版本缺失，请同步后再操作。");
  return snapshot.boardVersion == null ? body : { ...body, boardVersion: snapshot.boardVersion };
}

export function onBoard(seat: Seat) {
  return !!seat.token && !seat.token.hidden;
}

// Keep the DM's tie-break order and partially typed coordinates, but only for current seats.
export function mergeRoster(roster: Seat[], previous: Row[], board = false): Row[] {
  const seats = new Map(roster.map((seat) => [seat.id, seat]));
  const rows: Row[] = [];
  for (const row of previous) {
    const seat = seats.get(row.id);
    if (seat && seat.npc === row.npc) {
      // A token omitted from the latest poll has disappeared, even if the seat remains.
      rows.push({ ...row, ...seat, token: seat.token });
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
      selected: !board || onBoard(seat),
      surprised: false,
      faction: seat.npc ? "敌方" : "冒险者",
      x,
      y: String(y),
    });
  }
  return rows;
}

export function position(cell: Cell, occupied: Partial<Point>[]) {
  const x = Number(cell.x);
  const y = Number(cell.y);
  if (![cell.x, cell.y].every((v) => /^\d{1,3}$/.test(v) && Number(v) <= 255))
    return "坐标须为 0–255 的整数";
  if (occupied.some((p) => p.x === x && p.y === y)) return `位置 (${x}, ${y}) 已被占用`;
  return { x, y };
}

export function participants(rows: Row[], board = false): string | Participant[] {
  const selected = rows.filter((r) => r.selected);
  if (!selected.some((r) => !r.npc)) return "至少选择一名玩家参战。";
  if (selected.length > 40) return "最多可选 40 名参战者。";
  const fighters: Participant[] = [];
  const occupied = new Set<string>();
  for (const row of selected) {
    const faction = row.faction.trim();
    if (!faction || faction.length > 16) return `${row.name} 的阵营名称须为 1–16 字。`;
    const fighter = { id: row.id, faction, surprised: row.surprised };
    if (board) {
      const { token } = row;
      if (!token || token.hidden) return `${row.name}：请先在沙盘放置并显示棋子。`;
      if (token.scene !== selected[0].token?.scene) return "参战棋子必须在同一场景。";
      const key = `${token.x},${token.y}`;
      if (occupied.has(key)) return `${row.name}：请在沙盘移开重叠的棋子。`;
      occupied.add(key);
      fighters.push(fighter);
    } else {
      const point = position(row, fighters);
      if (typeof point === "string") return `${row.name}：${point}。`;
      fighters.push({ ...fighter, ...point });
    }
  }
  if (new Set(fighters.map((f) => f.faction)).size < 2) return "请设置至少两个阵营。";
  return fighters;
}
