import { position, type Cell, type Snapshot } from "../model";

export type Summons = {
  summoners: string[];
  candidates: string[];
  active: {
    target: string;
    summoner: string;
    firstRound: number;
    lastRound: number;
    expired?: string;
  }[];
};
export type Legendary = {
  source: string;
  sourceVersion: number;
  ability: "bolt" | "rift";
  name: string;
  description: string;
  range: number;
  remaining: number;
  maximum: number;
  available: boolean;
  reason: string;
  targets: { id: string; cardVersion: number; feet: number }[];
};
export type Strategy = {
  options: { id: string; name: string; description: string }[];
  npcs: { id: string; cardVersion: number; strategy: string; decision?: string }[];
};
export const outcomes = { victory: "胜利", defeat: "失败", retreat: "撤退", other: "其他" };
export type Outcome = keyof typeof outcomes;
type Edition = "2014" | "2024";
export type Difficulty = {
  estimateKey: string;
  edition: Edition;
  partySize: number;
  enemies: number;
  baseXp: number;
  adjustedXp: number;
  multiplier: number;
  thresholds: { label: string; xp: number }[];
  rating: string;
  warnings: string[];
  canSettle: boolean;
  settled: boolean;
  ledger: {
    version: number;
    round: number;
    hostId: string;
    at: string;
    edition: Edition;
    outcome: Outcome;
    totalXp: number;
    partySize: number;
    perCharacter: number;
    remainder: number;
    recipients: string[];
    note: string;
    baseXp: number;
  }[];
};
export type Advanced = {
  summons?: Summons;
  legendary?: Legendary[];
  strategy?: Strategy;
  difficulty?: Difficulty;
};

type Target = { target: string; cardVersion: number };
export type AdvancedCommand =
  | (Target & {
      op: "summon";
      summoner: string;
      initiative: number;
      rounds: number;
      reason: string;
      x?: number;
      y?: number;
    })
  | (Target & { op: "releaseSummon"; dismiss: boolean; reason: string })
  | (Target & { op: "strategy"; strategy: string })
  | (Target & {
      op: "legendary";
      source: string;
      sourceVersion: number;
      ability: Legendary["ability"];
    })
  | {
      op: "settleXp";
      estimateKey: string;
      outcome: Outcome;
      totalXp: number;
      note: string;
      confirm: true;
    };

export type Preview = string | { summary: string; command: AdvancedCommand };
export function confirmationKey(s: Snapshot, preview: Exclude<Preview, string>) {
  return JSON.stringify([s.version, s.boardVersion, s.current, s.round, s.mode, s.paused, preview]);
}

export function pausedIssue(s: Snapshot) {
  if (!s.current) return "请先进入战斗。";
  if (!s.paused) return "请先暂停战斗。";
  return "";
}

export function summonPreview(
  s: Snapshot,
  draft: Cell & {
    target: string;
    summoner: string;
    initiative: string;
    rounds: string;
    reason: string;
  },
): Preview {
  const issue = pausedIssue(s) || s.boardIssue;
  if (issue) return issue;
  const options = s.advanced?.summons;
  const { target, summoner } = draft;
  const owner = s.fighters.find((f) => f.id === summoner);
  if (!owner || !options?.summoners.includes(summoner)) return "请选择可召唤的参战者。";
  const npc = s.roster.find((r) => r.id === target && r.npc);
  if (!npc || !options.candidates.includes(target) || s.fighters.some((f) => f.id === target))
    return "请选择已入桌、未参战的 NPC。";
  if (npc.cardVersion == null) return "缺少 NPC 卡版本，请重读。";
  if (s.fighters.length >= 40) return "参战人数已达 40 人上限。";
  const rounds = Number(draft.rounds);
  if (!/^\d{1,3}$/.test(draft.rounds) || rounds < 1 || rounds > 100)
    return "持续轮数须为 1–100 的整数。";
  if (!/^-?\d{1,3}$/.test(draft.initiative)) return "先攻须为 −999 至 999 的整数。";
  const initiative = Number(draft.initiative);
  const point = s.board ? npc.token : position(draft, s.fighters);
  if (typeof point === "string") return point;
  if (!point || (npc.token?.hidden && s.board)) return "请先在同场景放置并显示 NPC 棋子。";
  if (s.board) {
    const scene = s.roster.find((r) => r.id === summoner)?.token?.scene;
    if (scene && scene !== npc.token?.scene) return "召唤物与召唤者须在同一场景。";
    if (s.fighters.some((f) => f.x === point.x && f.y === point.y)) return "召唤位置已被占用。";
  }
  const reason = draft.reason.trim();
  if (!reason || reason.length > 240) return "请填写召唤原因（1–240 字）。";
  return {
    command: {
      op: "summon",
      target,
      cardVersion: npc.cardVersion,
      summoner,
      rounds,
      initiative,
      reason,
      ...(!s.board && { x: point.x, y: point.y }),
    },
    summary: `${owner.name} 召唤 ${npc.name} · ${owner.faction} · (${point.x}, ${point.y}) · 先攻 ${initiative} · 第 ${s.round + 1}–${s.round + rounds} 轮行动。原因：${reason}`,
  };
}

export function releasePreview(
  s: Snapshot,
  target: string,
  dismiss: boolean,
  text: string,
): Preview {
  const issue = pausedIssue(s);
  if (issue) return issue;
  const row = s.advanced?.summons?.active.find((a) => a.target === target);
  const npc = s.roster.find((r) => r.id === target && r.npc);
  if (!row || npc?.cardVersion == null) return "召唤记录或卡版本不可用，请重读。";
  const reason = text.trim();
  if (!reason || reason.length > 240) return "请填写解除原因（1–240 字）。";
  return {
    command: { op: "releaseSummon", target, cardVersion: npc.cardVersion, dismiss, reason },
    summary: `${npc.name} · ${dismiss ? "解散并退出本场战斗，不会离桌" : "解除绑定，作为普通 NPC 留在战斗中"}。原因：${reason}`,
  };
}

export function legendaryPreview(s: Snapshot, key: string, target: string): Preview {
  const action = s.advanced?.legendary?.find((a) => `${a.source}:${a.ability}` === key);
  if (s.boardIssue) return s.boardIssue;
  if (!s.current || s.paused || s.pendingTurn || s.mode !== "manual")
    return "须在手动模式下恢复战斗，在其他角色回合触发。";
  if (!action) return "请选择回合外动作。";
  const source = s.fighters.find((f) => f.id === action.source && f.npc);
  if (!source || source.id === s.current) return "只能在其他角色的回合使用。";
  if (!action.available || action.remaining < 1)
    return action.reason || "本轮额度不足或当前不可用。";
  const victim = s.fighters.find((f) => f.id === target);
  const option = action.targets.find((t) => t.id === target);
  if (!victim || !option || option.feet > action.range) return "请选择射程内的有效敌人。";
  const { ability, sourceVersion } = action;
  return {
    command: {
      op: "legendary",
      source: source.id,
      sourceVersion,
      ability,
      target,
      cardVersion: option.cardVersion,
    },
    summary: `${source.name} · ${action.name} → ${victim.name}（${option.feet} 尺）· 剩余 ${action.remaining}/${action.maximum}。${action.description}`,
  };
}

export function strategyPreview(s: Snapshot, target: string, strategy: string): Preview {
  const issue = pausedIssue(s);
  if (issue) return issue;
  const config = s.advanced?.strategy;
  const npc = config?.npcs.find((n) => n.id === target);
  const fighter = s.fighters.find((f) => f.id === target && f.npc);
  if (!npc || !fighter) return "请选择参战 NPC。";
  const option = config?.options.find((o) => o.id === strategy);
  if (!option || strategy === npc.strategy) return "请选择不同的选敌策略。";
  return {
    command: { op: "strategy", target, strategy, cardVersion: npc.cardVersion },
    summary: `${fighter.name} · 改为${option.name}。${option.description}`,
  };
}

export function rewardPreview(s: Snapshot, outcome: Outcome, xp: string, text: string): Preview {
  const data = s.advanced?.difficulty;
  if (s.current || !data?.canSettle || data.settled || !data.partySize)
    return "仅战斗结束后可结算，每场一次。";
  if (!data.estimateKey) return "缺少估算版本，请重读。";
  if (!/^\d{1,8}$/.test(xp)) return "总经验须为 0–99999999 的整数。";
  const totalXp = Number(xp);
  const note = text.trim();
  if (!note || note.length > 240) return "请填写结算说明（1–240 字）。";
  const size = data.partySize;
  const share = `${size} 人均分，每人 ${Math.floor(totalXp / size)} XP，余 ${totalXp % size} XP`;
  return {
    command: {
      op: "settleXp",
      estimateKey: data.estimateKey,
      outcome,
      totalXp,
      note,
      confirm: true,
    },
    summary: `${outcomes[outcome]} · 共 ${totalXp} XP · ${share}。${note}。仅记账，不写角色卡；本场不可重复结算。`,
  };
}
