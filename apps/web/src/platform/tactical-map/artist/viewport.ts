import { useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import type { Point, Size } from "./pixels";

export function pinch(a: Point, b: Point) {
  return {
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
    span: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
  };
}
// Save the point under the fingers in sheet pixels, so zoom changes don't shift the target.
export function useViewport(size: Size) {
  const area = useRef<HTMLDivElement>(null);
  const surface = useRef<HTMLCanvasElement>(null);
  const [fit, setFit] = useState(6);
  const [scale, setScale] = useState(0);
  const zoom = scale || fit;
  const fingers = useRef(new Map<number, Point>());
  const focus = useRef<{ pixel: Point; screen: Point } | undefined>(undefined);
  const initial = useRef<{ span: number; zoom: number; pixel: Point } | undefined>(undefined);
  const dragging = useRef(false);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setFit(Math.max(1, Math.floor(Math.min(width, height) / size)));
    });
    observer.observe(area.current!);
    return () => observer.disconnect();
  }, [size]);
  function locate(p: Point) {
    const rect = surface.current!.getBoundingClientRect();
    return {
      x: ((p.x - rect.left) * size) / rect.width,
      y: ((p.y - rect.top) * size) / rect.height,
    };
  }
  function reposition() {
    if (!focus.current) return;
    const { screen, pixel } = focus.current;
    const rect = surface.current!.getBoundingClientRect();
    const pad = area.current!;
    pad.scrollLeft += rect.left + (pixel.x * rect.width) / size - screen.x;
    pad.scrollTop += rect.top + (pixel.y * rect.height) / size - screen.y;
    focus.current = undefined;
  }
  useLayoutEffect(reposition, [zoom, size]);
  function resize(next: number) {
    if (next) {
      const rect = area.current!.getBoundingClientRect();
      const screen = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      focus.current = { pixel: locate(screen), screen };
    } else focus.current = undefined;
    setScale(next);
  }
  function begin(e: PointerEvent, panOnly: boolean) {
    const points = fingers.current;
    points.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (points.size === 1) dragging.current = panOnly;
    if (points.size === 2) {
      dragging.current = true;
      const [a, b] = points.values();
      const mid = pinch(a, b);
      initial.current = { pixel: locate(mid), span: mid.span, zoom };
    }
    return dragging.current;
  }
  function move(e: PointerEvent) {
    const points = fingers.current,
      prev = points.get(e.pointerId);
    if (!prev) return true;
    points.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (!dragging.current) return false;
    if (points.size === 1) {
      area.current!.scrollLeft += prev.x - e.clientX;
      area.current!.scrollTop += prev.y - e.clientY;
    } else if (points.size === 2 && initial.current) {
      const [a, b] = points.values();
      const screen = pinch(a, b);
      const start = initial.current;
      const next = Math.max(
        Math.min(fit, 32),
        Math.min(32, Math.round((start.zoom * screen.span) / start.span)),
      );
      focus.current = { screen, pixel: start.pixel };
      setScale(next === fit ? 0 : next);
      if (next === zoom) reposition();
    }
    return true;
  }
  function end(e: PointerEvent) {
    const points = fingers.current;
    if (!points.delete(e.pointerId)) return;
    if (points.size < 2) initial.current = undefined;
    if (points.size === 0) dragging.current = false;
  }
  return { area, surface, zoom, resize, begin, move, end };
}
