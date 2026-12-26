import { useEffect } from "react";
import { isCurrentSession, selectedCompany } from "../api";
import { parseRecentRoom, recentRoomKey, type RecentRoomKind } from "./recent-room";

function bookmark(kind: RecentRoomKind, id: string) {
  return { kind, id, ...(kind === "ta" ? { branchId: selectedCompany() } : {}) };
}

function sameRoom(raw: string | null, room: ReturnType<typeof bookmark>) {
  const last = parseRecentRoom(raw);
  return last?.kind === room.kind && last.id === room.id && last.branchId === room.branchId;
}

// Keep at most one explicit handoff, in the existing per-account bookmark. Neither
// the directory nor the API receives the host's text: parseRecentRoom strips it.
export function rememberRoom(userId: string, kind: RecentRoomKind, id: string, note?: string) {
  const room = bookmark(kind, id);
  const key = recentRoomKey(userId);
  if (note === undefined && sameRoom(window.localStorage.getItem(key), room)) return;
  window.localStorage.setItem(key, JSON.stringify({ ...room, note: note?.trim() || undefined }));
}

export function readRoomNote(userId: string, kind: RecentRoomKind, id: string) {
  try {
    const raw = window.localStorage.getItem(recentRoomKey(userId));
    if (!raw || !sameRoom(raw, bookmark(kind, id))) return "";
    const { note } = JSON.parse(raw);
    return typeof note === "string" ? note.slice(0, 400) : "";
  } catch {
    return "";
  }
}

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
      rememberRoom(userId, kind, id);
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
