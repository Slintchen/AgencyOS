import { useState } from "react";
import { Map as MapIcon } from "lucide-react";
import { usePlatform } from "../platform/PlatformProvider";
import { TableTools } from "../platform/TableTools";
import { tableFeatures } from "../platform/tableFeatures";
import type { MapRequest, TacticalTable } from "../platform/tactical-map/presentation";
import type { RoomChat } from "../platform/tactical-map/chat";
import type { Scenario } from "./types";
import { useTableRefresh } from "./tableEvents";

export function investigationTable(s: Scenario, me: string): TacticalTable {
  return {
    id: s.id,
    module: "coc7",
    title: s.title,
    version: s.version,
    status: s.status === "completed" ? "ended" : s.status,
    access: { host: s.keeperId === me },
    players: s.participants.map(({ userId, displayName }) => ({ id: userId, displayName })),
  };
}
export function InvestigationTools({
  scenario: s,
  me,
  chat,
  drawerTarget,
}: {
  scenario: Scenario;
  me: string;
  drawerTarget?: HTMLElement | null;
  /** The room's chat, once the investigation has one. */
  chat?: RoomChat;
}) {
  const { moduleById } = usePlatform();
  const enabled = tableFeatures(moduleById("coc7")).tacticalMap;
  const table = investigationTable(s, me);
  const host = table.access.host,
    member = s.participants.find((p) => p.userId === me);
  const [request, open] = useState<MapRequest>();
  // NPC edits are KP-only. Do not broadcast a public map event for private notes.
  useTableRefresh(
    enabled && host && s.status !== "completed" ? s.id : undefined,
    ["npcs"],
    () => {
      window.dispatchEvent(new CustomEvent("agencyos-tactical-sync", { detail: s.id }));
    },
    30000,
  );
  return (
    <>
      {enabled && s.status === "recruiting" && (host || member) && (
        <button
          type="button"
          onClick={() =>
            open(host ? { settings: true } : { cardId: `investigator:${member!.characterId}` })
          }
        >
          <MapIcon size={16} />
          {host ? "调查沙盘设置" : "绑定棋子"}
        </button>
      )}
      <TableTools
        moduleId="coc7"
        drawerTarget={drawerTarget}
        tableId={s.id}
        me={me}
        host={host}
        member={!!member}
        ended={s.status === "completed"}
        names={
          new Map([
            [s.keeperId, s.keeperName],
            ...s.participants.map((p) => [p.userId, p.displayName] as const),
          ])
        }
        table={table}
        request={request}
        chat={chat}
      />
    </>
  );
}
