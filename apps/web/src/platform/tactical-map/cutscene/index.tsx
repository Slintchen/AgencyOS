import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useAuth } from "../../../Auth";
import { isCurrentSession } from "../../../api";
import { useGenericTableRealtime, useTableNotice } from "../../realtime";
import type { TacticalTable } from "../presentation";
import { connect, type State } from "./channel";
import { Dialogue, Launcher } from "./Controls";
import type { Command } from "./projection";
import "./cutscene.css";

type Props = {
  table: TacticalTable;
  me: string;
  stage: HTMLElement | null;
  mapVersion: number;
  read: () => Promise<void>;
};

export function Cutscene({ table, me, stage, mapVersion, read }: Props) {
  const { user, sessionGen } = useAuth();
  if (!stage || table.status !== "active" || user?.id !== me || !isCurrentSession(sessionGen))
    return null;
  // Remount before rendering a different participant's view, not in an effect.
  return (
    <Live
      key={JSON.stringify([table.id, me, table.access.host, sessionGen])}
      tableId={table.id}
      host={table.access.host}
      session={sessionGen}
      stage={stage}
      mapVersion={mapVersion}
      read={read}
    />
  );
}

function Live({
  tableId,
  host,
  session,
  stage,
  mapVersion,
  read,
}: Pick<Props, "read" | "mapVersion"> & {
  tableId: string;
  host: boolean;
  session: number;
  stage: HTMLElement;
}) {
  const [state, setState] = useState<State>({});
  const channel = useRef<ReturnType<typeof connect>>(null);
  useLayoutEffect(() => {
    const current = connect({ tableId, host, session, update: setState, read });
    channel.current = current;
    void current.refresh();
    return () => {
      current.close();
      channel.current = null;
    };
  }, [tableId, host, session, read]);

  // Scene/faction access can change without an event revision. A newly received
  // board invalidates a player's old line before the browser paints it again.
  const lastBoard = useRef(mapVersion);
  useLayoutEffect(() => {
    if (!host && lastBoard.current !== mapVersion) void channel.current?.rejoin();
    lastBoard.current = mapVersion;
  }, [host, mapVersion]);

  const refresh = () => void channel.current?.refresh();
  const rejoin = () => void channel.current?.rejoin();
  useTableNotice(tableId, "table:tactical", host ? refresh : rejoin);
  useGenericTableRealtime(
    tableId,
    {
      onMessage: () => {},
      onTableChanged: rejoin,
      onSheetChanged: host ? refresh : rejoin,
      onRejoin: rejoin,
      onPoll: refresh,
    },
    6500,
    30000,
  );

  const { view, busy } = state;
  function send(command: Command) {
    if (view) void channel.current?.send(view.revision, command);
  }
  return (
    <>
      {view?.host && <Launcher view={view} busy={busy} send={send} />}
      {createPortal(
        <Dialogue
          state={state}
          send={send}
          retry={rejoin}
          dismiss={() => channel.current?.dismiss()}
        />,
        stage,
      )}
    </>
  );
}
