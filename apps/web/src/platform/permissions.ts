import type { Me, Mission } from "../api";

export function isPlatformGm(user: Me | null | undefined) {
  return user?.role === "gm";
}

export function canLaunchModule(user: Me | null | undefined, meLoaded: boolean, moduleId: string) {
  return meLoaded && !!user && user.canLaunch.includes(moduleId);
}

export function hasActiveModuleGrant(user: Me | null | undefined, moduleId: string) {
  return (
    !!user &&
    user.grants.some(
      (g) => g.module === moduleId && (g.state === "available" || g.state === "active"),
    )
  );
}

/** Module-level GM rules material (e.g. TA GM archives): platform GM or active module grant holder. */
export function canReadModuleGmMaterial(user: Me | null | undefined, moduleId: string) {
  return isPlatformGm(user) || hasActiveModuleGrant(user, moduleId);
}

/**
 * Triangle Agency (`ta`) mission host check: uses `mission.hostIds`, falling back to `createdBy`
 * only when `hostIds` is absent on legacy snapshots/payloads.
 */
export function isMissionHost(
  mission: Pick<Mission, "hostIds" | "createdBy"> | null | undefined,
  userId: string | undefined,
) {
  if (!mission || !userId) return false;
  if (Array.isArray(mission.hostIds)) return mission.hostIds.includes(userId);
  return mission.createdBy === userId;
}

export function isMissionParticipant(
  mission: Pick<Mission, "participantIds"> | null | undefined,
  userId: string | undefined,
) {
  return !!userId && !!mission?.participantIds?.includes(userId);
}

export function isMissionObserver(
  mission: Pick<Mission, "hostIds" | "createdBy" | "participantIds"> | null | undefined,
  user: Me | null | undefined,
) {
  return (
    isPlatformGm(user) &&
    !isMissionHost(mission, user?.id) &&
    !isMissionParticipant(mission, user?.id)
  );
}

export function isCocScenarioKeeper(
  scenario: { keeperId?: string } | null | undefined,
  userId: string | undefined,
) {
  return !!userId && scenario?.keeperId === userId;
}

export function isCocScenarioParticipant(
  scenario: { participants?: { userId: string }[] } | null | undefined,
  userId: string | undefined,
) {
  return !!userId && !!scenario?.participants?.some((p) => p.userId === userId);
}

export function isCocScenarioObserver(
  scenario: { keeperId?: string; participants?: { userId: string }[] } | null | undefined,
  user: Me | null | undefined,
) {
  return (
    isPlatformGm(user) &&
    !isCocScenarioKeeper(scenario, user?.id) &&
    !isCocScenarioParticipant(scenario, user?.id)
  );
}
