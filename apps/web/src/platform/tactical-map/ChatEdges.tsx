import { useRef, type PointerEvent } from "react";
import { keepSize, pulled, usualSize, type ChatEdge, type ChatSize } from "./chatSize";

const edges: ChatEdge[] = ["left", "top", "corner"];

/**
 * The edges of the chat box that pull it larger or smaller: its left and its top one and the corner
 * between them. A double click gives back the usual size. They stand directly in the box.
 */
export function ChatEdges({ size, resize }: { size: ChatSize; resize: (to: ChatSize) => void }) {
  const held = useRef<{ id: number; x: number; y: number; seen: ChatSize; to?: ChatSize }>(null);
  function grab(e: PointerEvent<HTMLElement>) {
    if (held.current || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    // Pulled from where it is seen: the map may have no room for all of `size`.
    const { offsetWidth: width, offsetHeight: height } = e.currentTarget.parentElement!;
    held.current = { id: e.pointerId, x: e.clientX, y: e.clientY, seen: { width, height } };
  }
  function pull(e: PointerEvent<HTMLElement>, edge: ChatEdge) {
    const h = held.current;
    if (h?.id !== e.pointerId) return;
    h.to = pulled(size, edge, {
      width: h.seen.width + h.x - e.clientX,
      height: h.seen.height + h.y - e.clientY,
    });
    resize(h.to);
  }
  function release() {
    if (held.current?.to) keepSize(held.current.to);
    held.current = null;
  }
  function restore(edge: ChatEdge) {
    const to = pulled(size, edge, usualSize);
    resize(to);
    keepSize(to);
  }
  return edges.map((edge) => (
    <div
      key={edge}
      className="tw-chat-edge"
      data-edge={edge}
      title="拖动调整大小，双击恢复默认"
      aria-hidden="true"
      onPointerDown={grab}
      onPointerMove={(e) => pull(e, edge)}
      onLostPointerCapture={release}
      onDoubleClick={() => restore(edge)}
    />
  ));
}
