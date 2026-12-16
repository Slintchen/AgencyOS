import type { RulesModule } from "./types";

/** 1.19 servers resolve each switch; earlier servers only exposed the flat fields. */
export function tableFeatures(module: RulesModule | undefined) {
  if (!module || module.state !== "running")
    return {
      chat: false,
      board: false,
      rulebooks: false,
      autoCombat: false,
      tacticalMap: false,
      sceneChat: false,
    };
  const { tables } = module;
  return {
    sceneChat: false,
    ...(tables.features ?? {
      chat: tables.chat,
      board: !!tables.board,
      rulebooks: !!tables.rulebooks,
      autoCombat: module.capabilities.includes("coc7.combat-v1"),
      tacticalMap: false,
    }),
  };
}
