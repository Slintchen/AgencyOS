import type { GenericTable } from "../types";

// Only the fields used by the map, also supplied by modules with their own table flow.
export type TacticalTable = Pick<
  GenericTable,
  "id" | "module" | "title" | "status" | "version" | "ruleSet"
> & {
  access: { host: boolean };
  players: { id: string; displayName: string }[];
};
export type MapRequest = { owner?: string; cardId?: string; settings?: boolean };

// Module-facing copy belongs to the room. The standalone map editor keeps its own vocabulary.
export function tacticalPresentation(moduleId?: string) {
  if (moduleId === "coc7") return { name: "调查沙盘", bind: "绑定棋子", pixel: false };
  return moduleId === "dice-chat"
    ? { name: "沙盘", bind: "绑定棋子", pixel: true }
    : { name: "战棋", bind: "绑定战棋", pixel: false };
}
