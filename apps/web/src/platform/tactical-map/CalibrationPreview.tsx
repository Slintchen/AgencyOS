import { useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { Minus, Plus, Scan } from "lucide-react";
import { gridStep, type Point } from "./model";
import { previewFrame, sourcePoint, roundPixel, type Layout, type Alignment } from "./calibration";

const zero = { x: 0, y: 0 };
type Tool = "shift" | "pan" | "pick";
type Frame = ReturnType<typeof previewFrame>;
type Drag = {
  id: number;
  start: Point;
  pan: Point;
  tool: Tool;
  frame: Frame;
  grid: Layout;
  alignment: Alignment;
};

export function CalibrationPreview({
  image,
  grid,
  free,
  alignment,
  shift,
  points,
  pick,
  measuring,
  measure,
}: {
  image: HTMLImageElement;
  grid: Layout;
  free: boolean;
  alignment: Alignment;
  shift: (next: Alignment) => void;
  points: Point[];
  pick: (point: Point) => void;
  measuring: boolean;
  measure: (on: boolean) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<Drag | null>(null);
  const [bounds, setBounds] = useState({ width: 1, height: 1 });
  const [pan, setPan] = useState(zero);
  const [zoom, setZoom] = useState(1);
  const [movingView, setMovingView] = useState(false);
  const [held, setHeld] = useState<Frame>();
  const tool: Tool = free || movingView ? "pan" : measuring ? "pick" : "shift";
  const frame = held ?? previewFrame(grid, bounds, zoom, pan);
  const { cell, x: left, y: top } = frame;
  const size = { width: image.naturalWidth, height: image.naturalHeight };
  useLayoutEffect(() => {
    const node = canvas.current!;
    const observer = new ResizeObserver(([{ contentRect }]) => {
      if (contentRect.width && contentRect.height)
        setBounds({ width: contentRect.width, height: contentRect.height });
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    const node = canvas.current!;
    const ratio = Math.min(2, window.devicePixelRatio);
    node.width = Math.round(bounds.width * ratio);
    node.height = Math.round(bounds.height * ratio);
    const ctx = node.getContext("2d")!;
    ctx.scale(ratio, ratio);
    ctx.translate(left, top);
    const w = grid.cols * cell,
      h = grid.rows * cell;
    ctx.fillStyle = "#202932";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(image, grid.x * cell, grid.y * cell, grid.width * cell, grid.height * cell);
    if (free) return;
    if (!measuring) {
      ctx.beginPath();
      const step = gridStep(cell);
      for (let i = 0; i <= grid.cols; i += step) {
        ctx.moveTo(i * cell, 0);
        ctx.lineTo(i * cell, h);
      }
      for (let i = 0; i <= grid.rows; i += step) {
        ctx.moveTo(0, i * cell);
        ctx.lineTo(w, i * cell);
      }
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#001b2277";
      ctx.stroke();
      ctx.lineWidth = 1;
      ctx.strokeStyle = "#63ffeddd";
      ctx.stroke();
    } else {
      for (const point of points) {
        const x = (grid.x + (point.x * grid.width) / image.naturalWidth) * cell;
        const y = (grid.y + (point.y * grid.height) / image.naturalHeight) * cell;
        ctx.beginPath();
        ctx.arc(x, y, 7, 0, 2 * Math.PI);
        ctx.moveTo(x - 11, y);
        ctx.lineTo(x + 11, y);
        ctx.moveTo(x, y - 11);
        ctx.lineTo(x, y + 11);
        ctx.lineWidth = 4;
        ctx.strokeStyle = "#111b24";
        ctx.stroke();
        ctx.lineWidth = 2;
        ctx.strokeStyle = "#ffda70";
        ctx.stroke();
      }
    }
  }, [bounds, grid, left, top, cell, image, free, measuring, points]);

  function local(e: PointerEvent<HTMLCanvasElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }
  function move(e: PointerEvent<HTMLCanvasElement>, end: boolean) {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const p = local(e);
    const x = p.x - d.start.x,
      y = p.y - d.start.y;
    if (d.tool === "pick" && Math.hypot(x, y) < 5) {
      if (end) pick(sourcePoint(d.grid, d.frame, size, p));
    } else if (d.tool !== "shift") {
      d.tool = "pan";
      setPan({ x: d.pan.x + x, y: d.pan.y + y });
    } else {
      const a = d.alignment;
      const dx = x / d.frame.cell,
        dy = y / d.frame.cell;
      const offsetX = roundPixel(a.offsetX + dx * a.pitch);
      const offsetY = roundPixel(a.offsetY + dy * a.pitchY);
      if (Math.max(Math.abs(offsetX), Math.abs(offsetY)) > 8192) return;
      // When a partial cell wraps, keep the image under the pointer rather
      // than jumping a full cell or changing the drag scale mid-gesture.
      setHeld({
        cell: d.frame.cell,
        x: d.frame.x + Math.floor(d.grid.x + dx) * d.frame.cell,
        y: d.frame.y + Math.floor(d.grid.y + dy) * d.frame.cell,
      });
      shift({ ...a, offsetX, offsetY });
    }
  }
  function select(tool: Tool) {
    setMovingView(tool === "pan");
    measure(tool === "pick");
  }
  function magnify(factor: number) {
    setZoom(zoom * factor);
    setPan({ x: pan.x * factor, y: pan.y * factor });
  }
  return (
    <div className="tm-cal-preview">
      {!free && (
        <div className="tm-segment">
          <button type="button" aria-pressed={tool === "shift"} onClick={() => select("shift")}>
            拖动底图
          </button>
          <button type="button" aria-pressed={tool === "pan"} onClick={() => select("pan")}>
            移动视野
          </button>
          <button type="button" aria-pressed={tool === "pick"} onClick={() => select("pick")}>
            两点校准
          </button>
        </div>
      )}
      <canvas
        aria-label="整图预览"
        ref={canvas}
        data-tool={tool}
        onPointerDown={(e) => {
          if (drag.current || e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { id: e.pointerId, start: local(e), tool, alignment, grid, frame, pan };
        }}
        onPointerMove={(e) => move(e, false)}
        onPointerUp={(e) => move(e, true)}
        onLostPointerCapture={(e) => {
          if (drag.current?.id !== e.pointerId) return;
          drag.current = null;
          setHeld(undefined);
        }}
      />
      <div className="tm-row">
        <button
          type="button"
          aria-label="缩小预览"
          disabled={zoom <= 1}
          onClick={() => magnify(0.5)}
        >
          <Minus />
        </button>
        <output>{zoom}×</output>
        <button
          type="button"
          aria-label="放大预览"
          disabled={zoom >= 32}
          onClick={() => magnify(2)}
        >
          <Plus />
        </button>
        <button
          type="button"
          title="适应整图"
          onClick={() => {
            setPan(zero);
            setZoom(1);
          }}
        >
          <Scan />
          查看全图
        </button>
      </div>
      <small>
        {tool === "pick"
          ? "点原图网格的两个斜对角交点，尽量隔远。拖动可移动视野。"
          : tool === "pan"
            ? "拖动查看细节，预览放大不改变格距。"
            : "拖动底图对齐青色网格。放大后选「移动视野」检查边角。"}
      </small>
    </div>
  );
}
