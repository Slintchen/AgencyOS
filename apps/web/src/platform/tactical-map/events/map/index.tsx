import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Hand, Layers, Map, Plus, Radio, TriangleAlert, X } from "lucide-react";
import { variableKey, variableRef, type Editor, type Script } from "../types";
import type { Point } from "../../model";
import { createEvent, eventCode, eventKinds, locate, type EventKind } from "./bindings";
import "./map.css";

export { bindArea, bindPawn } from "./bindings";

// Use the browser's modal stack so keyboard focus, Escape and drawer clipping work the same
// for choices opened from the rail and for context actions opened over the canvas.
export function MapMenu({
  title,
  close,
  children,
  anchor,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  anchor?: Point;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    if (anchor) {
      const { width, height } = dialog.getBoundingClientRect();
      dialog.style.margin = "0";
      dialog.style.left = `${Math.max(8, Math.min(anchor.x, innerWidth - width - 8))}px`;
      dialog.style.top = `${Math.max(8, Math.min(anchor.y, innerHeight - height - 8))}px`;
    }
    return () => dialog.close();
  }, [anchor]);
  return (
    <dialog
      ref={ref}
      className="ev-map-menu"
      aria-label={title}
      onCancel={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="ev-map-menu-title">
        <strong>{title}</strong>
        <button aria-label="关闭菜单" onClick={close}>
          <X />
        </button>
      </div>
      <div
        onClick={(e) => {
          if ((e.target as Element).closest("button")) close();
        }}
      >
        {children}
      </div>
    </dialog>
  );
}

export function NewEventMenu({
  editor,
  close,
  spatial = false,
}: {
  editor: Editor;
  close: () => void;
  spatial?: boolean;
}) {
  const kinds: EventKind[] = spatial
    ? ["enter_zone", "interact"]
    : (Object.keys(eventKinds) as EventKind[]);
  return (
    <MapMenu title={spatial ? "选择要绘制的事件" : "新建事件"} close={close}>
      {kinds.map((kind) => (
        <button key={kind} data-close-rail onClick={() => createEvent(editor, kind)}>
          {kind === "interact" ? <Hand /> : kind === "enter_zone" ? <Layers /> : <Radio />}
          {eventKinds[kind]}
        </button>
      ))}
    </MapMenu>
  );
}

function summary(editor: Editor, event: Script) {
  if (event.binding?.kind === "interact") return "交互";
  if (event.binding?.kind === "watch") {
    const key = variableKey(event.binding.condition);
    return (
      editor.book.variables.find((v) => variableKey(variableRef(v)) === key)?.name ?? "变量监听"
    );
  }
  const zones = event.triggers.filter((t) => t.type === "enter_zone");
  if (zones.length) return `踏入 · ${zones.length} 格`;
  const first = event.triggers[0];
  return first ? eventKinds[first.type] : "待绑定";
}

export function EventList({ editor }: { editor: Editor }) {
  const [adding, setAdding] = useState(false);
  const items = editor.book.events.filter((event) => event.home === editor.project.active);
  const spatial = (event: Script) =>
    event.binding?.kind === "interact" ||
    event.triggers.some((t) => t.type === "enter_zone") ||
    !event.triggers.length;
  const placed = items.filter(spatial);
  const others = items.filter((event) => !spatial(event));
  function row(event: Script) {
    const issue = editor.issues.find((v) => v.eventId === event.id);
    return (
      <button
        key={event.id}
        data-close-rail
        className="ev-map-row"
        aria-pressed={editor.current?.id === event.id}
        title={issue ? `${event.title} · ${issue.message}` : event.title}
        onClick={() => locate(editor, event)}
      >
        <b>{eventCode(editor.book.events.indexOf(event))}</b>
        <span>{event.title || "未命名事件"}</span>
        {issue && <TriangleAlert aria-label={issue.message} />}
        <small>{summary(editor, event)}</small>
      </button>
    );
  }
  return (
    <section className="ev-map-list" aria-label="场景事件">
      <div className="ev-map-heading">
        <h3>场景事件</h3>
        <small>{items.length}</small>
        <button onClick={() => setAdding(true)}>
          <Plus />
          新建事件
        </button>
      </div>
      <div className="ev-map-group">
        <Map />
        地图内 <small>{placed.length}</small>
      </div>
      {placed.length ? placed.map(row) : <p>点击空白地格，新建踏入或交互事件。</p>}
      <div className="ev-map-group">
        <Radio />
        场外监听 <small>{others.length}</small>
        <button
          data-close-rail
          title="新建场外监听"
          aria-label="新建场外监听"
          onClick={() => createEvent(editor, "watch")}
        >
          <Plus />
        </button>
      </div>
      {others.length ? others.map(row) : <p>监听变量变化，不占用地图格。</p>}
      {adding && <NewEventMenu editor={editor} close={() => setAdding(false)} />}
    </section>
  );
}
