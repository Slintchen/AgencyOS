import { useEffect } from "react";
import { isCurrentSession, selectedCompany } from "../api";
import { parseRecentRoom, recentRoomKey, type RecentRoomKind } from "./recent-room";

export function useRememberRoom(
  userId: string | undefined,
  sessionGen: number,
  kind: RecentRoomKind,
  id: string | undefined | null,
  eligible: boolean,
) {
  useEffect(() => {
    if (!userId || !id || !eligible || !isCurrentSession(sessionGen)) return;
    try {
      const value = JSON.stringify({
        kind,
        id,
        ...(kind === "ta" ? { branchId: selectedCompany() } : {}),
      });
      const key = recentRoomKey(userId);
      if (window.localStorage.getItem(key) !== value) window.localStorage.setItem(key, value);
    } catch {
      // Storage can be unavailable in restricted browser contexts.
    }
  }, [eligible, id, kind, sessionGen, userId]);
}

export function readRecentRoom(userId: string) {
  try {
    return parseRecentRoom(window.localStorage.getItem(recentRoomKey(userId)));
  } catch {
    return null;
  }
}
