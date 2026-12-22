import type { Camera } from "../../draw";
import type { Box } from "../../editor";
import { onBoard, type Point, type Scene } from "../../model";
import type { Editor } from "../types";
import { eventCode, interaction } from "./bindings";

type Marker = {
  point: Point;
  label?: string;
  code?: string;
  pawn?: string;
  kind: "zone" | "interact" | "target";
  selected: boolean;
};

export function mapMarkers(editor: Editor, map: Scene, free: boolean, edit: boolean): Marker[] {
  if (!editor.markers) return [];
  const markers: Marker[] = [];
  const scene = editor.project.active;
  editor.book.events.forEach((event, index) => {
    const selected = editor.current?.id === event.id;
    const label = { code: eventCode(index), label: event.title };
    const target = event.home === scene && interaction(event, map, free);
    if (target && onBoard(map, target, free)) {
      const pawn = event.binding?.kind === "interact" ? event.binding.pawnId : undefined;
      markers.push({ point: target, kind: "interact", selected, pawn, ...label });
    }
    let first = true;
    for (const t of event.triggers) {
      if (t.type !== "enter_zone" || t.scene !== scene || !onBoard(map, t, true)) continue;
      markers.push({ point: t, kind: "zone", selected, ...(first && label) });
      first = false;
    }
  });
  const action = editor.step?.kind === "tactical_action" && editor.step.action;
  if (
    edit &&
    action &&
    (action.op === "move" || action.op === "cell") &&
    action.scene === scene &&
    onBoard(map, action, free)
  ) {
    markers.push({
      point: action,
      kind: "target",
      selected: true,
      label: action.op === "move" ? "移动终点" : "目标地格",
    });
  }
  return markers;
}

const colors = { zone: "#ffd581", interact: "#61f9da", target: "#c1cbff" };

/** Draw after the existing scene, in exactly the same camera transform and animation frame. */
export function drawMarkers(
  ctx: CanvasRenderingContext2D,
  camera: Camera,
  markers: Marker[],
  steps: ReadonlyMap<string, Point>,
  box?: Box,
  erase = false,
) {
  const { cell } = camera;
  const center = ({ point, pawn }: Marker) => {
    const p = pawn ? (steps.get(pawn) ?? point) : point;
    return { x: (p.x + 0.5) * cell, y: (p.y + 0.5) * cell };
  };
  ctx.save();
  ctx.translate(camera.x, camera.y);
  for (const marker of markers) {
    const { x, y } = center(marker);
    const color = colors[marker.kind];
    const radius = cell / 2;
    ctx.fillStyle = color + (marker.kind === "interact" ? "1f" : marker.selected ? "66" : "38");
    ctx.fillRect(x - radius, y - radius, cell, cell);
    ctx.lineWidth = marker.selected && cell >= 8 ? 2 : 1;
    ctx.strokeStyle = color;
    ctx.setLineDash(marker.kind === "interact" ? [5, 3] : []);
    ctx.strokeRect(x - radius + 1, y - radius + 1, cell - 2, cell - 2);
    if (cell < 12 || marker.kind === "interact") continue;
    ctx.save();
    ctx.translate(x, y);
    const d = Math.min(11, cell / 4);
    ctx.strokeStyle = "#361b12aa";
    ctx.lineWidth = 3;
    ctx.fillStyle = color;
    if (marker.kind === "zone") ctx.rotate(Math.PI / 4);
    ctx.strokeRect(-d / 2, -d / 2, d, d);
    ctx.fillRect(-d / 2, -d / 2, d, d);
    ctx.restore();
  }
  if (box) {
    const color = erase ? "#ff806d" : "#82ffdc";
    const x = box.x * cell,
      y = box.y * cell;
    ctx.fillStyle = color + "44";
    ctx.fillRect(x, y, box.width * cell, box.height * cell);
    ctx.strokeStyle = color;
    ctx.setLineDash([6, 4]);
    ctx.lineWidth = 2;
    ctx.strokeRect(x + 1, y + 1, box.width * cell - 2, box.height * cell - 2);
  }
  ctx.setLineDash([]);
  ctx.font = "bold 12px system-ui, sans-serif";
  ctx.lineWidth = 1;
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  const width = ctx.canvas.clientWidth;
  const height = ctx.canvas.clientHeight;
  for (const m of markers) {
    if ((!m.code && !m.label) || (cell < 14 && !m.selected)) continue;
    const { x, y } = center(m);
    if (x + camera.x < 0 || x + camera.x > width || y + camera.y < 0 || y + camera.y > height)
      continue;
    const code = m.code ? m.code + "  " : "";
    const offset = ctx.measureText(code).width;
    let text = m.label ?? "";
    if (text.length > 12) text = text.slice(0, 11) + "…";
    const w = Math.ceil(offset + ctx.measureText(text).width) + 14;
    const left = Math.round(Math.max(-camera.x + 2, Math.min(x - w / 2, width - w - camera.x - 2)));
    const top = Math.round(y + camera.y < cell / 2 + 30 ? y + cell / 2 + 4 : y - cell / 2 - 26);
    ctx.fillStyle = "#0c0b0af2";
    ctx.strokeStyle = colors[m.kind];
    ctx.fillRect(left, top, w, 22);
    ctx.strokeRect(left + 0.5, top + 0.5, w - 1, 21);
    ctx.fillStyle = colors[m.kind];
    ctx.fillText(code, left + 7, top + 11);
    ctx.fillStyle = "#fff";
    ctx.fillText(text, left + 7 + offset, top + 11);
  }
  ctx.restore();
}
