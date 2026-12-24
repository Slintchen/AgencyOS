import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, GripVertical, Palette, RefreshCw, Swords, UserRound } from "lucide-react";
import { usePreview } from "../Workshop";
import { MonsterMaker } from "../../dungeon/monsters";
import type { Edition } from "../../dungeon/monsters/card";
import type { RulesModule } from "../../types";
import { pieceDragType } from "../boardDistance";
import type { View } from "../live";
import { pieceRows, type pieceDrag } from "./placement";

type Props = {
  tableId: string;
  edition: Edition;
  rules: RulesModule;
  view: View;
  busy: boolean;
  dest: string;
  choose: (id: string) => void;
  design: (id: string) => void;
  read: () => Promise<void>;
  drag: ReturnType<typeof pieceDrag>;
  dragScope: string;
};

function Portrait({ sprite, npc }: { sprite?: string; npc: boolean }) {
  const generated = usePreview(sprite);
  const url = sprite?.startsWith("data:image/png;base64,") ? sprite : generated;
  return (
    <span
      aria-hidden
      className="tw-piece-art"
      style={url ? { backgroundImage: `url(${url})` } : undefined}
    >
      {!url && (npc ? <Swords /> : <UserRound />)}
    </span>
  );
}

export function PieceBox({
  tableId,
  edition,
  rules,
  view,
  busy,
  dest,
  choose,
  design,
  read,
  drag,
  dragScope,
}: Props) {
  const drawer = useId();
  const handle = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [query, setQuery] = useState("");
  const [recent, setRecent] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const rows = pieceRows(view, recent, query);
  const missing = dest && !view.cards.some((card) => card.id === dest);
  useLayoutEffect(() => {
    setDragging(false);
    return drag.end;
  }, [drag, dragScope]);
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = 0;
  }, [query, recent]);
  return (
    <section
      className="tw-pieces"
      aria-label="棋子盒"
      data-dragging={dragging}
      onKeyDown={(e) => {
        if (open && e.key === "Escape" && !e.nativeEvent.isComposing && !e.defaultPrevented) {
          e.preventDefault();
          e.stopPropagation();
          setOpen(false);
          handle.current?.focus();
        }
      }}
    >
      <button
        ref={handle}
        className="tw-piece-handle"
        type="button"
        aria-controls={drawer}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        棋子盒 <span>{view.cards.length}</span>
        <ChevronDown aria-hidden />
      </button>
      <div className="tw-piece-drawer" id={drawer} ref={list} hidden={!open}>
        <div className="tw-piece-head">
          <strong>DM · {edition} 版</strong>
          <MonsterMaker
            tableId={tableId}
            edition={edition}
            module={rules}
            onReady={({ id }) => {
              // Card creation and seating have already succeeded. A retry here ONLY reads the roster.
              setRecent(id);
              setQuery("");
              choose(id);
              void read();
            }}
          />
        </div>
        <small>拖到地图，或选中后点格子。已上场的棋子会移动，不会复制。</small>
        {missing && (
          <div role="status">
            <p>暂未读到这张桌卡。请刷新核对，无需重新建卡。</p>
            <button type="button" onClick={() => void read()} disabled={busy}>
              <RefreshCw /> 刷新棋子盒
            </button>
          </div>
        )}
        {(view.cards.length > 6 || query) && (
          <input
            type="search"
            aria-label="查找棋子"
            placeholder="名称、场景或待部署"
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
          />
        )}
        <div className="tw-piece-list">
          {open &&
            rows.map(({ id, name, number, role, where }) => (
              <div className="tw-piece-slot" key={id}>
                <button
                  type="button"
                  disabled={busy}
                  aria-pressed={id === dest}
                  title={`${name} · ${role} · ${where}`}
                  draggable={!busy}
                  onDragStart={(event) => {
                    event.dataTransfer.effectAllowed = "copy";
                    event.dataTransfer.setData(pieceDragType, drag.begin(dragScope, id));
                  }}
                  // Preserve native drag hit testing until the browser has captured the piece.
                  onDrag={() => setDragging(true)}
                  onDragEnd={() => {
                    drag.end();
                    setDragging(false);
                    setOpen(false);
                  }}
                  onClick={() => {
                    choose(id === dest ? "" : id);
                    setOpen(false);
                    if (id === dest) handle.current?.focus();
                  }}
                >
                  <GripVertical aria-hidden />
                  <Portrait
                    sprite={view.designs.find((d) => d.id === id)?.sprite}
                    npc={role === "NPC"}
                  />
                  <span>
                    <strong>{name}</strong>
                    <small>
                      {role} {number} · {where}
                    </small>
                  </span>
                </button>
                {role === "NPC" && (
                  <button
                    className="tw-piece-design"
                    type="button"
                    disabled={busy}
                    aria-label={`设置${name}的外观 · ${number}`}
                    title="怪物预设、平台生成器或上传 PNG"
                    onClick={() => design(id)}
                  >
                    <Palette aria-hidden />
                    外观
                  </button>
                )}
              </div>
            ))}
        </div>
        {!rows.length && (
          <p>{query ? "没有符合条件的棋子。" : "玩家入座或添加 NPC 后，棋子会出现在这里。"}</p>
        )}
      </div>
    </section>
  );
}

export function CardReview({ compact, children }: { compact: boolean; children: ReactNode }) {
  return compact ? (
    <section>
      <details>
        <summary>棋子外观与光源审核</summary>
        {children}
      </details>
    </section>
  ) : (
    <section>{children}</section>
  );
}
