import { useEffect, useMemo, useRef, useState } from "react";
import type { DragEvent, PointerEvent as ReactPointerEvent } from "react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  CheckSquare,
  CircleDot,
  Copy,
  Dices,
  Download,
  Eye,
  FileText,
  Gauge,
  GripVertical,
  Hash,
  Heading,
  Image as ImageIcon,
  LayoutGrid,
  Link2,
  List,
  Maximize2,
  Minus,
  Palette,
  Pencil,
  RotateCcw,
  Save,
  Square,
  StickyNote,
  Table2,
  Trash2,
  Type,
  UnfoldVertical,
  Upload,
  X,
} from "lucide-react";
import { CustomSheetRenderer } from "./CustomSheetRenderer";
import {
  CANVAS_BASE_WIDTH,
  canvasItemStyle,
  CELL_GAP,
  clampH,
  clampSpan,
  clampX,
  clampY,
  findAppendPosition,
  GRID_COLS,
  hasCollision,
  insertVerticalSpace,
  MAX_H,
  maxBottomY,
  normalizeLayout,
  placeWidgetAtCoord,
  resizeWidgetRect,
  resolveWidgetFramed,
  UNIT_Y,
  type PlacedWidget,
  type Rect,
} from "./layout";
import {
  countPortraitWidgets,
  createWidgetFromKind,
  defaultHForKind,
  isSafeSheetBackgroundImage,
  MAX_PORTRAIT_WIDGETS,
  minHForKind,
  normalizeBackgroundMode,
  normalizeWidgetBgColor,
  normalizeWidgetOpacity,
  previewRollExpression,
  resolveSheetBackgroundStyle,
  resolveWidgetSurfaceStyle,
  WIDGET_PALETTE,
  type BackgroundMode,
  type CustomWidget,
  type SavedSheetTemplate,
  type SheetStyle,
  type WidgetColor,
  type WidgetKind,
} from "./types";

function widgetIcon(kind: WidgetKind) {
  switch (kind) {
    case "heading":
      return <Heading size={14} />;
    case "divider":
      return <Minus size={14} />;
    case "spacer":
      return <UnfoldVertical size={14} />;
    case "portrait":
      return <ImageIcon size={14} />;
    case "text":
      return <Type size={14} />;
    case "textarea":
      return <FileText size={14} />;
    case "number":
      return <Hash size={14} />;
    case "resource":
      return <Gauge size={14} />;
    case "dots":
      return <CircleDot size={14} />;
    case "select":
      return <List size={14} />;
    case "checkbox":
      return <CheckSquare size={14} />;
    case "list":
      return <Table2 size={14} />;
    case "dice":
      return <Dices size={14} />;
    case "note":
      return <StickyNote size={14} />;
  }
}

const SPAN_PRESETS: { span: number; label: string }[] = [
  { span: 3, label: "3/12" },
  { span: 4, label: "4/12" },
  { span: 6, label: "6/12" },
  { span: 8, label: "8/12" },
  { span: 9, label: "9/12" },
  { span: 12, label: "全宽" },
];

const COLOR_CHOICES: { value: WidgetColor; label: string }[] = [
  { value: "red", label: "血红 HP" },
  { value: "blue", label: "魔蓝 MP" },
  { value: "green", label: "翠绿 体力" },
  { value: "gold", label: "琥珀 理智" },
  { value: "purple", label: "秘紫 灵能" },
];

const BG_MODE_CHOICES: { value: BackgroundMode; label: string; title: string }[] = [
  { value: "cover", label: "裁切", title: "保持原比例铺满卡面，超出部分自动裁切" },
  { value: "stretch", label: "拉伸", title: "按卡面宽高完整拉伸铺满" },
  { value: "tile", label: "平铺", title: "按图片原尺寸在卡面重复平铺" },
];

const WIDGET_COLOR_PRESETS: { value: string | null; label: string; swatch?: string }[] = [
  { value: null, label: "默认" },
  { value: "#ffffff", label: "纯白", swatch: "#ffffff" },
  { value: "#faf3e0", label: "暖纸", swatch: "#faf3e0" },
  { value: "#161925", label: "暗夜", swatch: "#161925" },
  { value: "#fdf0f5", label: "淡粉", swatch: "#fdf0f5" },
];

const MAX_BG_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB

function detectClientImageMime(bytes: Uint8Array): string | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return "image/gif";
  }
  return null;
}

async function compressBackgroundFile(file: File): Promise<string> {
  if (file.size === 0) {
    throw new Error("所选背景图文件为空。");
  }
  if (file.size > MAX_BG_UPLOAD_BYTES) {
    const mb = (file.size / (1024 * 1024)).toFixed(2);
    throw new Error(`背景图文件大小不能超过 5 MB（当前 ${mb} MB）。`);
  }
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const detectedMime = detectClientImageMime(head);
  if (!detectedMime) {
    throw new Error("仅支持真实 PNG / JPG / WebP / GIF 图片，禁止上传可执行文件或其他格式文件。");
  }
  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("读取背景图文件失败"));
    reader.readAsDataURL(file);
  });
  const commaIdx = rawDataUrl.indexOf(",");
  if (commaIdx < 0) {
    throw new Error("无法解析背景图编码。");
  }
  const canonicalDataUrl = `data:${detectedMime};base64,${rawDataUrl.slice(commaIdx + 1)}`;
  if (!isSafeSheetBackgroundImage(canonicalDataUrl)) {
    throw new Error("背景图数据无效，请重新选择图片。");
  }
  await new Promise<void>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      if ((img.naturalWidth || img.width) > 0 && (img.naturalHeight || img.height) > 0) {
        resolve();
      } else {
        reject(new Error("图片尺寸异常，请更换正规图片文件。"));
      }
    };
    img.onerror = () =>
      reject(new Error("无法解析该图片文件，请确认它是有效的 PNG / JPG / WebP / GIF 图片。"));
    img.src = canonicalDataUrl;
  });
  return canonicalDataUrl;
}

export type SheetTemplateDraft = {
  name: string;
  description: string;
  sheetStyle?: SheetStyle;
  backgroundImage?: string | null;
  backgroundMode?: BackgroundMode;
  widgetBgColor?: string | null;
  widgetOpacity?: number;
  widgets: CustomWidget[];
  sourceTemplateId?: string | null;
};

type GhostState = Rect & {
  colliding: boolean;
  label: string;
};

export function SheetTemplateBuilder({
  initial,
  primaryActionLabel,
  onSave,
  secondaryActionLabel,
  onSecondarySave,
  libraryTemplates,
  defaultDie = 100,
  saving = false,
  statusMsg = null,
  onDirtyChange,
}: {
  initial: SheetTemplateDraft;
  primaryActionLabel: string;
  onSave: (draft: SheetTemplateDraft) => Promise<void> | void;
  secondaryActionLabel?: string;
  onSecondarySave?: (draft: SheetTemplateDraft) => Promise<void> | void;
  libraryTemplates?: SavedSheetTemplate[];
  defaultDie?: number;
  saving?: boolean;
  statusMsg?: { kind: "ok" | "error" | "warn"; text: string } | null;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const [name, setName] = useState(initial.name);
  const [description, setDescription] = useState(initial.description);
  const [sheetStyle, setSheetStyle] = useState<SheetStyle>(initial.sheetStyle ?? "paper");
  const [backgroundImage, setBackgroundImage] = useState<string | null>(
    initial.backgroundImage ?? null,
  );
  const [backgroundMode, setBackgroundMode] = useState<BackgroundMode>(
    normalizeBackgroundMode(initial.backgroundMode),
  );
  const [widgetBgColor, setWidgetBgColor] = useState<string | null>(
    normalizeWidgetBgColor(initial.widgetBgColor),
  );
  const [widgetOpacity, setWidgetOpacity] = useState<number>(
    normalizeWidgetOpacity(initial.widgetOpacity),
  );
  const [bgUrlOpen, setBgUrlOpen] = useState(false);
  const [bgUrlDraft, setBgUrlDraft] = useState("");
  const [widgets, setWidgets] = useState<PlacedWidget[]>(() =>
    normalizeLayout(structuredClone(initial.widgets)),
  );
  const [sourceTemplateId, setSourceTemplateId] = useState<string | null>(
    initial.sourceTemplateId ?? null,
  );
  const [selectedId, setSelectedId] = useState<string | null>(initial.widgets[0]?.id ?? null);
  const [mode, setMode] = useState<"edit" | "preview">("edit");
  const [zoomMode, setZoomMode] = useState<"fit" | "actual">("fit");
  const [boardInnerWidth, setBoardInnerWidth] = useState<number>(CANVAS_BASE_WIDTH);
  const [previewValues, setPreviewValues] = useState<Record<string, unknown>>({});
  const [previewMsg, setPreviewMsg] = useState<string>("");
  const [importError, setImportError] = useState<string>("");
  const [importing, setImporting] = useState(false);

  // Active interaction state (palette drag OR pointer move/resize)
  const [activeId, setActiveId] = useState<string | null>(null);
  const [isInteracting, setIsInteracting] = useState(false);
  const [ghost, setGhost] = useState<GhostState | null>(null);

  const boardRef = useRef<HTMLElement | null>(null);
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const widgetsRef = useRef<PlacedWidget[]>(widgets);
  widgetsRef.current = widgets;

  const paletteDragRef = useRef<{ kind: WidgetKind; span: number; h: number } | null>(null);
  const ghostRef = useRef<GhostState | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const bgFileInputRef = useRef<HTMLInputElement | null>(null);
  const importSeqRef = useRef(0);
  const bgSeqRef = useRef(0);
  const savingRef = useRef(Boolean(saving));
  savingRef.current = Boolean(saving);
  const initialSnapshotRef = useRef<string>("");

  useEffect(() => {
    importSeqRef.current++;
    bgSeqRef.current++;
    setImporting(false);
    const normalized = normalizeLayout(structuredClone(initial.widgets));
    const initBgImage = initial.backgroundImage ?? null;
    const initBgMode = normalizeBackgroundMode(initial.backgroundMode);
    const initWidgetBgColor = normalizeWidgetBgColor(initial.widgetBgColor);
    const initWidgetOpacity = normalizeWidgetOpacity(initial.widgetOpacity);
    initialSnapshotRef.current = JSON.stringify({
      name: initial.name,
      description: initial.description,
      sheetStyle: initial.sheetStyle ?? "paper",
      backgroundImage: initBgImage,
      backgroundMode: initBgMode,
      widgetBgColor: initWidgetBgColor,
      widgetOpacity: initWidgetOpacity,
      widgets: normalized,
    });
    setName(initial.name);
    setDescription(initial.description);
    setSheetStyle(initial.sheetStyle ?? "paper");
    setBackgroundImage(initBgImage);
    setBackgroundMode(initBgMode);
    setWidgetBgColor(initWidgetBgColor);
    setWidgetOpacity(initWidgetOpacity);
    setBgUrlOpen(false);
    setWidgets(normalized);
    setSourceTemplateId(initial.sourceTemplateId ?? null);
    setSelectedId(normalized[0]?.id ?? null);
    setPreviewValues({});
    onDirtyChange?.(false);
  }, [initial, onDirtyChange]);

  useEffect(() => {
    if (!onDirtyChange || !initialSnapshotRef.current) return;
    const current = JSON.stringify({
      name,
      description,
      sheetStyle,
      backgroundImage,
      backgroundMode,
      widgetBgColor,
      widgetOpacity,
      widgets,
    });
    onDirtyChange(current !== initialSnapshotRef.current);
  }, [
    name,
    description,
    sheetStyle,
    backgroundImage,
    backgroundMode,
    widgetBgColor,
    widgetOpacity,
    widgets,
    onDirtyChange,
  ]);

  useEffect(() => {
    if (saving) {
      importSeqRef.current++;
      setImporting(false);
    }
  }, [saving]);

  useEffect(() => {
    if (mode !== "edit") return;
    const el = boardRef.current;
    if (!el) return;
    const measure = () => {
      if (el.clientWidth <= 0) return;
      // Subtract horizontal artboard padding (16px * 2)
      const usable = Math.max(240, el.clientWidth - 32);
      setBoardInnerWidth(usable);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [mode]);

  const selected = widgets.find((w) => w.id === selectedId) ?? null;
  const activeScale = zoomMode === "fit" ? Math.min(1, boardInnerWidth / CANVAS_BASE_WIDTH) : 1;
  const scaleRef = useRef(activeScale);
  scaleRef.current = activeScale;

  const canvasHeightPx = useMemo(() => {
    const bottom = Math.max(maxBottomY(widgets), ghost ? ghost.y + ghost.h - 1 : 0);
    return Math.max(540, (bottom + 10) * UNIT_Y);
  }, [widgets, ghost]);

  function setGhostBoth(next: GhostState | null) {
    ghostRef.current = next;
    setGhost(next);
  }

  function clearInteraction() {
    paletteDragRef.current = null;
    setGhostBoth(null);
    setActiveId(null);
    setIsInteracting(false);
  }

  const portraitCount = useMemo(() => countPortraitWidgets(widgets), [widgets]);
  const portraitLimitReached = portraitCount >= MAX_PORTRAIT_WIDGETS;

  function addWidget(kind: WidgetKind, at?: { x: number; y: number }) {
    if (kind === "portrait" && countPortraitWidgets(widgetsRef.current) >= MAX_PORTRAIT_WIDGETS) {
      setImportError(`每张角色卡样板最多只能包含 ${MAX_PORTRAIT_WIDGETS} 个立绘组件。`);
      return;
    }
    setImportError("");
    setWidgets((prev) => {
      if (kind === "portrait" && countPortraitWidgets(prev) >= MAX_PORTRAIT_WIDGETS) {
        return prev;
      }
      const nextItem = createWidgetFromKind(kind, prev);
      const h = nextItem.h ?? defaultHForKind(kind);
      const span = clampSpan(nextItem.span);
      setSelectedId(nextItem.id);
      const pos = at ?? findAppendPosition(prev, span, h);
      return placeWidgetAtCoord(prev, { ...nextItem, span, h }, pos.x, pos.y, false);
    });
  }

  function openSpaceBelowSelected() {
    setWidgets((prev) => {
      const anchor = prev.find((w) => w.id === selectedId);
      const fromY = anchor ? anchor.y + anchor.h : 1;
      return insertVerticalSpace(prev, fromY, 4);
    });
  }

  function updateWidget(id: string, patch: Partial<CustomWidget>) {
    setWidgets((prev) => {
      const cur = prev.find((w) => w.id === id);
      if (!cur) return prev;
      if (patch.span !== undefined || patch.h !== undefined) {
        const resized = resizeWidgetRect(prev, id, patch.span ?? cur.span, patch.h ?? cur.h);
        const { span: _s, h: _h, ...rest } = patch;
        if (Object.keys(rest).length === 0) return resized;
        return resized.map((w) => (w.id === id ? { ...w, ...rest } : w));
      }
      return prev.map((w) => (w.id === id ? { ...w, ...patch } : w));
    });
  }

  function moveWidgetCoord(id: string, nextX: number, nextY: number) {
    setWidgets((prev) => {
      const cur = prev.find((w) => w.id === id);
      if (!cur) return prev;
      return placeWidgetAtCoord(prev, cur, nextX, nextY, true);
    });
  }

  function removeWidget(id: string) {
    setWidgets((prev) => {
      const next = prev.filter((w) => w.id !== id);
      if (selectedId === id) setSelectedId(next[0]?.id ?? null);
      return next;
    });
  }

  function duplicateWidget(id: string) {
    const target = widgetsRef.current.find((w) => w.id === id);
    if (target?.kind === "portrait") {
      setImportError(
        `每张角色卡样板最多只能包含 ${MAX_PORTRAIT_WIDGETS} 个立绘组件，无法复制立绘。`,
      );
      return;
    }
    setImportError("");
    setWidgets((prev) => {
      const orig = prev.find((w) => w.id === id);
      if (!orig || orig.kind === "portrait") return prev;
      const fresh = createWidgetFromKind(orig.kind, prev);
      const dup: CustomWidget = {
        ...structuredClone(orig),
        id: fresh.id,
        key: fresh.key,
        label: orig.label ? `${orig.label} (副本)` : fresh.label,
      };
      setSelectedId(dup.id);
      // Place directly to the right if it fits without collision, otherwise directly below.
      const rightX = orig.x + orig.span;
      if (
        rightX + orig.span - 1 <= GRID_COLS &&
        !hasCollision(prev, { x: rightX, y: orig.y, span: orig.span, h: orig.h })
      ) {
        return placeWidgetAtCoord(prev, dup, rightX, orig.y, false);
      }
      return placeWidgetAtCoord(prev, dup, orig.x, orig.y + orig.h, false);
    });
  }

  // ===== Pointer-based 2D canvas move (smooth, scale-aware) =====
  function startBlockMove(e: ReactPointerEvent<HTMLDivElement>, w: PlacedWidget) {
    if (e.button !== 0) return;
    const targetEl = e.target as HTMLElement | null;
    if (targetEl?.closest("button, input, select, textarea, .px-resize-edge")) return;
    setSelectedId(w.id);

    const canvasEl = canvasRef.current;
    if (!canvasEl) return;
    const scale = Math.max(0.2, scaleRef.current);
    const colWidth = Math.max(1, canvasEl.getBoundingClientRect().width / GRID_COLS);
    const unitYPx = UNIT_Y * scale;
    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const origX = w.x;
    const origY = w.y;
    let moved = false;

    function onMove(ev: PointerEvent) {
      const dx = ev.clientX - startClientX;
      const dy = ev.clientY - startClientY;
      if (!moved && Math.hypot(dx, dy) < 4) return;
      if (!moved) {
        moved = true;
        setActiveId(w.id);
        setIsInteracting(true);
      }
      const nextX = clampX(origX + Math.round(dx / colWidth), w.span);
      const nextY = clampY(origY + Math.round(dy / unitYPx));
      const colliding = hasCollision(
        widgetsRef.current,
        { x: nextX, y: nextY, span: w.span, h: w.h },
        w.id,
      );
      setGhostBoth({
        x: nextX,
        y: nextY,
        span: w.span,
        h: w.h,
        colliding,
        label: `X:${nextX} · Y:${nextY}（${w.span}/12 × ${w.h * UNIT_Y - CELL_GAP}px）${colliding ? " · 避让顺延" : ""}`,
      });
    }

    function onUp() {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      const g = ghostRef.current;
      clearInteraction();
      if (moved && g && (g.x !== origX || g.y !== origY)) {
        setWidgets((prev) => {
          const cur = prev.find((item) => item.id === w.id);
          if (!cur) return prev;
          return placeWidgetAtCoord(prev, cur, g.x, g.y, true);
        });
      }
    }

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  // ===== Pointer-based 2D resize (Right edge / Bottom edge / Corner, scale-aware) =====
  function startBlockResize(
    e: ReactPointerEvent<HTMLDivElement>,
    w: PlacedWidget,
    dir: "e" | "s" | "se",
  ) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    setSelectedId(w.id);

    const canvasEl = canvasRef.current;
    if (!canvasEl) return;
    const scale = Math.max(0.2, scaleRef.current);
    const colWidth = Math.max(1, canvasEl.getBoundingClientRect().width / GRID_COLS);
    const unitYPx = UNIT_Y * scale;
    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const origSpan = w.span;
    const origH = w.h;

    setActiveId(w.id);
    setIsInteracting(true);

    function onMove(ev: PointerEvent) {
      const dx = ev.clientX - startClientX;
      const dy = ev.clientY - startClientY;
      const maxSpan = GRID_COLS - w.x + 1;
      const nextSpan =
        dir === "e" || dir === "se"
          ? Math.max(2, Math.min(maxSpan, origSpan + Math.round(dx / colWidth)))
          : origSpan;
      const nextH =
        dir === "s" || dir === "se" ? clampH(origH + Math.round(dy / unitYPx), w.kind) : origH;
      const colliding = hasCollision(
        widgetsRef.current,
        { x: w.x, y: w.y, span: nextSpan, h: nextH },
        w.id,
      );
      setGhostBoth({
        x: w.x,
        y: w.y,
        span: nextSpan,
        h: nextH,
        colliding,
        label: `宽 ${nextSpan}/12 × 高 ${nextH * UNIT_Y - CELL_GAP}px（${nextH} 格）${colliding ? " · 下方顺延" : ""}`,
      });
    }

    function onUp() {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      const g = ghostRef.current;
      clearInteraction();
      if (g && (g.span !== origSpan || g.h !== origH)) {
        setWidgets((prev) => resizeWidgetRect(prev, w.id, g.span, g.h));
      }
    }

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  // ===== HTML5 Drag from Left Palette onto 2D coordinate canvas =====
  function handlePaletteDragStart(e: DragEvent, kind: WidgetKind) {
    if (kind === "portrait" && countPortraitWidgets(widgetsRef.current) >= MAX_PORTRAIT_WIDGETS) {
      e.preventDefault();
      setImportError(`每张角色卡样板最多只能包含 ${MAX_PORTRAIT_WIDGETS} 个立绘组件。`);
      return;
    }
    const entry = WIDGET_PALETTE.find((p) => p.kind === kind);
    const span = clampSpan(entry?.defaultSpan ?? 6);
    const h = defaultHForKind(kind);
    paletteDragRef.current = { kind, span, h };
    setIsInteracting(true);
    setActiveId(null);
    e.dataTransfer.effectAllowed = "copy";
    e.dataTransfer.setData("text/plain", `palette:${kind}`);
  }

  function computePaletteGhost(e: DragEvent): GhostState | null {
    const payload = paletteDragRef.current;
    if (!payload) return null;
    const canvasEl = canvasRef.current;
    if (!canvasEl) {
      return {
        x: 1,
        y: 1,
        span: payload.span,
        h: payload.h,
        colliding: false,
        label: `放置到 X:1 · Y:1`,
      };
    }
    const scale = Math.max(0.2, scaleRef.current);
    const rect = canvasEl.getBoundingClientRect();
    const relX = Math.max(0, Math.min(rect.width - 1, e.clientX - rect.left));
    const relY = Math.max(0, (e.clientY - rect.top) / scale);
    const pointerCol = Math.floor((relX / Math.max(1, rect.width)) * GRID_COLS) + 1;
    const x = clampX(pointerCol - Math.floor((payload.span - 1) / 2), payload.span);
    const y = clampY(Math.floor(relY / UNIT_Y) + 1);
    const colliding = hasCollision(widgetsRef.current, { x, y, span: payload.span, h: payload.h });
    return {
      x,
      y,
      span: payload.span,
      h: payload.h,
      colliding,
      label: `放置到 X:${x} · Y:${y}（${payload.span}/12 × ${payload.h * UNIT_Y - CELL_GAP}px）${colliding ? " · 避让顺延" : ""}`,
    };
  }

  function handleCanvasDragOver(e: DragEvent) {
    if (!paletteDragRef.current) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    const next = computePaletteGhost(e);
    const prev = ghostRef.current;
    if (
      next &&
      (!prev ||
        prev.x !== next.x ||
        prev.y !== next.y ||
        prev.span !== next.span ||
        prev.h !== next.h)
    ) {
      setGhostBoth(next);
    }
  }

  function handleCanvasDrop(e: DragEvent) {
    e.preventDefault();
    const payload = paletteDragRef.current;
    const next = computePaletteGhost(e) ?? ghostRef.current;
    clearInteraction();
    if (!payload) return;
    addWidget(payload.kind, next ? { x: next.x, y: next.y } : undefined);
  }

  function handleExportJson() {
    const data = JSON.stringify(
      {
        name,
        description,
        sheetStyle,
        backgroundImage,
        backgroundMode,
        widgetBgColor,
        widgetOpacity,
        widgets,
      },
      null,
      2,
    );
    const blob = new Blob([data], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(name || "sheet-template").replace(/[\\/:*?"<>|]/g, "_")}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleBackgroundFile(file: File | undefined) {
    if (!file || savingRef.current) return;
    const seq = ++bgSeqRef.current;
    setImportError("");
    try {
      const compressed = await compressBackgroundFile(file);
      if (bgSeqRef.current !== seq || savingRef.current) return;
      setBackgroundImage(compressed);
      setBgUrlOpen(false);
    } catch (err) {
      if (bgSeqRef.current !== seq) return;
      setImportError((err as Error).message);
    }
  }

  function applyBackgroundUrl() {
    const trimmed = bgUrlDraft.trim();
    if (!trimmed) {
      setBackgroundImage(null);
      setBgUrlOpen(false);
      setImportError("");
      return;
    }
    if (!/^https?:\/\/\S+$/i.test(trimmed)) {
      setImportError("背景图链接须以 http:// 或 https:// 开头。");
      return;
    }
    setImportError("");
    setBackgroundImage(trimmed);
    setBgUrlOpen(false);
  }

  function handleImportFile(file: File | undefined) {
    if (!file || savingRef.current) return;
    const seq = ++importSeqRef.current;
    setImportError("");
    setImporting(true);
    const reader = new FileReader();
    reader.onload = () => {
      if (importSeqRef.current !== seq || savingRef.current) return;
      setImporting(false);
      try {
        const parsed = JSON.parse(String(reader.result ?? "")) as Partial<SheetTemplateDraft>;
        if (!Array.isArray(parsed.widgets)) {
          throw new Error("JSON 缺少 widgets 数组。");
        }
        const importedPortraits = countPortraitWidgets(parsed.widgets);
        if (importedPortraits > MAX_PORTRAIT_WIDGETS) {
          throw new Error(
            `每张角色卡样板最多只能包含 ${MAX_PORTRAIT_WIDGETS} 个立绘组件（该文件包含 ${importedPortraits} 个）。`,
          );
        }
        if (typeof parsed.name === "string" && parsed.name.trim()) setName(parsed.name.trim());
        if (typeof parsed.description === "string") setDescription(parsed.description);
        if (parsed.sheetStyle === "paper" || parsed.sheetStyle === "cards") {
          setSheetStyle(parsed.sheetStyle);
        }
        if (parsed.backgroundImage !== undefined) {
          setBackgroundImage(
            isSafeSheetBackgroundImage(parsed.backgroundImage)
              ? parsed.backgroundImage.trim()
              : null,
          );
        }
        if (parsed.backgroundMode !== undefined) {
          setBackgroundMode(normalizeBackgroundMode(parsed.backgroundMode));
        }
        if (parsed.widgetBgColor !== undefined) {
          setWidgetBgColor(normalizeWidgetBgColor(parsed.widgetBgColor));
        }
        if (parsed.widgetOpacity !== undefined) {
          setWidgetOpacity(normalizeWidgetOpacity(parsed.widgetOpacity));
        }
        const normalized = normalizeLayout(parsed.widgets);
        setWidgets(normalized);
        setSelectedId(normalized[0]?.id ?? null);
      } catch (err) {
        setImportError(`导入 JSON 失败：${(err as Error).message}`);
      }
    };
    reader.onerror = () => {
      if (importSeqRef.current !== seq) return;
      setImporting(false);
      setImportError("读取 JSON 文件失败，请重试。");
    };
    reader.onabort = () => {
      if (importSeqRef.current !== seq) return;
      setImporting(false);
    };
    reader.readAsText(file, "utf-8");
  }

  function currentDraft(): SheetTemplateDraft {
    return {
      name: name.trim(),
      description: description.trim(),
      sheetStyle,
      backgroundImage,
      backgroundMode,
      widgetBgColor,
      widgetOpacity,
      widgets,
      sourceTemplateId,
    };
  }

  const canvasBgStyle = useMemo(
    () => resolveSheetBackgroundStyle(backgroundImage, backgroundMode),
    [backgroundImage, backgroundMode],
  );
  const hasCanvasBg = Boolean(canvasBgStyle.backgroundImage);
  const widgetSurface = useMemo(
    () => resolveWidgetSurfaceStyle(widgetBgColor, widgetOpacity),
    [widgetBgColor, widgetOpacity],
  );

  const editorLocked = Boolean(saving || importing);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      {importError && <div className="p-alert error">{importError}</div>}
      {statusMsg && <div className={`p-alert ${statusMsg.kind}`}>{statusMsg.text}</div>}

      <fieldset
        disabled={editorLocked}
        aria-busy={editorLocked || undefined}
        style={{
          border: "none",
          padding: 0,
          margin: 0,
          minWidth: 0,
          display: "flex",
          flexDirection: "column",
          gap: 14,
          ...(editorLocked ? { opacity: 0.72, pointerEvents: "none" } : {}),
        }}
      >
        {/* Top toolbar */}
        <section className="px-panel">
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "minmax(200px, 1fr) minmax(200px, 1.4fr)",
              gap: 12,
              marginBottom: 12,
            }}
          >
            <div className="p-field" style={{ marginBottom: 0 }}>
              <label htmlFor="px-tpl-name">样板名称</label>
              <input
                id="px-tpl-name"
                className="p-input"
                maxLength={80}
                placeholder="例如：像素冒险者卡 / 克苏鲁极简卡 / 武侠人物卡"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            <div className="p-field" style={{ marginBottom: 0 }}>
              <label htmlFor="px-tpl-desc">说明（可选）</label>
              <input
                id="px-tpl-desc"
                className="p-input"
                maxLength={300}
                placeholder="适用规则、建卡提示或备注"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              flexWrap: "wrap",
            }}
          >
            <div className="p-actions">
              <button
                type="button"
                className={`p-btn small ${mode === "edit" ? "primary" : ""}`}
                onClick={() => setMode("edit")}
              >
                <Pencil size={13} />
                拼图编辑（{widgets.length} 块）
              </button>
              <button
                type="button"
                className={`p-btn small ${mode === "preview" ? "primary" : ""}`}
                onClick={() => {
                  setPreviewMsg("");
                  setMode("preview");
                }}
              >
                <Eye size={13} />
                试填预览
              </button>
              <div className="px-seg-group" role="group" aria-label="角色卡外观风格">
                <button
                  type="button"
                  className={`px-seg-btn ${sheetStyle === "paper" ? "active" : ""}`}
                  title="风格 A：干净卡纸风（无额外模块边框）"
                  onClick={() => setSheetStyle("paper")}
                >
                  <FileText size={12} />
                  纸面风
                </button>
                <button
                  type="button"
                  className={`px-seg-btn ${sheetStyle === "cards" ? "active" : ""}`}
                  title="风格 B：像素模块风（组件带像素黑框阴影）"
                  onClick={() => setSheetStyle("cards")}
                >
                  <LayoutGrid size={12} />
                  模块风
                </button>
              </div>
              <button
                type="button"
                className="p-btn small"
                title="上传本地图片作为角色卡背景（PNG / JPG / WebP / GIF，最大 5 MB）"
                onClick={() => bgFileInputRef.current?.click()}
              >
                <ImageIcon size={13} />
                {hasCanvasBg ? "换背景图" : "背景图"}
              </button>
              <button
                type="button"
                className={`p-btn small ${bgUrlOpen ? "primary" : ""}`}
                title="使用图片链接作为角色卡背景"
                onClick={() => {
                  setBgUrlDraft(
                    backgroundImage && /^https?:\/\//i.test(backgroundImage) ? backgroundImage : "",
                  );
                  setBgUrlOpen((v) => !v);
                }}
              >
                <Link2 size={13} />
                背景链接
              </button>
              <input
                ref={bgFileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                style={{ display: "none" }}
                onChange={(e) => {
                  void handleBackgroundFile(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
              {hasCanvasBg && (
                <>
                  <div className="px-seg-group" role="group" aria-label="背景图适配方式">
                    {BG_MODE_CHOICES.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        className={`px-seg-btn ${backgroundMode === opt.value ? "active" : ""}`}
                        title={opt.title}
                        onClick={() => setBackgroundMode(opt.value)}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    className="p-btn danger small"
                    title="移除角色卡背景图"
                    onClick={() => {
                      setBackgroundImage(null);
                      setBgUrlOpen(false);
                    }}
                  >
                    <X size={12} />
                    去背景
                  </button>
                </>
              )}
              {mode === "edit" && (
                <button
                  type="button"
                  className="p-btn small"
                  title="在 960px 标准卡纸等比缩放与 100% 原始尺寸之间切换"
                  onClick={() => setZoomMode((z) => (z === "fit" ? "actual" : "fit"))}
                >
                  <Maximize2 size={12} />
                  {zoomMode === "fit" ? `缩放 ${Math.round(activeScale * 100)}%` : "100% 原尺寸"}
                </button>
              )}
              {mode === "edit" && widgets.length > 0 && (
                <button
                  type="button"
                  className="p-btn small"
                  title="把当前选中组件下方的所有组件整体下移 64px，快速腾出空白区域"
                  onClick={openSpaceBelowSelected}
                >
                  <UnfoldVertical size={13} />
                  向下腾出空位
                </button>
              )}
              {libraryTemplates && libraryTemplates.length > 0 && (
                <select
                  className="p-select"
                  style={{ width: "auto", padding: "5px 10px", fontSize: 13 }}
                  value=""
                  onChange={(e) => {
                    const chosen = libraryTemplates.find((t) => t.id === e.target.value);
                    if (!chosen) return;
                    if (
                      widgets.length > 0 &&
                      !window.confirm(`确认载入样板「${chosen.name}」并替换当前画板？`)
                    ) {
                      return;
                    }
                    setName(chosen.name);
                    setDescription(chosen.description);
                    setSheetStyle(chosen.sheetStyle ?? "paper");
                    setBackgroundImage(chosen.backgroundImage ?? null);
                    setBackgroundMode(normalizeBackgroundMode(chosen.backgroundMode));
                    setWidgetBgColor(normalizeWidgetBgColor(chosen.widgetBgColor));
                    setWidgetOpacity(normalizeWidgetOpacity(chosen.widgetOpacity));
                    setBgUrlOpen(false);
                    const normalized = normalizeLayout(structuredClone(chosen.widgets));
                    setWidgets(normalized);
                    setSourceTemplateId(chosen.id);
                    setSelectedId(normalized[0]?.id ?? null);
                  }}
                >
                  <option value="">从样板库载入…</option>
                  {libraryTemplates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.builtin ? `[内置] ${t.name}` : t.name}（{t.widgets.length} 块）
                    </option>
                  ))}
                </select>
              )}
              <button type="button" className="p-btn small" onClick={handleExportJson}>
                <Download size={13} />
                导出 JSON
              </button>
              <button
                type="button"
                className="p-btn small"
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload size={13} />
                导入 JSON
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="application/json,.json"
                style={{ display: "none" }}
                onChange={(e) => {
                  handleImportFile(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
              {widgets.length > 0 && (
                <button
                  type="button"
                  className="p-btn danger small"
                  onClick={() => {
                    if (window.confirm("清空画板上的所有组件？")) {
                      setWidgets([]);
                      setSelectedId(null);
                    }
                  }}
                >
                  <Trash2 size={13} />
                  清空画板
                </button>
              )}
            </div>

            <div className="p-actions">
              {secondaryActionLabel && onSecondarySave && (
                <button
                  type="button"
                  className="p-btn small"
                  disabled={editorLocked || !name.trim()}
                  onClick={() => void onSecondarySave(currentDraft())}
                >
                  <Save size={14} />
                  {secondaryActionLabel}
                </button>
              )}
              <button
                type="button"
                className="p-btn primary small"
                disabled={editorLocked || !name.trim()}
                onClick={() => void onSave(currentDraft())}
              >
                <Save size={14} />
                {saving ? "保存中…" : importing ? "导入中…" : primaryActionLabel}
              </button>
            </div>
          </div>

          <div className="px-widget-style-bar" aria-label="统一控件背景颜色与透明度">
            <div className="px-widget-style-group">
              <span className="px-widget-style-label">
                <Palette size={13} />
                统一控件底色
              </span>
              <input
                type="color"
                className="px-color-picker"
                aria-label="自定义所有控件背景颜色"
                title="点击选择所有角色卡控件的统一背景颜色"
                value={widgetBgColor ?? "#fffdf8"}
                onChange={(e) => setWidgetBgColor(normalizeWidgetBgColor(e.target.value))}
              />
              {WIDGET_COLOR_PRESETS.map((preset) => {
                const isActive = widgetBgColor === preset.value;
                return (
                  <button
                    key={preset.label}
                    type="button"
                    className={`px-color-swatch ${isActive ? "active" : ""}`}
                    onClick={() => setWidgetBgColor(preset.value)}
                  >
                    {preset.swatch && (
                      <span className="px-color-dot" style={{ backgroundColor: preset.swatch }} />
                    )}
                    {preset.label}
                  </button>
                );
              })}
              <span style={{ color: "var(--p-subtle)", fontFamily: "var(--p-mono)" }}>
                {widgetBgColor ?? "跟随主题"}
              </span>
            </div>

            <div className="px-widget-style-group">
              <label htmlFor="px-widget-opacity" className="px-widget-style-label">
                控件不透明度
              </label>
              <input
                id="px-widget-opacity"
                type="range"
                min={0}
                max={100}
                step={5}
                className="px-opacity-slider"
                value={widgetOpacity}
                onChange={(e) => setWidgetOpacity(normalizeWidgetOpacity(Number(e.target.value)))}
              />
              <span
                style={{
                  minWidth: 36,
                  fontWeight: 700,
                  fontFamily: "var(--p-mono)",
                  color: "var(--p-ink)",
                }}
              >
                {widgetOpacity}%
              </span>
              {(widgetBgColor !== null || widgetOpacity !== 100) && (
                <button
                  type="button"
                  className="p-btn small"
                  title="恢复所有控件默认底色与不透明度"
                  onClick={() => {
                    setWidgetBgColor(null);
                    setWidgetOpacity(100);
                  }}
                >
                  <RotateCcw size={12} />
                  重置外观
                </button>
              )}
            </div>
          </div>

          {bgUrlOpen && (
            <div className="px-bg-url-bar">
              <input
                type="url"
                className="p-input"
                placeholder="https://example.com/sheet-background.png"
                aria-label="角色卡背景图链接"
                value={bgUrlDraft}
                onChange={(e) => setBgUrlDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    applyBackgroundUrl();
                  }
                }}
              />
              <button type="button" className="p-btn primary small" onClick={applyBackgroundUrl}>
                应用链接
              </button>
              <button type="button" className="p-btn small" onClick={() => setBgUrlOpen(false)}>
                取消
              </button>
            </div>
          )}
        </section>

        {mode === "preview" ? (
          <section className="px-panel">
            <div className="px-panel-title">
              <span>
                试填预览：{name || "未命名样板"}（{sheetStyle === "cards" ? "模块风" : "纸面风"} ·{" "}
                {CANVAS_BASE_WIDTH}px 标准卡纸）
              </span>
              <small style={{ fontWeight: 400, color: "var(--p-subtle)" }}>
                1:1 所见即所得 · 仅预览，不会写入服务器
              </small>
            </div>
            {previewMsg && <div className="p-alert info">{previewMsg}</div>}
            <CustomSheetRenderer
              widgets={widgets}
              sheetStyle={sheetStyle}
              backgroundImage={backgroundImage}
              backgroundMode={backgroundMode}
              widgetBgColor={widgetBgColor}
              widgetOpacity={widgetOpacity}
              defaultDie={defaultDie}
              values={previewValues}
              onChange={(key, value) => setPreviewValues((prev) => ({ ...prev, [key]: value }))}
              role={{ isOwner: true, isHost: true, canSeeSecrets: true }}
              canRoll={true}
              onRollWidget={(w) => {
                const resolved = previewRollExpression(
                  w.expression || `1d${defaultDie}`,
                  previewValues,
                  defaultDie,
                );
                setPreviewMsg(
                  `预览触发骰点「${w.label}」→ ${resolved}（本桌默认骰面 D${defaultDie}）`,
                );
              }}
            />
          </section>
        ) : (
          <div className="px-builder-shell">
            {/* Left: Component Puzzle Palette (sticky viewport-height rail) */}
            <aside className="px-panel px-side-panel">
              <h3 className="px-panel-title">
                <span>组件积木箱</span>
                <small style={{ fontWeight: 400 }}>拖入或点击</small>
              </h3>
              <div className="px-side-scroll">
                <div className="px-palette-list">
                  {WIDGET_PALETTE.map((item) => {
                    const isPortraitDisabled = item.kind === "portrait" && portraitLimitReached;
                    return (
                      <button
                        key={item.kind}
                        type="button"
                        draggable={!isPortraitDisabled}
                        disabled={isPortraitDisabled}
                        className="px-palette-item"
                        title={
                          isPortraitDisabled
                            ? `每张角色卡样板仅允许 ${MAX_PORTRAIT_WIDGETS} 个立绘组件`
                            : undefined
                        }
                        style={
                          isPortraitDisabled ? { opacity: 0.5, cursor: "not-allowed" } : undefined
                        }
                        onDragStart={(e) => handlePaletteDragStart(e, item.kind)}
                        onDragEnd={clearInteraction}
                        onClick={() => addWidget(item.kind)}
                      >
                        {widgetIcon(item.kind)}
                        <div>
                          <div>
                            {item.name}
                            {item.kind === "portrait" && (
                              <span
                                style={{
                                  marginLeft: 6,
                                  fontSize: 10,
                                  opacity: 0.85,
                                }}
                              >
                                ({portraitCount}/{MAX_PORTRAIT_WIDGETS})
                              </span>
                            )}
                          </div>
                          <small>
                            {isPortraitDisabled ? "已达上限：每张卡面仅允许 1 个立绘" : item.desc}
                          </small>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </aside>

            {/* Center: Fixed 960px WYSIWYG 2D Coordinate Sheet Paper */}
            <section
              ref={boardRef}
              className={`px-artboard ${isInteracting ? "is-dragging" : ""} ${zoomMode === "actual" ? "is-actual-zoom" : ""}`}
              onDragOver={handleCanvasDragOver}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                  setGhostBoth(null);
                }
              }}
              onDrop={handleCanvasDrop}
            >
              {widgets.length === 0 && !ghost ? (
                <div className="px-artboard-empty" style={canvasBgStyle}>
                  <strong style={{ fontSize: 16 }}>
                    把左侧积木拖到画板任意位置，开始拼装角色卡
                  </strong>
                  <span style={{ fontSize: 13 }}>
                    960px 标准比例角色卡纸（12 列 × 16px 网格）：支持纸面风 / 模块风切换，编辑与实卡
                    1:1 所见即所得。
                  </span>
                  <span style={{ fontSize: 12, color: "var(--p-subtle)" }}>
                    也可以直接点击左侧任意组件快速添加到画板。
                  </span>
                </div>
              ) : (
                <div
                  className="px-artboard-viewport"
                  style={{
                    width: `${Math.round(CANVAS_BASE_WIDTH * activeScale)}px`,
                    height: `${Math.round(canvasHeightPx * activeScale)}px`,
                  }}
                >
                  <div
                    ref={canvasRef}
                    className={`px-canvas-stage ${hasCanvasBg ? "has-bg" : ""} ${widgetSurface.customized ? "has-widget-style" : ""} ${widgetSurface.hasCustomInk ? "has-widget-ink" : ""}`}
                    style={{
                      width: `${CANVAS_BASE_WIDTH}px`,
                      height: `${canvasHeightPx}px`,
                      transform: activeScale < 1 ? `scale(${activeScale})` : undefined,
                      transformOrigin: "top left",
                      ...canvasBgStyle,
                      ...widgetSurface.vars,
                    }}
                    onClick={(e) => {
                      if (e.target === e.currentTarget) setSelectedId(null);
                    }}
                  >
                    {/* Faint 12-column guide overlay while dragging/resizing */}
                    {isInteracting && (
                      <div className="px-canvas-col-guides" aria-hidden="true">
                        {Array.from({ length: GRID_COLS }, (_, idx) => (
                          <div key={idx} className="px-canvas-col-guide" />
                        ))}
                      </div>
                    )}

                    {/* Placed 1:1 WYSIWYG blocks with zero-space floating external toolbar */}
                    {widgets.map((w) => {
                      const isSel = selectedId === w.id;
                      const isAct = activeId === w.id;
                      const framed = resolveWidgetFramed(w, sheetStyle);
                      return (
                        <div
                          key={w.id}
                          className={`px-block px-canvas-block ${w.kind === "spacer" ? "is-spacer" : ""} ${isSel ? "is-selected" : ""} ${isAct ? "is-being-dragged" : ""}`}
                          style={canvasItemStyle(w)}
                          onPointerDown={(e) => startBlockMove(e, w)}
                        >
                          {/* Floating external toolbar — takes 0px inside the widget! */}
                          <div
                            className="px-float-bar"
                            onPointerDown={(e) => e.stopPropagation()}
                            onClick={(e) => e.stopPropagation()}
                          >
                            <span
                              className="px-float-tag"
                              title={`X:${w.x} Y:${w.y} · 宽 ${w.span}/12 × 高 ${w.h * UNIT_Y - CELL_GAP}px`}
                            >
                              <GripVertical size={11} />
                              {widgetIcon(w.kind)}
                              <span>{w.key}</span>
                            </span>
                            <button
                              type="button"
                              className="px-mini-btn"
                              title="切换常用宽度"
                              onClick={() => {
                                const cycle = [3, 4, 6, 8, 9, 12];
                                const nextSpan = cycle.find((s) => s > w.span) ?? cycle[0];
                                updateWidget(w.id, { span: nextSpan });
                              }}
                            >
                              {w.span}/12
                            </button>
                            {w.kind !== "spacer" && (
                              <button
                                type="button"
                                className={`px-mini-btn ${framed ? "is-on" : ""}`}
                                title={
                                  framed
                                    ? "当前有外框，点击取消外框"
                                    : "当前无外框，点击加上像素外框"
                                }
                                onClick={() => updateWidget(w.id, { framed: !framed })}
                              >
                                <Square size={10} />
                              </button>
                            )}
                            {w.kind !== "portrait" && (
                              <button
                                type="button"
                                className="px-mini-btn"
                                title="复制"
                                onClick={() => duplicateWidget(w.id)}
                              >
                                <Copy size={10} />
                              </button>
                            )}
                            <button
                              type="button"
                              className="px-mini-btn danger"
                              title="删除"
                              onClick={() => removeWidget(w.id)}
                            >
                              <Trash2 size={10} />
                            </button>
                          </div>

                          {/* Exact 1:1 WYSIWYG widget content */}
                          <div className="px-block-preview">
                            <CustomSheetRenderer
                              widgets={[w]}
                              sheetStyle={sheetStyle}
                              defaultDie={defaultDie}
                              values={{}}
                              onChange={() => {}}
                              role={{ isOwner: true, isHost: true, canSeeSecrets: true }}
                              readOnly
                              designMode
                            />
                          </div>

                          {/* Direct on-canvas resize handles (right, bottom, bottom-right corner) */}
                          <div
                            className="px-resize-edge px-resize-e"
                            title="左右拖拽调整宽度"
                            onPointerDown={(e) => startBlockResize(e, w, "e")}
                          />
                          <div
                            className="px-resize-edge px-resize-s"
                            title="上下拖拽调整高度"
                            onPointerDown={(e) => startBlockResize(e, w, "s")}
                          />
                          <div
                            className="px-resize-edge px-resize-se"
                            title="自由拖拽调整宽与高"
                            onPointerDown={(e) => startBlockResize(e, w, "se")}
                          />
                        </div>
                      );
                    })}

                    {/* Live 2D coordinate snap ghost */}
                    {ghost && (
                      <div
                        className={`px-drop-ghost px-canvas-ghost ${ghost.colliding ? "is-colliding" : ""}`}
                        style={canvasItemStyle(ghost)}
                      >
                        <span>{ghost.label}</span>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </section>

            {/* Right: Selected Block Inspector (sticky viewport-height rail) */}
            <aside className="px-panel px-side-panel">
              <h3 className="px-panel-title">
                <span>组件属性</span>
                {selected && <span className="p-badge">{selected.kind}</span>}
              </h3>
              <div className="px-side-scroll">
                {!selected ? (
                  <div style={{ fontSize: 13, color: "var(--p-subtle)" }}>
                    点击画板上的任意积木，即可在这里调整名称、坐标、宽高、权限或骰子公式。
                  </div>
                ) : (
                  <div>
                    <div className="p-field">
                      <label>宽度（当前 {selected.span}/12 列）</label>
                      <div className="px-width-pills" style={{ marginBottom: 6 }}>
                        {SPAN_PRESETS.map((c) => (
                          <button
                            key={c.span}
                            type="button"
                            className={`px-width-pill ${selected.span === c.span ? "active" : ""}`}
                            onClick={() => updateWidget(selected.id, { span: c.span })}
                          >
                            {c.label}
                          </button>
                        ))}
                      </div>
                      <input
                        type="number"
                        className="p-input"
                        min={1}
                        max={GRID_COLS}
                        value={selected.span}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          if (Number.isFinite(v) && v >= 1) {
                            updateWidget(selected.id, { span: clampSpan(v) });
                          }
                        }}
                      />
                    </div>

                    <div className="p-field">
                      <label>
                        高度（{selected.h} 格 · {selected.h * UNIT_Y - CELL_GAP}px）
                      </label>
                      {selected.kind === "portrait" && (
                        <div className="px-width-pills" style={{ marginBottom: 6 }}>
                          {[
                            { h: 12, label: "184px" },
                            { h: 18, label: "280px" },
                            { h: 24, label: "376px" },
                            { h: 30, label: "472px" },
                          ].map((preset) => (
                            <button
                              key={preset.h}
                              type="button"
                              className={`px-width-pill ${selected.h === preset.h ? "active" : ""}`}
                              onClick={() => updateWidget(selected.id, { h: preset.h })}
                            >
                              {preset.label}
                            </button>
                          ))}
                        </div>
                      )}
                      <input
                        type="number"
                        className="p-input"
                        min={minHForKind(selected.kind)}
                        max={MAX_H}
                        value={selected.h}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          if (Number.isFinite(v) && v >= 1) {
                            updateWidget(selected.id, { h: clampH(v, selected.kind) });
                          }
                        }}
                      />
                      <small>也可直接在画板中拖拽组件的右边、底边或右下角实时缩放</small>
                    </div>

                    <div className="p-field">
                      <label>
                        画板坐标（X: {selected.x} · Y: {selected.y}）
                      </label>
                      <div className="px-coord-controls">
                        <button
                          type="button"
                          className="px-mini-btn"
                          title="左移 1 列"
                          disabled={selected.x <= 1}
                          onClick={() => moveWidgetCoord(selected.id, selected.x - 1, selected.y)}
                        >
                          <ArrowLeft size={12} />
                        </button>
                        <button
                          type="button"
                          className="px-mini-btn"
                          title="右移 1 列"
                          disabled={selected.x + selected.span - 1 >= GRID_COLS}
                          onClick={() => moveWidgetCoord(selected.id, selected.x + 1, selected.y)}
                        >
                          <ArrowRight size={12} />
                        </button>
                        <button
                          type="button"
                          className="px-mini-btn"
                          title="上移 1 格 (16px)"
                          disabled={selected.y <= 1}
                          onClick={() => moveWidgetCoord(selected.id, selected.x, selected.y - 1)}
                        >
                          <ArrowUp size={12} />
                        </button>
                        <button
                          type="button"
                          className="px-mini-btn"
                          title="下移 1 格 (16px)"
                          onClick={() => moveWidgetCoord(selected.id, selected.x, selected.y + 1)}
                        >
                          <ArrowDown size={12} />
                        </button>
                        <input
                          type="number"
                          className="p-input"
                          aria-label="X 坐标（列）"
                          title="X（起始列 1–12）"
                          min={1}
                          max={GRID_COLS - selected.span + 1}
                          value={selected.x}
                          onChange={(e) => {
                            const v = Number(e.target.value);
                            if (Number.isFinite(v) && v >= 1) {
                              moveWidgetCoord(selected.id, v, selected.y);
                            }
                          }}
                        />
                        <input
                          type="number"
                          className="p-input"
                          aria-label="Y 坐标（纵格）"
                          title="Y（纵坐标，每格 16px）"
                          min={1}
                          max={400}
                          value={selected.y}
                          onChange={(e) => {
                            const v = Number(e.target.value);
                            if (Number.isFinite(v) && v >= 1) {
                              moveWidgetCoord(selected.id, selected.x, v);
                            }
                          }}
                        />
                      </div>
                    </div>

                    {selected.kind !== "spacer" && (
                      <div className="p-field">
                        <label>组件像素外框</label>
                        <select
                          className="p-select"
                          value={
                            selected.framed === undefined
                              ? "inherit"
                              : selected.framed
                                ? "on"
                                : "off"
                          }
                          onChange={(e) => {
                            const v = e.target.value;
                            updateWidget(selected.id, {
                              framed: v === "inherit" ? undefined : v === "on",
                            });
                          }}
                        >
                          <option value="inherit">
                            跟随整体（当前：{sheetStyle === "cards" ? "模块风" : "纸面风"}）
                          </option>
                          <option value="on">强制显示像素外框</option>
                          <option value="off">强制隐藏外框</option>
                        </select>
                      </div>
                    )}

                    {selected.kind === "portrait" && (
                      <>
                        <div className="p-field">
                          <label>图片显示方式</label>
                          <select
                            className="p-select"
                            value={selected.imageFit ?? "contain"}
                            onChange={(e) =>
                              updateWidget(selected.id, {
                                imageFit: e.target.value === "cover" ? "cover" : "contain",
                              })
                            }
                          >
                            <option value="contain">完整显示（全身立绘推荐）</option>
                            <option value="cover">裁切填满（头像框推荐）</option>
                          </select>
                        </div>
                        <div className="p-field">
                          <label>默认立绘链接（可选）</label>
                          <input
                            type="url"
                            className="p-input"
                            placeholder="留空则由玩家自行上传或填链接"
                            value={
                              typeof selected.defaultValue === "string" ? selected.defaultValue : ""
                            }
                            onChange={(e) =>
                              updateWidget(selected.id, { defaultValue: e.target.value.trim() })
                            }
                          />
                        </div>
                      </>
                    )}

                    {selected.kind !== "divider" && selected.kind !== "spacer" && (
                      <div className="p-field">
                        <label>显示名称</label>
                        <input
                          className="p-input"
                          maxLength={80}
                          value={selected.label}
                          onChange={(e) => updateWidget(selected.id, { label: e.target.value })}
                        />
                      </div>
                    )}

                    {selected.kind !== "heading" &&
                      selected.kind !== "divider" &&
                      selected.kind !== "spacer" &&
                      selected.kind !== "note" && (
                        <div className="p-field">
                          <label>字段键（可用于骰子公式引用）</label>
                          <input
                            className="p-input"
                            maxLength={48}
                            value={selected.key}
                            onChange={(e) => updateWidget(selected.id, { key: e.target.value })}
                          />
                          <small>如 `str`，骰点按钮可用 `1d20+{`{str}`}`</small>
                        </div>
                      )}

                    {["number", "resource", "dots"].includes(selected.kind) && (
                      <details className="p-field" key={selected.id + "tactical"}>
                        <summary style={{ cursor: "pointer" }}>
                          沙盘绑定 · 移动、视野、数值条
                        </summary>
                        <small>
                          用 [字段键] 引用公开数值，可用 floor、ceil、round、min、max 和
                          clamp。每种公式全卡限一条。
                        </small>
                        {selected.see !== "hosts" && selected.see !== "owner" && (
                          <>
                            {(["movement", "vision"] as const).map((key) => (
                              <label key={key}>
                                {key === "movement" ? "每回合移动格数" : "视野半径"}
                                <input
                                  className="p-input"
                                  value={selected.tactical?.[key] ?? ""}
                                  placeholder={`floor([${selected.key}] / 10) + 2`}
                                  maxLength={160}
                                  onChange={(e) =>
                                    updateWidget(selected.id, {
                                      tactical: {
                                        ...selected.tactical,
                                        [key]: e.target.value || undefined,
                                      },
                                    })
                                  }
                                />
                                <button
                                  className="p-btn small"
                                  type="button"
                                  onClick={() =>
                                    updateWidget(selected.id, {
                                      tactical: {
                                        ...selected.tactical,
                                        [key]: `[${selected.key}]`,
                                      },
                                    })
                                  }
                                >
                                  直接用此数值
                                </button>
                              </label>
                            ))}
                            <label>
                              倒地阈值（小于等于，留空不触发）
                              <input
                                className="p-input"
                                type="number"
                                value={selected.tactical?.downAt ?? ""}
                                onChange={(e) =>
                                  updateWidget(selected.id, {
                                    tactical: {
                                      ...selected.tactical,
                                      downAt: e.target.value === "" ? undefined : +e.target.value,
                                    },
                                  })
                                }
                              />
                            </label>
                          </>
                        )}
                        <label>
                          <input
                            type="checkbox"
                            checked={!!selected.tactical?.bar}
                            onChange={(e) =>
                              updateWidget(selected.id, {
                                tactical: { ...selected.tactical, bar: e.target.checked },
                              })
                            }
                          />{" "}
                          在棋子上显示数值条 · 沿用字段可见权限
                        </label>
                        <button
                          className="p-btn small"
                          type="button"
                          onClick={() => updateWidget(selected.id, { tactical: undefined })}
                        >
                          清除此字段绑定
                        </button>
                      </details>
                    )}
                    {selected.kind === "number" && (
                      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                        <div className="p-field">
                          <label>最小值</label>
                          <input
                            type="number"
                            className="p-input"
                            value={selected.min ?? ""}
                            onChange={(e) =>
                              updateWidget(selected.id, {
                                min: e.target.value === "" ? null : Number(e.target.value),
                              })
                            }
                          />
                        </div>
                        <div className="p-field">
                          <label>最大值</label>
                          <input
                            type="number"
                            className="p-input"
                            value={selected.max ?? ""}
                            onChange={(e) =>
                              updateWidget(selected.id, {
                                max: e.target.value === "" ? null : Number(e.target.value),
                              })
                            }
                          />
                        </div>
                      </div>
                    )}

                    {selected.kind === "resource" && (
                      <>
                        <div className="p-field">
                          <label>像素进度条颜色</label>
                          <select
                            className="p-select"
                            value={selected.color ?? "red"}
                            onChange={(e) =>
                              updateWidget(selected.id, { color: e.target.value as WidgetColor })
                            }
                          >
                            {COLOR_CHOICES.map((c) => (
                              <option key={c.value} value={c.value}>
                                {c.label}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                          <div className="p-field">
                            <label>默认当前</label>
                            <input
                              type="number"
                              className="p-input"
                              value={
                                (selected.defaultValue as { current?: number } | undefined)
                                  ?.current ?? 10
                              }
                              onChange={(e) => {
                                const prev = (selected.defaultValue as {
                                  current?: number;
                                  max?: number;
                                }) ?? {
                                  current: 10,
                                  max: 10,
                                };
                                updateWidget(selected.id, {
                                  defaultValue: { ...prev, current: Number(e.target.value || 0) },
                                });
                              }}
                            />
                          </div>
                          <div className="p-field">
                            <label>默认上限</label>
                            <input
                              type="number"
                              className="p-input"
                              value={
                                (selected.defaultValue as { max?: number } | undefined)?.max ?? 10
                              }
                              onChange={(e) => {
                                const prev = (selected.defaultValue as {
                                  current?: number;
                                  max?: number;
                                }) ?? {
                                  current: 10,
                                  max: 10,
                                };
                                updateWidget(selected.id, {
                                  defaultValue: { ...prev, max: Number(e.target.value || 1) },
                                });
                              }}
                            />
                          </div>
                        </div>
                      </>
                    )}

                    {selected.kind === "dots" && (
                      <div className="p-field">
                        <label>总格数（1–12）</label>
                        <input
                          type="number"
                          className="p-input"
                          min={1}
                          max={12}
                          value={selected.max ?? 5}
                          onChange={(e) =>
                            updateWidget(selected.id, {
                              max: Math.max(1, Math.min(12, Number(e.target.value || 5))),
                            })
                          }
                        />
                      </div>
                    )}

                    {selected.kind === "select" && (
                      <div className="p-field">
                        <label>下拉选项（每行一个）</label>
                        <textarea
                          className="p-textarea"
                          style={{ minHeight: 72 }}
                          value={(selected.options ?? []).join("\n")}
                          onChange={(e) =>
                            updateWidget(selected.id, {
                              options: e.target.value
                                .split(/\r?\n/)
                                .map((s) => s.trim())
                                .filter(Boolean),
                            })
                          }
                        />
                      </div>
                    )}

                    {selected.kind === "list" && (
                      <div className="p-field">
                        <label>表格列名（逗号或换行分隔）</label>
                        <input
                          className="p-input"
                          value={(selected.columns ?? ["名称", "数量", "说明"]).join(", ")}
                          onChange={(e) =>
                            updateWidget(selected.id, {
                              columns: e.target.value
                                .split(/[,，\r\n]+/)
                                .map((s) => s.trim())
                                .filter(Boolean),
                            })
                          }
                        />
                      </div>
                    )}

                    {selected.kind === "dice" && (
                      <div className="p-field">
                        <label>骰子 / 判定表达式</label>
                        <div className="px-width-pills" style={{ marginBottom: 6 }}>
                          {[
                            { label: "ra {str}", expr: "ra {str}" },
                            { label: "rah 暗判定", expr: "rah {str}" },
                            { label: "ra 60", expr: "ra 60" },
                            { label: `1d${defaultDie}`, expr: `1d${defaultDie}` },
                            { label: "2d6+1", expr: "2d6+1" },
                          ].map((preset) => (
                            <button
                              key={preset.label}
                              type="button"
                              className="px-width-pill"
                              onClick={() => updateWidget(selected.id, { expression: preset.expr })}
                            >
                              {preset.label}
                            </button>
                          ))}
                        </div>
                        <input
                          className="p-input"
                          placeholder="如 ra {str}、rah {str}、1d20+{str}、2d6+1"
                          value={selected.expression ?? "1d20"}
                          onChange={(e) =>
                            updateWidget(selected.id, { expression: e.target.value })
                          }
                        />
                        <small>
                          支持普通骰式（`XdN` / `kh` / `kl`）与 **`ra` 判定式**（如 `ra {`{str}`}
                          `、`ra b1 {`{str}`}`、`rah {`{str}`}`，按本桌默认骰面 D1–D1000 判定）
                        </small>
                      </div>
                    )}

                    {selected.kind === "note" && (
                      <div className="p-field">
                        <label>说明正文</label>
                        <textarea
                          className="p-textarea"
                          value={selected.noteText ?? ""}
                          onChange={(e) => updateWidget(selected.id, { noteText: e.target.value })}
                        />
                      </div>
                    )}

                    {selected.kind !== "heading" &&
                      selected.kind !== "divider" &&
                      selected.kind !== "spacer" &&
                      selected.kind !== "note" && (
                        <div className="p-field">
                          <label>填写提示（可选）</label>
                          <input
                            className="p-input"
                            maxLength={200}
                            value={selected.hint ?? ""}
                            onChange={(e) => updateWidget(selected.id, { hint: e.target.value })}
                          />
                        </div>
                      )}

                    {selected.kind !== "heading" &&
                      selected.kind !== "divider" &&
                      selected.kind !== "spacer" && (
                        <>
                          <div className="p-field">
                            <label>可见权限</label>
                            <select
                              className="p-select"
                              value={selected.see ?? "all"}
                              onChange={(e) =>
                                updateWidget(selected.id, {
                                  see: e.target.value as CustomWidget["see"],
                                })
                              }
                            >
                              <option value="all">全桌可见</option>
                              <option value="owner">仅卡主与主持可见</option>
                              <option value="hosts">仅主持可见（秘密）</option>
                            </select>
                          </div>
                          {selected.kind !== "note" && selected.kind !== "dice" && (
                            <div className="p-field">
                              <label>编辑权限</label>
                              <select
                                className="p-select"
                                value={selected.edit ?? "owner"}
                                onChange={(e) =>
                                  updateWidget(selected.id, {
                                    edit: e.target.value as CustomWidget["edit"],
                                  })
                                }
                              >
                                <option value="owner">仅卡主（主持可代改）</option>
                                <option value="both">卡主与主持均可</option>
                                <option value="host">仅主持可改</option>
                              </select>
                            </div>
                          )}
                        </>
                      )}
                  </div>
                )}
              </div>
            </aside>
          </div>
        )}
      </fieldset>
    </div>
  );
}
