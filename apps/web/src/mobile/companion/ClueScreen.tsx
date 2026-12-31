import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, List, X } from "lucide-react";
import ClueBoard from "../../platform/board/ClueBoard";
import type { BoardObject, CardData } from "../../platform/board/model";
import "./clueScreen.css";

type Props = {
  tableId: string;
  me: string;
  host: boolean;
  member: boolean;
  ended: boolean;
  names: ReadonlyMap<string, string>;
  locked: boolean;
};

export default function ClueScreen(props: Props) {
  return <Screen key={JSON.stringify([props.tableId, props.me])} {...props} />;
}

function Screen({ locked = true, ...board }: Props) {
  // Keep only the selection: updates and removals come straight from the visible board.
  const [selection, select] = useState<string | null>(null);
  return (
    <div className="companion-clues" data-locked={locked}>
      <ClueBoard
        {...board}
        active
        mobile
        readOnly={locked}
        reader={{
          open: select,
          toolbar: (cards) => (
            <>
              <button
                type="button"
                className="cb-tool clue-index"
                aria-label={`线索目录，${cards.length} 张`}
                aria-haspopup="dialog"
                onClick={() => select("")}
              >
                <List size={18} /> {cards.length}
              </button>
              {selection !== null && <Reader cards={cards} selection={selection} select={select} />}
            </>
          ),
        }}
      />
    </div>
  );
}

function Reader({
  cards,
  selection,
  select,
}: {
  cards: readonly (BoardObject & CardData)[];
  selection: string;
  select: (id: string | null) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const card = cards.find((c) => c.id === selection);
  useLayoutEffect(() => {
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
  }, []);
  useEffect(() => {
    function back(event: Event) {
      if (event.defaultPrevented || !dialog.current?.open) return;
      event.preventDefault();
      select(null);
    }
    window.addEventListener("agency:companion-back", back, true);
    return () => window.removeEventListener("agency:companion-back", back, true);
  }, [select]);

  return (
    <dialog
      ref={dialog}
      className="clue-reader"
      aria-label={card ? "线索详情" : "线索目录"}
      onKeyDown={(event) => event.stopPropagation()}
      onCancel={() => select(null)}
    >
      <header>
        {card ? (
          <button type="button" onClick={() => select("")}>
            <ArrowLeft size={18} />
            目录
          </button>
        ) : (
          <strong>线索目录 · {cards.length}</strong>
        )}
        <button type="button" aria-label="关闭阅读" onClick={() => select(null)}>
          <X size={20} />
        </button>
      </header>
      {card ? (
        <article key={card.id} style={{ backgroundColor: card.color }}>
          {card.title && <h2>{card.title}</h2>}
          {card.body && <p>{card.body}</p>}
        </article>
      ) : (
        <div className="clue-list">
          {!cards.length && <p>线索板上还没有卡片。</p>}
          {cards.map((c) => (
            <button key={c.id} type="button" onClick={() => select(c.id)}>
              <span style={{ backgroundColor: c.color }} />
              <strong>{c.title || c.body}</strong>
            </button>
          ))}
        </div>
      )}
    </dialog>
  );
}
