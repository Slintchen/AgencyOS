import { Maximize, Minus, Plus } from "lucide-react";
import { useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { Point } from "../../model";
import { isCycle } from "../tree";
import type { Editor, Trace } from "../types";
import {
  diagram,
  keyOf,
  moveCard,
  selectionOf,
  visibleEdges,
  width,
  type Card,
  type Port,
} from "./layout";
import { Node } from "./Node";
import { Wires, type Moving, type Wire } from "./Wires";
import { world, type View } from "./viewport";
import { useCamera } from "./useCamera";
import "./graph.css";

type Props = { editor: Editor; readOnly: boolean; trace: Trace[]; layout: number };
type Drag = { id: number; start: Point; view: View; card?: Card; port?: Port; moved: boolean };

export function Graph({ editor, readOnly, trace, layout }: Props) {
  const { book, project, current, step, issues } = editor;
  const graph = useMemo(() => diagram(book.events, project.active), [book.events, project.active]);
  const problems = useMemo(
    () =>
      new Map(
        issues.flatMap((issue) =>
          issue.eventId
            ? [[keyOf({ eventId: issue.eventId, stepId: issue.stepId }), issue.message] as const]
            : [],
        ),
      ),
    [issues],
  );
  const states = new Map(trace.map((t) => [keyOf(t), t.status]));
  const selected = current && keyOf({ eventId: current.id, stepId: step?.id });
  const localTrace = trace.filter((t) => graph.nodes.has(keyOf(t)));
  const running = localTrace.filter((t) => t.status === "active");
  const active = running.filter((t) => t.stepId).at(-1) ?? running.at(-1);
  // Completion and failure append a root status. Stay on the final step rather than
  // jumping back to the start just as the host wants to inspect the result.
  const latest = localTrace.at(-1);
  const followed =
    active ?? localTrace.filter((t) => t.stepId && t.eventId === latest?.eventId).at(-1) ?? latest;
  const target = readOnly ? followed && keyOf(followed) : selected;
  const { root, size, view, setManual, focus, scale } = useCamera(
    graph.bounds,
    target ? graph.nodes.get(target) : undefined,
    layout,
  );
  const drag = useRef<Drag | null>(null);
  const [moving, setMoving] = useState<Moving>();
  const [draft, setWire] = useState<Wire>();
  const wire =
    !readOnly && draft && graph.nodes.get(draft.card.key) === draft.card ? draft : undefined;
  const [drop, setDrop] = useState<Card>();
  const [focused, setFocused] = useState<string>();

  function hit(element: Element | null) {
    if (!element || !root.current?.contains(element)) return {};
    const key = element.closest<HTMLElement>("[data-card]")?.dataset.card;
    const output = element.closest<HTMLElement>("[data-output]")?.dataset.output;
    const card = key ? graph.nodes.get(key) : undefined;
    return { card, port: output !== undefined ? card?.outputs[Number(output)] : undefined };
  }
  function cancel() {
    drag.current = null;
    setMoving(undefined);
    setWire(undefined);
    setDrop(undefined);
  }
  function link(port: Port, card: Card) {
    cancel();
    if (readOnly) return;
    if (!card.step || card.event.id !== port.target.eventId)
      return editor.notify("请连接到同一事件内的步骤，不能连接事件入口。");
    if (isCycle(card.step, port.target))
      return editor.notify("不能连接到自身或上级条件，执行步骤不能成环。");
    editor.connect(port.target, card.step.id);
  }
  function activate(card: Card, port?: Port) {
    if (readOnly) return focus(card);
    if (wire && !port) return link(wire.port, card);
    cancel();
    if (port) editor.add(port.target);
    else editor.select(selectionOf(card), true);
  }

  function begin(e: PointerEvent<HTMLDivElement>) {
    const element = e.target as Element;
    if (e.button !== 0 || !e.isPrimary || element.closest(".ev-graph-foot")) return;
    const { card, port } = hit(element);
    e.preventDefault();
    e.currentTarget.focus({ preventScroll: true });
    if (!readOnly && wire && card && !port) return link(wire.port, card);
    cancel();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = {
      id: e.pointerId,
      start: { x: e.clientX, y: e.clientY },
      view,
      card,
      port,
      moved: false,
    };
    if (!readOnly && card && port) setWire({ card, port });
  }
  function dragTo(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d || e.pointerId !== d.id) return;
    const dx = e.clientX - d.start.x,
      dy = e.clientY - d.start.y;
    if (!d.moved && Math.abs(dx) + Math.abs(dy) < 5) return;
    d.moved = true;
    if (!d.card || readOnly) setManual({ ...d.view, x: d.view.x + dx, y: d.view.y + dy });
    else if (d.port) {
      const rect = e.currentTarget.getBoundingClientRect();
      const point = world(view, { x: e.clientX - rect.left, y: e.clientY - rect.top });
      setWire({ card: d.card, port: d.port, point });
      setDrop(hit(document.elementFromPoint(e.clientX, e.clientY)).card);
    } else {
      setManual(d.view);
      setMoving({
        card: d.card,
        point: { x: d.card.x + dx / d.view.scale, y: d.card.y + dy / d.view.scale },
      });
    }
  }
  function finish(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d || e.pointerId !== d.id) return;
    cancel();
    if (!d.card || graph.nodes.get(d.card.key) !== d.card) return;
    if (!d.moved) activate(d.card, d.port);
    else if (!readOnly && d.port) {
      const element = document.elementFromPoint(e.clientX, e.clientY);
      const dest = hit(element).card;
      if (dest) link(d.port, dest);
      else if (e.currentTarget.contains(element)) editor.add(d.port.target);
    } else if (!readOnly) {
      const point = {
        x: d.card.x + (e.clientX - d.start.x) / d.view.scale,
        y: d.card.y + (e.clientY - d.start.y) / d.view.scale,
      };
      editor.update(moveCard(d.card, point), d.card.step?.id);
    }
  }

  function keyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const element = e.target as HTMLElement;
    const { card, port } = hit(element);
    if (e.key === "Escape" && (wire || drag.current)) cancel();
    else if (
      e.key === "Delete" &&
      !readOnly &&
      !port &&
      (card || selected) &&
      !element.closest(".ev-graph-foot")
    ) {
      const target = card ?? graph.nodes.get(selected!);
      if (target) editor.remove(selectionOf(target));
    } else if (e.key === "Enter" && e.shiftKey && !readOnly && port && card) {
      setWire({ card, port });
    } else if (e.key === "0") setManual(undefined);
    else if (e.key === "+" || e.key === "=") scale(view.scale * 1.2);
    else if (e.key === "-") scale(view.scale / 1.2);
    else if (e.key.startsWith("Arrow")) {
      const dx = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
      const dy = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
      if (card && !readOnly && e.shiftKey)
        editor.update(moveCard(card, { x: card.x + dx * 12, y: card.y + dy * 12 }), card.step?.id);
      else setManual({ ...view, x: view.x - dx * 60, y: view.y - dy * 60 });
    } else return;
    e.preventDefault();
    e.stopPropagation();
  }

  const visible = useMemo(() => {
    const min = world(view, { x: -240, y: -160 });
    const max = world(view, { x: size.width + 240, y: size.height + 160 });
    return new Set(
      graph.cards.filter(
        (card) =>
          graph.cards.length < 300 ||
          card.key === focused ||
          (card.x < max.x &&
            card.y < max.y &&
            card.x + width > min.x &&
            card.y + card.height > min.y),
      ),
    );
  }, [view, size, graph, focused]);
  const edges = useMemo(() => visibleEdges(graph, visible), [graph, visible]);
  const percent = Math.round(view.scale * 100);
  return (
    <div
      className="ev-graph"
      ref={root}
      tabIndex={0}
      aria-label="事件蓝图画布"
      role="region"
      data-readonly={readOnly}
      style={{
        backgroundPosition: `${view.x}px ${view.y}px`,
        backgroundSize: `${17 * view.scale}px ${17 * view.scale}px`,
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget) && !drag.current) cancel();
      }}
      onPointerDown={begin}
      onPointerMove={dragTo}
      onPointerUp={finish}
      onPointerCancel={cancel}
      onLostPointerCapture={() => {
        if (drag.current) cancel();
      }}
      onKeyDown={keyDown}
      onClick={(e) => {
        // Pointer capture handles clicks and drags in finish(); keyboard and AT clicks have no detail.
        if (e.detail !== 0) return;
        const { card, port } = hit(e.target as Element);
        if (card) activate(card, port);
      }}
      onFocus={(e) => {
        const { card, port } = hit(e.target);
        setFocused(card?.key);
        if (card) focus(port ? { ...card, y: card.y + port.offset - 16, height: 32 } : card);
      }}
    >
      {!graph.cards.length && (
        <div className="ev-empty-graph">
          {readOnly ? "当前场景没有事件" : "在地图上点选一格，或选择「新建事件」开始绘制蓝图"}
        </div>
      )}
      <div className="ev-graph-window">
        <div
          className="ev-plane"
          style={{ transform: `translate(${view.x}px,${view.y}px) scale(${view.scale})` }}
        >
          <Wires edges={edges} wire={wire} moving={moving} active={active && keyOf(active)} />
          {Array.from(visible, (card) => (
            <Node
              key={card.key}
              card={card}
              book={book}
              project={project}
              readOnly={readOnly}
              selected={!readOnly && card.key === selected}
              issue={problems.get(card.key)}
              status={readOnly ? states.get(card.key) : undefined}
              moving={moving?.card === card ? moving.point : undefined}
              source={wire?.card === card ? wire.port : undefined}
              receiving={drop === card}
            />
          ))}
        </div>
      </div>
      <div className="ev-graph-foot">
        <span role="status" className="ev-key">
          {wire ? (
            "选择目标步骤 · Esc 取消"
          ) : (
            <>
              <span>执行线</span>
              <span>变量监听</span>
              <span className="ev-graph-tip">
                {readOnly ? "✓ 已执行" : "拖动端口连线 · 滚轮缩放"}
              </span>
            </>
          )}
        </span>
        <div className="ev-graph-zoom">
          <button
            type="button"
            aria-label="缩小蓝图"
            title="缩小蓝图 (-)"
            onClick={() => scale(view.scale / 1.2)}
          >
            <Minus />
          </button>
          <button type="button" title="恢复蓝图原始比例" onClick={() => scale(1)}>
            {percent}%
          </button>
          <button
            type="button"
            aria-label="放大蓝图"
            title="放大蓝图 (+)"
            onClick={() => scale(view.scale * 1.2)}
          >
            <Plus />
          </button>
          <button
            type="button"
            aria-label="适配蓝图"
            title="适配蓝图 (0)"
            onClick={() => setManual(undefined)}
          >
            <Maximize />
          </button>
        </div>
      </div>
    </div>
  );
}
