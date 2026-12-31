import {
  Fragment,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type {
  FormEvent,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
  ReactNode,
  WheelEvent as ReactWheelEvent,
} from "react";
import { getStroke } from "perfect-freehand";
import {
  ArrowUpRight,
  Eraser,
  Hand,
  LocateFixed,
  Map as MapIcon,
  Lock,
  LockOpen,
  Minus,
  MousePointer2,
  Pencil,
  Pin,
  Plus,
  Spline,
  Square,
  StickyNote,
  Trash2,
  Type,
  Undo2,
  X,
} from "lucide-react";
import { ApiError } from "../../api";
import { isTableLive, useTableNotice } from "../realtime";
import { clearBoard, getBoard, lockBoard, postBoardOps, type BoardOp } from "./api";
import { BATCH_BYTES, requests, type Queued } from "./batch";
import {
  applyChange,
  arrowFrom,
  boxOf,
  clampMove,
  clipTrail,
  draftOf,
  drawingOrder,
  emptyBoard,
  erasePathD,
  erasePoints,
  foldOwn,
  fullyErased,
  inkPoints,
  isErasable,
  LIMITS,
  mayEdit,
  movedBy,
  nearPath,
  outlinePath,
  pinOf,
  placeBox,
  rectFrom,
  strokeFrom,
  WORLD,
  type BoardChange,
  type BoardObject,
  type BoardState,
  type CardData,
  type DraftObject,
  type ErasableData,
  type ErasePath,
  type TextData,
} from "./model";
import { newId, wrapText } from "./text";
import "./board.css";

// The clue board drawer of a generic table (lazy chunk): a shared whiteboard from -1000 to 1000
// on both axes, opened at (0, 0). Pens draw with their pressure (Pointer Events); once a pen has
// been seen, fingers only pan and pinch, so a palm on the screen never draws. A finished stroke
// or shape is sent at once; others' changes arrive over the table's channel. The eraser rubs out
// what it passes over, as on paper; Ctrl+Z (or the undo button) takes back one's own last change.

type Tool = "select" | "pan" | "pen" | "rect" | "arrow" | "text" | "card" | "link" | "eraser";
type View = { cx: number; cy: number; scale: number };
type Pending = { obj: DraftObject | null; token: number };
type Box = [number, number, number, number];
type Gesture =
  | { kind: "pan"; id: number; x: number; y: number; cx: number; cy: number }
  | { kind: "stroke"; id: number; points: number[]; pen: boolean }
  | { kind: "rect" | "arrow"; id: number; a: [number, number]; b: [number, number] }
  | { kind: "move"; id: number; objectId: string; start: [number, number]; dx: number; dy: number }
  | {
      kind: "erase";
      id: number;
      /** The eraser's width, in world units. */
      width: number;
      /** The objects the eraser has passed near (its path is kept outside React). */
      touched: Set<string>;
    }
  | {
      kind: "tap";
      id: number;
      x: number;
      y: number;
      at: [number, number];
      /** The object under the pointer when it went down (later events go to the canvas). */
      target: string | null;
      reading?: boolean;
    };

const INK = ["#1f2937", "#dc2626", "#2563eb", "#16a34a", "#d97706", "#7c3aed"];
const PAPER = ["#fef3c7", "#fde2e4", "#dbeafe", "#dcfce7", "#f3f4f6"];
const WIDTHS = [2, 4, 8];
/** Eraser widths, in world units: like a paint program's, they grow on screen as you zoom in. */
const ERASERS = [12, 28, 64];
const STRING = "#c81e1e";
/** The tools that take a colour, and those that also take a line width. */
const coloured = new Set<Tool>(["pen", "rect", "arrow", "text", "card"]);
const sized = new Set<Tool>(["pen", "rect", "arrow"]);
const MIN_SCALE = 0.2;
const MAX_SCALE = 4;
/** The most changes one can undo. */
const UNDO_LIMIT = 50;

const tools: { id: Tool; label: string; icon: ReactNode; draws?: boolean }[] = [
  { id: "select", label: "选择和移动", icon: <MousePointer2 size={16} /> },
  { id: "pan", label: "拖动画布", icon: <Hand size={16} /> },
  { id: "pen", label: "画笔（压感笔按力度）", icon: <Pencil size={16} />, draws: true },
  { id: "rect", label: "拉框", icon: <Square size={16} />, draws: true },
  { id: "arrow", label: "箭头", icon: <ArrowUpRight size={16} />, draws: true },
  { id: "text", label: "文字", icon: <Type size={16} />, draws: true },
  { id: "card", label: "钉线索卡", icon: <StickyNote size={16} />, draws: true },
  { id: "link", label: "红线连接两张线索卡", icon: <Spline size={16} />, draws: true },
  { id: "eraser", label: "橡皮（擦掉经过的地方）", icon: <Eraser size={16} />, draws: true },
];

const strokePaths = new WeakMap<object, string>();
function strokePath(o: BoardObject & { kind: "stroke" }) {
  let d = strokePaths.get(o);
  if (d === undefined) {
    d = freehand(o.points, o.x, o.y, o.width, o.pressure);
    strokePaths.set(o, d);
  }
  return d;
}
function freehand(points: number[], x: number, y: number, width: number, pressure: boolean) {
  const input: number[][] = [];
  for (let i = 0; i < points.length; i += 3)
    input.push([x + points[i], y + points[i + 1], points[i + 2]]);
  return outlinePath(
    getStroke(input, {
      size: width * 2,
      thinning: pressure ? 0.65 : 0.5,
      smoothing: 0.5,
      streamline: 0.4,
      simulatePressure: !pressure,
      last: true,
    }),
  );
}

/** The height of a text object's wrapped lines. */
const textHeight = (o: TextData) =>
  wrapText(o.text, o.w, `${o.size}px ${FONT}`).length * o.size * 1.3;
/** How far ink reaches beyond the points `inkPoints` gives. */
function inkRadius(o: ErasableData) {
  switch (o.kind) {
    case "stroke":
      return o.width;
    case "rect":
      return o.width / 2;
    case "arrow":
      return o.width / 2 + (10 + o.width * 2.5) * 0.55;
    case "text":
      return Math.max(2, o.size / 6);
  }
}
/** The box an object puts ink in. */
function inkBox(o: ErasableData): Box {
  if (o.kind === "text") return [o.x, o.y, o.x + o.w, o.y + Math.max(o.size, textHeight(o))];
  const [x1, y1, x2, y2] = boxOf(o)!;
  const r = inkRadius(o);
  return [x1 - r, y1 - r, x2 + r, y2 + r];
}
/** Whether an eraser path (relative to the object) passes over any of its ink. */
function rubsInk(o: ErasableData, path: ErasePath) {
  const ink = inkPoints(o, o.kind === "text" ? textHeight(o) : 0);
  const r = path.w / 2 + inkRadius(o);
  for (let i = 0; i < ink.length; i += 2)
    if (nearPath(ink[i] - o.x, ink[i + 1] - o.y, path.p, r)) return true;
  return false;
}

export default function ClueBoard({
  tableId,
  me,
  host,
  member,
  ended,
  names,
  active,
  mobile = false,
  readOnly = false,
  reader,
  openMap,
  onClose,
}: {
  tableId: string;
  me: string;
  host: boolean;
  member: boolean;
  ended: boolean;
  names: ReadonlyMap<string, string>;
  /** The drawer is out: keys act on the board, and without a channel it looks for changes. */
  active: boolean;
  mobile?: boolean;
  /** A local viewing lock, independent of the host's shared board lock. */
  readOnly?: boolean;
  reader?: {
    open: (id: string) => void;
    toolbar: (cards: readonly (BoardObject & CardData)[]) => ReactNode;
  };
  openMap?: () => void;
  onClose?: () => void;
}) {
  const [board, setBoard] = useState<BoardState>(emptyBoard);
  const boardRef = useRef(board);
  const [loaded, setLoaded] = useState(false);
  const [pending, setPending] = useState<ReadonlyMap<string, Pending>>(new Map());
  const [view, setView] = useState<View>({ cx: 0, cy: 0, scale: 1 });
  const viewRef = useRef(view);
  const [size, setSize] = useState({ w: 800, h: 600 });
  const [tool, setTool] = useState<Tool>(mobile ? "pan" : "pen");
  const [color, setColor] = useState(INK[0]);
  const [width, setWidth] = useState(WIDTHS[1]);
  const [eraserSize, setEraserSize] = useState(ERASERS[1]);
  const [paper, setPaper] = useState(PAPER[0]);
  const [gesture, setGesture] = useState<Gesture | null>(null);
  const gestureRef = useRef<Gesture | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [linkFrom, setLinkFrom] = useState<string | null>(null);
  const [dialog, setDialog] = useState<
    | { mode: "text"; at: [number, number]; editing?: BoardObject & TextData }
    | { mode: "card"; at: [number, number]; editing?: BoardObject & CardData }
    | null
  >(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [penSeen, setPenSeen] = useState(false);
  const penRef = useRef(false);
  const svgRef = useRef<SVGSVGElement>(null);
  /** The pointer's world position and the eraser's outline: drawn outside React, per move. */
  const coordRef = useRef<HTMLSpanElement>(null);
  const ringRef = useRef<SVGCircleElement>(null);
  /** The eraser's path in world [x, y] pairs, and the element showing it inside the masks. */
  const trail = useRef<number[]>([]);
  const liveRef = useRef<SVGPathElement>(null);
  const touches = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ dist: number; mid: [number, number]; view: View } | null>(null);
  const tokens = useRef(0);
  const queue = useRef<Queued[]>([]);
  const sending = useRef(false);
  const catching = useRef<Promise<void> | null>(null);
  const loadedRef = useRef(false);
  /** Per change of one's own, the operations that take it back; newest last. */
  const undoStack = useRef<BoardOp[][]>([]);
  const [undoCount, setUndoCount] = useState(0);

  const canDraw = !readOnly && (host || member) && !ended && (!board.locked || host);
  const viewing = readOnly || (!!reader && !canDraw);
  useLayoutEffect(() => {
    if (!viewing) return;
    // Relocking mid-gesture must not commit on pointerup or revive a draft on unlock.
    gestureRef.current = null;
    trail.current = [];
    touches.current.clear();
    pinch.current = null;
    ringRef.current?.removeAttribute("data-on");
    setGesture(null);
    setTool("pan");
    setDialog(null);
    setSelected(null);
    setLinkFrom(null);
  }, [viewing]);
  const canEdit = useCallback(
    (o: { createdBy: string }) => canDraw && mayEdit(o, me, host),
    [canDraw, me, host],
  );
  const liveId = `cb-live-${tableId}`;

  const commitBoard = (next: BoardState) => {
    boardRef.current = next;
    setBoard(next);
  };
  const changeView = (next: View) => {
    const scale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, next.scale));
    const clamped = {
      scale,
      cx: Math.max(-WORLD, Math.min(WORLD, next.cx)),
      cy: Math.max(-WORLD, Math.min(WORLD, next.cy)),
    };
    viewRef.current = clamped;
    setView(clamped);
  };
  const showError = (err: unknown) =>
    setNotice(err instanceof ApiError || err instanceof Error ? err.message : "线索板出错了。");

  // ----- Undo -----
  const remember = useCallback((inverse: BoardOp[]) => {
    if (!inverse.length) return;
    undoStack.current.push(inverse);
    if (undoStack.current.length > UNDO_LIMIT) undoStack.current.shift();
    setUndoCount(undoStack.current.length);
  }, []);
  const forgetUndo = useCallback(() => {
    undoStack.current = [];
    setUndoCount(0);
  }, []);

  // ----- Sync -----
  const catchUp = useCallback(async () => {
    if (catching.current) return catching.current;
    const run = (async () => {
      try {
        const since = boardRef.current.seq;
        const change = await getBoard(tableId, loadedRef.current ? since : undefined);
        const { state } = applyChange(boardRef.current, change, true);
        commitBoard(state);
        loadedRef.current = true;
        setLoaded(true);
      } catch (err) {
        showError(err);
      } finally {
        catching.current = null;
      }
    })();
    catching.current = run;
    return run;
  }, [tableId]);
  /** Folds in a change; true when changes before it were missed (they are being read). */
  const incoming = useCallback(
    (change: BoardChange) => {
      if (change.tableId !== tableId) return false;
      const { state, gap } = applyChange(boardRef.current, change);
      if (gap) {
        void catchUp();
        return true;
      }
      commitBoard(state);
      return false;
    },
    [tableId, catchUp],
  );
  useEffect(() => {
    // On first opening, and on opening again (pushes may have been missed meanwhile).
    if (active) void catchUp();
  }, [active, catchUp]);
  useTableNotice(
    tableId,
    "table:board",
    (payload) => {
      const change = payload as BoardChange;
      // Pushed whole only when a host cleared the board: nothing of before is there to undo.
      if (change.tableId === tableId && change.reset) forgetUndo();
      incoming(change);
    },
    () => void catchUp(),
  );
  useEffect(() => {
    // Without the table's channel, look for changes every few seconds.
    if (!active) return;
    const timer = window.setInterval(() => {
      if (!isTableLive(tableId) && document.visibilityState === "visible") void catchUp();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [active, tableId, catchUp]);

  const flush = useCallback(async () => {
    if (sending.current) return;
    sending.current = true;
    try {
      while (queue.current.length) {
        // Send what is waiting in as few requests as the limits allow.
        const batch: BoardOp[] = [];
        const sent = new Map<string, number>();
        let bytes = 0;
        while (queue.current.length) {
          const next = queue.current[0];
          if (
            batch.length &&
            (batch.length + next.ops.length > LIMITS.ops || bytes + next.bytes > BATCH_BYTES)
          )
            break;
          queue.current.shift();
          batch.push(...next.ops);
          bytes += next.bytes;
          next.tokens.forEach((t, id) => sent.set(id, t));
        }
        try {
          const result = await postBoardOps(tableId, batch);
          if (incoming(result)) {
            // Others' changes before this one were missed: show this one's objects now, and
            // stop showing the local copies only once the board has caught up.
            commitBoard(foldOwn(boardRef.current, result));
            await catchUp();
          }
          if (result.rejected.length) setNotice(result.rejected[0].message);
        } catch (err) {
          showError(err);
          await catchUp();
        } finally {
          // Show the board's own version of what was sent, unless it changed here since.
          setPending((prev) => {
            const next = new Map(prev);
            sent.forEach((token, id) => {
              if (next.get(id)?.token === token) next.delete(id);
            });
            return next;
          });
        }
      }
    } finally {
      sending.current = false;
    }
  }, [tableId, incoming, catchUp]);

  /** Shows `local` at once and sends `ops`. */
  const send = useCallback(
    (ops: BoardOp[], local: [string, DraftObject | null][]) => {
      if (readOnly || !ops.length) return;
      // Numbered here, not in the updater: React may run an updater later, or twice.
      const sent = new Map<string, number>();
      for (const [id] of local) sent.set(id, ++tokens.current);
      setPending((prev) => {
        const next = new Map(prev);
        for (const [id, obj] of local) next.set(id, { obj, token: sent.get(id)! });
        return next;
      });
      queue.current.push(...requests(ops, sent));
      void flush();
    },
    [flush, readOnly],
  );

  // ----- What is shown: the board with local changes over it -----
  const objects = useMemo(() => {
    const merged = new Map(board.objects);
    const now = new Date().toISOString();
    for (const [id, { obj }] of pending) {
      if (!obj) {
        merged.delete(id);
        continue;
      }
      const old = merged.get(id);
      merged.set(id, {
        ...obj,
        createdBy: old?.createdBy ?? me,
        createdAt: old?.createdAt ?? now,
        updatedBy: me,
        updatedAt: now,
        seq: old?.seq ?? board.seq,
      } as BoardObject);
    }
    return merged;
  }, [board, pending, me]);
  const lookup = useCallback((id: string) => objects.get(id), [objects]);
  // Strings whose cards are gone disappear with them.
  const visible = useMemo(
    () =>
      drawingOrder(objects.values()).filter(
        (o) =>
          o.kind !== "link" ||
          (objects.get(o.from)?.kind === "card" && objects.get(o.to)?.kind === "card"),
      ),
    [objects],
  );
  /** Where each object the eraser works on has ink, to find what an eraser passes over. */
  const inkBoxes = useMemo(() => {
    const boxes = new Map<string, Box>();
    for (const o of visible) if (isErasable(o)) boxes.set(o.id, inkBox(o));
    return boxes;
  }, [visible]);

  const undo = useCallback(() => {
    if (!canDraw) return;
    // The newest change that can still be taken back; one whose objects are gone is skipped.
    while (undoStack.current.length) {
      const entry = undoStack.current.pop()!;
      const ops: BoardOp[] = [];
      const local: [string, DraftObject | null][] = [];
      for (const op of entry) {
        if (op.op === "delete") {
          if (!objects.has(op.id)) continue;
          ops.push(op);
          local.push([op.id, null]);
        } else if (op.op === "patch") {
          const o = objects.get(op.id);
          if (!o) continue;
          ops.push(op);
          local.push([op.id, { ...draftOf(o), ...op.set } as DraftObject]);
        } else if (op.op === "restore") {
          if (objects.has(op.object.id)) continue;
          ops.push(op);
          local.push([op.object.id, op.object]);
        }
      }
      if (ops.length) {
        send(ops, local);
        break;
      }
    }
    setUndoCount(undoStack.current.length);
  }, [canDraw, objects, send]);

  // ----- Geometry -----
  const cards = useMemo(() => visible.filter((o) => o.kind === "card"), [visible]);
  const latestCard = cards.at(-1);
  const locateCard = useCallback(() => {
    const svg = svgRef.current;
    if (!latestCard || !svg?.clientWidth || !svg.clientHeight) return;
    const { x, y, w, h } = latestCard;
    changeView({
      cx: x + w / 2,
      cy: y + h / 2,
      scale: Math.min(1, (svg.clientWidth - 24) / w, (svg.clientHeight - 24) / h),
    });
  }, [latestCard]);
  // Only frame the initial board. Incoming cards must never move a reader's viewport.
  const framed = useRef(false);
  useEffect(() => {
    if (framed.current || !loaded || !active) return;
    framed.current = true;
    if (mobile && !gestureRef.current) locateCard();
  }, [mobile, active, loaded, locateCard]);
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg?.parentElement) return;
    // Old Android WebViews report the SVG drawing bounds, not the viewport.
    // The canvas fills the HTML stage, whose content box is the visible area.
    const observer = new ResizeObserver(([entry]) => {
      const { width: w, height: h } = entry.contentRect;
      if (w > 0 && h > 0) setSize({ w, h });
    });
    observer.observe(svg.parentElement);
    return () => observer.disconnect();
  }, []);
  const toWorld = (clientX: number, clientY: number): [number, number] => {
    const rect = svgRef.current!.getBoundingClientRect();
    const v = viewRef.current;
    return [
      v.cx + (clientX - rect.left - rect.width / 2) / v.scale,
      v.cy + (clientY - rect.top - rect.height / 2) / v.scale,
    ];
  };
  const viewBox = `${view.cx - size.w / 2 / view.scale} ${view.cy - size.h / 2 / view.scale} ${
    size.w / view.scale
  } ${size.h / view.scale}`;
  const zoomAt = (factor: number, clientX?: number, clientY?: number) => {
    const v = viewRef.current;
    const scale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, v.scale * factor));
    if (clientX === undefined || clientY === undefined) {
      changeView({ ...v, scale });
      return;
    }
    // Keep the world point under the pointer where it is.
    const [wx, wy] = toWorld(clientX, clientY);
    changeView({
      scale,
      cx: wx - (wx - v.cx) * (v.scale / scale),
      cy: wy - (wy - v.cy) * (v.scale / scale),
    });
  };
  /** The pointer's coordinates in the footer and, with `ring`, the eraser's outline around it. */
  const showPointer = (at: [number, number] | null, ring: number | null) => {
    const coord = coordRef.current;
    if (coord) coord.textContent = at ? `${Math.round(at[0])}, ${Math.round(at[1])}` : "";
    const circle = ringRef.current;
    if (!circle) return;
    if (at && ring) {
      circle.setAttribute("cx", String(at[0]));
      circle.setAttribute("cy", String(at[1]));
      circle.setAttribute("r", String(ring / 2));
      circle.setAttribute("data-on", "");
    } else circle.removeAttribute("data-on");
  };

  // ----- Pointers -----
  const setG = (g: Gesture | null) => {
    gestureRef.current = g;
    setGesture(g);
  };
  const targetId = (el: EventTarget | Element | null) =>
    (el instanceof Element ? el.closest("[data-board-id]") : null)?.getAttribute("data-board-id") ??
    null;
  /** Adds what the eraser passes over going from a to b; true when that is anything new. */
  const rub = (g: Gesture & { kind: "erase" }, a: [number, number], b: [number, number]) => {
    const r = g.width / 2;
    const [x1, y1] = [Math.min(a[0], b[0]) - r, Math.min(a[1], b[1]) - r];
    const [x2, y2] = [Math.max(a[0], b[0]) + r, Math.max(a[1], b[1]) + r];
    let grew = false;
    for (const [id, box] of inkBoxes)
      if (!g.touched.has(id) && box[0] <= x2 && box[2] >= x1 && box[1] <= y2 && box[3] >= y1) {
        g.touched.add(id);
        grew = true;
      }
    return grew;
  };
  const drawTrail = () => liveRef.current?.setAttribute("d", erasePathD(trail.current));
  const dropTrail = () => {
    trail.current = [];
    drawTrail();
  };

  const finishStroke = (g: Gesture & { kind: "stroke" }) => {
    if (g.points.length < 6 && g.points.length !== 3) return;
    const stroke = strokeFrom(newId(), g.points, { color, width, pressure: g.pen });
    send([{ op: "put", object: stroke }], [[stroke.id, stroke]]);
    remember([{ op: "delete", id: stroke.id }]);
  };
  /**
   * Rubs out what the eraser passed over, of the objects one may change: their eraser paths grow
   * by the part of its path over them, and one rubbed out entirely is removed.
   */
  const finishErase = (g: Gesture & { kind: "erase" }) => {
    const path = trail.current;
    dropTrail();
    const ops: BoardOp[] = [];
    const local: [string, DraftObject | null][] = [];
    const inverse: BoardOp[] = [];
    let others = false;
    let worn = false;
    for (const id of g.touched) {
      const o = objects.get(id);
      if (!o || !isErasable(o)) continue;
      if (!canEdit(o)) {
        others = true;
        continue;
      }
      const paths = clipTrail(path, g.width, inkBox(o), [o.x, o.y]).filter((e) => rubsInk(o, e));
      if (!paths.length) continue;
      const before = o.erase ?? [];
      const after = [...before, ...paths];
      if (fullyErased(o, after, o.kind === "text" ? textHeight(o) : 0)) {
        ops.push({ op: "delete", id });
        local.push([id, null]);
        inverse.push({ op: "restore", object: draftOf(o) });
        if (selected === id) setSelected(null);
      } else if (after.length > LIMITS.erasePaths || erasePoints(after) > LIMITS.erasePoints)
        worn = true;
      else {
        ops.push({ op: "erase", id, paths });
        local.push([id, { ...draftOf(o), erase: after } as DraftObject]);
        inverse.push({ op: "patch", id, set: { erase: before } });
      }
    }
    send(ops, local);
    remember(inverse);
    if (worn) setNotice("有的内容已经擦得太碎了，请用「选择」点中后整个删掉。");
    else if (others && !ops.length) setNotice("只能擦掉自己画的内容（主持人可以擦全部）。");
  };

  const onPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (e.pointerType === "pen" && !penRef.current) {
      penRef.current = true;
      setPenSeen(true);
    }
    const svg = svgRef.current!;
    if (e.pointerType === "touch") {
      touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touches.current.size === 2) {
        // A second finger: pinch and pan, dropping whatever the first one began.
        const [a, b] = [...touches.current.values()];
        pinch.current = {
          dist: Math.hypot(a.x - b.x, a.y - b.y),
          mid: [(a.x + b.x) / 2, (a.y + b.y) / 2],
          view: viewRef.current,
        };
        if (gestureRef.current?.kind === "erase") dropTrail();
        setG(null);
        return;
      }
    }
    if (gestureRef.current) return;
    try {
      svg.setPointerCapture(e.pointerId);
    } catch {
      // A pointer that is no longer active: draw without capture.
    }
    const at = toWorld(e.clientX, e.clientY);
    const panning =
      tool === "pan" ||
      e.button === 1 ||
      (e.pointerType === "touch" && penRef.current) ||
      (!canDraw && tool !== "select");
    if (panning) {
      const target = reader && e.button === 0 ? targetId(e.target) : null;
      if (target && objects.get(target)?.kind === "card") {
        setG({
          kind: "tap",
          id: e.pointerId,
          x: e.clientX,
          y: e.clientY,
          at,
          target,
          reading: true,
        });
        return;
      }
      setG({ kind: "pan", id: e.pointerId, x: e.clientX, y: e.clientY, ...viewRef.current });
      return;
    }
    // A pen's eraser end (or its barrel button) erases whatever tool is chosen.
    const penErase = e.pointerType === "pen" && (e.buttons & 32 || e.button === 5);
    const current: Tool = penErase ? "eraser" : tool;
    switch (current) {
      case "select": {
        const id = targetId(e.target);
        const o = id ? objects.get(id) : undefined;
        setSelected(o?.id ?? null);
        if (o && canEdit(o) && o.kind !== "link")
          setG({ kind: "move", id: e.pointerId, objectId: o.id, start: at, dx: 0, dy: 0 });
        else setG({ kind: "pan", id: e.pointerId, x: e.clientX, y: e.clientY, ...viewRef.current });
        return;
      }
      case "pen":
        setG({
          kind: "stroke",
          id: e.pointerId,
          points: [at[0], at[1], e.pointerType === "pen" ? e.pressure : 0.5],
          pen: e.pointerType === "pen",
        });
        return;
      case "rect":
      case "arrow":
        setG({ kind: current, id: e.pointerId, a: at, b: at });
        return;
      case "eraser": {
        const g: Gesture & { kind: "erase" } = {
          kind: "erase",
          id: e.pointerId,
          width: eraserSize,
          touched: new Set(),
        };
        trail.current = [at[0], at[1]];
        rub(g, at, at);
        setG(g);
        drawTrail();
        showPointer(at, g.width);
        return;
      }
      default:
        setG({
          kind: "tap",
          id: e.pointerId,
          x: e.clientX,
          y: e.clientY,
          at,
          target: targetId(e.target),
        });
    }
  };

  const onPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    const g = gestureRef.current;
    if (e.pointerType !== "touch" || !penRef.current) {
      const ring = g?.kind === "erase" ? g.width : canDraw && tool === "eraser" ? eraserSize : null;
      showPointer(toWorld(e.clientX, e.clientY), ring);
    }
    if (e.pointerType === "touch" && touches.current.has(e.pointerId)) {
      touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch.current && touches.current.size >= 2) {
        const [a, b] = [...touches.current.values()];
        const dist = Math.hypot(a.x - b.x, a.y - b.y);
        const mid: [number, number] = [(a.x + b.x) / 2, (a.y + b.y) / 2];
        if (pinch.current.dist < 1) {
          // The fingers went down on one spot: measure from where they are now.
          pinch.current = { dist, mid, view: viewRef.current };
          return;
        }
        const p = pinch.current;
        const scale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, (p.view.scale * dist) / p.dist));
        changeView({
          scale,
          cx: p.view.cx - (mid[0] - p.mid[0]) / scale,
          cy: p.view.cy - (mid[1] - p.mid[1]) / scale,
        });
        return;
      }
    }
    if (!g || g.id !== e.pointerId) return;
    // Every sample the browser coalesced into this event, for smooth lines.
    const samples = () => {
      const coalesced = e.nativeEvent.getCoalescedEvents?.() ?? [];
      return coalesced.length ? coalesced : [e.nativeEvent];
    };
    switch (g.kind) {
      case "pan": {
        const v = viewRef.current;
        changeView({
          scale: v.scale,
          cx: g.cx - (e.clientX - g.x) / v.scale,
          cy: g.cy - (e.clientY - g.y) / v.scale,
        });
        return;
      }
      case "stroke": {
        let points = [...g.points];
        for (const ev of samples()) {
          const [x, y] = toWorld(ev.clientX, ev.clientY);
          const lx = points[points.length - 3];
          const ly = points[points.length - 2];
          if (Math.hypot(x - lx, y - ly) * viewRef.current.scale < 1) continue;
          points.push(x, y, g.pen ? ev.pressure : 0.5);
          if (points.length / 3 >= LIMITS.strokePoints) {
            // A very long line goes out in pieces, each within the limit.
            finishStroke({ ...g, points });
            points = points.slice(-3);
          }
        }
        setG({ ...g, points });
        return;
      }
      case "rect":
      case "arrow":
        setG({ ...g, b: toWorld(e.clientX, e.clientY) });
        return;
      case "move": {
        const o = objects.get(g.objectId);
        if (!o) return;
        const [x, y] = toWorld(e.clientX, e.clientY);
        const [dx, dy] = clampMove(o, x - g.start[0], y - g.start[1]);
        setG({ ...g, dx, dy });
        return;
      }
      case "erase": {
        const path = trail.current;
        let grew = false;
        for (const ev of samples()) {
          const at = toWorld(ev.clientX, ev.clientY);
          const last: [number, number] = [path[path.length - 2], path[path.length - 1]];
          if (Math.hypot(at[0] - last[0], at[1] - last[1]) * viewRef.current.scale < 1) continue;
          path.push(at[0], at[1]);
          if (rub(g, last, at)) grew = true;
        }
        drawTrail();
        // React draws again only when the eraser reaches another object.
        if (grew) setG({ ...g, touched: new Set(g.touched) });
        return;
      }
      case "tap":
        if (Math.hypot(e.clientX - g.x, e.clientY - g.y) > 6) {
          // Dragging instead of tapping pans.
          setG({ kind: "pan", id: g.id, x: g.x, y: g.y, ...viewRef.current });
        }
        return;
    }
  };

  const onPointerUp = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (e.pointerType === "touch") {
      touches.current.delete(e.pointerId);
      if (touches.current.size < 2) pinch.current = null;
    }
    const g = gestureRef.current;
    if (!g || g.id !== e.pointerId) return;
    setG(null);
    switch (g.kind) {
      case "stroke":
        finishStroke(g);
        return;
      case "rect": {
        if (Math.abs(g.a[0] - g.b[0]) < 2 && Math.abs(g.a[1] - g.b[1]) < 2) return;
        const r = rectFrom(newId(), g.a, g.b, { color, width, fill: null });
        send([{ op: "put", object: r }], [[r.id, r]]);
        remember([{ op: "delete", id: r.id }]);
        return;
      }
      case "arrow": {
        if (Math.hypot(g.a[0] - g.b[0], g.a[1] - g.b[1]) < 4) return;
        const a = arrowFrom(newId(), g.a, g.b, { color, width });
        send([{ op: "put", object: a }], [[a.id, a]]);
        remember([{ op: "delete", id: a.id }]);
        return;
      }
      case "move": {
        const o = objects.get(g.objectId);
        if (!o || (g.dx === 0 && g.dy === 0)) return;
        const set = movedBy(o, g.dx, g.dy);
        if (!set || o.kind === "link") return;
        send([{ op: "patch", id: o.id, set }], [[o.id, { ...draftOf(o), ...set } as DraftObject]]);
        remember([{ op: "patch", id: o.id, set: { x: o.x, y: o.y } }]);
        return;
      }
      case "erase":
        finishErase(g);
        return;
      case "tap":
        if (g.reading) {
          if (
            g.target &&
            Math.hypot(e.clientX - g.x, e.clientY - g.y) <= 6 &&
            objects.get(g.target)?.kind === "card"
          )
            reader?.open(g.target);
        } else tap(g.at, g.target);
        return;
    }
  };
  const onPointerCancel = (e: ReactPointerEvent<SVGSVGElement>) => {
    touches.current.delete(e.pointerId);
    if (touches.current.size < 2) pinch.current = null;
    if (gestureRef.current?.id === e.pointerId) {
      if (gestureRef.current.kind === "erase") dropTrail();
      setG(null);
    }
  };

  const tap = (at: [number, number], id: string | null) => {
    if (tool === "text") setDialog({ mode: "text", at });
    else if (tool === "card") setDialog({ mode: "card", at });
    else if (tool === "link") {
      const o = id ? objects.get(id) : undefined;
      if (o?.kind !== "card") {
        setLinkFrom(null);
        return;
      }
      if (!linkFrom) {
        setLinkFrom(o.id);
        return;
      }
      if (linkFrom !== o.id) {
        const link: DraftObject = {
          id: newId(),
          kind: "link",
          from: linkFrom,
          to: o.id,
          color: STRING,
        };
        send([{ op: "put", object: link }], [[link.id, link]]);
        remember([{ op: "delete", id: link.id }]);
      }
      setLinkFrom(null);
    }
  };

  const onWheel = (e: ReactWheelEvent<SVGSVGElement>) => {
    if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY / 300), e.clientX, e.clientY);
    else {
      const v = viewRef.current;
      changeView({ ...v, cx: v.cx + e.deltaX / v.scale, cy: v.cy + e.deltaY / v.scale });
    }
  };
  useEffect(() => {
    // The wheel zooms instead of scrolling the page (React's wheel listener is passive).
    const svg = svgRef.current;
    if (!svg) return;
    const stop = (e: WheelEvent) => e.preventDefault();
    svg.addEventListener("wheel", stop, { passive: false });
    return () => svg.removeEventListener("wheel", stop);
  }, []);

  const onDoubleClick = (e: ReactMouseEvent<SVGSVGElement>) => {
    // After a captured pointer the click goes to the canvas: look at what is under it.
    const id = targetId(document.elementFromPoint(e.clientX, e.clientY));
    const o = id ? objects.get(id) : undefined;
    if (!o || !canEdit(o)) return;
    if (o.kind === "text") setDialog({ mode: "text", at: [o.x, o.y], editing: o });
    if (o.kind === "card") setDialog({ mode: "card", at: [o.x, o.y], editing: o });
  };

  const removeSelected = useCallback(() => {
    const o = selected ? objects.get(selected) : undefined;
    if (!o || !canEdit(o)) return;
    setSelected(null);
    // Undo puts the card back, then the strings on it one may change (removed with it).
    const inverse: BoardOp[] = [{ op: "restore", object: draftOf(o) }];
    if (o.kind === "card")
      for (const s of objects.values())
        if (
          s.kind === "link" &&
          (s.from === o.id || s.to === o.id) &&
          mayEdit(s, me, host) &&
          objects.get(s.from === o.id ? s.to : s.from)?.kind === "card"
        )
          inverse.push({ op: "restore", object: draftOf(s) });
    send([{ op: "delete", id: o.id }], [[o.id, null]]);
    remember(inverse);
  }, [selected, objects, canEdit, send, remember, me, host]);
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (
        dialog ||
        (e.target instanceof HTMLElement && e.target.closest("input, textarea, select"))
      )
        return;
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (!gestureRef.current) undo();
      } else if ((e.key === "Delete" || e.key === "Backspace") && selected) {
        e.preventDefault();
        removeSelected();
      } else if (e.key === "Escape") {
        if (selected || linkFrom) {
          setSelected(null);
          setLinkFrom(null);
        } else onClose?.();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [active, dialog, selected, linkFrom, removeSelected, undo, onClose]);

  // ----- Host controls -----
  const toggleLock = async () => {
    try {
      incoming(await lockBoard(tableId, !board.locked));
    } catch (err) {
      showError(err);
    }
  };
  const clearAll = async () => {
    if (!window.confirm("清空线索板？所有人画的内容都会被删除，无法恢复。")) return;
    try {
      // Nothing waiting goes out after the board was cleared, and nothing before it is undone.
      queue.current = [];
      setPending(new Map());
      forgetUndo();
      incoming(await clearBoard(tableId));
    } catch (err) {
      showError(err);
    }
  };

  // ----- Dialog results -----
  const saveText = (value: { text: string; size: number }) => {
    if (!dialog || dialog.mode !== "text") return;
    if (dialog.editing) {
      const o = dialog.editing;
      // A larger size takes more room below: keep the text inside the world.
      const set = { text: value.text, size: value.size, y: Math.min(o.y, WORLD - value.size) };
      send([{ op: "patch", id: o.id, set }], [[o.id, { ...draftOf(o), ...set } as DraftObject]]);
      remember([{ op: "patch", id: o.id, set: { text: o.text, size: o.size, y: o.y } }]);
    } else {
      const w = 320;
      const [x, y] = placeBox(dialog.at, w, value.size);
      const t: DraftObject = {
        id: newId(),
        kind: "text",
        x,
        y,
        w,
        text: value.text,
        size: value.size,
        color,
      };
      send([{ op: "put", object: t }], [[t.id, t]]);
      remember([{ op: "delete", id: t.id }]);
    }
    setDialog(null);
  };
  const saveCard = (value: { title: string; body: string; color: string }) => {
    if (!dialog || dialog.mode !== "card") return;
    if (dialog.editing) {
      const o = dialog.editing;
      send([{ op: "patch", id: o.id, set: value }], [[o.id, { ...draftOf(o), ...value }]]);
      remember([{ op: "patch", id: o.id, set: { title: o.title, body: o.body, color: o.color } }]);
    } else {
      const [w, h] = [220, 150];
      const [x, y] = placeBox([dialog.at[0] - w / 2, dialog.at[1] - 10], w, h);
      const c: DraftObject = { id: newId(), kind: "card", x, y, w, h, ...value };
      send([{ op: "put", object: c }], [[c.id, c]]);
      remember([{ op: "delete", id: c.id }]);
    }
    setDialog(null);
  };

  // ----- Drawing -----
  const g = gesture;
  const sel = selected ? objects.get(selected) : undefined;
  const selBox = sel ? boxOf(sel, lookup) : null;
  const moving = useMemo(
    () => (g?.kind === "move" ? { objectId: g.objectId, dx: g.dx, dy: g.dy } : null),
    [g],
  );
  const touched = g?.kind === "erase" ? g.touched : null;
  // What the eraser being dragged rubs out, shown at once: the objects one may change.
  const rubbing = useMemo(() => {
    if (!touched) return null;
    const ids = new Set<string>();
    for (const id of touched) {
      const o = objects.get(id);
      if (o && canEdit(o)) ids.add(id);
    }
    return ids;
  }, [touched, objects, canEdit]);
  const px = 1 / view.scale;

  const draft = (() => {
    if (!g) return null;
    if (g.kind === "stroke" && g.points.length >= 3) {
      // The points being drawn are in world coordinates already.
      const d = freehand(g.points, 0, 0, width, g.pen);
      return <path d={d} fill={color} opacity={0.9} pointerEvents="none" />;
    }
    if (g.kind === "rect") {
      const r = rectFrom("draft", g.a, g.b, { color, width, fill: null });
      return (
        <rect
          x={r.x}
          y={r.y}
          width={r.w}
          height={r.h}
          fill="none"
          stroke={color}
          strokeWidth={width}
          strokeDasharray={`${6 * px} ${4 * px}`}
          pointerEvents="none"
        />
      );
    }
    if (g.kind === "arrow") {
      const a = arrowFrom("draft", g.a, g.b, { color, width });
      return (
        <g pointerEvents="none" opacity={0.8}>
          <ArrowShape {...a} />
        </g>
      );
    }
    return null;
  })();

  const author = sel ? (sel.createdBy === me ? "你" : (names.get(sel.createdBy) ?? "其他人")) : "";
  const status = ended
    ? "这张桌已经结束，线索板只读。"
    : !host && !member
      ? "旁观中，只能查看。"
      : board.locked && !host
        ? "主持人锁定了线索板。"
        : null;

  return (
    <div className="cb-board" data-loaded={loaded}>
      {onClose && (
        <header className="cb-head">
          <h2>
            <Pin size={16} /> 线索板
            {board.locked && (
              <span className="cb-badge" title="只有主持人可以修改">
                <Lock size={12} /> 已锁定
              </span>
            )}
          </h2>
          <div className="cb-head-actions">
            {host && !readOnly && !ended && (
              <button
                type="button"
                className="p-btn ghost small"
                onClick={() => void toggleLock()}
                title={board.locked ? "解除锁定" : "锁定：只有主持人可以修改"}
              >
                {board.locked ? <LockOpen size={15} /> : <Lock size={15} />}
                {board.locked ? "解锁" : "锁定"}
              </button>
            )}
            {host && !readOnly && (
              <button
                type="button"
                className="p-btn ghost small cb-danger"
                onClick={() => void clearAll()}
              >
                <Trash2 size={15} /> 清空
              </button>
            )}
            <button
              type="button"
              className="p-btn ghost small"
              aria-label="收起线索板"
              onClick={onClose}
            >
              <X size={16} />
            </button>
          </div>
        </header>
      )}

      <div className="cb-toolbar" role="toolbar" aria-label="线索板工具">
        {reader?.toolbar(cards)}
        {mobile && latestCard && (
          <button
            type="button"
            className="cb-tool"
            aria-label="定位线索卡"
            title="定位线索卡"
            onClick={locateCard}
          >
            <LocateFixed size={17} />
          </button>
        )}
        {openMap && (
          <button
            type="button"
            className="cb-tool"
            aria-label="调查沙盘"
            title="调查沙盘"
            onClick={openMap}
          >
            <MapIcon size={17} />
          </button>
        )}
        {tools
          .filter((t) => canDraw || (!reader && !t.draws))
          .map((t) => (
            <button
              key={t.id}
              type="button"
              className={`cb-tool ${tool === t.id ? "is-active" : ""}`}
              title={t.label}
              aria-label={t.label}
              aria-pressed={tool === t.id}
              onClick={() => {
                setTool(t.id);
                setLinkFrom(null);
              }}
            >
              {t.icon}
            </button>
          ))}
        {canDraw && (
          <>
            <span className="cb-sep" />
            <button
              type="button"
              className="cb-tool"
              title="撤销（Ctrl+Z）"
              aria-label="撤销"
              disabled={!undoCount}
              onClick={undo}
            >
              <Undo2 size={16} />
            </button>
          </>
        )}
        {canDraw && coloured.has(tool) && (
          <>
            <span className="cb-sep" />
            {(tool === "card" ? PAPER : INK).map((c) => (
              <button
                key={c}
                type="button"
                className={`cb-swatch ${(tool === "card" ? paper : color) === c ? "is-active" : ""}`}
                style={{ background: c }}
                aria-label={`颜色 ${c}`}
                onClick={() => (tool === "card" ? setPaper(c) : setColor(c))}
              />
            ))}
            {sized.has(tool) && (
              <>
                <span className="cb-sep" />
                {WIDTHS.map((w) => (
                  <button
                    key={w}
                    type="button"
                    className={`cb-width ${width === w ? "is-active" : ""}`}
                    aria-label={`粗细 ${w}`}
                    onClick={() => setWidth(w)}
                  >
                    <span style={{ width: w + 2, height: w + 2 }} />
                  </button>
                ))}
              </>
            )}
          </>
        )}
        {canDraw && tool === "eraser" && (
          <>
            <span className="cb-sep" />
            {ERASERS.map((w) => (
              <button
                key={w}
                type="button"
                className={`cb-width cb-eraser-size ${eraserSize === w ? "is-active" : ""}`}
                aria-label={`橡皮大小 ${w}`}
                onClick={() => setEraserSize(w)}
              >
                <span style={{ width: 6 + w / 4, height: 6 + w / 4 }} />
              </button>
            ))}
          </>
        )}
        <span className="cb-spacer" />
        <button
          type="button"
          className="cb-tool"
          aria-label="缩小"
          onClick={() => zoomAt(1 / 1.25)}
        >
          <Minus size={16} />
        </button>
        <button
          type="button"
          className="cb-zoom"
          title="恢复 100%"
          onClick={() => changeView({ ...view, scale: 1 })}
        >
          {Math.round(view.scale * 100)}%
        </button>
        <button type="button" className="cb-tool" aria-label="放大" onClick={() => zoomAt(1.25)}>
          <Plus size={16} />
        </button>
        <button
          type="button"
          className="cb-tool"
          title="回到原点 (0, 0)"
          aria-label="回到原点"
          onClick={() => changeView({ cx: 0, cy: 0, scale: 1 })}
        >
          <LocateFixed size={16} />
        </button>
      </div>

      <div className="cb-stage">
        <svg
          ref={svgRef}
          className={`cb-canvas tool-${canDraw ? tool : "pan"}`}
          viewBox={viewBox}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
          onPointerLeave={() => showPointer(null, null)}
          onWheel={onWheel}
          onDoubleClick={onDoubleClick}
          onContextMenu={(e) => e.preventDefault()}
        >
          <defs>
            <pattern
              id={`cb-grid-${tableId}`}
              width={50}
              height={50}
              patternUnits="userSpaceOnUse"
              x={-WORLD}
              y={-WORLD}
            >
              <path d="M50 0H0V50" fill="none" className="cb-grid-line" strokeWidth={px} />
            </pattern>
            {/* The eraser being dragged: drawn only inside the masks of what it rubs out. */}
            <path
              id={liveId}
              ref={liveRef}
              fill="none"
              stroke="black"
              strokeWidth={g?.kind === "erase" ? g.width : eraserSize}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </defs>
          <rect x={-WORLD} y={-WORLD} width={WORLD * 2} height={WORLD * 2} className="cb-world" />
          <rect
            x={-WORLD}
            y={-WORLD}
            width={WORLD * 2}
            height={WORLD * 2}
            fill={`url(#cb-grid-${tableId})`}
            pointerEvents="none"
          />
          <rect
            x={-WORLD}
            y={-WORLD}
            width={WORLD * 2}
            height={WORLD * 2}
            className="cb-world-edge"
            strokeWidth={2 * px}
            pointerEvents="none"
          />
          <g className="cb-origin" pointerEvents="none">
            <line x1={-12} y1={0} x2={12} y2={0} strokeWidth={px} />
            <line x1={0} y1={-12} x2={0} y2={12} strokeWidth={px} />
          </g>
          <ObjectLayer
            visible={visible}
            lookup={lookup}
            moving={moving}
            rubbing={rubbing}
            liveHref={`#${liveId}`}
            linkFrom={linkFrom}
            px={px}
          />
          {draft}
          {selBox && (
            <rect
              x={selBox[0] + (moving?.dx ?? 0) - 6 * px}
              y={selBox[1] + (moving?.dy ?? 0) - 6 * px}
              width={selBox[2] - selBox[0] + 12 * px}
              height={selBox[3] - selBox[1] + 12 * px}
              className="cb-selection"
              strokeWidth={1.5 * px}
              strokeDasharray={`${5 * px} ${4 * px}`}
              pointerEvents="none"
            />
          )}
          <circle
            ref={ringRef}
            className="cb-eraser-ring"
            strokeWidth={1.5 * px}
            pointerEvents="none"
          />
        </svg>

        {!loaded && <div className="cb-loading">正在载入线索板…</div>}
        {status && <div className="cb-status">{status}</div>}
        {sel && (
          <div className="cb-selbar">
            <span>
              {kindLabel[sel.kind]} · {author}添加
            </span>
            {canEdit(sel) && (sel.kind === "text" || sel.kind === "card") && (
              <button
                type="button"
                className="p-btn ghost small"
                onClick={() =>
                  setDialog(
                    sel.kind === "text"
                      ? { mode: "text", at: [sel.x, sel.y], editing: sel }
                      : sel.kind === "card"
                        ? { mode: "card", at: [sel.x, sel.y], editing: sel }
                        : null,
                  )
                }
              >
                编辑
              </button>
            )}
            {canEdit(sel) && (
              <button
                type="button"
                className="p-btn ghost small cb-danger"
                onClick={removeSelected}
              >
                删除
              </button>
            )}
          </div>
        )}
        {tool === "link" && canDraw && (
          <div className="cb-hint">
            {linkFrom
              ? "再点另一张线索卡，拉一根红线。"
              : "点一张线索卡，再点另一张，用红线连起来。"}
          </div>
        )}
        {tool === "eraser" && canDraw && (
          <div className="cb-hint">
            擦掉经过的笔迹、方框、箭头和文字；线索卡和红线请用「选择」点中后删除。
          </div>
        )}
        <div className="cb-foot">
          <span ref={coordRef} />
          <span>
            {penSeen
              ? "已识别压感笔：笔画随力度变化，手指只拖动和缩放"
              : "滚轮平移，Ctrl + 滚轮缩放；双指缩放"}
          </span>
        </div>
        {notice && (
          <div className="cb-notice" role="status">
            {notice}
            <button type="button" aria-label="关闭提示" onClick={() => setNotice(null)}>
              <X size={14} />
            </button>
          </div>
        )}
      </div>

      {dialog?.mode === "text" && (
        <TextDialog initial={dialog.editing} onCancel={() => setDialog(null)} onSave={saveText} />
      )}
      {dialog?.mode === "card" && (
        <CardDialog
          initial={dialog.editing}
          paper={paper}
          onCancel={() => setDialog(null)}
          onSave={saveCard}
        />
      )}
    </div>
  );
}

/** Large enough to hold any object wherever it is moved: the masks' area. */
const MASK = WORLD * 3;

/**
 * What hides the rubbed-out parts of an object: white keeps, black hides. Its paths are relative
 * to the object, so they move with it; `liveHref` adds the eraser being dragged.
 */
function EraseMask({ id, o, liveHref }: { id: string; o: ErasableData; liveHref: string | null }) {
  return (
    <mask
      id={id}
      maskUnits="userSpaceOnUse"
      maskContentUnits="userSpaceOnUse"
      x={-MASK}
      y={-MASK}
      width={MASK * 2}
      height={MASK * 2}
    >
      <rect x={-MASK} y={-MASK} width={MASK * 2} height={MASK * 2} fill="white" />
      {!!o.erase?.length && (
        <g
          transform={`translate(${o.x} ${o.y})`}
          fill="none"
          stroke="black"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          {o.erase.map((e, i) => (
            <path key={i} d={erasePathD(e.p)} strokeWidth={e.w} />
          ))}
        </g>
      )}
      {liveHref && <use href={liveHref} />}
    </mask>
  );
}

/**
 * The board's objects in drawing order. Drawn again only when they, the object being moved, what
 * the eraser rubs out or the zoom change: not on every move of a pointer.
 */
const ObjectLayer = memo(function ObjectLayer({
  visible,
  lookup,
  moving,
  rubbing,
  liveHref,
  linkFrom,
  px,
}: {
  visible: readonly BoardObject[];
  lookup: (id: string) => BoardObject | undefined;
  moving: { objectId: string; dx: number; dy: number } | null;
  rubbing: ReadonlySet<string> | null;
  liveHref: string;
  linkFrom: string | null;
  px: number;
}) {
  const render = (o: BoardObject) => {
    const offset = moving?.objectId === o.id ? `translate(${moving.dx} ${moving.dy})` : undefined;
    const common = { "data-board-id": o.id, transform: offset };
    const shape = (() => {
      switch (o.kind) {
        case "stroke": {
          const center: string[] = [];
          for (let i = 0; i < o.points.length; i += 3)
            center.push(`${o.x + o.points[i]},${o.y + o.points[i + 1]}`);
          return (
            <>
              <path d={strokePath(o)} fill={o.color} />
              <polyline
                points={center.join(" ")}
                fill="none"
                stroke="transparent"
                strokeWidth={Math.max(o.width * 2, 14 * px)}
                className="cb-hit"
              />
            </>
          );
        }
        case "rect":
          return (
            <>
              <rect
                x={o.x}
                y={o.y}
                width={o.w}
                height={o.h}
                fill={o.fill ?? "none"}
                stroke={o.color}
                strokeWidth={o.width}
                rx={2}
              />
              <rect
                x={o.x}
                y={o.y}
                width={o.w}
                height={o.h}
                fill="none"
                stroke="transparent"
                strokeWidth={Math.max(o.width, 14 * px)}
                className="cb-hit"
              />
            </>
          );
        case "arrow":
          return (
            <>
              <ArrowShape x={o.x} y={o.y} dx={o.dx} dy={o.dy} color={o.color} width={o.width} />
              <line
                x1={o.x}
                y1={o.y}
                x2={o.x + o.dx}
                y2={o.y + o.dy}
                stroke="transparent"
                strokeWidth={Math.max(o.width * 2, 14 * px)}
                className="cb-hit"
              />
            </>
          );
        case "text": {
          const lines = wrapText(o.text, o.w, `${o.size}px ${FONT}`);
          return (
            <>
              <rect
                x={o.x}
                y={o.y}
                width={o.w}
                height={lines.length * o.size * 1.3}
                fill="transparent"
                className="cb-hit"
              />
              <text x={o.x} y={o.y} fill={o.color} fontSize={o.size} className="cb-text">
                {lines.map((line, i) => (
                  <tspan key={i} x={o.x} dy={i === 0 ? o.size : o.size * 1.3}>
                    {line}
                  </tspan>
                ))}
              </text>
            </>
          );
        }
        default:
          return null;
      }
    })();
    if (o.kind === "card")
      return <ClueCard key={o.id} card={o} common={common} linking={linkFrom === o.id} />;
    if (o.kind === "link") {
      const a = lookup(o.from);
      const b = lookup(o.to);
      if (a?.kind !== "card" || b?.kind !== "card") return null;
      const shift = (c: BoardObject) =>
        moving?.objectId === c.id ? [moving.dx, moving.dy] : [0, 0];
      const [ax, ay] = pinOf(a);
      const [bx, by] = pinOf(b);
      const [adx, ady] = shift(a);
      const [bdx, bdy] = shift(b);
      const x1 = ax + adx,
        y1 = ay + ady,
        x2 = bx + bdx,
        y2 = by + bdy;
      const sag = Math.hypot(x2 - x1, y2 - y1) * 0.08;
      const d = `M${x1},${y1} Q${(x1 + x2) / 2},${(y1 + y2) / 2 + sag} ${x2},${y2}`;
      return (
        <g key={o.id} data-board-id={o.id}>
          <path d={d} fill="none" stroke={o.color} strokeWidth={2.5} strokeLinecap="round" />
          <path d={d} fill="none" stroke="transparent" strokeWidth={14 * px} className="cb-hit" />
        </g>
      );
    }
    if (!isErasable(o)) return null;
    const live = !!rubbing?.has(o.id);
    if (!o.erase?.length && !live)
      return (
        <g key={o.id} {...common}>
          {shape}
        </g>
      );
    const maskId = `cbm-${o.id}`;
    return (
      <Fragment key={o.id}>
        <EraseMask id={maskId} o={o} liveHref={live ? liveHref : null} />
        <g {...common} mask={`url(#${maskId})`}>
          {shape}
        </g>
      </Fragment>
    );
  };
  return <>{visible.map(render)}</>;
});

const FONT = `"Noto Sans SC", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif`;
const kindLabel: Record<BoardObject["kind"], string> = {
  stroke: "笔迹",
  rect: "方框",
  arrow: "箭头",
  text: "文字",
  card: "线索卡",
  link: "红线",
};

function ArrowShape({
  x,
  y,
  dx,
  dy,
  color,
  width,
}: {
  x: number;
  y: number;
  dx: number;
  dy: number;
  color: string;
  width: number;
}) {
  const len = Math.hypot(dx, dy) || 1;
  const head = Math.min(len * 0.5, 10 + width * 2.5);
  const ux = dx / len;
  const uy = dy / len;
  const tx = x + dx;
  const ty = y + dy;
  const bx = tx - ux * head;
  const by = ty - uy * head;
  const spread = head * 0.55;
  return (
    <>
      <line
        x1={x}
        y1={y}
        x2={bx}
        y2={by}
        stroke={color}
        strokeWidth={width}
        strokeLinecap="round"
      />
      <polygon
        points={`${tx},${ty} ${bx - uy * spread},${by + ux * spread} ${bx + uy * spread},${by - ux * spread}`}
        fill={color}
      />
    </>
  );
}

function ClueCard({
  card,
  common,
  linking,
}: {
  card: BoardObject & CardData;
  common: Record<string, unknown>;
  linking: boolean;
}) {
  const pad = 12;
  const titleLines = card.title
    ? wrapText(card.title, card.w - pad * 2, `600 15px ${FONT}`).slice(0, 2)
    : [];
  const bodyTop = 26 + titleLines.length * 20;
  const room = Math.max(0, Math.floor((card.h - bodyTop - 8) / 18));
  const bodyLines = wrapText(card.body, card.w - pad * 2, `13px ${FONT}`);
  const shown = bodyLines.slice(0, room);
  if (bodyLines.length > room && room > 0) shown[room - 1] = shown[room - 1].replace(/.?$/, "…");
  const [px, py] = pinOf(card);
  return (
    <g {...common} className={`cb-card ${linking ? "is-linking" : ""}`}>
      <rect
        x={card.x + 3}
        y={card.y + 4}
        width={card.w}
        height={card.h}
        className="cb-card-shadow"
        rx={3}
      />
      <rect
        x={card.x}
        y={card.y}
        width={card.w}
        height={card.h}
        fill={card.color}
        className="cb-card-paper"
        rx={3}
      />
      {titleLines.map((line, i) => (
        <text key={`t${i}`} x={card.x + pad} y={card.y + 34 + i * 20} className="cb-card-title">
          {line}
        </text>
      ))}
      {shown.map((line, i) => (
        <text
          key={`b${i}`}
          x={card.x + pad}
          y={card.y + bodyTop + 18 + i * 18}
          className="cb-card-body"
        >
          {line}
        </text>
      ))}
      <circle cx={px} cy={py} r={7} className="cb-pin" />
      <circle cx={px - 2} cy={py - 2} r={2.2} className="cb-pin-shine" />
    </g>
  );
}

function TextDialog({
  initial,
  onCancel,
  onSave,
}: {
  initial?: TextData;
  onCancel: () => void;
  onSave: (value: { text: string; size: number }) => void;
}) {
  const [text, setText] = useState(initial?.text ?? "");
  const [size, setSize] = useState(initial?.size ?? 24);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (text.trim()) onSave({ text: text.slice(0, LIMITS.text), size });
  };
  return (
    <BoardModal label={initial ? "编辑文字" : "添加文字"} onClose={onCancel}>
      <form onSubmit={submit}>
        <div className="p-field">
          <label htmlFor="cb-text">文字</label>
          <textarea
            id="cb-text"
            className="p-textarea"
            rows={4}
            maxLength={LIMITS.text}
            value={text}
            autoFocus
            onChange={(e) => setText(e.target.value)}
          />
        </div>
        <div className="p-field">
          <label htmlFor="cb-size">字号</label>
          <select
            id="cb-size"
            className="p-select"
            value={size}
            onChange={(e) => setSize(Number(e.target.value))}
          >
            {[16, 24, 36, 56].map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>
        <div className="p-actions">
          <button type="button" className="p-btn" onClick={onCancel}>
            取消
          </button>
          <button type="submit" className="p-btn primary" disabled={!text.trim()}>
            {initial ? "保存" : "添加"}
          </button>
        </div>
      </form>
    </BoardModal>
  );
}

function CardDialog({
  initial,
  paper,
  onCancel,
  onSave,
}: {
  initial?: CardData;
  paper: string;
  onCancel: () => void;
  onSave: (value: { title: string; body: string; color: string }) => void;
}) {
  const [title, setTitle] = useState(initial?.title ?? "");
  const [body, setBody] = useState(initial?.body ?? "");
  const [color, setColor] = useState(initial?.color ?? paper);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (title.trim() || body.trim())
      onSave({
        title: title.replace(/[\r\n]+/g, " ").slice(0, 80),
        body: body.slice(0, 1000),
        color,
      });
  };
  return (
    <BoardModal label={initial ? "编辑线索卡" : "钉一张线索卡"} onClose={onCancel}>
      <form onSubmit={submit}>
        <div className="p-field">
          <label htmlFor="cb-card-title">标题</label>
          <input
            id="cb-card-title"
            className="p-input"
            maxLength={80}
            value={title}
            autoFocus
            onChange={(e) => setTitle(e.target.value)}
          />
        </div>
        <div className="p-field">
          <label htmlFor="cb-card-body">内容</label>
          <textarea
            id="cb-card-body"
            className="p-textarea"
            rows={5}
            maxLength={1000}
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
        </div>
        <div className="p-field">
          <span>纸色</span>
          <div className="cb-paper-row">
            {PAPER.map((c) => (
              <button
                key={c}
                type="button"
                className={`cb-swatch ${color === c ? "is-active" : ""}`}
                style={{ background: c }}
                aria-label={`纸色 ${c}`}
                onClick={() => setColor(c)}
              />
            ))}
          </div>
        </div>
        <div className="p-actions">
          <button type="button" className="p-btn" onClick={onCancel}>
            取消
          </button>
          <button type="submit" className="p-btn primary" disabled={!title.trim() && !body.trim()}>
            {initial ? "保存" : "钉上"}
          </button>
        </div>
      </form>
    </BoardModal>
  );
}

function BoardModal({
  label,
  onClose,
  children,
}: {
  label: string;
  onClose: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  return (
    <div
      className="platform-overlay cb-overlay"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <section
        className="platform-modal cb-modal"
        role="dialog"
        aria-modal="true"
        aria-label={label}
      >
        <div className="platform-modal-head">
          <h2>{label}</h2>
          <button type="button" className="p-btn ghost small" aria-label="关闭" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        {children}
      </section>
    </div>
  );
}
