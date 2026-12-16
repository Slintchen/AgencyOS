import { api, type Mission } from "../api";
import type { Scenario } from "../coc7/types";
import {
  isCocScenarioKeeper,
  isCocScenarioParticipant,
  isMissionHost,
  isMissionParticipant,
} from "./permissions";
import type { GenericTable } from "./types";

export type RecentRoomKind = "generic" | "ta" | "coc7";
export type RecentRoom = { kind: RecentRoomKind; id: string; branchId?: string };
export type ResumeTarget = { moduleId: string; title: string; to: string };

export const recentRoomKey = (userId: string) => `agencyos.recent-room.v1.${userId}`;

export function parseRecentRoom(value: string | null): RecentRoom | null {
  if (!value) return null;
  try {
    const room = JSON.parse(value);
    if (
      room &&
      (room.kind === "generic" || room.kind === "ta" || room.kind === "coc7") &&
      typeof room.id === "string" &&
      /^[A-Za-z0-9_-]{1,128}$/.test(room.id)
    )
      return {
        kind: room.kind,
        id: room.id,
        ...(room.kind === "ta" &&
        typeof room.branchId === "string" &&
        /^(hq|[a-f0-9-]{36})$/.test(room.branchId)
          ? { branchId: room.branchId }
          : {}),
      };
  } catch {
    // A legacy or corrupt browser preference is not a room.
  }
  return null;
}

export function canResumeGenericTable(table: GenericTable | null | undefined) {
  return (
    !!table &&
    (table.status === "active" || table.status === "recruiting") &&
    table.access.viewer &&
    (table.access.host || table.access.member)
  );
}

export function canResumeMission(mission: Mission | null | undefined, userId: string | undefined) {
  return (
    !!mission?.roomId &&
    mission.status === "active" &&
    (isMissionHost(mission, userId) || isMissionParticipant(mission, userId))
  );
}

export function canResumeScenario(
  scenario: Scenario | null | undefined,
  userId: string | undefined,
) {
  return (
    scenario?.status === "active" &&
    (isCocScenarioKeeper(scenario, userId) || isCocScenarioParticipant(scenario, userId))
  );
}

/** A browser bookmark is only a hint. The authenticated public API decides whether it can be used. */
export async function resolveRecentRoom(
  room: RecentRoom,
  userId: string,
  signal?: AbortSignal,
): Promise<ResumeTarget | null> {
  const id = encodeURIComponent(room.id);
  const init: RequestInit = { signal, cache: "no-store" };
  if (room.kind === "generic") {
    const table = await api<GenericTable>(`/tables/${id}`, init);
    return canResumeGenericTable(table)
      ? { moduleId: table.module, title: table.title, to: `/workspace/tables/${id}` }
      : null;
  }
  if (room.kind === "ta") {
    const mission = await api<Mission>(`/ta/missions/${id}`, {
      ...init,
      headers: { "X-TA-Branch": room.branchId ?? "hq" },
    });
    return canResumeMission(mission, userId)
      ? {
          moduleId: "ta",
          title: mission.name,
          to: room.branchId ? `/ta/branches/${room.branchId}/resume/${id}` : `/field/${id}`,
        }
      : null;
  }
  const scenario = await api<Scenario>(`/coc7/scenarios/${id}`, init);
  return canResumeScenario(scenario, userId)
    ? { moduleId: "coc7", title: scenario.title, to: `/coc/rooms/${id}` }
    : null;
}
