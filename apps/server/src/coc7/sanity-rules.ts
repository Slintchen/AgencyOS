import type { Card } from "./api.js";
import type {
  MadnessCommand,
  SanityResult,
  SanitySnapshot,
  SettleCommand,
} from "./sanity-schema.js";

export type { SanitySnapshot } from "./sanity-schema.js";
export type SanityState = Omit<SanitySnapshot, "threshold"> & {
  version: number;
  sourceLosses: Record<string, number>;
};

/** Source limits and the episode clock belong to the investigation, not the calendar day. */
export function newDay(state: SanityState | undefined, day: number, san: number): SanityState {
  if (state && state.gameDay >= day) return state;
  const history = state
    ? [
        ...state.history,
        { gameDay: state.gameDay, dayStartSan: state.dayStartSan, dayLoss: state.dayLoss },
      ]
    : [];
  return {
    mode: "lucid",
    conditions: [],
    sourceLosses: {},
    ...state,
    gameDay: day,
    dayStartSan: san,
    dayLoss: 0,
    history,
    version: (state?.version ?? 0) + 1,
  };
}

const threshold = (san: number) => Math.max(1, Math.floor(san / 5));
export function summary(state: SanityState | SanitySnapshot): SanitySnapshot {
  const { gameDay, dayStartSan, dayLoss, mode, episode, bout, conditions, history } = state;
  return {
    gameDay,
    dayStartSan,
    dayLoss,
    threshold: threshold(dayStartSan),
    mode,
    conditions: [...conditions],
    history: history.map(({ gameDay, dayStartSan, dayLoss }) => ({
      gameDay,
      dayStartSan,
      dayLoss,
    })),
    ...(episode && {
      episode: {
        elapsedHours: episode.elapsedHours,
        ...(episode.totalHours !== undefined && { totalHours: episode.totalHours }),
      },
    }),
    ...(bout && {
      bout: {
        kind: bout.kind,
        ...(bout.rounds !== undefined && { rounds: bout.rounds }),
        ...(bout.hours !== undefined && { hours: bout.hours }),
      },
    }),
  };
}

export function sanitySnapshot(card: Card, scenarioId: string): SanitySnapshot | undefined {
  const state = card._sanity?.[scenarioId];
  return state && summary(state);
}

/** Both formulae have passed the bounded grammar in sanity-schema. A fumble never rolls. */
export function lossValue(
  expression: string,
  maximum: boolean,
  roll: (count: number, sides: number) => number,
) {
  const [term, add = "0"] = expression.toLowerCase().split("+");
  const [count, sides] = term.split("d").map(Number);
  if (sides === undefined) return count;
  return (maximum ? count * sides : roll(count, sides)) + Number(add);
}

export function applyLoss(
  state: SanityState,
  before: number,
  rawLoss: number,
  {
    sourceKey,
    sourceCap,
    overrideLoss,
  }: Pick<SettleCommand, "sourceKey" | "sourceCap" | "overrideLoss">,
) {
  const prior =
    sourceKey && Object.hasOwn(state.sourceLosses, sourceKey) ? state.sourceLosses[sourceKey] : 0;
  const suggestedLoss =
    sourceCap === undefined ? rawLoss : Math.min(rawLoss, Math.max(0, sourceCap - prior));
  const actualLoss = Math.min(before, overrideLoss ?? suggestedLoss);
  const dayLoss = state.dayLoss + actualLoss;
  const limit = threshold(state.dayStartSan);
  const hint: SanityResult["hint"] = !actualLoss
    ? "none"
    : actualLoss === before
      ? "permanent"
      : state.dayLoss < limit && dayLoss >= limit
        ? "indefinite"
        : state.mode.endsWith("_latent")
          ? "relapse"
          : state.mode === "lucid" && actualLoss >= 5
            ? "int"
            : "none";
  return {
    state: {
      ...state,
      dayLoss,
      version: state.version + 1,
      ...(sourceKey && {
        sourceLosses: { ...state.sourceLosses, [sourceKey]: prior + actualLoss },
      }),
    },
    san: before - actualLoss,
    result: { before, rawLoss, suggestedLoss, actualLoss, hint },
  };
}

/** This is a KP decision, never an automatic consequence of a loss or wall-clock time. */
export function decide(state: SanityState, b: MadnessCommand, d10: () => number): SanityState {
  const mode = b.mode ?? state.mode;
  const next = {
    ...state,
    mode,
    version: state.version + 1,
    dayStartSan: b.dayStartSan ?? state.dayStartSan,
    dayLoss: b.dayLoss ?? state.dayLoss,
    conditions: b.conditions ?? state.conditions,
  };
  const duration = (value: MadnessCommand["duration"]) => (value === "roll" ? d10() : value);
  if (mode.startsWith("temporary_")) {
    // Re-entering from latency never rolls again. A numeric value is an explicit KP correction.
    const totalHours =
      typeof b.totalHours === "number"
        ? b.totalHours
        : state.episode
          ? state.episode.totalHours
          : duration(b.totalHours);
    next.episode = {
      elapsedHours: b.elapsedHours ?? state.episode?.elapsedHours ?? 0,
      ...(totalHours !== undefined && { totalHours }),
    };
  } else delete next.episode;
  if (!mode.endsWith("_active")) delete next.bout;
  else if (b.boutKind || mode !== state.mode) {
    delete next.bout;
    if (b.boutKind === "realtime") {
      const rounds = duration(b.duration);
      next.bout = { kind: "realtime", ...(rounds && { rounds }) };
    } else if (b.boutKind === "summary") {
      const hours = next.episode ? remaining(next.episode) : duration(b.duration);
      next.bout = { kind: "summary", ...(hours !== undefined && { hours }) };
    }
  } else if (next.episode && next.bout?.kind === "summary") {
    const hours = remaining(next.episode);
    next.bout = { kind: "summary", ...(hours !== undefined && { hours }) };
  }
  return next;
}

function remaining(episode: NonNullable<SanityState["episode"]>) {
  return episode.totalHours === undefined
    ? undefined
    : Math.max(0, episode.totalHours - episode.elapsedHours);
}
