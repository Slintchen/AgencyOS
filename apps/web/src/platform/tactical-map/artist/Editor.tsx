import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import {
  Crosshair,
  Eraser,
  Grid2x2,
  Layers2,
  Minus,
  PaintBucket,
  Pencil,
  Pipette,
  Plus,
  Redo2,
  Undo2,
} from "lucide-react";
import { useViewport } from "./viewport";
import { anchor, fill, label, nudge, paint, type Frame, type Point, type Size } from "./pixels";

const tools = [
  ["画笔", "b", Pencil],
  ["橡皮", "e", Eraser],
  ["填充", "g", PaintBucket],
  ["吸管", "i", Pipette],
] as const;
export function drawCell(
  ctx: CanvasRenderingContext2D,
  image: HTMLCanvasElement,
  id: number,
  size: Size,
  opacity = 1,
) {
  ctx.globalAlpha = opacity;
  ctx.drawImage(image, (id % 3) * size, Math.floor(id / 3) * size, size, size, 0, 0, size, size);
  ctx.globalAlpha = 1;
}

type Props = {
  size: Size;
  id: number;
  tile: Frame;
  color: string;
  tool: number;
  setTool: (v: number) => void;
  reference: HTMLCanvasElement;
  layer: HTMLCanvasElement;
  opacity: number;
  penOnly: boolean;
  onStroke: (tile?: Frame) => void;
  onFinish: () => void;
  pick: (color: string) => void;
  undo?: () => void;
  redo?: () => void;
};
export function Editor({
  size,
  id,
  tile,
  color,
  tool,
  setTool,
  reference,
  layer,
  opacity,
  penOnly,
  onStroke,
  onFinish,
  pick,
  undo,
  redo,
}: Props) {
  const view = useViewport(size);
  const { area, surface, zoom, resize: setScale } = view;
  const [grid, setGrid] = useState(true);
  const [guides, setGuides] = useState(true);
  const [onion, setOnion] = useState(false);
  const [brush, setBrush] = useState(1);
  const [cursor, setCursor] = useState<Point>();
  const stroke = useRef<{
    pointer: number;
    touch: boolean;
    previous: Point;
    work: Frame;
    color: string;
  } | null>(null);
  const pivot = anchor(size);
  const pending = useRef<{ pointer: number; pos: Point; sample: boolean } | null>(null);
  useLayoutEffect(() => {
    const ctx = surface.current!.getContext("2d", { willReadFrequently: true })!;
    ctx.clearRect(0, 0, size, size);
    drawCell(ctx, reference, id, size, opacity / 100);
    if (onion && id !== 13)
      drawCell(ctx, layer, id % 3 === 1 ? id - 1 : id - (id % 3) + 1, size, 0.3);
    drawCell(ctx, layer, id, size);
  }, [size, id, opacity, reference, layer, onion, surface]);
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (
        (e.target as HTMLElement).matches("input,select,textarea") ||
        document.querySelector("dialog[open]") ||
        stroke.current
      )
        return;
      const key = e.key.toLowerCase();
      if (e.ctrlKey || e.metaKey) {
        if (key !== "z" && key !== "y") return;
        e.preventDefault();
        if (key === "y" || e.shiftKey) redo?.();
        else undo?.();
      } else if (!e.altKey) {
        if (["arrowup", "arrowdown", "arrowleft", "arrowright"].includes(key)) {
          e.preventDefault();
          const moved = nudge(
            tile,
            size,
            Number(key === "arrowright") - Number(key === "arrowleft"),
            Number(key === "arrowdown") - Number(key === "arrowup"),
          );
          if (moved) {
            onStroke(moved);
            onFinish();
          }
          return;
        }
        const index = tools.findIndex((t) => t[1] === key);
        if (index !== -1) setTool(index);
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [setTool, undo, redo, tile, size, onStroke, onFinish]);
  function point(e: PointerEvent) {
    const rect = surface.current!.getBoundingClientRect();
    return {
      x: Math.floor(((e.clientX - rect.left) * size) / rect.width),
      y: Math.floor(((e.clientY - rect.top) * size) / rect.height),
    };
  }
  function tap(pos: Point, sample: boolean) {
    if (sample) {
      const pixel = surface.current!.getContext("2d")!.getImageData(pos.x, pos.y, 1, 1).data;
      if (pixel[3])
        pick("#" + Array.from(pixel.slice(0, 3), (v) => v.toString(16).padStart(2, "0")).join(""));
    } else {
      const work = tile.slice();
      fill(work, size, pos, color);
      onStroke(work);
      onFinish();
    }
  }
  function cancelTouch() {
    pending.current = null;
    if (stroke.current?.touch) {
      stroke.current = null;
      onStroke(undefined);
      setCursor(undefined);
    }
  }
  function start(e: PointerEvent<HTMLDivElement>) {
    const touch = e.pointerType === "touch";
    const pen = e.pointerType === "pen";
    if (![0, 2, 5].includes(e.button)) return;
    if (pen) cancelTouch();
    if (stroke.current && !stroke.current.touch) return;
    const inside = e.target === surface.current;
    if (!touch && !inside) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    if (touch && view.begin(e, penOnly || !inside)) {
      // A second fingertip converts the pending mark into a viewport gesture.
      cancelTouch();
      return;
    }
    if (stroke.current) return;
    surface.current!.focus({ preventScroll: true });
    const pos = point(e);
    const erase = e.button === 2 || e.button === 5 || tool === 1;
    const sample = e.altKey || (!erase && tool === 3);
    if (sample || (!erase && tool === 2)) {
      if (touch) pending.current = { pointer: e.pointerId, pos, sample };
      else tap(pos, sample);
      return;
    }
    stroke.current = {
      pointer: e.pointerId,
      touch,
      previous: pos,
      work: tile.slice(),
      color: erase ? "" : color,
    };
    move(e);
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    if (e.pointerType === "touch" && view.move(e)) return;
    const active = stroke.current;
    const pos = point(e);
    setCursor(pos.x >= 0 && pos.x < size && pos.y >= 0 && pos.y < size ? pos : undefined);
    if (active?.pointer !== e.pointerId) return;
    paint(active.work, size, active.previous, pos, active.color, brush);
    active.previous = pos;
    onStroke(active.work.slice());
  }
  function finish(e: PointerEvent<HTMLDivElement>) {
    if (e.pointerType === "touch") view.end(e);
    const deferred = pending.current;
    if (deferred?.pointer === e.pointerId) {
      pending.current = null;
      if (e.type === "pointerup") tap(deferred.pos, deferred.sample);
    }
    if (stroke.current?.pointer !== e.pointerId) return;
    stroke.current = null;
    if (e.type === "pointerup") onFinish();
    else onStroke(undefined);
    if (e.pointerType !== "mouse") setCursor(undefined);
  }
  return (
    <>
      <div className="toolbar line">
        {tools.map(([name, key, Icon], index) => (
          <button
            key={key}
            title={`${name} (${key.toUpperCase()})`}
            aria-label={name}
            aria-pressed={tool === index}
            onClick={() => setTool(index)}
          >
            <Icon />
            <span>{name}</span>
          </button>
        ))}
        <select
          aria-label="笔刷大小"
          value={brush}
          onChange={(e) => setBrush(Number(e.target.value))}
        >
          {[1, 2, 3, 4, 6, 8].map((w) => (
            <option key={w} value={w}>
              {w} px
            </option>
          ))}
        </select>
        <i className="space" />
        <button title="撤销 (Ctrl+Z)" disabled={!undo} onClick={undo}>
          <Undo2 />
        </button>
        <button title="重做 (Ctrl+Shift+Z)" disabled={!redo} onClick={redo}>
          <Redo2 />
        </button>
      </div>
      <div
        className="pad"
        ref={area}
        onPointerDown={start}
        onPointerMove={move}
        onLostPointerCapture={finish}
        onPointerUp={finish}
        onPointerCancel={finish}
        onPointerLeave={() => setCursor(undefined)}
        onContextMenu={(e) => e.preventDefault()}
      >
        <div
          className="drawing"
          style={{
            width: size * zoom,
            height: size * zoom,
            backgroundSize: `${zoom * 8}px ${zoom * 8}px`,
          }}
        >
          <canvas
            width={size}
            height={size}
            ref={surface}
            tabIndex={0}
            title="按方向键微调本帧的素材位置"
            aria-label={`${label(id)} 像素画布`}
          />
          {grid && zoom >= 4 && (
            <div className="grid" style={{ backgroundSize: `${zoom}px ${zoom}px` }} />
          )}
          {guides && (
            <div className="guides" style={{ height: zoom * pivot.y }}>
              <em />
            </div>
          )}
          {cursor && (
            <div
              className="cursor"
              style={{ width: zoom, height: zoom, left: cursor.x * zoom, top: cursor.y * zoom }}
            />
          )}
        </div>
      </div>
      <div className="viewbar line">
        <button title="像素网格（4 倍起显示）" aria-pressed={grid} onClick={() => setGrid(!grid)}>
          <Grid2x2 />
          <span>网格</span>
        </button>
        <button
          title={`脚底锚点 (${pivot.x}, ${pivot.y})`}
          aria-pressed={guides}
          onClick={() => setGuides(!guides)}
        >
          <Crosshair />
          <span>锚点</span>
        </button>
        <button
          title="叠加同方向的相邻素材帧"
          aria-pressed={onion}
          disabled={id === 13}
          onClick={() => setOnion(!onion)}
        >
          <Layers2 />
          <span>洋葱皮</span>
        </button>
        <i className="space" />
        <small className="coords">
          {cursor ? `X ${cursor.x}  Y ${cursor.y}` : `${size} × ${size}`}
        </small>
        <button title="缩小" disabled={zoom <= 1} onClick={() => setScale(zoom - 1)}>
          <Minus />
        </button>
        <button title="适应窗口" onClick={() => setScale(0)}>
          {zoom}×
        </button>
        <button title="放大" disabled={zoom >= 32} onClick={() => setScale(zoom + 1)}>
          <Plus />
        </button>
      </div>
    </>
  );
}
