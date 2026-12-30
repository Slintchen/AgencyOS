import type { GenericTable, RulesModule } from "./types";

/** A past player or GM viewer is not a current music seat, even for a stopped summary. */
export function genericMusicSeat(
  table: Pick<GenericTable, "id" | "module" | "status" | "access">,
  module: RulesModule | undefined,
  userId: string | undefined,
  hasCapability: (name: string) => boolean,
) {
  if (
    !userId ||
    table.status === "recruiting" ||
    !table.access.viewer ||
    !(table.access.host || table.access.member) ||
    module?.id !== table.module ||
    module.state !== "running" ||
    !module.tables.generic ||
    module.tables.features?.music !== true ||
    !hasCapability("tables.music-v1")
  )
    return;
  return {
    tableId: table.id,
    module: table.module,
    userId,
    host: table.access.host,
    active: table.status === "active",
    library: hasCapability("tables.music-library-v1"),
  };
}
