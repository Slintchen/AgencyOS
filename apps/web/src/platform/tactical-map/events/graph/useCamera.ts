import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Point } from "../../model";
import type { Card, Box } from "./layout";
import { fit, reveal, zoom, type View } from "./viewport";

export function useCamera(bounds: Box, target: Card | undefined, layout: number) {
  const root = useRef<HTMLDivElement>(null);
  const [size, measure] = useState({ width: 0, height: 0 });
  const [manual, setManual] = useState<View>();
  const fitted = useMemo(() => fit(bounds, size), [bounds, size]);
  const view = manual ?? fitted;
  const previous = useRef<{ layout: number; key?: string; size?: typeof size }>({ layout });

  useLayoutEffect(() => {
    const element = root.current!;
    function update() {
      const width = element.clientWidth,
        height = element.clientHeight;
      // The narrow-screen inspector temporarily hides the canvas.
      if (width && height)
        measure((old) => (old.width === width && old.height === height ? old : { width, height }));
    }
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    if (!size.width) return;
    const reset = previous.current.layout !== layout;
    const changed = previous.current.key !== target?.key || previous.current.size !== size;
    previous.current = { layout, key: target?.key, size };
    if (reset) setManual(undefined);
    else if (target && changed)
      setManual((old) => {
        const next = reveal(old ?? fitted, size, target, bounds);
        return next === fitted ? undefined : next;
      });
  }, [layout, size, target, fitted, bounds]);

  // React's delegated wheel listener is passive. Only prevent page scrolling on the canvas.
  useLayoutEffect(() => {
    const element = root.current!;
    function wheel(e: WheelEvent) {
      if ((e.target as Element).closest(".ev-graph-foot")) return;
      e.preventDefault();
      const rect = element.getBoundingClientRect();
      const anchor = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      const factor = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 16 : 1) * 0.00135);
      setManual((old) => {
        const current = old ?? fitted;
        return zoom(current, current.scale * factor, anchor);
      });
    }
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, [fitted]);

  function scale(value: number, anchor: Point = { x: size.width / 2, y: size.height / 2 }) {
    setManual(zoom(view, value, anchor));
  }
  function focus(card: Card) {
    const next = reveal(view, size, card, bounds);
    if (next !== view) setManual(next);
  }
  return { root, size, view, setManual, scale, focus };
}
