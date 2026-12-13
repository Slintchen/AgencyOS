import { useEffect, useState } from "react";
import { ClipboardPaste, Copy, Scissors, Trash2, X, MousePointer2 } from "lucide-react";
import {
  capture,
  eraseArea,
  place,
  editable,
  channels,
  channelNames,
  type Channel,
  type Box,
  type Clip,
} from "./editor";
import type { Room } from "./scenes";
import type { Point, Scene, Layer } from "./model";
import type { Tool } from "./Board";
export function useRegion(
  room: Room,
  layer: Layer | "pawns",
  tool: Tool,
  setTool: (t: Tool) => void,
  commit: (m: Scene) => void,
  notify: (v: string) => void,
  editing: boolean,
) {
  const [box, mark] = useState<Box>();
  const [clip, copy] = useState<Clip>();
  const [pasting, paste] = useState(false);
  const [opaque, replace] = useState(false);
  const [targets, choose] = useState<Channel[]>([layer]);
  const m = room.history.scene;
  const enabled = (c: Channel) => editable(c, room.locked, room.hidden);
  const picked = targets.filter(enabled);
  useEffect(() => {
    mark(undefined);
    paste(false);
  }, [room.id, m.width, m.height]);
  useEffect(() => {
    if (tool !== "select") {
      mark(undefined);
      paste(false);
    }
  }, [tool]);
  useEffect(() => {
    choose([layer]);
  }, [layer]);
  function cancel() {
    mark(undefined);
    paste(false);
  }
  function perform(action: "copy" | "cut" | "delete" | "paste") {
    if (action === "paste") {
      if (!clip) return;
      if (clip.layers.some((c) => !enabled(c))) return notify("请先显示并解锁剪贴板所需图层");
      setTool("select");
      choose(clip.layers);
      mark(undefined);
      paste(true);
      return;
    }
    if (!box || !picked.length) return;
    if (action !== "delete") copy(capture(m, box, picked));
    if (action !== "copy") {
      commit(eraseArea(m, box, picked));
      cancel();
    }
    notify(
      action === "copy"
        ? "已复制，可切换场景粘贴"
        : action === "cut"
          ? "已剪切，点击粘贴选择落点"
          : "已清空选区内容",
    );
  }
  function drop(to: Point, moving: boolean, preview = false) {
    try {
      const value = moving && box ? capture(m, box, picked) : clip;
      if (!value) return;
      if (value.layers.some((c) => !enabled(c))) throw Error("目标图层已隐藏或锁定");
      const next = place(
        moving && box ? eraseArea(m, box, picked) : m,
        value,
        to,
        opaque,
        moving || preview,
      );
      if (!preview) {
        commit(next);
        mark({ x: to.x, y: to.y, width: value.width, height: value.height });
        paste(false);
      }
      return next;
    } catch (e) {
      if (!preview) notify((e as Error).message);
    }
  }
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (
        document.querySelector("dialog[open]") ||
        (e.target as HTMLElement).closest("input,textarea")
      )
        return;
      if (tool === "select" && e.key === "Escape") cancel();
      if (tool === "select" && e.key === "Delete") {
        e.preventDefault();
        perform("delete");
      }
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === "v" && clip) {
        e.preventDefault();
        perform("paste");
      } else if (tool === "select" && key === "a") {
        e.preventDefault();
        paste(false);
        mark({ x: 0, y: 0, width: m.width, height: m.height });
      } else if (tool === "select" && box && (key === "c" || key === "x")) {
        e.preventDefault();
        perform(key === "c" ? "copy" : "cut");
      }
    }
    if (editing) window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  });
  const disabled = !box || !picked.length;
  const panel = (
    <div className="tm-selection">
      <div className="tm-row">
        <h3>{pasting ? "选择粘贴位置" : box ? `选区 ${box.width} × ${box.height}` : "框选区域"}</h3>
        <button title="取消选区" onClick={cancel}>
          <X />
        </button>
      </div>
      <p>
        {pasting ? "点击画布放置，Esc 取消。" : "拖动框选，拖动框内可移动。锁定的棋子保留在原处。"}
      </p>
      <div className="tm-row">
        <button className="tm-link" disabled={pasting} onClick={() => choose([layer])}>
          当前层
        </button>
        <button
          className="tm-link"
          disabled={pasting}
          onClick={() => choose(channels.filter(enabled))}
        >
          全部可编辑层
        </button>
      </div>
      <div className="tm-layers">
        {channels.map((c) => (
          <button
            key={c}
            aria-label={"选区包含" + channelNames[c]}
            disabled={!enabled(c) || pasting}
            aria-pressed={picked.includes(c)}
            onClick={() =>
              choose(picked.includes(c) ? picked.filter((k) => k !== c) : [...picked, c])
            }
          >
            {channelNames[c]}
          </button>
        ))}
      </div>
      <label>
        <input type="checkbox" checked={opaque} onChange={(e) => replace(e.target.checked)} />
        空白格也覆盖目标图块
      </label>
      <div className="tm-layers">
        <button disabled={disabled} onClick={() => perform("copy")}>
          <Copy />
          复制
        </button>
        <button disabled={disabled} onClick={() => perform("cut")}>
          <Scissors />
          剪切
        </button>
        <button disabled={!clip} onClick={() => perform("paste")}>
          <ClipboardPaste />
          粘贴
        </button>
        <button disabled={disabled} onClick={() => perform("delete")}>
          <Trash2 />
          清空
        </button>
      </div>
      {clip && (
        <small>
          剪贴板 · {clip.width} × {clip.height} 格 · {clip.layers.length} 层
        </small>
      )}
      <button
        onClick={() => {
          paste(false);
          mark({ x: 0, y: 0, width: m.width, height: m.height });
        }}
      >
        <MousePointer2 />
        全选地图
      </button>
    </div>
  );
  return {
    box,
    mark,
    clipboard: clip,
    pending: pasting ? clip : undefined,
    drop,
    cancel,
    panel,
    clear: () => {
      cancel();
      copy(undefined);
    },
    showBlocked: picked.includes("blocked"),
  };
}
export type Region = ReturnType<typeof useRegion>;
