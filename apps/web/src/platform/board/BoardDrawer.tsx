import { lazy, Suspense, useState, useEffect } from "react";
import { createPortal } from "react-dom";
import { Pin, Layers, Map as MapIcon } from "lucide-react";
import { tacticalPresentation } from "../tactical-map/presentation";
import { useFullMap } from "../tactical-map/screen";
import "./drawer.css";

import type { TacticalTable, MapRequest } from "../tactical-map/presentation";
import type { RoomChat } from "../tactical-map/chat";
const TacticalRoom = lazy(() => import("../tactical-map/TacticalRoom"));
const ClueBoard = lazy(() => import("./ClueBoard"));

/**
 * The clue board's drawer at the right edge of a generic table: a tab that pulls it out. The board
 * (a lazy chunk) loads on first opening and stays mounted after, so closing keeps the view.
 */
export default function BoardDrawer({
  board = true,
  tactics = false,
  request,
  table,
  tableId,
  me,
  host,
  member,
  ended,
  names,
  chat,
  drawerTarget,
}: {
  /** A rules room may place the same triggers in its mobile toolbar. */
  drawerTarget?: HTMLElement | null;
  board?: boolean;
  tactics?: boolean;
  table?: TacticalTable;
  request?: MapRequest;
  tableId: string;
  me: string;
  host: boolean;
  member: boolean;
  ended: boolean;
  names: ReadonlyMap<string, string>;
  /** The room's chat, for the box on the map. */
  chat?: RoomChat;
}) {
  const { name, pixel } = tacticalPresentation(table?.module);
  const MapSymbol = pixel || table?.module === "coc7" ? MapIcon : Layers;
  const [open, setOpen] = useState(false);
  const [opened, setOpened] = useState(false);
  const [map, mode] = useState<"closed" | "drawer" | "float" | "window">("closed");
  const [loaded, load] = useState(false);
  // Going from the map to the clue board and back keeps the screen.
  const { full, enter, toggle } = useFullMap(open || map === "drawer");
  const pull = () => {
    setOpen(false);
    load(true);
    mode("drawer");
    enter();
  };
  useEffect(() => {
    if (request && tactics) {
      setOpen(false);
      load(true);
      mode("drawer");
    }
  }, [request, tactics]);
  const show = () => {
    if (map === "drawer") mode("closed");
    setOpen(true);
    setOpened(true);
  };
  const triggers = (
    <>
      {tactics && !open && map === "closed" && (
        <button
          type="button"
          className="cb-drawer-tab cb-map-tab"
          onClick={pull}
          title={`拉出${name}`}
        >
          <MapSymbol size={15} />
          <span>{name}</span>
        </button>
      )}
      {board && !open && map !== "drawer" && (
        <button type="button" className="cb-drawer-tab" onClick={show} title="拉出线索板">
          <Pin size={15} />
          <span>线索板</span>
        </button>
      )}
    </>
  );
  return (
    <>
      {drawerTarget ? createPortal(triggers, drawerTarget) : triggers}
      {tactics && table && loaded && (
        <Suspense fallback={<div className="cb-drawer-loading">正在载入{name}…</div>}>
          <TacticalRoom
            table={table}
            me={me}
            mode={map}
            request={request}
            full={full}
            toggleFull={toggle}
            change={(m) => {
              if (m === "drawer") setOpen(false);
              mode(m);
            }}
            board={board ? show : undefined}
            chat={chat}
          />
        </Suspense>
      )}
      {board && (
        <aside
          className={`cb-drawer ${open ? "is-open" : ""}`}
          aria-label="线索板"
          aria-hidden={!open}
          inert={!open}
        >
          {opened && (
            <Suspense fallback={<div className="cb-drawer-loading">正在载入线索板…</div>}>
              <ClueBoard
                tableId={tableId}
                me={me}
                host={host}
                member={member}
                ended={ended}
                names={names}
                active={open}
                mobile={!!drawerTarget}
                openMap={drawerTarget && tactics && map === "closed" ? pull : undefined}
                onClose={() => setOpen(false)}
              />
            </Suspense>
          )}
          {!drawerTarget && tactics && map === "closed" && (
            <button className="cb-drawer-tab cb-map-tab" onClick={pull}>
              <MapSymbol size={15} />
              <span>{name}</span>
            </button>
          )}
        </aside>
      )}
    </>
  );
}
