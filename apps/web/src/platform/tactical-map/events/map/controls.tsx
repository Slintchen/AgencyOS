import { useState, type KeyboardEvent } from "react";
import {
  ClipboardPaste,
  Copy,
  Eraser,
  Eye,
  Hand,
  Layers,
  LocateFixed,
  MousePointer2,
  Pencil,
} from "lucide-react";
import type { Point, Scene } from "../../model";
import type { Box } from "../../editor";
import type { Editor, EventTool } from "../types";
import { applyCells, createEvent, eventsAt, locate, paintable, singleCell } from "./bindings";
import { MapMenu, NewEventMenu } from "./index";

const tools = {
  select: [MousePointer2, "选择", "选择事件", "V"],
  paint: [Pencil, "事件笔", "事件笔", "B"],
  erase: [Eraser, "橡皮", "擦除事件格", "R"],
} as const;

export function MarkerButton({ editor }: { editor: Editor }) {
  return (
    <button
      aria-label="事件标记"
      title="事件标记"
      aria-pressed={editor.markers}
      onClick={editor.toggleMarkers}
    >
      <Eye />
      <span className="ev-map-name">事件标记</span>
    </button>
  );
}

type Menu = "new" | { anchor: Point; point: Point };

// The native board owns pointer capture, pinch cancellation, and camera transforms. These
// commands see only completed gestures, so a canceled stroke never enters the project history.
export function useMapControls(
  editor: Editor | undefined,
  map: Scene,
  active: boolean,
  navigating: boolean,
) {
  const [menu, showMenu] = useState<Menu>();
  const [clipboard, copyId] = useState<string>();
  const copied = clipboard
    ? editor?.book.events.find((v) => v.id === clipboard && paintable(v))
    : undefined;
  const current = editor?.current;
  function copy(event = current) {
    if (!editor || !paintable(event)) return editor?.notify("请先选择踏入或交互事件");
    copyId(event.id);
    editor.notify(`已复制「${event.title}」的绑定 · 粘贴到目标格`);
  }
  function paste(point?: Point) {
    if (!editor || !copied) return editor?.notify("请先复制事件格");
    if (point) applyCells(editor, singleCell(point), copied);
    else locate(editor, copied, true);
  }
  function choose(tool: EventTool) {
    if (tool === "paint" && !paintable(current)) showMenu("new");
    else editor?.setTool(tool);
  }
  function shortcut(e: KeyboardEvent<HTMLCanvasElement>, cursor: Point | null) {
    if (
      !editor ||
      !active ||
      editor.picking ||
      e.defaultPrevented ||
      e.altKey ||
      e.nativeEvent.isComposing ||
      document.querySelector("dialog[open]")
    )
      return;
    const key = e.key.toUpperCase();
    if (e.ctrlKey || e.metaKey) {
      if (key === "C") copy();
      else if (key === "V") paste(cursor ?? undefined);
      else return;
    } else {
      const tool = (Object.keys(tools) as EventTool[]).find((item) => tools[item][3] === key);
      if (!tool) return;
      choose(tool);
    }
    e.preventDefault();
    e.stopPropagation();
  }
  function click(point: Point, anchor: Point, context: boolean) {
    if (!editor) return;
    if (editor.picking) {
      if (!context) editor.picked(point);
      return;
    }
    const [event] = eventsAt(editor.book, editor.project.active, map, point);
    if (!context && event) locate(editor, event);
    else showMenu({ point, anchor });
  }
  function stroke(box: Box) {
    if (!editor) return;
    if (editor.tool === "erase") applyCells(editor, box);
    else if (paintable(current)) applyCells(editor, box, current);
    else showMenu("new");
  }
  const close = () => showMenu(undefined);
  function options(editor: Editor, { point, anchor }: Exclude<Menu, "new">) {
    const { book, project } = editor;
    const events = eventsAt(book, project.active, map, point);
    const pawn = map.pawns.find((v) => v.x === point.x && v.y === point.y);
    const box = singleCell(point);
    return (
      <MapMenu
        title={`${pawn ? pawn.name + " · " : ""}地格 ${point.x}, ${point.y}`}
        close={close}
        anchor={anchor}
      >
        {events.map((event) => (
          <button key={event.id} onClick={() => locate(editor, event)}>
            <LocateFixed />
            <span>定位「{event.title}」</span>
          </button>
        ))}
        {events.length === 1 && (
          <>
            <button onClick={() => copy(events[0])}>
              <Copy />
              复制事件格
            </button>
            <button onClick={() => locate(editor, events[0], true)}>
              <Pencil />
              继续绘制
            </button>
          </>
        )}
        <button onClick={() => createEvent(editor, "enter_zone", box)}>
          <Layers />
          新建踏入事件
        </button>
        <button onClick={() => createEvent(editor, "interact", box)}>
          <Hand />
          <span>{pawn ? `为「${pawn.name}」绑定交互` : "新建交互事件"}</span>
        </button>
        {paintable(current) && !events.includes(current) && (
          <button onClick={() => applyCells(editor, box, current)}>
            <Pencil />
            <span>绑定「{current.title}」</span>
          </button>
        )}
        {copied && (
          <button onClick={() => paste(point)}>
            <ClipboardPaste />
            粘贴事件格
          </button>
        )}
        {!!events.length && (
          <button className="ev-map-danger" onClick={() => applyCells(editor, box)}>
            <Eraser />
            擦除此格
          </button>
        )}
      </MapMenu>
    );
  }
  const toolbar = active && editor && (
    <div className="ev-map-tools">
      {(Object.keys(tools) as EventTool[]).map((key) => {
        const [Icon, label, title, hotkey] = tools[key];
        return (
          <button
            key={key}
            className="tm-paint-tool"
            title={`${title} (${hotkey})`}
            aria-label={title}
            aria-keyshortcuts={hotkey}
            aria-pressed={!navigating && !editor.picking && editor.tool === key}
            onClick={() => choose(key)}
          >
            <Icon />
            <span className="ev-map-name">{label}</span>
          </button>
        );
      })}
      <i />
      <button
        aria-label="复制事件格"
        title="复制事件格 (Ctrl+C)"
        disabled={!paintable(current)}
        onClick={() => copy()}
      >
        <Copy />
      </button>
      <button
        aria-label="粘贴事件格"
        title="粘贴事件格 (Ctrl+V)"
        disabled={!copied}
        onClick={() => paste()}
      >
        <ClipboardPaste />
      </button>
    </div>
  );
  const dialog =
    editor &&
    menu &&
    (menu === "new" ? (
      <NewEventMenu editor={editor} close={close} spatial />
    ) : (
      options(editor, menu)
    ));
  return { toolbar, dialog, click, shortcut, stroke };
}

export function eventHint(editor: Editor, box?: Box) {
  if (editor.picking) return "点击地图拾取坐标 · Esc 取消";
  const erasing = editor.tool === "erase";
  if (box) return `${erasing ? "擦除" : "绑定"} ${box.width * box.height} 格 · 松开完成`;
  if (erasing) return "拖选擦除绑定，保留事件蓝图";
  if (editor.tool === "paint")
    return editor.current?.binding?.kind === "interact"
      ? "点击棋子或地格，移动交互点"
      : "拖动绘制事件格 · 最多 32 个触发器";
  return "点格子选择或新建事件 · 右键更多操作";
}
