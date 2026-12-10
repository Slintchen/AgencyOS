import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import {
  boardItems,
  columnsOf,
  pinColor,
  pinnedTilt,
  pinSpot,
  stringLinks,
  stringPath,
  type Point,
} from "./board";
import type { BoardHall } from "./themes/types";
import "./hall-board.css";

// The pin-board hall: a framed board with the hall's heading pinned across the top, each module
// card pinned at its own angle, the theme's notes pinned among them, and string joining the
// pins. The string runs under the cards, so it never covers a card's text or buttons. Every
// decoration is hidden from assistive technology; the cards keep their own look and semantics.

function Pin({ color, className }: { color: string; className?: string }) {
  return (
    <span
      className={`hall-pin${className ? ` ${className}` : ""}`}
      style={{ "--pin-color": color } as CSSProperties}
      data-board-pin=""
      aria-hidden="true"
    />
  );
}

type Strings = { width: number; height: number; paths: string[] };

function BoardField({
  cards,
  config,
}: {
  cards: readonly { key: string; node: ReactNode }[];
  config: BoardHall;
}) {
  const field = useRef<HTMLDivElement>(null);
  const [strings, setStrings] = useState<Strings | null>(null);
  const items = boardItems(cards, config.notes ?? []);

  const measure = useCallback(() => {
    const root = field.current;
    if (!root) return;
    const box = root.getBoundingClientRect();
    const points: Point[] = [...root.querySelectorAll<HTMLElement>("[data-board-pin]")].map(
      (pin) => {
        const r = pin.getBoundingClientRect();
        return { x: r.left + r.width / 2 - box.left, y: r.top + r.height / 2 - box.top };
      },
    );
    const paths = stringLinks(points.length, columnsOf(points)).map(([a, b]) =>
      stringPath(points[a], points[b]),
    );
    const next = { width: Math.round(box.width), height: Math.round(box.height), paths };
    setStrings((current) =>
      current &&
      current.width === next.width &&
      current.height === next.height &&
      current.paths.join() === next.paths.join()
        ? current
        : next,
    );
  }, []);

  useLayoutEffect(() => {
    const root = field.current;
    if (!root) return;
    measure();
    // Cards grow and shrink (details opened, a refresh), and the board with the window.
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    for (const item of root.querySelectorAll(".hall-pinned")) observer.observe(item);
    let live = true;
    void document.fonts?.ready.then(() => live && measure());
    return () => {
      live = false;
      observer.disconnect();
    };
  }, [measure, items.length]);

  return (
    <div className="hall-board-field" ref={field}>
      {strings && (
        <svg
          className="hall-board-strings"
          width={strings.width}
          height={strings.height}
          viewBox={`0 0 ${strings.width} ${strings.height}`}
          aria-hidden="true"
          focusable="false"
        >
          {strings.paths.map((d, index) => (
            <path key={index} d={d} />
          ))}
        </svg>
      )}
      <div className="hall-board-items">
        {items.map((item) => {
          const style = {
            "--pin-tilt": `${pinnedTilt(item.index, config.tilt)}deg`,
            "--pin-x": `${pinSpot(item.index)}%`,
          } as CSSProperties;
          const pin = <Pin color={pinColor(item.index + 1, config.pins)} />;
          return item.kind === "card" ? (
            <div key={item.card.key} className="hall-pinned is-card" style={style}>
              {pin}
              {item.card.node}
            </div>
          ) : (
            <div
              key={`note-${item.index}`}
              className="hall-pinned is-note"
              data-note-style={item.index % 3}
              style={style}
              aria-hidden="true"
            >
              {pin}
              <p>{item.note.text}</p>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function HallBoard({
  config,
  head,
  notices,
  cards,
  body,
  footer,
}: {
  config: BoardHall;
  /** The hall's heading and actions, pinned across the top. */
  head: ReactNode;
  /** Messages and the room to go back to, above the cards. */
  notices: ReactNode;
  /** The module cards; null while there are none to pin (`body` shows instead). */
  cards: readonly { key: string; node: ReactNode }[] | null;
  body?: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div
      className="hall-board"
      data-surface={config.surface ?? "cork"}
      style={config.string ? ({ "--board-string": config.string } as CSSProperties) : undefined}
    >
      <div className="hall-board-head">
        <Pin color={pinColor(0, config.pins)} className="is-left" />
        <Pin color={pinColor(1, config.pins)} className="is-right" />
        {head}
      </div>
      <div className="hall-board-notices">{notices}</div>
      {cards ? <BoardField cards={cards} config={config} /> : body}
      {footer}
    </div>
  );
}
