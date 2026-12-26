import type { Filter } from "mongodb";
import type { Scenario } from "./api.js";

// The final seats are on the scenario itself, even for legacy or cancelled tables
// without a snapshot. Neither the original creator nor a withdrawn player has a seat.
export function scenarioSeats(userId: string): Filter<Scenario>[] {
  return [{ keeperId: userId }, { "participants.userId": userId }];
}

/** Apply before sorting and limiting, including when filtering cards by a scenario. */
export function visibleScenarios(userId: string): Filter<Scenario> {
  return { $or: [{ status: { $ne: "completed" } }, ...scenarioSeats(userId)] };
}

export function canSeeScenario(
  s: Pick<Scenario, "status" | "keeperId" | "participants">,
  userId: string,
) {
  return (
    s.status !== "completed" ||
    s.keeperId === userId ||
    (s.participants ?? []).some((p) => p.userId === userId)
  );
}
