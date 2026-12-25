import { type RefObject, useContext, useState } from "react";
import { MapSession } from "./mapSession";
import { Grid3X3, ImagePlus, Move, X, Check, RotateCcw } from "lucide-react";
import {
  decodeImage,
  gridLayout,
  limitsFor,
  removeBackground,
  storeBackground,
  type Background,
} from "./background";
import { emptyScene, maxSide, type Point, type Scene } from "./model";
import { calibrate, defaultAlignment, roundPixel, type Alignment, type Size } from "./calibration";
import { CalibrationPreview } from "./CalibrationPreview";
import { detectGrid } from "./detectGrid";

type Photo = Size & { file: File; image: HTMLImageElement };
type Create = (scene: Scene, free: boolean) => void;
export function MapImport({
  create,
  dialogRef: ref,
}: {
  create: Create;
  dialogRef: RefObject<HTMLDialogElement | null>;
}) {
  const [photo, setPhoto] = useState<Photo>();
  const session = useContext(MapSession);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function choose(file: File) {
    setError("");
    setBusy(true);
    setPhoto(undefined);
    try {
      const image = await decodeImage(file);
      setPhoto({ image, file, width: image.naturalWidth, height: image.naturalHeight });
    } catch (e) {
      setError(e instanceof Error ? e.message : "无法读取图片");
    } finally {
      setBusy(false);
    }
  }
  async function submit(scene: Scene, free: boolean) {
    if (!photo || busy || !scene.background) return;
    setBusy(true);
    setError("");
    const { id } = scene.background;
    try {
      await (session?.storeBackground ?? storeBackground)(id, photo.file);
      create(scene, free);
      ref.current?.close();
    } catch {
      await (session?.removeBackground ?? removeBackground)(id).catch(() => {});
      setError(
        session
          ? "读取底图失败，请重新选择图片。"
          : "导入失败，请检查浏览器的本地存储权限和剩余空间。",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog
      className="tm-map-import"
      data-loaded={!!photo}
      aria-label="导入整图"
      ref={ref}
      onCancel={(e) => {
        if (busy) e.preventDefault();
      }}
      onClose={() => {
        setPhoto(undefined);
        setError("");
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
        <small>
          {photo ? `${photo.width} × ${photo.height} px · 更换图片` : "PNG · JPEG · WebP ≤ 24 MB"}
        </small>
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
      {photo && <ImportSettings photo={photo} submit={submit} busy={busy} />}
      {error && <p role="alert">{error}</p>}
    </dialog>
  );
}

function GridDetection({ photo, adopt }: { photo: Photo; adopt: (result: Alignment) => void }) {
  const [guess, setGuess] = useState<Alignment | null>();
  function detect() {
    try {
      const fit = detectGrid(photo.image);
      if (!fit) return setGuess(null);
      const result = {
        pitch: roundPixel(fit.pitchX),
        pitchY: roundPixel(fit.pitchY),
        offsetX: roundPixel(-fit.originX),
        offsetY: roundPixel(-fit.originY),
      };
      gridLayout({ ...photo, ...result });
      setGuess(result);
    } catch {
      setGuess(null);
    }
  }
  if (!guess)
    return (
      <>
        <button type="button" onClick={detect}>
          <Grid3X3 />
          识别网格
        </button>
        {guess === null && <small role="status">未识别到清晰网格，请用两点校准或手动调整。</small>}
      </>
    );
  return (
    <>
      <small role="status">
        识别格距 {guess.pitch} × {guess.pitchY} px，偏移 {guess.offsetX} / {guess.offsetY} px。
      </small>
      <div className="tm-row">
        <button type="button" onClick={() => setGuess(undefined)}>
          忽略
        </button>
        <button
          type="button"
          onClick={() => {
            adopt(guess);
            setGuess(undefined);
          }}
        >
          采用识别结果
        </button>
      </div>
    </>
  );
}

function ImportSettings({ photo, submit, busy }: { photo: Photo; submit: Create; busy: boolean }) {
  const { width, height, image } = photo;
  const limits = limitsFor(width, height);
  const [name, setName] = useState(photo.file.name.replace(/\.[^.]+$/, "").slice(0, 20));
  const [free, setFree] = useState(false);
  const [zoom, setZoom] = useState(100);
  const [alignment, setAlignment] = useState(() => defaultAlignment(photo));
  const [freePitch, setFreePitch] = useState(limits.suggested);
  const [linked, setLinked] = useState(true);
  const [measuring, setMeasuring] = useState(false);
  const [points, setPoints] = useState<Point[]>([]);
  const [spans, setSpans] = useState({ x: 1, y: 1 });
  const [error, setError] = useState("");
  const background: Background = {
    id: "",
    width,
    height,
    zoom: zoom / 100,
    ...(free ? { pitch: freePitch } : alignment),
  };
  let problem = "";
  let grid: ReturnType<typeof gridLayout>;
  try {
    grid = gridLayout(background);
  } catch (e) {
    problem = e instanceof Error ? e.message : "请检查底图比例";
    grid = gridLayout({ width, height, ...defaultAlignment(photo) });
  }
  const { cols, rows } = grid;
  function measure(on: boolean) {
    setError("");
    setPoints([]);
    setMeasuring(on);
  }
  function pick(point: Point) {
    if (point.x < 0 || point.y < 0 || point.x > width || point.y > height) {
      setError("请在原图内选择交点");
      return;
    }
    setError("");
    if (points.length !== 1) return setPoints([point]);
    const first = points[0];
    setSpans({
      x: Math.max(1, Math.round((Math.abs(point.x - first.x) * grid.width) / width)),
      y: Math.max(1, Math.round((Math.abs(point.y - first.y) * grid.height) / height)),
    });
    setPoints([first, point]);
  }
  function adopt(result: Alignment) {
    setAlignment(result);
    setLinked(result.pitch === result.pitchY);
    measure(false);
  }
  function apply() {
    try {
      adopt(calibrate(photo, points[0], points[1], spans));
    } catch (e) {
      setError(e instanceof Error ? e.message : "请检查交点和跨格数");
    }
  }
  function field(key: keyof Alignment, label: string) {
    const isPitch = key === "pitch" || key === "pitchY";
    function change(value: number) {
      setAlignment(
        isPitch && linked
          ? { ...alignment, pitch: value, pitchY: value }
          : { ...alignment, [key]: value },
      );
    }
    return (
      <label>
        {label}
        <input
          type="number"
          step="any"
          required
          aria-label={label}
          min={isPitch ? 1 : -8192}
          max={8192}
          value={Number.isFinite(alignment[key]) ? alignment[key] : ""}
          onChange={(e) => change(e.target.valueAsNumber)}
          onKeyDown={(e) => {
            if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
            e.preventDefault();
            const delta = e.shiftKey ? 1 : 0.1;
            change(roundPixel((alignment[key] || 0) + (e.key === "ArrowUp" ? delta : -delta)));
          }}
        />
        {isPitch && (
          <input
            type="range"
            aria-label={`${label}滑杆`}
            min={Math.max(1, Math.ceil((key === "pitch" ? width : height) / maxSide))}
            max={limits.max}
            step="any"
            value={alignment[key] || limits.min}
            onChange={(e) => change(Math.round(e.target.valueAsNumber * 10) / 10)}
          />
        )}
      </label>
    );
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (problem || busy) return;
        if (measuring) {
          if (points.length === 2) apply();
          return;
        }
        const scene = emptyScene(name.trim() || "图片地图", cols, rows);
        scene.background = { ...background, id: crypto.randomUUID() };
        submit(scene, free);
      }}
    >
      <CalibrationPreview
        image={image}
        free={free}
        grid={grid}
        alignment={alignment}
        shift={setAlignment}
        measuring={measuring}
        measure={measure}
        points={points}
        pick={pick}
      />
      <div className="tm-cal-settings">
        <div className="tm-segment">
          {[false, true].map((v) => (
            <button
              key={String(v)}
              type="button"
              aria-pressed={free === v}
              onClick={() => {
                measure(false);
                setFree(v);
              }}
            >
              {v ? <Move /> : <Grid3X3 />}
              {v ? "自由摆放" : "按格移动"}
            </button>
          ))}
        </div>
        {free ? (
          <div className="tm-adjust">
            <span>棋子尺寸</span>
            <input
              type="range"
              aria-label="地图比例"
              min={limits.min}
              max={limits.max}
              value={freePitch || limits.min}
              onChange={(e) => setFreePitch(+e.target.value)}
            />
            <input
              type="number"
              aria-label="原图像素"
              required
              min={limits.min}
              max={limits.max}
              value={freePitch || ""}
              onChange={(e) => setFreePitch(+e.target.value)}
            />
            <button type="button" title="自动划分" onClick={() => setFreePitch(limits.suggested)}>
              <RotateCcw />
            </button>
          </div>
        ) : measuring ? (
          <>
            <strong aria-live="polite">
              {points.length === 2
                ? "确认两点之间跨过的格数"
                : `请选择第 ${points.length + 1} 个交点`}
            </strong>
            {points.length === 2 && (
              <>
                <div className="tm-cal-pair">
                  {(["x", "y"] as const).map((key) => (
                    <label key={key}>
                      {key === "x" ? "横跨格数" : "纵跨格数"}
                      <input
                        type="number"
                        required
                        min={1}
                        max={maxSide}
                        value={spans[key] || ""}
                        onChange={(e) => setSpans({ ...spans, [key]: +e.target.value })}
                      />
                    </label>
                  ))}
                </div>
                <small>格数是估计值，请按原图修改。例如 6 条线之间是 5 格。</small>
              </>
            )}
            <div className="tm-row">
              <button type="button" onClick={() => measure(false)}>
                取消校准
              </button>
              <button
                type="button"
                className="tm-primary"
                disabled={points.length !== 2}
                onClick={apply}
              >
                应用校准
              </button>
            </div>
            {error && <p role="alert">{error}</p>}
          </>
        ) : (
          <>
            <div className="tm-row">
              <strong>{problem ? "检查格距" : `${cols} × ${rows} 格`}</strong>
              <button
                type="button"
                className="tm-link"
                onClick={() => adopt(defaultAlignment(photo))}
              >
                <RotateCcw />
                重置校准
              </button>
            </div>
            <GridDetection photo={photo} adopt={adopt} />
            <div className="tm-cal-pair">
              {field("pitch", "横向格距")}
              {field("pitchY", "纵向格距")}
            </div>
            <label className="tm-cal-link">
              <input
                type="checkbox"
                checked={linked}
                onChange={(e) => {
                  setLinked(e.target.checked);
                  if (e.target.checked) setAlignment({ ...alignment, pitchY: alignment.pitch });
                }}
              />
              锁定等比 · 取消后可分别拉伸
            </label>
            <div className="tm-cal-pair">
              {field("offsetX", "水平偏移")}
              {field("offsetY", "垂直偏移")}
            </div>
            <small>
              原图 px · ↑↓ 微调 0.1，按住 Shift 调 1。向右、向下为正，边缘不足一格也会保留。
            </small>
          </>
        )}
        {problem && <p role="alert">{problem}。当前显示默认比例。</p>}
        <label>
          场景名称
          <input maxLength={20} required value={name} onChange={(e) => setName(e.target.value)} />
        </label>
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
          <button type="button" title="重置初始缩放" onClick={() => setZoom(100)}>
            <RotateCcw />
          </button>
        </div>
        <button className="tm-primary" disabled={busy || !!problem || measuring}>
          <Check />
          {busy ? "处理中…" : "创建地图场景"}
        </button>
      </div>
    </form>
  );
}
