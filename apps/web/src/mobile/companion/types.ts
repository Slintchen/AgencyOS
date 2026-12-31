export const labels = {
  map: "沙盘",
  sheet: "角色",
  dice: "骰盘",
  clues: "线索",
  combat: "战斗",
  keeper: "主持",
} as const;

export type Mode = keyof typeof labels;
export const modes = Object.keys(labels) as Mode[];
