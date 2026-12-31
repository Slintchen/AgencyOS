import type { Filter } from "mongodb";
import type { Scenario } from "./api.js";

// The final seats are on the scenario itself, even for legacy or cancelled tables
// without a snapshot. Neither the original creator nor a withdrawn player has a seat.
export function scenarioSeats(userId: string): Filter<Scenario>[] {
  return [{ keeperId: userId }, { "participants.userId": userId }];
}

/** Room routes retain their own access and legacy closed-table error semantics. */
export function roomScope(userId: string): Filter<Scenario> {
  return { $or: [{ visibility: { $ne: "unlisted" } }, ...scenarioSeats(userId)] };
}

/** A seat permits direct access even when the scenario is not listed. */
export function visibleScenarios(userId: string): Filter<Scenario> {
  return {
    $or: [
      { status: { $ne: "completed" }, visibility: { $ne: "unlisted" } },
      ...scenarioSeats(userId),
    ],
  };
}

/** Both public feeds (including the offline snapshot) exclude even one's own unlisted tables. */
export function listedScenarios(userId: string): Filter<Scenario> {
  return { ...visibleScenarios(userId), visibility: { $ne: "unlisted" } };
}

export function canSeeScenario(
  s: Pick<Scenario, "status" | "visibility" | "keeperId" | "participants">,
  userId: string,
) {
  return (
    (s.status !== "completed" && s.visibility !== "unlisted") ||
    s.keeperId === userId ||
    (s.participants ?? []).some((p) => p.userId === userId)
  );
}

/** Limited to enrollment and eligibility filtering on the viewer's own sheet list. */
export async function canApply(
  s: Scenario,
  userId: string,
  admitted?: (id: string) => Promise<boolean>,
) {
  return (
    canSeeScenario(s, userId) ||
    (s.visibility === "unlisted" && s.status === "recruiting" && !!(await admitted?.(s._id)))
  );
}
