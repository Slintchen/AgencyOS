import { position, type Cell, type Snapshot } from "../model";

export const conditions = {
  blinded: "目盲",
  charmed: "魅惑",
  deafened: "耳聋",
  frightened: "恐慌",
  grappled: "被擒抱",
  incapacitated: "失能",
  invisible: "隐形",
  paralyzed: "麻痹",
  petrified: "石化",
  poisoned: "中毒",
  prone: "倒地",
  restrained: "束缚",
  stunned: "震慑",
  unconscious: "昏迷",
  other: "其他",
};
type Condition = keyof typeof conditions;
export type RulingTarget = {
  cardVersion: number;
  hpMax: number;
  tempHp: number;
  conditions: { id: string; kind: Condition }[];
};
export type RulingRecord = {
  version: number;
  round: number;
  hostId: string;
  target: string;
  reason: string;
  summary: string;
  at: string;
  status: "applied" | "conflict";
};
type Change =
  | { kind: "hp" | "tempHp" | "initiative"; value: number }
  | { kind: "faction"; value: string }
  | { kind: "addCondition"; condition: Condition }
  | { kind: "removeCondition"; rowId: string };
export type DmCommand = { target: string; cardVersion: number; reason: string } & (
  | { op: "rule"; change: Change }
  | { op: "withdraw" }
  | { op: "reinforce"; faction: string; initiative: number; x?: number; y?: number }
);
export type Access = { ruling: boolean; roster: boolean };
export type Operation = Change["kind"] | "reinforce" | "withdraw";
export type Draft = Cell & { value: string; faction: string; reason: string };

export function candidates(s: Snapshot, access: Access, op: Operation) {
  if (!s.current || !s.paused || s.rulingPending || (s.board && s.boardVersion == null)) return [];
  if (op === "reinforce" || op === "withdraw") {
    if (!access.roster) return [];
    return s.roster.filter(
      (seat) =>
        seat.cardVersion != null &&
        s.fighters.some((f) => f.id === seat.id) === (op === "withdraw"),
    );
  }
  return access.ruling ? s.fighters.filter((f) => f.rulingTarget?.cardVersion != null) : [];
}

function score(text: string) {
  return /^[-+]?\d+$/.test(text) && Math.abs(Number(text)) <= 999 ? Number(text) : undefined;
}

const scoreHint = "先攻须为 −999 至 999 的整数。";
const factionHint = "阵营名称须为 1–16 字。";

// Rule targets and roster changes deliberately use different private projections.
export function dmCommand(
  s: Snapshot,
  access: Access,
  op: Operation,
  target: string,
  draft: Draft,
): DmCommand | string {
  const seat = candidates(s, access, op).find((row) => row.id === target);
  if (!seat) return "请从最新名单中选择对象。";
  const reason = draft.reason.trim();
  const value = draft.value.trim();
  const fighter = s.fighters.find((f) => f.id === target);
  if (!reason || reason.length > 240) return "请填写 1–240 字的私有理由。";
  if (op === "reinforce" || op === "withdraw") {
    if (seat.cardVersion == null) return "请同步参战名单。";
    const base = { target, cardVersion: seat.cardVersion, reason };
    if (op === "withdraw") {
      if (!s.fighters.some((f) => !f.npc && f.id !== target))
        return "最后一名玩家不能退场，请直接结束战斗。";
      return { ...base, op };
    }
    if (s.fighters.length >= 40) return "参战者已满 40 人。";
    const faction = draft.faction.trim();
    if (!faction || faction.length > 16) return factionHint;
    const initiative = score(value);
    if (initiative == null) return scoreHint;
    if (s.board) {
      if (s.boardIssue) return s.boardIssue;
      const token = seat.token;
      if (!token || token.hidden) return "请先在沙盘放置并公开增援棋子。";
      const scene = s.roster.find((row) => row.id === s.current)?.token?.scene;
      if (token.scene !== scene) return "增援棋子须与参战者在同一场景。";
      if (s.fighters.some((f) => f.x === token.x && f.y === token.y))
        return "请在沙盘移开重叠的棋子。";
      return { ...base, op, initiative, faction };
    }
    const point = position(draft, s.fighters);
    return typeof point === "string" ? point : { ...base, op, initiative, faction, ...point };
  }
  const info = fighter?.rulingTarget;
  if (!fighter || !info) return "请同步裁定对象。";
  const rule = (change: Change): DmCommand => ({
    op: "rule",
    target,
    reason,
    cardVersion: info.cardVersion,
    change,
  });
  const same = "裁定前后没有变化。";
  switch (op) {
    case "hp":
    case "tempHp": {
      if (op === "hp" && fighter.dead) return "请先在角色卡上裁定复活。";
      const max = op === "hp" ? Math.min(99999, info.hpMax) : 99999;
      if (!/^\d+$/.test(value) || Number(value) > max) return `最终值须为 0–${max} 的整数。`;
      if (Number(value) === (op === "hp" ? fighter.hp : info.tempHp)) return same;
      return rule({ kind: op, value: Number(value) });
    }
    case "initiative": {
      const initiative = score(value);
      if (initiative == null) return scoreHint;
      return initiative === fighter.initiative ? same : rule({ kind: op, value: initiative });
    }
    case "faction":
      if (!value || value.length > 16) return factionHint;
      return fighter.faction === value ? same : rule({ kind: op, value });
    case "addCondition":
      if (info.conditions.length >= 40) return "附加状态已满，请先解除过期状态。";
      return Object.prototype.hasOwnProperty.call(conditions, value)
        ? rule({ kind: op, condition: value as Condition })
        : "请选择要添加的状态。";
    case "removeCondition":
      return info.conditions.some((row) => row.id === value)
        ? rule({ kind: op, rowId: value })
        : "请选择要解除的状态行。";
  }
}
