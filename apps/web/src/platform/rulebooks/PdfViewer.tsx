import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  GlobalWorkerOptions,
  getDocument,
  TextLayer,
  type PDFDocumentProxy,
  type RenderTask,
} from "pdfjs-dist";
import PdfWorker from "pdfjs-dist/build/pdf.worker.min.mjs?worker";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Expand,
  ListTree,
  Minimize,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import "./pdf-viewer.css";

// The PDF reader of the rulebook panel, in its own chunk with pdf.js. Pages are drawn as they
// come near the viewport and dropped again far from it, so a rulebook of hundreds of pages reads
// smoothly. A text layer over each page lets readers select, copy and find text.

let worker: Worker | null = null;
function ensureWorker() {
  if (worker) return;
  worker = new PdfWorker();
  GlobalWorkerOptions.workerPort = worker;
}

/** pdf.js's data files (character maps, fonts, decoders), served at /pdfjs/<folder>/. */
const assetUrl = (folder: string) =>
  new URL(`${import.meta.env.BASE_URL}pdfjs/${folder}/`, window.location.href).href;

type OutlineEntry = { title: string; depth: number; dest: unknown };
type RawOutline = { title: string; dest: unknown; items: RawOutline[] };

function flattenOutline(items: RawOutline[], depth = 0, out: OutlineEntry[] = []) {
  for (const item of items) {
    out.push({ title: item.title, depth, dest: item.dest });
    if (depth < 3 && item.items?.length) flattenOutline(item.items, depth + 1, out);
  }
  return out;
}

const MIN_SCALE = 0.25;
const MAX_SCALE = 4;

export type PdfViewerProps = {
  data: Blob;
  /** The name a download is saved under. */
  fileName: string;
  initialPage?: number;
  onPageChange?: (page: number) => void;
};

export default function PdfViewer({
  data,
  fileName,
  initialPage = 1,
  onPageChange,
}: PdfViewerProps) {
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [error, setError] = useState("");
  const [base, setBase] = useState<{ width: number; height: number } | null>(null);
  const [zoom, setZoom] = useState<"fit" | number>("fit");
  const [width, setWidth] = useState(0);
  const [current, setCurrent] = useState(1);
  const [pageInput, setPageInput] = useState("1");
  const [outline, setOutline] = useState<OutlineEntry[]>([]);
  const [showOutline, setShowOutline] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const pageRefs = useRef(new Map<number, HTMLDivElement>());
  const restoredRef = useRef(false);
  const onPageRef = useRef(onPageChange);
  onPageRef.current = onPageChange;

  useEffect(() => {
    let cancelled = false;
    // Another file: nothing of the last one's size, zoom or outline carries over.
    setDoc(null);
    setError("");
    setBase(null);
    setZoom("fit");
    setOutline([]);
    restoredRef.current = false;
    ensureWorker();
    let loading: ReturnType<typeof getDocument> | null = null;
    void (async () => {
      try {
        const bytes = new Uint8Array(await data.arrayBuffer());
        if (cancelled) return;
        loading = getDocument({
          data: bytes,
          cMapUrl: assetUrl("cmaps"),
          cMapPacked: true,
          standardFontDataUrl: assetUrl("standard_fonts"),
          wasmUrl: assetUrl("wasm"),
          iccUrl: assetUrl("iccs"),
        });
        const pdf = await loading.promise;
        if (cancelled) return;
        const first = await pdf.getPage(1);
        const viewport = first.getViewport({ scale: 1 });
        if (cancelled) return;
        setBase({ width: viewport.width, height: viewport.height });
        setDoc(pdf);
        pdf
          .getOutline()
          .then((items) => {
            if (!cancelled && items) setOutline(flattenOutline(items as RawOutline[]));
          })
          .catch(() => {});
      } catch (err) {
        if (!cancelled)
          setError(
            (err as Error)?.name === "PasswordException"
              ? "这份 PDF 设了密码，暂时无法在线阅读。"
              : "这份 PDF 无法打开，可能已损坏。",
          );
      }
    })();
    return () => {
      cancelled = true;
      void loading?.destroy();
    };
  }, [data]);

  // The reader's width decides the "fit width" scale.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setWidth(el.clientWidth));
    observer.observe(el);
    setWidth(el.clientWidth);
    return () => observer.disconnect();
  }, []);

  const scale = useMemo(() => {
    if (!base) return 1;
    if (zoom !== "fit") return zoom;
    const fit = (Math.max(width, 240) - 32) / base.width;
    return Math.min(MAX_SCALE, Math.max(MIN_SCALE, fit));
  }, [base, zoom, width]);

  const goTo = useCallback((page: number, smooth = true) => {
    const el = pageRefs.current.get(page);
    const scroller = scrollRef.current;
    if (!el || !scroller) return;
    scroller.scrollTo({ top: el.offsetTop - 8, behavior: smooth ? "smooth" : "auto" });
  }, []);

  // Back to where the reader left off, once the pages are laid out.
  useEffect(() => {
    if (!doc || restoredRef.current) return;
    restoredRef.current = true;
    const page = Math.min(Math.max(1, initialPage), doc.numPages);
    setCurrent(page);
    setPageInput(String(page));
    if (page > 1) requestAnimationFrame(() => goTo(page, false));
  }, [doc, initialPage, goTo]);

  // The current page: the one whose top is nearest above the middle of the view.
  const onScroll = useCallback(() => {
    const scroller = scrollRef.current;
    if (!scroller || !doc) return;
    const middle = scroller.scrollTop + scroller.clientHeight / 3;
    let page = 1;
    for (let n = 1; n <= doc.numPages; n++) {
      const el = pageRefs.current.get(n);
      if (!el) continue;
      if (el.offsetTop <= middle) page = n;
      else break;
    }
    setCurrent((prev) => {
      if (prev !== page) {
        setPageInput(String(page));
        onPageRef.current?.(page);
      }
      return page;
    });
  }, [doc]);

  const step = (delta: number) => {
    if (!doc) return;
    const page = Math.min(doc.numPages, Math.max(1, current + delta));
    goTo(page);
  };
  const zoomBy = (factor: number) =>
    setZoom(Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.round(scale * factor * 100) / 100)));

  const jumpToOutline = async (dest: unknown) => {
    if (!doc) return;
    try {
      const explicit = typeof dest === "string" ? await doc.getDestination(dest) : dest;
      if (!Array.isArray(explicit) || !explicit[0]) return;
      const ref = explicit[0];
      const index =
        typeof ref === "number"
          ? ref
          : await doc.getPageIndex(ref as Parameters<typeof doc.getPageIndex>[0]);
      goTo(index + 1);
      if (window.innerWidth < 720) setShowOutline(false);
    } catch {
      // A broken outline entry: nothing to jump to.
    }
  };

  useEffect(() => {
    const onChange = () => setFullscreen(document.fullscreenElement === rootRef.current);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);
  const toggleFullscreen = () => {
    const el = rootRef.current;
    if (!el) return;
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    else void el.requestFullscreen?.().catch(() => {});
  };

  const download = () => {
    const url = URL.createObjectURL(data);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const pages = doc ? Array.from({ length: doc.numPages }, (_, i) => i + 1) : [];

  return (
    <div className={`rb-pdf ${fullscreen ? "is-fullscreen" : ""}`} ref={rootRef}>
      <div className="rb-pdf-toolbar" role="toolbar" aria-label="PDF 阅读工具">
        {outline.length > 0 && (
          <button
            type="button"
            className={`p-btn ghost small ${showOutline ? "active" : ""}`}
            aria-pressed={showOutline}
            onClick={() => setShowOutline((v) => !v)}
            title="目录"
          >
            <ListTree size={15} />
            <span className="rb-hide-narrow">目录</span>
          </button>
        )}
        <button
          type="button"
          className="p-btn ghost small"
          onClick={() => step(-1)}
          disabled={!doc || current <= 1}
          aria-label="上一页"
        >
          <ChevronLeft size={15} />
        </button>
        <form
          className="rb-pdf-page"
          onSubmit={(e) => {
            e.preventDefault();
            const n = Number(pageInput);
            if (doc && Number.isInteger(n) && n >= 1 && n <= doc.numPages) goTo(n);
            else setPageInput(String(current));
          }}
        >
          <input
            className="p-input"
            inputMode="numeric"
            aria-label="页码"
            value={pageInput}
            onChange={(e) => setPageInput(e.target.value.replace(/[^\d]/g, ""))}
            onBlur={() => setPageInput(String(current))}
          />
          <span>/ {doc?.numPages ?? "…"}</span>
        </form>
        <button
          type="button"
          className="p-btn ghost small"
          onClick={() => step(1)}
          disabled={!doc || current >= (doc?.numPages ?? 1)}
          aria-label="下一页"
        >
          <ChevronRight size={15} />
        </button>
        <span className="rb-pdf-spacer" />
        <button
          type="button"
          className="p-btn ghost small"
          onClick={() => zoomBy(1 / 1.2)}
          aria-label="缩小"
        >
          <ZoomOut size={15} />
        </button>
        <button
          type="button"
          className={`p-btn ghost small ${zoom === "fit" ? "active" : ""}`}
          onClick={() => setZoom("fit")}
          title="适应宽度"
        >
          {Math.round(scale * 100)}%
        </button>
        <button
          type="button"
          className="p-btn ghost small"
          onClick={() => zoomBy(1.2)}
          aria-label="放大"
        >
          <ZoomIn size={15} />
        </button>
        <button
          type="button"
          className="p-btn ghost small"
          onClick={toggleFullscreen}
          aria-label={fullscreen ? "退出全屏" : "全屏阅读"}
          title={fullscreen ? "退出全屏" : "全屏阅读"}
        >
          {fullscreen ? <Minimize size={15} /> : <Expand size={15} />}
        </button>
        <button
          type="button"
          className="p-btn ghost small"
          onClick={download}
          aria-label="保存到本机"
          title="保存到本机"
        >
          <Download size={15} />
        </button>
      </div>
      <div className="rb-pdf-body">
        {showOutline && outline.length > 0 && (
          <nav className="rb-pdf-outline" aria-label="目录">
            {outline.map((entry, i) => (
              <button
                key={i}
                type="button"
                style={{ paddingLeft: 10 + entry.depth * 14 }}
                onClick={() => void jumpToOutline(entry.dest)}
              >
                {entry.title}
              </button>
            ))}
          </nav>
        )}
        <div className="rb-pdf-scroll" ref={scrollRef} onScroll={onScroll}>
          {error && <div className="p-alert error">{error}</div>}
          {!doc && !error && <div className="rb-pdf-loading">正在打开 PDF…</div>}
          {doc &&
            base &&
            pages.map((n) => (
              <PdfPage
                key={n}
                doc={doc}
                pageNumber={n}
                scale={scale}
                estimate={base}
                root={scrollRef}
                register={(el) => {
                  if (el) pageRefs.current.set(n, el);
                  else pageRefs.current.delete(n);
                }}
              />
            ))}
        </div>
      </div>
    </div>
  );
}

function PdfPage({
  doc,
  pageNumber,
  scale,
  estimate,
  root,
  register,
}: {
  doc: PDFDocumentProxy;
  pageNumber: number;
  scale: number;
  estimate: { width: number; height: number };
  root: React.RefObject<HTMLDivElement | null>;
  register: (el: HTMLDivElement | null) => void;
}) {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [size, setSize] = useState(estimate);
  const [drawn, setDrawn] = useState(false);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(([entry]) => setNear(entry.isIntersecting), {
      root: root.current,
      rootMargin: "1200px 0px",
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [root]);

  useEffect(() => {
    if (!near) {
      // Far from view: give the canvas's memory back.
      const canvas = canvasRef.current;
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
      textRef.current?.replaceChildren();
      setDrawn(false);
      return;
    }
    let cancelled = false;
    let renderTask: RenderTask | null = null;
    let textLayer: TextLayer | null = null;
    void (async () => {
      try {
        const page = await doc.getPage(pageNumber);
        if (cancelled) return;
        const unscaled = page.getViewport({ scale: 1 });
        setSize({ width: unscaled.width, height: unscaled.height });
        const viewport = page.getViewport({ scale });
        const canvas = canvasRef.current;
        const text = textRef.current;
        if (!canvas || !text) return;
        const ratio = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.floor(viewport.width * ratio);
        canvas.height = Math.floor(viewport.height * ratio);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;
        const context = canvas.getContext("2d");
        if (!context) return;
        renderTask = page.render({
          canvasContext: context,
          canvas,
          viewport,
          transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : undefined,
        });
        await renderTask.promise;
        if (cancelled) return;
        setDrawn(true);
        text.replaceChildren();
        textLayer = new TextLayer({
          textContentSource: page.streamTextContent(),
          container: text,
          viewport,
        });
        await textLayer.render();
      } catch (err) {
        if ((err as Error)?.name !== "RenderingCancelledException" && !cancelled)
          console.warn("Could not draw a rulebook page", err);
      }
    })();
    return () => {
      cancelled = true;
      renderTask?.cancel();
      textLayer?.cancel();
    };
  }, [near, doc, pageNumber, scale]);

  return (
    <div
      ref={(el) => {
        boxRef.current = el;
        register(el);
      }}
      className="rb-pdf-pagebox"
      data-page={pageNumber}
      style={
        {
          width: Math.floor(size.width * scale),
          height: Math.floor(size.height * scale),
          "--total-scale-factor": String(scale),
          "--scale-factor": String(scale),
          "--scale-round-x": "1px",
          "--scale-round-y": "1px",
        } as React.CSSProperties
      }
    >
      <canvas ref={canvasRef} aria-label={`第 ${pageNumber} 页`} />
      <div ref={textRef} className="textLayer" />
      {!drawn && <span className="rb-pdf-pageno">{pageNumber}</span>}
    </div>
  );
}
