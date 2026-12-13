import { useLayoutEffect, useRef, useState } from "react";
import { Grid3X3, ImagePlus, Move, X, Check, RotateCcw } from "lucide-react";
import {
  decodeImage,
  gridFor,
  limitsFor,
  imageRect,
  removeBackground,
  storeBackground,
} from "./background";
import { emptyScene, gridStep, type Scene } from "./model";

type Photo = { file: File; image: HTMLImageElement; width: number; height: number };
export function MapImport({ create }: { create: (scene: Scene, free: boolean) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const preview = useRef<HTMLCanvasElement>(null);
  const [photo, setPhoto] = useState<Photo>();
  const [name, setName] = useState("");
  const [free, setFree] = useState(false);
  const [pitch, setPitch] = useState(48);
  const [zoom, setZoom] = useState(100);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const { width, height } = photo ?? { width: 1, height: 1 };
  const limits = limitsFor(width, height);
  const { cols, rows } = gridFor(width, height, pitch);
  useLayoutEffect(() => {
    const canvas = preview.current;
    if (!photo || !canvas) return;
    const ctx = canvas.getContext("2d")!;
    const cell = (Math.min(canvas.width / cols, canvas.height / rows) * zoom) / 100;
    const rect = imageRect({ id: "", width, height, pitch, zoom }, cell);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.save();
    ctx.translate((canvas.width - cols * cell) / 2, (canvas.height - rows * cell) / 2);
    ctx.drawImage(photo.image, rect.x, rect.y, rect.width, rect.height);
    if (!free) {
      ctx.beginPath();
      const step = gridStep(cell);
      for (let i = 0; i <= cols; i += step) {
        ctx.moveTo(i * cell, 0);
        ctx.lineTo(i * cell, rows * cell);
      }
      for (let i = 0; i <= rows; i += step) {
        ctx.moveTo(0, i * cell);
        ctx.lineTo(cols * cell, i * cell);
      }
      ctx.lineWidth = 3;
      ctx.strokeStyle = "#0d172260";
      ctx.stroke();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = "#ffffffba";
      ctx.stroke();
    }
    ctx.restore();
  }, [photo, cols, rows, width, height, pitch, zoom, free]);
  async function choose(file: File) {
    setError("");
    setBusy(true);
    setPhoto(undefined);
    try {
      const image = await decodeImage(file);
      const width = image.naturalWidth,
        height = image.naturalHeight;
      setPitch(limitsFor(width, height).suggested);
      setZoom(100);
      setName(file.name.replace(/\.[^.]+$/, "").slice(0, 20));
      setPhoto({ image, file, width, height });
    } catch (e) {
      setError(e instanceof Error ? e.message : "无法读取图片");
    } finally {
      setBusy(false);
    }
  }
  async function submit() {
    if (!photo || busy) return;
    setBusy(true);
    setError("");
    const id = crypto.randomUUID();
    try {
      const scene = emptyScene(name.trim() || "图片地图", cols, rows);
      scene.background = { id, width, height, pitch, zoom: zoom / 100 };
      await storeBackground(id, photo.file);
      create(scene, free);
      ref.current?.close();
    } catch {
      await removeBackground(id).catch(() => {});
      setError("导入失败，请检查浏览器的本地存储权限和剩余空间。");
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        className="tm-link"
        onClick={() => {
          setPhoto(undefined);
          setFree(false);
          setError("");
          ref.current?.showModal();
        }}
      >
        <ImagePlus />
        导入整图
      </button>
      <dialog
        className="tm-map-import"
        aria-label="导入整图"
        ref={ref}
        onCancel={(e) => {
          if (busy) e.preventDefault();
        }}
        onClose={() => setPhoto(undefined)}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <div className="tm-row">
            <h2>导入整图</h2>
            <button
              type="button"
              disabled={busy}
              aria-label="关闭"
              onClick={() => ref.current?.close()}
            >
              <X />
            </button>
          </div>
          <label className="tm-file-picker">
            <ImagePlus />
            {photo ? photo.file.name : "选择地图图片"}
            <small>PNG · JPEG · WebP ≤ 24 MB</small>
            <input
              disabled={busy}
              type="file"
              aria-label="地图图片"
              accept="image/png,image/jpeg,image/webp"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void choose(file);
              }}
            />
          </label>
          {photo && (
            <>
              <canvas width="1056" height="548" ref={preview} aria-label="整图预览" />
              <div className="tm-row">
                <small>
                  {width} × {height} px
                </small>
                <strong>{free ? "无网格" : `${cols} × ${rows} 格`}</strong>
              </div>
              <div className="tm-segment">
                <button type="button" aria-pressed={!free} onClick={() => setFree(false)}>
                  <Grid3X3 />
                  按格移动
                </button>
                <button type="button" aria-pressed={free} onClick={() => setFree(true)}>
                  <Move />
                  自由摆放
                </button>
              </div>
              <label>
                场景名称
                <input
                  maxLength={20}
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              <div className="tm-adjust">
                <span>{free ? "棋子尺寸" : "每格像素"}</span>
                <input
                  type="range"
                  aria-label="地图比例"
                  min={limits.min}
                  max={limits.max}
                  value={pitch}
                  onChange={(e) => setPitch(+e.target.value)}
                />
                <input
                  type="number"
                  aria-label="原图像素"
                  min={limits.min}
                  max={limits.max}
                  key={pitch}
                  defaultValue={pitch}
                  onBlur={(e) =>
                    setPitch(
                      Math.min(limits.max, Math.max(limits.min, Math.round(+e.target.value))),
                    )
                  }
                />
                <button type="button" title="自动划分" onClick={() => setPitch(limits.suggested)}>
                  <RotateCcw />
                </button>
              </div>
              <div className="tm-adjust">
                <span>初始缩放</span>
                <input
                  type="range"
                  aria-label="初始缩放"
                  min="50"
                  max="300"
                  step="5"
                  value={zoom}
                  onChange={(e) => setZoom(+e.target.value)}
                />
                <output>{zoom}%</output>
                <button type="button" title="适应整图" onClick={() => setZoom(100)}>
                  <RotateCcw />
                </button>
              </div>
            </>
          )}
          {error && <p role="alert">{error}</p>}
          <button className="tm-primary" disabled={!photo || busy}>
            <Check />
            {busy ? "处理中…" : "创建地图场景"}
          </button>
        </form>
      </dialog>
    </>
  );
}
