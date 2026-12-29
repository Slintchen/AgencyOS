import type { Fighter, MonsterAction, Snapshot, SpellOption, Turn, TurnCommand } from "../model";

export type Action = TurnCommand["op"];
export const actionNames = { strike: "攻击", cast: "施法", talent: "特性", monster: "怪物动作" };
export const times = { action: "动作", bonus: "附赠动作", reaction: "反应", free: "无需动作" };
export const aims = { enemy: "敌方", ally: "友方（含自身）", self: "自身", any: "任意阵营" };

// The roster includes noncombatants; only the server's visible target list grants a choice.
export function targets(fighters: Fighter[], turn: Turn) {
  const distances = new Map(turn.targets.map((entry) => [entry.id, entry.feet]));
  return fighters.flatMap((fighter, index) => {
    const feet = distances.get(fighter.id);
    if (fighter.dead || feet == null) return [];
    const who = fighter.id === turn.actor ? "自身" : fighter.faction;
    return [{ ...fighter, feet, label: `${index + 1}. ${fighter.name} · ${who} · ${feet} 尺` }];
  });
}

type Target = ReturnType<typeof targets>[number];
export function areaLabel(spell: SpellOption) {
  if (!spell.radius) return "";
  const size = `${spell.radius} 尺`;
  switch (spell.shape) {
    case "cone":
      return `锥形 · 长 ${size}（朝向目标）`;
    case "line":
      return `线形 · 长 ${size}、宽 5 尺（朝向目标）`;
    case "cube":
      return `立方体 · 边长 ${size}`;
    default:
      return `半径 ${size}`;
  }
}

// The server has the true geometry. Indices refer to visible turn targets, never the roster
// or initiative order. Show the same numbering as the target picker for namesakes.
export function areaPreview(spell: SpellOption, target: string, turn: Turn, options: Target[]) {
  const area = spell.area;
  const preview = area?.previews.find((p) => p.target === target);
  if (!area || !preview) return;
  const names = new Map(options.map((o) => [o.id, o.label]));
  const resolve = (index: number) => names.get(turn.targets[index]?.id);
  const affected = preview.affected.map(resolve);
  const friendly = preview.friendly.map(resolve);
  if (affected.includes(undefined) || friendly.includes(undefined)) return;
  return {
    affected: `预计影响 ${affected.length} 人：${affected.join("；") || "无"}`,
    warning: area.damaging && friendly.length ? `可能误伤：${friendly.join("；")}` : "",
  };
}

export function rangeIssue(
  actor: Fighter,
  target: Target,
  turn: Turn,
  spell?: SpellOption,
  monster?: MonsterAction,
) {
  if (spell?.area)
    return spell.area.previews.some((p) => p.target === target.id) ? "" : "不可选为范围中心";
  const ally = target.faction === actor.faction;
  const aim = spell?.target ?? "enemy";
  if (aim === "enemy" && ally) return "请选择敌方目标";
  if (aim === "ally" && !ally) return "请选择友方目标";
  if (aim === "self" && actor.id !== target.id) return "只能对自身施放";
  if (!spell && target.hp != null && target.hp <= 0) return "目标已倒地";
  const range = (spell ?? monster ?? turn.weapon).range;
  if (target.feet > range) return `超出射程 ${target.feet - range} 尺`;
  return "";
}

export function costIssue(turn: Turn, spell?: SpellOption) {
  if (!spell) return turn.attack ? "" : "本回合没有可用攻击";
  const time = spell.timing;
  return time !== "free" && !turn[time] ? `${times[time]}已用` : "";
}

export function canAct(snapshot: Snapshot) {
  const turn = snapshot.turn;
  if (
    !turn ||
    !snapshot.current ||
    turn.actor !== snapshot.current ||
    snapshot.paused ||
    snapshot.pendingTurn ||
    snapshot.rulingPending ||
    snapshot.boardIssue ||
    (snapshot.board && snapshot.boardVersion == null)
  )
    return;
  return snapshot.fighters.find(
    (f) =>
      f.id === turn.actor &&
      !f.dead &&
      !f.disabled &&
      (f.hp == null || f.hp > 0) &&
      (f.firstRound == null || f.firstRound <= snapshot.round),
  );
}

// Polls produce new object references even when nothing changed. A real change invalidates
// confirmation, even if the action still has the same numeric spell index or talent ID.
export function confirmationKey(snapshot: Snapshot, command: TurnCommand, summary: string) {
  return JSON.stringify([
    snapshot.version,
    snapshot.boardVersion,
    snapshot.round,
    snapshot.current,
    snapshot.turn?.cardVersion,
    command,
    summary,
  ]);
}
