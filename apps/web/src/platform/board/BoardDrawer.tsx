import { lazy, Suspense, useState } from "react";
import { Pin } from "lucide-react";
import "./drawer.css";

const ClueBoard = lazy(() => import("./ClueBoard"));

/**
 * The clue board's drawer at the right edge of a generic table: a tab that pulls it out. The board
 * (a lazy chunk) loads on first opening and stays mounted after, so closing keeps the view.
 */
export default function BoardDrawer({
  tableId,
  me,
  host,
  member,
  ended,
  names,
}: {
  tableId: string;
  me: string;
  host: boolean;
  member: boolean;
  ended: boolean;
  names: ReadonlyMap<string, string>;
}) {
  const [open, setOpen] = useState(false);
  const [opened, setOpened] = useState(false);
  const show = () => {
    setOpen(true);
    setOpened(true);
  };
  return (
    <>
      {!open && (
        <button type="button" className="cb-drawer-tab" onClick={show} title="拉出线索板">
          <Pin size={15} />
          <span>线索板</span>
        </button>
      )}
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
              onClose={() => setOpen(false)}
            />
          </Suspense>
        )}
      </aside>
    </>
  );
}
