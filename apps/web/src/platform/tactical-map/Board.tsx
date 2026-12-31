import {
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import {
  Brush,
  BoxSelect,
  DoorOpen,
  Eraser,
  Grid3X3,
  Hand,
  Maximize,
  Minus,
  MousePointer2,
  PaintBucket,
  Pipette,
  Plus,
  Ruler,
  Square,
  LocateFixed,
  Scan,
} from "lucide-react";
import {
  at,
  gridStep,
  distance,
  onBoard,
  hitPawn,
  pawnPosition,
  controllable,
  movePawn,
  paint,
  route,
  sheetStride,
  surfaces,
  type LayerFlags,
  same,
  type Brush as PaintTool,
  type Layer,
  type Mode,
  type Point,
  type Scene,
  type Stamp,
} from "./model";
import { draw, type Art } from "./draw";
import { actorOf, getSheet } from "./library";
import { hopsAt, stepsAt, updateMotion, useReducedMotion, type Hop, type Walk } from "./motion";
import { compose, isCustomSprite } from "./costume";
import { pixelDistance, readBackground } from "./background";
import { MapSession } from "./mapSession";
import portraits from "./pawns.png";
import wallAtlas from "./inn-walls.png";
import { terrainSlot } from "./terrain";
import type { Sheet } from "./sheets";
import { boardPoint, dndCellFeet, dndDistanceFeet, pieceDragType } from "./boardDistance";

import { rawTile } from "./transform";
import { bounds as boxOf, contains, fits, type Box } from "./editor";
import { limitCell, zoomTo, type View } from "./view";
import { BoardTouches } from "./boardTouch";
import type { Region } from "./Region";
import type { Editor } from "./events/types";
import { eventHint, MarkerButton, useMapControls } from "./events/map/controls";
import { drawMarkers, mapMarkers } from "./events/map/markers";
const tools = {
  select: [BoxSelect, "框选"],
  portal: [DoorOpen, "传送点"],
  brush: [Brush, "画笔"],
  erase: [Eraser, "橡皮"],
  rect: [Square, "矩形"],
  fill: [PaintBucket, "填充"],
  pick: [Pipette, "取样"],
  move: [MousePointer2, "移动棋子"],
  measure: [Ruler, "测距"],
  pan: [Hand, "平移"],
} as const;
export type Tool = keyof typeof tools;
type Props = {
  canvasLabel?: string;
  pixelTheme?: "light" | "dark";
  events?: Editor;
  eventLayer?: boolean;
  eventToolbar?: ReactNode;
  eventOverlay?: ReactNode;
  lockMovement?: boolean;
  reducedMotion?: boolean;
  restoring?: boolean;
  region?: Region;
  utility?: (p: Point, remove: boolean) => void;
  /** Opens the cell menu for a right-click on `p`; `at` is the pointer, in page coordinates. */
  inspect?: (p: Point, at: { x: number; y: number }) => void;
  annotate?: (p: Point) => void;
  portal?: (p: Point) => void;
  hidden?: LayerFlags;
  /** Rally points in their group colours, with `focus` picking out one group. See draw.ts. */
  spawnView?: { focus?: string; colors: ReadonlyMap<string, string> };
  readOnly: boolean;
  map: Scene;
  mode: Mode;
  layer: Layer | "pawns";
  stamp: Stamp;
  sheets: Sheet[];
  tool: Tool;
  free: boolean;
  selected: string;
  select: (v: string) => void;
  setTool: (t: Tool) => void;
  commit: (next: Scene) => void;
  pick: (tile: number) => void;
  /** Enables the D&D five-foot grid ruler and piece tray drops. */
  dndGrid?: boolean;
  /** The tray must verify the supplied drag key before deploying any piece. */
  onPieceDrop?: (key: string, point: Point) => void;
};
type Drag =
  | { id: number; start: Point; event: "stroke" | "click" | "context" }
  | { id: number; start: Point; box?: Box; region: true }
  | { id: number; origin: Point; last: Point; base: Scene; current: Scene; brush: PaintTool }
  | { id: number; start: Point; offset: Point }
  | { id: number; pawn: string; grab: Point; start?: Point; tapAt?: Point }
  | { id: number; tap: true };
const zero = { x: 0, y: 0 };
function stopRest(timer: { current: number | undefined }) {
  clearTimeout(timer.current);
  timer.current = undefined;
}
export default function Board({
  canvasLabel = "战棋地图画布",
  pixelTheme,
  events: editor,
  eventLayer = false,
  eventToolbar,
  eventOverlay,
  lockMovement = false,
  reducedMotion,
  restoring = false,
  hidden,
  spawnView,
  region,
  inspect,
  annotate,
  utility,
  portal,
  readOnly,
  map,
  mode,
  layer,
  stamp,
  sheets,
  tool,
  free,
  selected,
  select,
  setTool,
  commit,
  pick,
  dndGrid = false,
  onPieceDrop,
}: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<Drag | null>(null);
  // Where the right button went down, so a right-button drag that pans does not open the menu.
  const press = useRef<{ x: number; y: number } | null>(null);
  const touches = useRef(new BoardTouches());
  // Show the prospective selection immediately, but don't arm it until the finger lifts.
  const [heldPawn, setHeldPawn] = useState("");
  const highlighted = heldPawn || selected;
  // A finger that touched no pawn it could move. It moves the map once it is clearly no tap.
  const idle = useRef<{ id: number; at: Point } | null>(null);
  // A finger that rests on a cell asks for its menu. Browsers tell with a contextmenu event, but an
  // iPhone's does not, so a clock runs as well, for a little longer than theirs.
  const rest = useRef<number | undefined>(undefined);
  // It got the menu, so lifting it is not a tap on what opened under it.
  const asked = useRef(false);
  const walks = useRef(new Map<string, Walk>());
  const hops = useRef(new Map<string, Hop>());
  const shown = useRef(map);
  const images = useRef(new Map<string, HTMLImageElement>());
  const [art, setArt] = useState<Art>();
  const [bounds, setBounds] = useState({ width: 1, height: 1 });
  const [pan, setPan] = useState(zero);
  const [zoom, setZoom] = useState(map.background?.zoom ?? 1);
  const [backdrop, setBackdrop] = useState<HTMLImageElement | null>();
  const backgroundId = map.background?.id;
  const readImage = useContext(MapSession)?.readBackground ?? readBackground;
  useEffect(() => {
    if (!backgroundId) return;
    let active = true;
    readImage(backgroundId).then(
      (image) => {
        if (active) setBackdrop(image);
      },
      () => {
        if (active) setBackdrop(null);
      },
    );
    return () => {
      active = false;
    };
  }, [backgroundId, readImage]);
  const [grid, setGrid] = useState(true);
  const [cursor, setCursor] = useState<Point | null>(null);
  const [origin, setOrigin] = useState<Point | null>(null);
  const [preview, setPreview] = useState<Scene | null>(null);
  const [space, setSpace] = useState(false);
  const editing = mode === "edit";
  const reduced = useReducedMotion(reducedMotion);
  const still = editing || reduced || restoring;
  const events = mode === "player" ? undefined : editor;
  const eventEditing = editing && !!events && (eventLayer || events.picking);
  const navigating = tool === "pan" || tool === "measure";
  const controls = useMapControls(editing ? events : undefined, map, eventEditing, navigating);
  const [stroke, setStroke] = useState<Box>();
  const painting = editing && !eventEditing && layer !== "pawns";
  const choosing = tool === "select";
  const ruler = dndGrid && tool === "measure";
  const canPlace = dndGrid && mode === "host" && !readOnly && !lockMovement;
  const placing = canPlace && !!annotate && tool === "move";
  const continuous =
    free && !ruler && !placing && !eventEditing && !painting && !choosing && tool !== "portal";
  const [floating, float] = useState<Box>();
  const pending = region?.pending;
  const rect = useMemo(
    () =>
      choosing
        ? (floating ??
          (pending && cursor
            ? { ...cursor, width: pending.width, height: pending.height }
            : region?.box))
        : undefined,
    [choosing, floating, pending, cursor, region?.box],
  );
  const pendingMap = choosing && pending && cursor ? region?.drop(cursor, false, true) : undefined;
  const visible = preview ?? pendingMap ?? map;
  const markers = useMemo(
    () => (events ? mapMarkers(events, visible, free, editing) : []),
    [events, visible, free, editing],
  );
  const pass = painting && layer === "blocked";
  const fit = Math.max(
    1,
    Math.min(
      map.background ? Infinity : 72,
      Math.floor(Math.min((bounds.width - 36) / map.width, (bounds.height - 36) / map.height)),
    ),
  );
  const cell = Math.max(1, Math.round(fit * zoom));
  const camera = useMemo(
    () => ({
      cell,
      x: Math.round((bounds.width - map.width * cell) / 2 + pan.x),
      y: Math.round((bounds.height - map.height * cell) / 2 + pan.y),
    }),
    [bounds, cell, map.width, map.height, pan],
  );
  // A new selection can be offscreen on a zoomed map. Reveal it once, without following
  // the camera on subsequent pan/zoom or jumping to the start of a new brush stroke.
  const revealed = useRef<string | undefined>(undefined);
  const focus =
    eventEditing && !events.picking && events.current
      ? `${events.current.id}/${events.step?.id ?? ""}`
      : undefined;
  useLayoutEffect(() => {
    if (bounds.width <= 1 || bounds.height <= 1 || focus === revealed.current) return;
    revealed.current = focus;
    if (!focus || events?.tool !== "select" || navigating) return;
    const target = markers.find((m) => m.kind === "target") ?? markers.find((m) => m.selected);
    if (!target) return;
    const x = (target.point.x + 0.5) * cell,
      y = (target.point.y + 0.5) * cell;
    const margin = Math.min(cell / 2, bounds.width / 4, bounds.height / 4);
    if (
      camera.x + x < margin ||
      camera.x + x > bounds.width - margin ||
      camera.y + y < margin ||
      camera.y + y > bounds.height - margin
    )
      setPan({ x: (map.width * cell) / 2 - x, y: (map.height * cell) / 2 - y });
  }, [bounds, focus, events?.tool, navigating, markers, camera, cell, map.width, map.height]);
  const measure = tool === "measure" && origin && cursor;
  const moving =
    !continuous &&
    !placing &&
    !eventEditing &&
    !lockMovement &&
    !readOnly &&
    tool === "move" &&
    highlighted &&
    cursor;
  const path = useMemo(
    () =>
      measure ? [origin!, cursor!] : moving ? route(map, highlighted, cursor!, mode, free) : [],
    [measure, moving, origin, cursor, map, highlighted, mode, free],
  );
  const label = measure
    ? continuous
      ? `${Math.round(pixelDistance(map.background, origin!, cursor!))} px`
      : dndGrid
        ? `${dndDistanceFeet(origin!, cursor!)} 尺`
        : `${distance(origin!, cursor!)} 格`
    : moving && !path
      ? "无法到达"
      : moving && path && path.length > 1
        ? free || editing
          ? "自由摆放"
          : `${path.length - 1} 格`
        : "";
  const ghost =
    painting && !readOnly && !pass && !preview && tool === "brush" && !space ? stamp : null;
  const ratio = Math.min(2, window.devicePixelRatio);
  useLayoutEffect(() => {
    const node = canvas.current!;
    const observer = new ResizeObserver(() =>
      setBounds({ width: node.clientWidth, height: node.clientHeight }),
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const sheetKey = useMemo(() => {
    const ids = new Set<number>();
    for (const layer of surfaces.map((key) => visible[key]))
      for (const id of layer) if (id) ids.add(Math.floor((rawTile(id) - 1) / sheetStride));
    if (painting && !pass) ids.add(Math.floor((stamp.tile - 1) / sheetStride));
    return [...ids].sort().join(",");
  }, [visible, painting, pass, stamp.tile]);
  const actorKey = [...new Set(visible.pawns.map((p) => p.sprite).filter(Boolean))]
    .sort()
    .join("|");
  useEffect(() => {
    let disposed = false;
    const needed = new Set<string>();
    const pending: Promise<void>[] = [];
    const dressing: Promise<void>[] = [];
    const cache = images.current;
    function picture(url: string) {
      needed.add(url);
      let image = cache.get(url);
      if (!image) {
        image = new Image();
        image.src = url;
        cache.set(url, image);
      }
      return image;
    }
    function load(url: string) {
      const image = picture(url);
      if (!image.complete) pending.push(image.decode());
      return image;
    }
    const data: Art = { portraits: load(portraits), sheets: new Map(), actors: new Map() };
    for (const id of sheetKey.split(",").filter(Boolean).map(Number)) {
      if (id === 0 || id === terrainSlot) data.innWalls ??= load(wallAtlas);
      const sheet = getSheet(sheets, id);
      if (sheet) data.sheets.set(id, { ...sheet, image: load(sheet.url) });
    }
    if (map.pictures)
      data.pictures = new Map(
        Object.entries(map.pictures).map(([id, url]) => [Number(id), load(url)]),
      );
    for (const name of actorKey.split("|")) {
      if (name.startsWith("data:image/png;base64,")) {
        data.actors.set(name, load(name));
        continue;
      }
      if (isCustomSprite(name)) {
        dressing.push(
          compose(name).then(async (url) => {
            const image = picture(url);
            if (!image.complete) await image.decode();
            data.actors.set(name, image);
          }),
        );
        continue;
      }
      const actor = actorOf(name);
      if (actor) data.actors.set(name, load(actor.url));
    }
    async function show() {
      await Promise.allSettled(pending);
      const dressed = Promise.allSettled(dressing).then(() => true);
      const soon = new Promise<boolean>((resolve) => setTimeout(resolve, 300, false));
      // Art that has to be downloaded does not hold up the map: its pawns are classic tokens
      // until it is here.
      if (!(await Promise.race([dressed, soon]))) {
        if (!disposed) setArt({ ...data });
        await dressed;
      }
      if (disposed) return;
      for (const url of cache.keys()) if (!needed.has(url)) cache.delete(url);
      setArt({ ...data });
    }
    void show();
    return () => {
      disposed = true;
    };
  }, [sheetKey, actorKey, sheets, map.pictures]);
  // A move arrives as a new map, from this board or from anyone else at the table.
  useLayoutEffect(() => {
    const before = shown.current;
    shown.current = map;
    updateMotion(walks.current, hops.current, before, map, performance.now(), { still, free });
  }, [map, still, free]);
  useLayoutEffect(() => {
    if (!art) return;
    let raf = 0;
    function render(now: number) {
      if (!art || !canvas.current) return;
      const steps = stepsAt(walks.current, now);
      const hopOffsets = hopsAt(hops.current, now);
      if (steps.size || hopOffsets.size) raf = requestAnimationFrame(render);
      draw(canvas.current!, visible, art, camera, {
        pixelTheme,
        backdrop: backdrop ?? undefined,
        free,
        continuous,
        hidden,
        spawnView,
        brushLayer: painting && layer !== "blocked" ? layer : undefined,
        steps,
        hops: hopOffsets,
        grid: grid && !continuous,
        blocked: choosing ? !!region?.showBlocked : pass && !utility,
        selection: choosing ? rect : undefined,
        pawns: choosing || !pass || !!utility,
        cursor,
        selected: highlighted,
        ghost,
        path,
        label,
      });
      if (markers.length || stroke)
        drawMarkers(
          canvas.current.getContext("2d")!,
          camera,
          markers,
          steps,
          stroke,
          events?.tool === "erase",
        );
      if (rect) {
        const ctx = canvas.current.getContext("2d")!;
        const { x, y, width, height } = rect;
        const ok = fits(map, rect) && (!pending || !!pendingMap);
        ctx.save();
        ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
        ctx.translate(camera.x + x * cell, camera.y + y * cell);
        ctx.fillStyle = ok ? "#60ffd629" : "#ff60403d";
        ctx.fillRect(0, 0, width * cell, height * cell);
        ctx.strokeStyle = ok ? "#82ffdc" : "#ff806d";
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 4]);
        ctx.strokeRect(1, 1, width * cell - 2, height * cell - 2);
        ctx.restore();
      }
    }
    render(performance.now());
    return () => cancelAnimationFrame(raf);
  }, [
    pixelTheme,
    still,
    preview,
    visible,
    rect,
    ratio,
    cell,
    choosing,
    pending,
    pendingMap,
    region?.showBlocked,
    utility,
    map,
    art,
    camera,
    grid,
    pass,
    cursor,
    highlighted,
    ghost,
    path,
    label,
    hidden,
    spawnView,
    layer,
    painting,
    backdrop,
    free,
    continuous,
    markers,
    stroke,
    events?.tool,
  ]);
  function abort() {
    stopRest(rest);
    idle.current = null;
    drag.current = null;
    setHeldPawn("");
    setStroke(undefined);
    setPreview(null);
    setOrigin(null);
    float(undefined);
  }
  useLayoutEffect(() => {
    abort();
    setCursor(null);
    walks.current.clear();
    hops.current.clear();
  }, [
    mode,
    layer,
    tool,
    readOnly,
    free,
    placing,
    ruler,
    eventEditing,
    events?.tool,
    events?.picking,
  ]);
  useLayoutEffect(() => {
    if (lockMovement) abort();
  }, [lockMovement]);
  useLayoutEffect(() => {
    // A table room gets its map anew all the time, and the hand on it need not let go.
    if (drag.current && ("offset" in drag.current || "tap" in drag.current)) return;
    abort();
    setCursor(null);
  }, [map]);
  useLayoutEffect(() => {
    abort();
    touches.current.reset();
    setPan(zero);
    setZoom(map.background?.zoom ?? 1);
  }, [map.width, map.height, map.background?.zoom]);
  useLayoutEffect(() => {
    // Rotation or a resized panel changes both the cell size and the canvas origin.
    if (!touches.current.active) return;
    touches.current.reset();
    abort();
    setCursor(null);
  }, [bounds.width, bounds.height]);
  useEffect(() => () => stopRest(rest), []);
  useEffect(() => {
    function keyDown(e: KeyboardEvent) {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        document.querySelector("dialog[open]") ||
        (e.target instanceof HTMLElement &&
          e.target.closest("input,button,select,dialog,textarea,[contenteditable]"))
      )
        return;
      if (e.code === "Space") {
        e.preventDefault();
        setSpace(true);
      }
      if (e.key === "Escape") {
        abort();
        select("");
      }
    }
    function release(e: KeyboardEvent) {
      if (e.code === "Space") setSpace(false);
    }
    function blur() {
      setSpace(false);
      touches.current.reset();
      abort();
      setCursor(null);
    }
    window.addEventListener("keydown", keyDown);
    window.addEventListener("keyup", release);
    window.addEventListener("blur", blur);
    document.addEventListener("visibilitychange", blur);
    return () => {
      window.removeEventListener("keydown", keyDown);
      window.removeEventListener("keyup", release);
      window.removeEventListener("blur", blur);
      document.removeEventListener("visibilitychange", blur);
    };
  }, [select]);
  function position(e: MouseEvent<HTMLCanvasElement>, precise = continuous) {
    const box = e.currentTarget.getBoundingClientRect();
    return boardPoint(map, camera, { x: e.clientX - box.left, y: e.clientY - box.top }, precise);
  }
  function aim(e: React.KeyboardEvent<HTMLCanvasElement>) {
    controls.shortcut(e, cursor);
    if (
      !(ruler || placing) ||
      e.defaultPrevented ||
      e.altKey ||
      e.ctrlKey ||
      e.metaKey ||
      e.nativeEvent.isComposing ||
      drag.current ||
      touches.current.active
    )
      return;
    if (e.key === "Enter") {
      e.preventDefault();
      if (!cursor || e.repeat) return;
      if (ruler) setOrigin(cursor);
      else annotate?.(cursor);
      return;
    }
    const dx = Number(e.key === "ArrowRight") - Number(e.key === "ArrowLeft"),
      dy = Number(e.key === "ArrowDown") - Number(e.key === "ArrowUp");
    if (!dx && !dy) return;
    e.preventDefault();
    const x = Math.max(
        0,
        Math.min(map.width - 1, cursor ? cursor.x + dx : Math.floor(map.width / 2)),
      ),
      y = Math.max(
        0,
        Math.min(map.height - 1, cursor ? cursor.y + dy : Math.floor(map.height / 2)),
      );
    setCursor({ x, y });
    const left = camera.x + x * cell,
      top = camera.y + y * cell;
    if (left < 0 || top < 0 || left + cell > bounds.width || top + cell > bounds.height)
      setPan({ x: ((map.width - 1) / 2 - x) * cell, y: ((map.height - 1) / 2 - y) * cell });
  }
  function destination(active: Extract<Drag, { pawn: string }>, p: Point) {
    if (!continuous) return p;
    if (active.start && Math.hypot(p.x - active.start.x, p.y - active.start.y) * cell < 2)
      return null;
    const to = { x: p.x - active.grab.x, y: p.y - active.grab.y };
    return onBoard(map, to, true) ? to : null;
  }
  const cellOf = (p: Point) =>
    continuous ? { x: Math.floor(p.x + 0.5), y: Math.floor(p.y + 0.5) } : p;
  /** A pointer, counted from the middle of the canvas. */
  function fromMiddle(e: PointerEvent<HTMLCanvasElement>): Point {
    const box = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - box.left - box.width / 2, y: e.clientY - box.top - box.height / 2 };
  }
  function look({ cell, pan }: View) {
    setPan(pan);
    setZoom(cell / fit);
    setCursor(null);
  }
  /** Whether this finger is not alone on the map, and so only helps to hold it. */
  function joins(e: PointerEvent<HTMLCanvasElement>) {
    if (e.pointerType !== "touch") return touches.current.active;
    // The first finger of a new touch: whichever was never seen to leave is gone.
    if (e.isPrimary) {
      if (touches.current.active || drag.current) abort();
      asked.current = false;
    }
    touches.current.down(e.pointerId, e.isPrimary, fromMiddle(e), { cell, pan });
    if (!touches.current.navigating) return false;
    // What the first finger had begun was not meant.
    abort();
    setCursor(null);
    e.currentTarget.setPointerCapture(e.pointerId);
    return true;
  }
  /** Opens the menu of a cell. What a finger had begun there was not meant. */
  function ask(p: Point, at: Point) {
    abort();
    asked.current = true;
    inspect?.(cellOf(p), at);
  }
  function lift(e: PointerEvent<HTMLCanvasElement>) {
    stopRest(rest);
    idle.current = null;
    setHeldPawn("");
    touches.current.lift(e.pointerId, { cell, pan });
  }
  function cancel(e: PointerEvent<HTMLCanvasElement>) {
    // Normal pointerup releases capture too. Ignore that duplicate and unrelated pointers.
    if (!touches.current.has(e.pointerId) && drag.current?.id !== e.pointerId) return;
    lift(e);
    abort();
    setCursor(null);
  }
  function down(e: PointerEvent<HTMLCanvasElement>) {
    press.current = e.button === 2 ? { x: e.clientX, y: e.clientY } : null;
    if (joins(e) || drag.current) return;
    const touch = e.pointerType === "touch";
    const id = e.pointerId;
    e.currentTarget.focus({ preventScroll: true });
    e.currentTarget.setPointerCapture(id);
    const p = position(e);
    setCursor(p);
    if (touch && p && inspect && !annotate && !eventEditing && !ruler) {
      const at = { x: e.clientX, y: e.clientY };
      // Without its canvas the map was closed in the meantime.
      rest.current = window.setTimeout(() => canvas.current && ask(p, at), 600);
    }
    if (editing && events && p && e.altKey && e.button === 0 && !space) {
      drag.current = { id, start: cellOf(p), event: "click" };
      return;
    }
    if (tool === "pan" || space || e.button === 1) {
      drag.current = { id, start: { x: e.clientX, y: e.clientY }, offset: pan };
      return;
    }
    if (!p) {
      if (touch) idle.current = { id, at: { x: e.clientX, y: e.clientY } };
      return;
    }
    if (eventEditing && (tool !== "measure" || e.button === 2)) {
      const stroke = !events.picking && events.tool !== "select" && e.button === 0;
      const start = cellOf(p);
      drag.current = { id, start, event: stroke ? "stroke" : e.button === 2 ? "context" : "click" };
      if (stroke) setStroke(boxOf(start, start));
      else if (touch && !events.picking) {
        const at = { x: e.clientX, y: e.clientY };
        idle.current = { id, at };
        rest.current = window.setTimeout(() => {
          if (!canvas.current || drag.current?.id !== id) return;
          abort();
          asked.current = true;
          controls.click(start, at, true);
        }, 600);
      }
      return;
    }
    // The contextmenu event that follows opens the cell menu, in place of the browser's.
    if (e.button === 2 && inspect) return;
    if (annotate && !ruler && e.button === 0) {
      // A finger hides the cell it touches: it can slide to the right one before it is lifted.
      if (touch) drag.current = { id, tap: true };
      else annotate(cellOf(p));
      return;
    }
    if (utility && tool !== "measure" && tool !== "portal" && !choosing) {
      utility(cellOf(p), tool === "erase" || e.button === 2);
      return;
    }
    if (tool === "portal") {
      if (e.button === 0) portal?.(p);
      return;
    }
    if (choosing) {
      if (e.button === 2) {
        region?.cancel();
        return;
      }
      if (pending) {
        region?.drop(p, false);
        return;
      }
      const box = region?.box && contains(region?.box, p) ? region?.box : undefined;
      drag.current = { id, start: p, box, region: true };
      if (!box) region?.mark(boxOf(p, p));
      return;
    }
    if (tool === "measure") {
      setOrigin(p);
      return;
    }
    if (tool === "move") {
      if (e.button === 2) {
        select("");
        return;
      }
      if (lockMovement) {
        if (touch) idle.current = { id, at: { x: e.clientX, y: e.clientY } };
        return;
      }
      const target = hitPawn(map, p, continuous, selected);
      if (target) {
        if (touch) setHeldPawn(target.id);
        else select(target.id);
      }
      const pawn = target ?? map.pawns.find((v) => v.id === selected);
      if (!readOnly && pawn && controllable(pawn, mode)) {
        const center = pawnPosition(pawn, continuous);
        drag.current = {
          id,
          pawn: pawn.id,
          start: target ? p : undefined,
          tapAt: touch && !target ? p : undefined,
          grab: target ? { x: p.x - center.x, y: p.y - center.y } : zero,
        };
        if (target) return;
      }
      if (touch) idle.current = { id, at: { x: e.clientX, y: e.clientY } };
      return;
    }
    if (!painting || readOnly) return;
    if (tool === "pick") {
      const tile = map[layer][at(map, p)];
      if (tile) pick(tile);
      return;
    }
    const brush: PaintTool = e.button === 2 ? "erase" : tool;
    const current = paint(map, layer, brush, stamp, p, p);
    drag.current = { id, origin: p, last: p, base: map, current, brush };
    setPreview(current);
  }
  function track(e: PointerEvent<HTMLCanvasElement>) {
    if (e.pointerType === "touch") {
      if (!touches.current.has(e.pointerId) || asked.current) return;
      const view = touches.current.move(e.pointerId, fromMiddle(e), fit);
      if (view) return look(view);
      if (!touches.current.isTap(e.pointerId)) stopRest(rest);
    } else if (touches.current.active) return;
    const from = idle.current;
    if (from?.id === e.pointerId && !touches.current.isTap(e.pointerId)) {
      drag.current = { id: from.id, start: from.at, offset: pan };
      idle.current = null;
      setHeldPawn("");
      setPreview(null);
    }
    const active = drag.current;
    if (active && e.pointerId !== active.id) return;
    if (active && "pawn" in active && touches.current.isTap(e.pointerId)) return;
    if (active && "offset" in active) {
      setCursor(null);
      setPan({
        x: active.offset.x + e.clientX - active.start.x,
        y: active.offset.y + e.clientY - active.start.y,
      });
      return;
    }
    const p = position(e);
    setCursor((prev) => (prev && p && same(prev, p) ? prev : p));
    if (!active) return;
    if ("event" in active) {
      if (active.event === "stroke" && p) setStroke(boxOf(active.start, cellOf(p)));
      return;
    }
    if ("region" in active) {
      if (p) {
        const { box, start } = active;
        if (box) {
          const r = { ...box, x: box.x + p.x - start.x, y: box.y + p.y - start.y };
          float(r);
          setPreview(region?.drop(r, true, true) ?? null);
        } else region?.mark(boxOf(start, p));
      }
      return;
    }
    if ("pawn" in active && continuous) {
      const to = p && destination(active, p);
      setPreview(to ? movePawn(map, active.pawn, to, mode, true) : null);
      return;
    }
    if (!p || !("brush" in active) || !painting || active.brush === "fill" || same(p, active.last))
      return;
    const rect = active.brush === "rect" || (stamp.whole && !pass && active.brush === "brush");
    active.current = paint(
      rect ? active.base : active.current,
      layer,
      active.brush,
      stamp,
      rect ? active.origin : active.last,
      p,
    );
    active.last = p;
    setPreview(active.current);
  }
  function up(e: PointerEvent<HTMLCanvasElement>) {
    const touch = e.pointerType === "touch";
    if (touch ? !touches.current.has(e.pointerId) : drag.current?.id !== e.pointerId) return;
    if (touch && (touches.current.navigating || asked.current)) return lift(e);
    // WebViews can report the first significant displacement only on pointerup. Let it
    // turn a pending tap into a pan before deciding which action, if any, to commit.
    track(e);
    const active = drag.current;
    const tap = touch && touches.current.isTap(e.pointerId);
    if (touch && heldPawn && (tap || (active && "pawn" in active))) select(heldPawn);
    lift(e);
    if (!active || active.id !== e.pointerId) return;
    drag.current = null;
    setPreview(null);
    if ("event" in active) {
      setStroke(undefined);
      const p = position(e);
      if (!p) return;
      const point = cellOf(p);
      if (active.event === "stroke") controls.stroke(boxOf(active.start, point));
      else if (events?.picking || same(active.start, point))
        controls.click(point, { x: e.clientX, y: e.clientY }, active.event === "context");
      return;
    }
    if ("tap" in active) {
      const p = position(e);
      if (p) annotate?.(cellOf(p));
      return;
    }
    if ("region" in active) {
      const p = position(e);
      const { box, start } = active;
      if (p && box && !same(p, start))
        region?.drop({ x: box.x + p.x - start.x, y: box.y + p.y - start.y }, true);
      float(undefined);
      return;
    }
    if ("brush" in active) {
      if (active.current !== map) commit(active.current);
    } else if ("pawn" in active && !lockMovement && !readOnly) {
      // A slightly shaky tap near a grid line still means the square it started on.
      const pointer = tap ? active.tapAt : position(e);
      const p = pointer && destination(active, pointer);
      if (!p) return;
      const next = movePawn(map, active.pawn, p, mode, free);
      if (next !== map) {
        // In a table room the map changes only when the server confirms the move.
        const path = free || editing || reduced ? null : route(map, active.pawn, p, mode, false);
        if (path) walks.current.set(active.pawn, { path, queued: performance.now() });
        commit(next);
      }
    }
  }
  function canZoom() {
    // A second finger may have reached a toolbar button instead of the canvas.
    if (touches.current.active) {
      touches.current.reset();
      abort();
      setCursor(null);
    }
    return !drag.current;
  }
  function scale(by: number, x = bounds.width / 2, y = bounds.height / 2) {
    if (!canZoom()) return;
    // At overview scale a 10% step can round back to the same pixel size.
    const step = by > 1 ? Math.ceil(cell * by) : Math.floor(cell * by);
    const anchor = { x: x - bounds.width / 2, y: y - bounds.height / 2 };
    look(zoomTo({ cell, pan }, limitCell(step, fit), anchor));
  }
  const wheelZoom = useEffectEvent((e: WheelEvent) => {
    const box = canvas.current!.getBoundingClientRect();
    scale(e.deltaY < 0 ? 1.1 : 1 / 1.1, e.clientX - box.left, e.clientY - box.top);
  });
  // React delegates wheel events passively. Cancel page scrolling only over the map.
  useLayoutEffect(() => {
    const element = canvas.current!;
    function wheel(e: WheelEvent) {
      e.preventDefault();
      if (e.deltaY) wheelZoom(e);
    }
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, []);
  const aimHint = ruler
    ? "拖动测距，或用方向键选格、回车设起点"
    : placing
      ? "方向键选格，回车确认"
      : undefined;
  const hint =
    eventEditing && !navigating
      ? eventHint(events, stroke)
      : lockMovement && tool === "move"
        ? "演出期间暂时无法移动棋子"
        : choosing
          ? "拖动框选 · Ctrl+C / X / V · Delete 清空 · Esc 取消"
          : tool === "portal"
            ? "点地图设置入口 · 再点入口修改或删除"
            : tool === "measure"
              ? "点选起点，指向终点测量横纵格数"
              : tool === "pan"
                ? "拖动画布移动视野"
                : tool === "move"
                  ? "拖动棋子，或选中后点击目标格"
                  : pass
                    ? "绘制阻挡 · 右键恢复通行"
                    : tool === "pick"
                      ? "点击当前图层中的图块取样"
                      : "右键擦除 · 按住空格拖动画布";
  return (
    <section className="tm-board">
      <div
        className="tm-tools"
        role="toolbar"
        aria-label="画布工具"
        data-event-layer={eventEditing}
      >
        {eventToolbar}
        {controls.toolbar}
        {(Object.keys(tools) as Tool[])
          .filter((t) =>
            eventEditing
              ? t === "measure" || t === "pan"
              : (editing && (t === "select" || t === "portal")) ||
                t === "measure" ||
                t === "pan" ||
                (painting
                  ? t !== "move" &&
                    !(utility && (t === "fill" || t === "rect")) &&
                    !(pass && t === "pick") &&
                    !(stamp.width * stamp.height > 1 && !pass && t === "fill") &&
                    !(stamp.whole && !pass && (t === "rect" || t === "fill"))
                  : t === "move"),
          )
          .map((t) => {
            const [Icon, name] = tools[t];
            return (
              <button
                key={t}
                className="tm-paint-tool"
                title={
                  t === "measure" && dndGrid ? `测距 · 每格 ${dndCellFeet} 尺，斜走也算一格` : name
                }
                aria-label={name}
                aria-pressed={tool === t}
                disabled={t === "move" && lockMovement}
                onClick={() => {
                  if (eventEditing) events.cancelPick();
                  setTool(t);
                  if (t === "measure" && dndGrid) canvas.current?.focus();
                }}
              >
                <Icon />
                {t === tool ? (
                  <span>{name}</span>
                ) : (
                  (t === "select" || t === "portal") && <span className="tm-tool-name">{name}</span>
                )}
              </button>
            );
          })}
        {ruler && (
          <output aria-label="测距结果" style={{ maxWidth: "100%", flex: "none", fontSize: 12 }}>
            {label || `${dndCellFeet} 尺/格`}
          </output>
        )}
        <i />
        {!continuous && (
          <button
            title="显示网格"
            aria-label="显示网格"
            aria-pressed={grid}
            onClick={() => setGrid((v) => !v)}
          >
            <Grid3X3 />
          </button>
        )}
        {events && <MarkerButton editor={events} />}
        <div className="tm-grow" />
        <button
          className="tm-native"
          title="原生格距 · 48 px"
          aria-label="原生格距"
          aria-pressed={cell === 48}
          onClick={() => {
            if (!canZoom()) return;
            setZoom(48 / fit);
            setPan(zero);
          }}
        >
          <Scan />
        </button>
        <button title="缩小" aria-label="缩小地图" onClick={() => scale(0.8)}>
          <Minus />
        </button>
        <span className="tm-value">{Math.round(zoom * 100)}%</span>
        <button title="放大" aria-label="放大地图" onClick={() => scale(1.25)}>
          <Plus />
        </button>
        <button
          title="适应画布"
          aria-label="适应画布"
          onClick={() => {
            if (!canZoom()) return;
            setZoom(1);
            setPan(zero);
          }}
        >
          <Maximize />
        </button>
      </div>
      <canvas
        ref={canvas}
        aria-label={canvasLabel}
        aria-description={aimHint}
        tabIndex={0}
        onKeyDown={aim}
        style={{
          outline: aimHint ? "1px solid var(--mint)" : undefined,
          outlineOffset: aimHint ? -1 : undefined,
          cursor:
            tool === "pan" || space
              ? "grab"
              : tool === "move"
                ? lockMovement
                  ? "not-allowed"
                  : "pointer"
                : "crosshair",
        }}
        width={Math.round(bounds.width * ratio)}
        height={Math.round(bounds.height * ratio)}
        onContextMenu={(e) => {
          e.preventDefault();
          const from = press.current;
          press.current = null;
          if (!inspect || touches.current.navigating || eventEditing || ruler) return;
          // A long press asks for the menu, unless the finger is looking for its cell.
          if (touches.current.active && !rest.current) return;
          if (drag.current && (!touches.current.active || "tap" in drag.current)) return;
          if (from && Math.hypot(e.clientX - from.x, e.clientY - from.y) > 4) return;
          const p = position(e);
          if (p) ask(p, { x: e.clientX, y: e.clientY });
        }}
        onTouchEnd={(e) => {
          if (asked.current && e.cancelable) e.preventDefault();
        }}
        onPointerDown={down}
        onPointerMove={track}
        onPointerUp={up}
        onPointerCancel={cancel}
        onLostPointerCapture={cancel}
        onPointerLeave={(e) => {
          if (!ruler || e.pointerType !== "touch") setCursor(null);
        }}
        onDragOver={(e) => {
          if (!canPlace || !onPieceDrop || !e.dataTransfer.types.includes(pieceDragType)) return;
          const p = position(e, false);
          setCursor((prev) => (prev && p && same(prev, p) ? prev : p));
          if (!p) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
        }}
        onDragLeave={() => setCursor(null)}
        onDrop={(e) => {
          if (!canPlace || !onPieceDrop || !e.dataTransfer.types.includes(pieceDragType)) return;
          e.preventDefault();
          setCursor(null);
          const key = e.dataTransfer.getData(pieceDragType);
          const p = position(e, false);
          if (key && key.length <= 128 && p) onPieceDrop(key, p);
        }}
      />
      {eventOverlay && <div className="ev-map-overlay">{eventOverlay}</div>}
      {controls.dialog}
      <footer data-alert={backdrop === null || undefined}>
        <LocateFixed />
        {aimHint ? (
          <output aria-label="当前格">{cursor ? `${cursor.x}, ${cursor.y}` : "—, —"}</output>
        ) : continuous ? (
          "自由摆放"
        ) : cursor ? (
          `${cursor.x}, ${cursor.y}`
        ) : (
          "—, —"
        )}
        <i />
        {continuous
          ? map.background
            ? `${map.background.width} × ${map.background.height} px`
            : "无网格"
          : `${map.width} × ${map.height} 格`}
        {!continuous && grid && gridStep(cell) > 1 && <small>每 {gridStep(cell)} 格一线</small>}
        <div className="tm-grow" />
        {backdrop === null ? (
          <strong role="alert">底图缺失，请检查浏览器存储</strong>
        ) : (
          <span>{aimHint ?? (readOnly ? "当前图层已锁定或隐藏" : continuous ? "" : hint)}</span>
        )}
      </footer>
    </section>
  );
}
