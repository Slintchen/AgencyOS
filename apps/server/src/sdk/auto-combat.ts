/** A module supplies all rules, including the action type, targets and end conditions. */
export interface AutoCombatAdapter<State, Action> {
  running(state: State): boolean;
  /** A fresh working copy with the module's authoritative resources. */
  prepare(state: State): Promise<State>;
  /** Decide from this module's rules. Return null to wait for a human. */
  decide(draft: State): Action | null;
  apply(draft: State, action: Action): void | Promise<void>;
  /** Version-check each commit. The module persists a pause at the step limit. */
  save(previous: State, draft: State, kind: "auto" | "pause"): Promise<State>;
}

export type NpcLineCue = "opening" | "halfHp" | "down" | "heal" | "attack";
export type NpcLines = Record<NpcLineCue, string>;
export type AutoCombatLinePresets = readonly { name: string; lines: NpcLines }[];

/** Public examples only. Custom text belongs to the module's private NPC record. */
export const npcLinePresets: AutoCombatLinePresets = [
  {
    name: "沉着",
    lines: {
      opening: "到此为止吧。",
      halfHp: "还撑得住。",
      down: "剩下的……交给你了。",
      heal: "给我一点时间。",
      attack: "别想轻易通过这里！",
    },
  },
  {
    name: "张扬",
    lines: {
      opening: "总算轮到我登场了！",
      halfHp: "哈，这下有点意思了。",
      down: "不算……再来一次……",
      heal: "歇口气，好戏还在后头。",
      attack: "看好了！",
    },
  },
  {
    name: "胆怯",
    lines: {
      opening: "我、我可没想惹麻烦。",
      halfHp: "够了吧？我们可以谈谈……",
      down: "我不行了……",
      heal: "冷静，先把手稳住。",
      attack: "别过来！",
    },
  },
  { name: "沉默", lines: { opening: "", halfHp: "", down: "", heal: "", attack: "" } },
];

const stepLimit = 40;

/** No fallback policy: the platform only schedules and bounds module-defined steps. */
async function drain<State, Action>(
  initial: State,
  adapter: AutoCombatAdapter<State, Action>,
): Promise<State> {
  let state = initial;
  for (let i = 0; i < stepLimit && adapter.running(state); i++) {
    const draft = await adapter.prepare(state);
    const decision = adapter.decide(draft);
    if (decision === null) break;
    await adapter.apply(draft, decision);
    state = await adapter.save(state, draft, "auto");
    if (i + 1 === stepLimit && adapter.running(state)) {
      state = await adapter.save(state, structuredClone(state), "pause");
    }
  }
  return state;
}

function line(cue: NpcLineCue, overrides?: Partial<NpcLines>) {
  return overrides?.[cue] ?? npcLinePresets[0].lines[cue];
}
export const autoCombat = Object.freeze({ drain, line });
export type AutoCombat = typeof autoCombat;
