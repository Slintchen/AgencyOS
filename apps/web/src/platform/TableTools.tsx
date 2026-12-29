import { lazy, Suspense, useContext, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BookOpen, X } from "lucide-react";
import { usePlatform } from "./PlatformProvider";
import { TableNightContext, TableTextureContext, usePlatformTheme } from "./theme";
import { tableFeatures } from "./tableFeatures";
import type { TacticalTable, MapRequest } from "./tactical-map/presentation";
import type { RoomChat } from "./tactical-map/chat";
import BoardDrawer from "./board/BoardDrawer";
import "./platform.css";
import "./table-tools.css";

const TableRulebooks = lazy(() => import("./rulebooks/TableRulebooks"));

/** Shared tools for a rules-owned room. No GET /tables/{id} or generic lifecycle required. */
export function TableTools({
  moduleId,
  tableId,
  host,
  member,
  ended,
  me,
  names,
  table,
  request,
  chat,
  drawerTarget,
}: {
  drawerTarget?: HTMLElement | null;
  table?: TacticalTable;
  request?: MapRequest;
  /** The room's chat, for the box on the map. */
  chat?: RoomChat;
  moduleId: string;
  tableId: string;
  host: boolean;
  member: boolean;
  ended: boolean;
  me: string;
  names: ReadonlyMap<string, string>;
}) {
  const { moduleById } = usePlatform();
  const module = moduleById(moduleId);
  const { theme } = usePlatformTheme();
  const textures = useContext(TableTextureContext);
  const night = useContext(TableNightContext);
  const features = tableFeatures(module);
  const books = useRef<HTMLDialogElement>(null);
  const [reading, setReading] = useState(false);
  const tactics = !!table && !!features.tacticalMap && (host || member);
  const board = features.board && table?.status !== "recruiting";
  if (!board && !features.rulebooks && !tactics) return null;
  return createPortal(
    <div
      className="platform-app table-tools"
      data-tools-module={moduleId}
      data-textures={textures}
      data-night={night || undefined}
      data-platform-theme={night ? "dark" : theme}
    >
      {(board || tactics) && (
        <BoardDrawer
          key={`${tableId}:${me}:${host}:${member}`}
          drawerTarget={drawerTarget}
          {...{ tableId, host, member, ended, me, names, table, board, tactics, request, chat }}
        />
      )}
      {features.rulebooks && (
        <>
          <button
            type="button"
            className="cb-drawer-tab table-books-tab"
            aria-haspopup="dialog"
            onClick={() => {
              setReading(true);
              books.current?.showModal();
            }}
          >
            <BookOpen size={15} />
            <span>桌内规则书</span>
          </button>
          <dialog
            ref={books}
            className="table-books"
            aria-label="桌内规则书"
            onClose={() => setReading(false)}
            onCancel={(e) => {
              if (books.current?.querySelector('[role="dialog"]')) e.preventDefault();
            }}
          >
            <div className="platform-modal-head">
              <h2>桌内规则书</h2>
              <button
                type="button"
                className="p-btn ghost small"
                aria-label="关闭桌内规则书"
                onClick={() => books.current?.close()}
              >
                <X size={18} />
              </button>
            </div>
            {reading && (
              <Suspense fallback={<p>正在载入规则书…</p>}>
                <TableRulebooks
                  tableId={tableId}
                  isHost={host}
                  ended={ended}
                  kept={!!module?.tables.rulebooksKept}
                />
              </Suspense>
            )}
          </dialog>
        </>
      )}
    </div>,
    document.body,
  );
}
