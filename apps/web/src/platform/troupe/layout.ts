import { defaultHForKind, minHForKind, type CustomWidget, type SheetStyle } from "./types";

/** Fixed logical sheet width in pixels (12 cols × 80px) so aspect ratios stay identical across edit, preview, and live play. */
export const CANVAS_BASE_WIDTH = 960;
export const GRID_COLS = 12;
/** Vertical coordinate pitch in pixels (matches the 16x16 pixel dot canvas). */
export const UNIT_Y = 16;
/** Visual spacing between adjacent blocks in pixels. */
export const CELL_GAP = 8;
export const MAX_H = 64;
export const MAX_Y = 400;

/** Determine whether a widget should display a pixel card frame under the active sheet style. */
export function resolveWidgetFramed(w: CustomWidget, sheetStyle: SheetStyle): boolean {
  if (w.kind === "spacer") return false;
  if (typeof w.framed === "boolean") return w.framed;
  if (sheetStyle === "cards") {
    return w.kind !== "divider";
  }
  return false;
}

export type PlacedWidget = CustomWidget & {
  span: number; // 1..12 columns
  x: number; // 1..12 starting column
  y: number; // 1..400 starting vertical unit (1 unit = 16px)
  h: number; // 2..64 height in vertical units
};

export type Rect = {
  x: number;
  y: number;
  span: number;
  h: number;
};

export function clampSpan(span: number): number {
  return Math.max(1, Math.min(GRID_COLS, Math.trunc(Number.isFinite(span) ? span : 6)));
}

export function clampX(x: number, span: number): number {
  const s = clampSpan(span);
  return Math.max(1, Math.min(GRID_COLS - s + 1, Math.trunc(Number.isFinite(x) ? x : 1)));
}

export function clampY(y: number): number {
  return Math.max(1, Math.min(MAX_Y, Math.trunc(Number.isFinite(y) ? y : 1)));
}

export function clampH(h: number, kind: CustomWidget["kind"]): number {
  const minH = minHForKind(kind);
  const val = Number.isFinite(h) ? Math.trunc(h) : defaultHForKind(kind);
  return Math.max(minH, Math.min(MAX_H, val));
}

export function inferInitialH(w: CustomWidget): number {
  if (typeof w.h === "number" && Number.isFinite(w.h) && w.h >= 2) {
    return clampH(w.h, w.kind);
  }
  if (typeof w.height === "number" && Number.isFinite(w.height) && w.height > 0) {
    const extra = w.kind === "portrait" ? 56 : CELL_GAP;
    return clampH(Math.round((w.height + extra) / UNIT_Y), w.kind);
  }
  return defaultHForKind(w.kind);
}

export function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.span && b.x < a.x + a.span && a.y < b.y + b.h && b.y < a.y + a.h;
}

export function hasCollision(
  widgets: readonly PlacedWidget[],
  candidate: Rect,
  ignoreId?: string,
): boolean {
  return widgets.some((w) => w.id !== ignoreId && rectsOverlap(w, candidate));
}

export function maxBottomY(widgets: readonly PlacedWidget[]): number {
  let max = 0;
  for (const w of widgets) {
    const bottom = w.y + w.h - 1;
    if (bottom > max) max = bottom;
  }
  return max;
}

/** Natural reading order (top-to-bottom, left-to-right). */
export function sortByCanvasOrder(widgets: readonly PlacedWidget[]): PlacedWidget[] {
  return [...widgets].sort((a, b) => (a.y !== b.y ? a.y - b.y : a.x - b.x));
}

/**
 * Resolve overlaps while keeping `pinnedId` fixed at its desired coordinate.
 * Only colliding blocks shift downward; intentional blank vertical space elsewhere is untouched!
 */
export function resolveOverlaps(
  widgets: readonly PlacedWidget[],
  pinnedId?: string,
): PlacedWidget[] {
  const list: PlacedWidget[] = widgets.map((w) => {
    const span = clampSpan(w.span);
    return {
      ...w,
      span,
      x: clampX(w.x, span),
      y: clampY(w.y),
      h: clampH(w.h, w.kind),
    };
  });

  // Sort by (y, x) with pinned block placed first so it wins its exact target spot.
  const sorted = sortByCanvasOrder(list);
  const ordered = pinnedId
    ? [...sorted.filter((w) => w.id === pinnedId), ...sorted.filter((w) => w.id !== pinnedId)]
    : sorted;

  const placed: PlacedWidget[] = [];
  for (const item of ordered) {
    let curY = item.y;
    let guard = 0;
    while (guard < 400) {
      const blocker = placed.find((p) =>
        rectsOverlap(p, { x: item.x, y: curY, span: item.span, h: item.h }),
      );
      if (!blocker) break;
      curY = blocker.y + blocker.h;
      guard++;
    }
    placed.push({ ...item, y: clampY(curY) });
  }
  return sortByCanvasOrder(placed);
}

/**
 * Normalize any widget list into pure 2D `(x, y, span, h)` coordinates.
 * Transparently migrates legacy templates that lacked `h` or lacked `x`/`y`.
 */
export function normalizeLayout(widgets: readonly CustomWidget[]): PlacedWidget[] {
  if (widgets.length === 0) return [];
  const hasExplicitH = widgets.some((w) => typeof w.h === "number" && Number.isFinite(w.h));
  const hasAnyCoords = widgets.some(
    (w) =>
      typeof w.x === "number" &&
      Number.isFinite(w.x) &&
      typeof w.y === "number" &&
      Number.isFinite(w.y),
  );

  // Case 1: Modern pure-coordinate layout (already has `x`, `y`, `h`).
  if (hasExplicitH && hasAnyCoords) {
    const placed: PlacedWidget[] = [];
    for (const w of widgets) {
      const span = clampSpan(w.span);
      const h = inferInitialH(w);
      const hasXY =
        typeof w.x === "number" &&
        Number.isFinite(w.x) &&
        typeof w.y === "number" &&
        Number.isFinite(w.y);
      if (hasXY) {
        placed.push({ ...w, span, x: clampX(w.x!, span), y: clampY(w.y!), h });
      } else {
        const y = maxBottomY(placed) + 1;
        placed.push({ ...w, span, x: 1, y, h });
      }
    }
    return resolveOverlaps(placed);
  }

  // Case 2: Legacy row-based template (had row numbers y=1,2,3 without `h`, or pure 1D array).
  // Group by legacy row or auto-flow horizontally, then assign non-overlapping `y` in UNIT_Y steps.
  const placed: PlacedWidget[] = [];
  if (hasAnyCoords) {
    const byLegacyRow = new Map<number, CustomWidget[]>();
    for (const w of widgets) {
      const r = typeof w.y === "number" && Number.isFinite(w.y) ? Math.trunc(w.y) : 999;
      const arr = byLegacyRow.get(r) ?? [];
      arr.push(w);
      byLegacyRow.set(r, arr);
    }
    let nextY = 1;
    const rows = Array.from(byLegacyRow.keys()).sort((a, b) => a - b);
    for (const r of rows) {
      const group = (byLegacyRow.get(r) ?? []).sort((a, b) => (a.x ?? 1) - (b.x ?? 1));
      let rowMaxH = 0;
      for (const w of group) {
        const span = clampSpan(w.span);
        const x = clampX(w.x ?? 1, span);
        const h = inferInitialH(w);
        placed.push({ ...w, span, x, y: nextY, h });
        if (h > rowMaxH) rowMaxH = h;
      }
      nextY += Math.max(1, rowMaxH);
    }
    return resolveOverlaps(placed);
  }

  // Pure 1D auto-flow
  let cursorX = 1;
  let cursorY = 1;
  let bandMaxH = 0;
  for (const w of widgets) {
    const span = clampSpan(w.span);
    const h = inferInitialH(w);
    if (cursorX + span - 1 > GRID_COLS) {
      cursorX = 1;
      cursorY += Math.max(1, bandMaxH);
      bandMaxH = 0;
    }
    placed.push({ ...w, span, x: cursorX, y: cursorY, h });
    cursorX += span;
    if (h > bandMaxH) bandMaxH = h;
  }
  return resolveOverlaps(placed);
}

/** Append a clicked palette widget cleanly at the bottom (or right side of the bottom band if it fits). */
export function findAppendPosition(
  widgets: readonly PlacedWidget[],
  span: number,
  h: number,
): { x: number; y: number } {
  if (widgets.length === 0) return { x: 1, y: 1 };
  const s = clampSpan(span);
  // Check if it fits cleanly to the right of the last widget at the same y
  const last = sortByCanvasOrder(widgets)[widgets.length - 1];
  const candidateX = last.x + last.span;
  if (
    candidateX + s - 1 <= GRID_COLS &&
    !hasCollision(widgets, { x: candidateX, y: last.y, span: s, h })
  ) {
    return { x: candidateX, y: last.y };
  }
  return { x: 1, y: maxBottomY(widgets) + 1 };
}

/** Place or move a widget to exact `(targetX, targetY)`, pushing only colliding neighbors down. */
export function placeWidgetAtCoord(
  widgets: readonly PlacedWidget[],
  widget: CustomWidget,
  targetX: number,
  targetY: number,
  isExisting: boolean,
): PlacedWidget[] {
  const span = clampSpan(widget.span);
  const h = inferInitialH(widget);
  const placed: PlacedWidget = {
    ...widget,
    span,
    x: clampX(targetX, span),
    y: clampY(targetY),
    h,
  };
  const rest = isExisting ? widgets.filter((w) => w.id !== widget.id) : [...widgets];
  return resolveOverlaps([...rest, placed], placed.id);
}

/** Resize a widget's `(span, h)` in place, pushing only colliding neighbors down. */
export function resizeWidgetRect(
  widgets: readonly PlacedWidget[],
  id: string,
  nextSpan: number,
  nextH: number,
): PlacedWidget[] {
  const target = widgets.find((w) => w.id === id);
  if (!target) return [...widgets];
  const span = clampSpan(nextSpan);
  const h = clampH(nextH, target.kind);
  const x = clampX(target.x, span);
  const updated: PlacedWidget = { ...target, span, h, x };
  const others = widgets.filter((w) => w.id !== id);
  return resolveOverlaps([...others, updated], id);
}

/** Push all widgets starting at or below `fromY` downward by `deltaUnits` to open blank canvas space. */
export function insertVerticalSpace(
  widgets: readonly PlacedWidget[],
  fromY: number,
  deltaUnits = 4,
): PlacedWidget[] {
  const yCut = Math.max(1, Math.trunc(fromY));
  const delta = Math.max(1, Math.trunc(deltaUnits));
  return sortByCanvasOrder(
    widgets.map((w) => (w.y >= yCut ? { ...w, y: clampY(w.y + delta) } : w)),
  );
}

/** CSS positioning helper for a widget inside a 12-col × UNIT_Y coordinate canvas. */
export function canvasItemStyle(w: { x: number; y: number; span: number; h: number }) {
  const leftPct = ((w.x - 1) / GRID_COLS) * 100;
  const widthPct = (w.span / GRID_COLS) * 100;
  return {
    left: `calc(${leftPct}% + ${CELL_GAP / 2}px)`,
    width: `calc(${widthPct}% - ${CELL_GAP}px)`,
    top: `${(w.y - 1) * UNIT_Y}px`,
    height: `${Math.max(UNIT_Y, w.h * UNIT_Y - CELL_GAP)}px`,
  };
}
