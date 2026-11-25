import { useEffect, useRef } from "react";

type Point = [number, number];
type Stroke = { points: Point[]; weight: number };

/* The whole page in its own units; a narrow column shows only the middle of it. */
const PAGE = { width: 1120, height: 900 };
const CENTER = { x: 600, y: 452 };
const PAGE_UNITS_PER_PIXEL = 1.6;

/** The same page of close, unreadable handwriting every time. */
function writePage(): Stroke[] {
  let seed = 1926;
  const random = () => {
    seed = (Math.imul(seed ^ (seed >>> 15), 2246822519) + 0x6d2b79f5) | 0;
    return ((seed ^ (seed >>> 14)) >>> 0) / 4294967296;
  };
  const strokes: Stroke[] = [];
  for (let y = 26; y < 890; y += 19) {
    let x = 20 + random() * 16;
    const end = 1100 - (random() < 0.16 ? random() * 320 : random() * 26);
    while (x < end) {
      const start = x;
      const points: Point[] = [];
      const letters = 2 + Math.floor(random() * 6);
      for (let i = 0; i < letters; i++) {
        const shape = random();
        const w = 4 + random() * 4.5;
        if (shape < 0.2)
          points.push([x, y], [x + w * 0.35, y - 11 - random() * 4], [x + w * 0.6, y - 3]);
        else if (shape < 0.34)
          points.push(
            [x, y],
            [x + w * 0.5, y - 5],
            [x + w * 0.55, y + 8 + random() * 3],
            [x + w * 0.2, y + 6],
          );
        else points.push([x, y], [x + w * 0.3, y - 5 - random() * 1.6], [x + w * 0.62, y - 0.5]);
        points.push([x + w, y + (random() - 0.5) * 1.4]);
        x += w;
      }
      const weight = 0.62 + random() * 0.38;
      strokes.push({ points, weight });
      if (random() < 0.1)
        strokes.push({
          points: [
            [start + 3, y - 12],
            [start + 9, y - 13.5],
          ],
          weight,
        });
      x += 6 + random() * 6;
    }
  }
  return strokes;
}
let page: Stroke[] | undefined;

function draw(canvas: HTMLCanvasElement, gaze: { x: number; y: number }) {
  const context = canvas.getContext("2d");
  if (!context || !canvas.width) return;
  page ??= writePage();
  const ratio = canvas.width / canvas.clientWidth;
  const width = Math.min(PAGE.width, canvas.clientWidth * PAGE_UNITS_PER_PIXEL);
  const scale = canvas.width / width;
  const height = canvas.height / scale;
  const left = Math.min(Math.max(CENTER.x - width / 2, 0), PAGE.width - width);
  const top = Math.max(CENTER.y - height / 2, 0);
  const span = width / PAGE.width;
  const cx = CENTER.x + gaze.x * 105 * span;
  const cy = CENTER.y + gaze.y * 90 * span;
  // Every line keeps clear of one place, and nothing is drawn there.
  const avoid = ([px, py]: Point): [number, number, number] => {
    const dx = px - cx;
    const dy = py - cy;
    const angle = Math.atan2(dy, dx);
    const radius =
      ((1 + span) / 2) *
      (118 +
        11 * Math.sin(2 * angle + 0.6) +
        9 * Math.sin(3 * angle + 2.2) +
        5 * Math.sin(5 * angle + 0.4));
    const distance = Math.hypot(dx, dy);
    const reach = Math.exp(-Math.pow(distance / 300, 2.2));
    const pushed = Math.sqrt(distance * distance + radius * radius * reach);
    const turned = angle + 0.22 * Math.exp(-Math.pow(distance / 210, 2));
    return [cx + Math.cos(turned) * pushed, cy + Math.sin(turned) * pushed, distance];
  };
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.setTransform(scale, 0, 0, scale, -left * scale, -top * scale);
  context.lineJoin = context.lineCap = "round";
  const thin = Math.max(1, (0.55 * ratio) / scale);
  for (const { points, weight } of page) {
    const [x, y] = points[0];
    if (x < left - 120 || x > left + width + 120 || y < top - 60 || y > top + height + 60) continue;
    const moved = points.map(avoid);
    if (moved.some((b, i) => i && Math.hypot(b[0] - moved[i - 1][0], b[1] - moved[i - 1][1]) > 26))
      continue;
    const near = Math.exp(-Math.pow(moved[0][2] / 150, 2));
    context.strokeStyle = `rgb(${Math.round(46 - 30 * near)} ${Math.round(36 - 26 * near)} ${Math.round(24 - 18 * near)} / ${(0.5 + 0.4 * near) * weight})`;
    context.lineWidth = thin + 0.8 * near;
    context.beginPath();
    context.moveTo(moved[0][0], moved[0][1]);
    for (let i = 1; i < moved.length; i++) {
      const a = moved[i - 1];
      const b = moved[i];
      context.quadraticCurveTo(a[0], a[1], (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
    }
    const last = moved[moved.length - 1];
    context.lineTo(last[0], last[1]);
    context.stroke();
  }
}

/** A written page with nothing on it but a place the writing will not go near. It follows you. */
export function AvoidedScript() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    const gaze = { x: -0.55, y: 0.15 };
    const target = { ...gaze };
    let frame = 0;
    let before = 0;
    let moved = 0;
    const tick = (now: number) => {
      const dx = target.x - gaze.x;
      const dy = target.y - gaze.y;
      // It stops a moment after the hand does.
      if (now - moved > 1600 || Math.hypot(dx, dy) < 0.002) {
        frame = 0;
        return;
      }
      const step = 1 - Math.exp(-Math.min(now - before, 100) / 750);
      before = now;
      gaze.x += dx * step;
      gaze.y += dy * step;
      draw(canvas, gaze);
      frame = requestAnimationFrame(tick);
    };
    const follow = (event: PointerEvent) => {
      if (still.matches) return;
      const box = canvas.getBoundingClientRect();
      if (box.bottom < 0 || box.top > window.innerHeight || !box.width) return;
      const x = (event.clientX - box.left) / (box.width / 2) - 1;
      const y = (event.clientY - box.top) / (box.height / 2) - 1;
      const far = Math.max(1, Math.hypot(x, y) / 1.6);
      target.x = x / far;
      target.y = y / far;
      moved = performance.now();
      if (!frame) {
        before = moved;
        frame = requestAnimationFrame(tick);
      }
    };
    const resized = new ResizeObserver(() => {
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(canvas.clientWidth * ratio);
      canvas.height = Math.round(canvas.clientHeight * ratio);
      draw(canvas, gaze);
    });
    resized.observe(canvas);
    window.addEventListener("pointermove", follow, { passive: true });
    window.addEventListener("pointerdown", follow, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      resized.disconnect();
      window.removeEventListener("pointermove", follow);
      window.removeEventListener("pointerdown", follow);
    };
  }, []);
  return <canvas ref={ref} className="avoided-script" />;
}
